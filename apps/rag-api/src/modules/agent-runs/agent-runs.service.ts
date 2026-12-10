import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Raw, Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import type { LlmUsage } from '../../providers/llm/llm-provider.interface';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRuntimeEventsService } from '../agent-runtime-events/agent-runtime-events.service';
import { AgentGoalService } from './agent-goal.service';
import { AgentRuntimeService } from '../agent-runtime/agent-runtime.service';
import { RedisProvider } from '../../providers/redis/redis.provider';

export interface V2ChildRunUsageSnapshot {
  runId: string;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  tokens: number;
  toolCalls: number;
  steps: number;
  delegations: number;
}

const V2_INTERNAL_RUN_FIELDS = [
  'orchestrationParentRunId',
  'modelCallCount',
  'inputTokenCount',
  'outputTokenCount',
  'tokenCount',
] as const;

function toPublicAgentRun(run: AgentRunEntity): AgentRunEntity {
  const result: Record<string, unknown> = { ...run };
  for (const field of V2_INTERNAL_RUN_FIELDS) delete result[field];
  // Preserve the established service return type for existing consumers;
  // V2 storage fields are omitted from the serialized public object.
  return result as unknown as AgentRunEntity;
}

function nonNegativeInteger(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

@Injectable()
export class AgentRunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentRunsService.name);
  private recoveryTimer?: NodeJS.Timeout;
  private recoveryInFlight = false;

  constructor(
    @InjectRepository(AgentRunEntity)
    private readonly runRepo: Repository<AgentRunEntity>,
    @InjectRepository(AgentActionEntity)
    private readonly actionRepo: Repository<AgentActionEntity>,
    private readonly events: AgentRuntimeEventsService,
    private readonly goals: AgentGoalService,
    private readonly runtime: AgentRuntimeService,
    private readonly redis: RedisProvider,
    @Optional() private readonly config?: ConfigService,
  ) {}

  onModuleInit(): void {
    this.recoveryTimer = setInterval(
      () => void this.recoverStaleRuns(),
      60_000,
    );
    this.recoveryTimer.unref();
    void this.recoverStaleRuns();
  }

  onModuleDestroy(): void {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
  }

  private async recoverStaleRuns(): Promise<void> {
    if (this.recoveryInFlight) return;
    this.recoveryInFlight = true;
    const configuredStaleAfterMs = Number(
      this.config?.get<number>('agentRuns.staleAfterMs'),
    );
    const staleAfterMs = Math.max(
      5 * 60_000,
      Number.isFinite(configuredStaleAfterMs) && configuredStaleAfterMs > 0
        ? configuredStaleAfterMs
        : 30 * 60_000,
    );
    const staleAfterMinutes = Math.ceil(staleAfterMs / 60_000);
    // PostgreSQL timestamp 列按 UTC 写入；用 UTC 字面时间比较，避免 pg 将 Date
    // 序列化为本机 +08:00 后按无时区 timestamp 比较，误停刚启动的 Run。
    const staleCutoffUtc = new Date(Date.now() - staleAfterMs)
      .toISOString()
      .slice(0, 23)
      .replace('T', ' ');
    const staleUpdatedAt = Raw((column) => `${column} < :staleCutoffUtc`, {
      staleCutoffUtc,
    });
    try {
      await this.retryPendingStaleCancellationSignals();
      const staleRuns = await this.runRepo.find({
        where: { status: 'running', updatedAt: staleUpdatedAt },
        order: { updatedAt: 'ASC' },
        take: 100,
      });
      for (const run of staleRuns) {
        const errorMessage = `运行超过 ${staleAfterMinutes} 分钟没有进展，已停止自动执行。为避免重复执行结果未知的工具操作，请检查运行事件后再手动重试。`;
        const update = await this.runRepo.update(
          { id: run.id, status: 'running', updatedAt: staleUpdatedAt },
          {
            status: 'failed',
            errorMessage,
            finishedAt: new Date(),
            cancelSignalPending: true,
          },
        );
        if (update.affected !== 1) continue;

        await this.retryStaleCancellationSignal(run);

        try {
          await this.events.emit({
            threadId: run.threadId,
            tenantId: run.tenantId ?? 'legacy',
            runId: run.id,
            eventType: 'run.failed',
            actor: run.mode,
            payload: {
              status: 'failed',
              recovery: 'stale_run_sweeper',
              errorMessage,
            },
          });
        } catch (error) {
          this.logger.error(
            `Failed to record stale Agent run event runId=${run.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        this.logger.warn(
          `Stopped stale Agent run runId=${run.id}; automatic replay was skipped.`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Stale Agent run recovery scan failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.recoveryInFlight = false;
    }
  }

  private async retryPendingStaleCancellationSignals(): Promise<void> {
    let pendingRuns: AgentRunEntity[];
    try {
      pendingRuns = await this.runRepo.find({
        where: { status: 'failed', cancelSignalPending: true },
        order: { createdAt: 'ASC' },
        take: 100,
      });
    } catch (error) {
      this.logger.error(
        `Failed to load pending stale Agent run cancellations: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }

    for (const run of pendingRuns) await this.retryStaleCancellationSignal(run);
  }

  private async retryStaleCancellationSignal(
    run: Pick<AgentRunEntity, 'id' | 'threadId'>,
  ): Promise<void> {
    try {
      await this.redis.setRequiredOrThrow(
        `agent-loop:cancel:${run.threadId}:${run.id}`,
        'cancelled',
        24 * 60 * 60,
      );
      await this.runRepo.update(
        { id: run.id, status: 'failed', cancelSignalPending: true },
        { cancelSignalPending: false },
      );
    } catch (error) {
      this.logger.error(
        `Failed to signal stale Agent run cancellation runId=${run.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async start(
    input: {
      threadId: string;
      userId?: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      mode: AgentRunEntity['mode'];
      maxSteps?: number;
      maxToolCalls?: number;
      maxDelegations?: number;
      route?: string;
    },
    manager?: EntityManager,
  ) {
    const repository = manager?.getRepository(AgentRunEntity) ?? this.runRepo;
    // cd：创建运行记录
    const run = await repository.save(
      repository.create({
        id: randomUUID(),
        threadId: input.threadId,
        userId: input.userId ?? null,
        tenantId: input.tenantId ?? 'legacy',
        orchestrationParentRunId: input.orchestrationParentRunId ?? null,
        mode: input.mode,
        route: input.route ?? null,
        maxSteps: input.maxSteps ?? 18,
        maxToolCalls: input.maxToolCalls ?? 24,
        maxDelegations: input.maxDelegations ?? 6,
        status: 'running',
        actionCount: 0,
        modelCallCount: 0,
        inputTokenCount: 0,
        outputTokenCount: 0,
        tokenCount: 0,
        toolCallCount: 0,
        delegationCount: 0,
        retryCount: 0,
        costUsd: 0,
        requiresApproval: false,
      }),
    );
    // cd：发布运行开始事件
    if (!manager) await this.ensureStartedEvent(run);
    return run;
  }

  async recordV2ChildModelUsage(
    runId: string,
    parentRunId: string,
    usage: LlmUsage,
  ): Promise<void> {
    const inputTokens = nonNegativeInteger(usage.inputTokens);
    const outputTokens = nonNegativeInteger(usage.outputTokens);
    const tokens = nonNegativeInteger(
      usage.totalTokens ?? inputTokens + outputTokens,
    );
    await this.runRepo.update(
      {
        id: runId,
        orchestrationParentRunId: parentRunId,
      },
      {
        modelCallCount: () => 'modelCallCount + 1',
        inputTokenCount: () => `inputTokenCount + ${inputTokens}`,
        outputTokenCount: () => `outputTokenCount + ${outputTokens}`,
        tokenCount: () => `tokenCount + ${tokens}`,
      },
    );
  }

  async getV2ChildRunUsage(
    runId: string,
    parentRunId: string,
    userId: string,
    tenantId: string,
  ): Promise<V2ChildRunUsageSnapshot | null> {
    const run = await this.runRepo.findOne({
      where: { id: runId, userId, tenantId },
    });
    if (!run || run.orchestrationParentRunId !== parentRunId) return null;
    const metrics = await this.events.metrics(
      run.threadId,
      run.id,
      run.tenantId?.trim() || 'legacy',
    );
    const toolCalls = Math.max(run.toolCallCount, metrics.toolCalls);
    return {
      runId: run.id,
      modelCalls: run.modelCallCount,
      inputTokens: run.inputTokenCount,
      outputTokens: run.outputTokenCount,
      tokens: run.tokenCount,
      toolCalls,
      steps: Math.max(run.actionCount, toolCalls) + run.modelCallCount,
      delegations: run.delegationCount,
    };
  }

  async getV2ChildRunStatus(
    runId: string,
    parentRunId: string,
    userId: string,
    tenantId: string,
  ): Promise<AgentRunEntity['status'] | null> {
    const run = await this.runRepo.findOne({
      where: { id: runId, userId, tenantId },
    });
    if (!run || run.orchestrationParentRunId !== parentRunId) return null;
    return run.status;
  }

  async ensureStartedEvent(run: AgentRunEntity): Promise<void> {
    await this.events.emit({
      threadId: run.threadId,
      tenantId: run.tenantId ?? 'legacy',
      runId: run.id,
      eventType: 'run.started',
      actor: run.mode,
      payload: { mode: run.mode, maxSteps: run.maxSteps },
      idempotencyKey: `run-started:${run.id}`,
    });
  }

  async listActiveProductionWorkflows(): Promise<AgentRunEntity[]> {
    return this.runRepo.find({
      where: { route: 'production_workflow', status: In(['running', 'waiting_approval']) },
      order: { createdAt: 'ASC' },
      take: 500,
    });
  }

  async finish(
    id: string,
    input: {
      route?: string;
      status?: AgentRunEntity['status'];
      resultSummary?: string;
      queryLogId?: string;
      retryCount?: number;
      costUsd?: number;
      requiresApproval?: boolean;
      errorMessage?: string;
      cancelledAt?: Date | null;
      cancelReason?: string | null;
    },
  ) {
    const run = await this.runRepo.findOne({ where: { id } });
    if (!run) throw new NotFoundException(`agent run ${id} not found`);
    // 取消是终态：并发中的节点可能在取消后才抛错或返回，不能把用户明确
    // 取消的 Run 覆盖成 failed／completed。
    if (run.status === 'cancelled' && input.status !== 'cancelled') {
      return run;
    }
    const isTerminalTransition =
      input.status !== undefined && input.status !== 'running';
    const finishedAt = isTerminalTransition ? new Date() : run.finishedAt;
    let saved: AgentRunEntity;
    if (isTerminalTransition) {
      // 取消与完成可能并发到达。只有仍处于活动态的 Run 才允许完成，
      // 通过带状态条件的 UPDATE 避免迟到的完成覆盖 cancelled。
      const updateResult = await this.runRepo.update(
        { id, status: In(['running', 'waiting_approval']) },
        { ...input, finishedAt },
      );
      if (
        typeof updateResult.affected === 'number' &&
        updateResult.affected === 0
      ) {
        return this.get(id, run.tenantId ?? undefined);
      }
      const refreshed = await this.runRepo.findOne({ where: { id } });
      if (!refreshed) throw new NotFoundException(`agent run ${id} not found`);
      saved = refreshed;
    } else {
      Object.assign(run, input, { finishedAt });
      saved = await this.runRepo.save(run);
    }
    await this.events.emit({
      threadId: saved.threadId,
      tenantId: saved.tenantId ?? 'legacy',
      runId: saved.id,
      eventType:
        saved.status === 'completed'
          ? 'run.completed'
          : saved.status === 'failed'
            ? 'run.failed'
            : saved.status === 'cancelled'
              ? 'run.cancelled'
              : 'run.updated',
      actor: saved.mode,
      payload: {
        status: saved.status,
        route: saved.route,
        costUsd: saved.costUsd,
        resultSummary: saved.resultSummary,
      },
    });
    return saved;
  }

  async prepareCodingResume(
    id: string,
    manager?: EntityManager,
  ): Promise<AgentRunEntity> {
    const repository = manager?.getRepository(AgentRunEntity) ?? this.runRepo;
    const current = await repository.findOne({ where: { id } });
    if (
      !current ||
      current.mode !== 'coding' ||
      current.route !== 'workspace_agent' ||
      current.status !== 'failed' ||
      current.cancelSignalPending ||
      current.cancelledAt
    ) {
      throw new BadRequestException('Coding Run is not safely resumable');
    }
    const result = await repository.update(
      { id, mode: 'coding', route: 'workspace_agent', status: 'failed' },
      {
        status: 'running',
        finishedAt: null,
        errorMessage: null,
        resultSummary: null,
        retryCount: current.retryCount + 1,
      },
    );
    if (result.affected !== 1) {
      throw new BadRequestException('Coding Run changed before it could resume');
    }
    const resumed = await repository.findOne({ where: { id } });
    if (!resumed) throw new NotFoundException(`agent run ${id} not found`);
    if (!manager) await this.ensureCodingResumeEvent(resumed);
    return resumed;
  }

  async ensureCodingResumeEvent(run: AgentRunEntity): Promise<void> {
    await this.events.emit({
      threadId: run.threadId,
      tenantId: run.tenantId ?? 'legacy',
      runId: run.id,
      eventType: 'run.resumed',
      actor: run.mode,
      payload: { retryCount: run.retryCount },
      idempotencyKey: `run-resumed:${run.id}:${run.retryCount}`,
    });
  }

  async cancel(id: string, reason = '用户取消运行') {
    const run = await this.runRepo.findOne({ where: { id } });
    if (!run) throw new NotFoundException(`agent run ${id} not found`);
    if (['completed', 'failed', 'cancelled'].includes(run.status)) {
      return this.get(id, run.tenantId ?? undefined);
    }

    const now = new Date();
    const cancelReason = reason.trim().slice(0, 500) || '用户取消运行';
    const cancelKey = `agent-loop:cancel:${run.threadId}:${run.id}`;
    if (!this.redis.isEnabled()) {
      throw new ServiceUnavailableException(
        'Redis 不可用，取消标记未写入，运行状态未更改。',
      );
    }
    try {
      await this.redis.setRequiredOrThrow(cancelKey, 'cancelled', 24 * 60 * 60);
    } catch {
      throw new ServiceUnavailableException(
        '取消标记写入失败，运行状态未更改。',
      );
    }

    const updateResult = await this.runRepo.update(
      { id, status: In(['running', 'waiting_approval']) },
      {
        status: 'cancelled',
        cancelledAt: now,
        cancelReason,
        errorMessage: cancelReason,
        finishedAt: now,
      },
    );
    if (
      typeof updateResult.affected === 'number' &&
      updateResult.affected === 0
    ) {
      // CAS 可能被 stale-run recovery 并发抢先完成；不能删除它刚写入的
      // 取消信号，否则数据库里的 pending 标志可能已清零，之后不会再补发。
      return this.get(id, run.tenantId ?? undefined);
    }
    const saved = await this.runRepo.findOne({ where: { id } });
    if (!saved) throw new NotFoundException(`agent run ${id} not found`);
    const runTenantId = saved.tenantId?.trim() || 'legacy';
    await this.events.emit({
      threadId: saved.threadId,
      tenantId: runTenantId,
      runId: saved.id,
      eventType: 'run.cancelled',
      actor: saved.mode,
      payload: { reason: saved.cancelReason },
    });
    const goal = await this.goals.get(saved.id, runTenantId);
    if (goal) {
      await this.goals.update({
        threadId: saved.threadId,
        runId: saved.id,
        tenantId: runTenantId,
        actor: saved.mode,
        objective: goal.objective,
        maxRounds: goal.maxRounds,
        status: 'blocked',
        reason: saved.cancelReason ?? undefined,
      });
    }
    return this.get(id, saved.tenantId ?? undefined);
  }

  /** Only one approval request can claim the pending run for resume. */
  async beginResume(id: string) {
    const result = await this.runRepo.update(
      { id, status: 'waiting_approval' },
      { status: 'running' },
    );
    if (typeof result.affected === 'number' && result.affected === 0) {
      throw new BadRequestException('当前运行已被恢复或取消');
    }
  }

  /**
   * 按会话取消当前用户仍在执行的运行。只允许匹配运行归属用户，避免
   * 仅凭 threadId 取消其他租户或其他用户的任务。
   */
  async cancelActiveForThread(
    threadId: string,
    userId: string,
    reason = '用户取消运行',
    tenantId?: string,
  ) {
    const run = await this.runRepo.findOne({
      where: [
        {
          threadId,
          userId,
          status: 'running',
          ...(tenantId?.trim() ? { tenantId: tenantId.trim() } : {}),
        },
        {
          threadId,
          userId,
          status: 'waiting_approval',
          ...(tenantId?.trim() ? { tenantId: tenantId.trim() } : {}),
        },
      ],
      order: { createdAt: 'DESC' },
    });
    return run ? this.cancel(run.id, reason) : null;
  }

  async recordRuntimeEvent(
    runId: string,
    input: {
      eventType: string;
      actor?: string;
      target?: string;
      payload?: unknown;
      taskId?: string;
    },
  ) {
    const run = await this.runRepo.findOne({ where: { id: runId } });
    if (!run) throw new NotFoundException(`agent run ${runId} not found`);
    const event = await this.events.emit({
      threadId: run.threadId,
      tenantId: run.tenantId ?? 'legacy',
      runId,
      taskId: input.taskId,
      eventType: input.eventType,
      actor: input.actor ?? run.mode,
      target: input.target,
      payload: input.payload,
    });
    if (input.eventType === 'agent.loop.checkpoint.saved') {
      await this.runRepo.update(
        { id: runId },
        { lastCheckpointAt: new Date() },
      );
    }
    return event;
  }

  async updateCurrentNode(
    runId: string,
    currentNode: string,
    payload?: unknown,
  ) {
    const run = await this.runRepo.findOne({ where: { id: runId } });
    if (!run) throw new NotFoundException(`agent run ${runId} not found`);
    run.currentNode = currentNode;
    await this.runRepo.save(run);
    return this.events.emit({
      threadId: run.threadId,
      tenantId: run.tenantId ?? 'legacy',
      runId,
      eventType: 'node.started',
      actor: run.mode,
      target: currentNode,
      payload,
    });
  }

  async recordAction(
    runId: string,
    input: {
      name: string;
      actionType?: string;
      status?: AgentActionEntity['status'];
      riskLevel?: AgentActionEntity['riskLevel'];
      requiresApproval?: boolean;
      durationMs?: number;
      input?: unknown;
      output?: unknown;
    },
  ) {
    const runBeforeAction = await this.runRepo.findOne({
      where: { id: runId },
    });
    if (!runBeforeAction)
      throw new NotFoundException(`agent run ${runId} not found`);
    if (runBeforeAction.toolCallCount >= runBeforeAction.maxToolCalls) {
      await this.emitBudgetExceeded(
        runBeforeAction,
        runId,
        'tool_calls',
        input.name,
        {
          maxToolCalls: runBeforeAction.maxToolCalls,
        },
      );
      throw new BadRequestException(
        `agent run ${runId} exceeded max tool calls`,
      );
    }

    // 不能用“先读计数、再 increment”的方式做预算判断：并发工具调用会
    // 同时读到同一个剩余值并一起通过。把读取到的旧计数放进 UPDATE 条件，
    // 只有一个调用能成功预留该额度。
    const reservation = await this.runRepo.update(
      {
        id: runId,
        status: In(['running', 'waiting_approval']),
        toolCallCount: runBeforeAction.toolCallCount,
      },
      {
        actionCount: () => 'actionCount + 1',
        toolCallCount: () => 'toolCallCount + 1',
      },
    );
    if (reservation.affected === 0) {
      const current = await this.runRepo.findOne({ where: { id: runId } });
      if (current && current.status === 'running') {
        await this.emitBudgetExceeded(
          current,
          runId,
          'tool_calls',
          input.name,
          {
            maxToolCalls: current.maxToolCalls,
          },
        );
        throw new BadRequestException(
          `agent run ${runId} exceeded max tool calls`,
        );
      }
      throw new BadRequestException(`agent run ${runId} is not active`);
    }
    const action = await this.actionRepo.save(
      this.actionRepo.create({
        id: randomUUID(),
        runId,
        name: input.name,
        actionType: input.actionType ?? 'tool',
        status: input.status ?? 'success',
        riskLevel: input.riskLevel ?? 'low',
        requiresApproval: input.requiresApproval ?? false,
        durationMs: input.durationMs ?? 0,
        input: this.stringify(input.input),
        output: this.stringify(input.output),
      }),
    );
    const run = await this.runRepo.findOne({ where: { id: runId } });
    if (run)
      await this.events.emit({
        threadId: run.threadId,
        tenantId: run.tenantId ?? 'legacy',
        runId,
        eventType: input.status === 'failed' ? 'tool.failed' : 'tool.called',
        actor: run.mode,
        target: input.name,
        payload: {
          actionType: input.actionType ?? 'tool',
          riskLevel: input.riskLevel ?? 'low',
          durationMs: input.durationMs ?? 0,
        },
      });
    return action;
  }

  async reserveDelegation(runId: string) {
    const run = await this.runRepo.findOne({ where: { id: runId } });
    if (!run) throw new NotFoundException(`agent run ${runId} not found`);
    if (run.delegationCount >= run.maxDelegations) {
      await this.emitBudgetExceeded(run, runId, 'delegations', undefined, {
        maxDelegations: run.maxDelegations,
      });
      throw new BadRequestException(
        `agent run ${runId} exceeded max delegations`,
      );
    }

    const reservation = await this.runRepo.update(
      {
        id: runId,
        status: In(['running', 'waiting_approval']),
        delegationCount: run.delegationCount,
      },
      { delegationCount: () => 'delegationCount + 1' },
    );
    if (reservation.affected === 0) {
      const current = await this.runRepo.findOne({ where: { id: runId } });
      if (current && current.status === 'running') {
        await this.emitBudgetExceeded(
          current,
          runId,
          'delegations',
          undefined,
          {
            maxDelegations: current.maxDelegations,
          },
        );
        throw new BadRequestException(
          `agent run ${runId} exceeded max delegations`,
        );
      }
      throw new BadRequestException(`agent run ${runId} is not active`);
    }
    return {
      allowed: true,
      remaining: run.maxDelegations - run.delegationCount - 1,
    };
  }

  async list(limit = 50) {
    const runs = await this.runRepo.find({
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 200),
    });
    return Promise.all(
      runs.map(async (run) => ({
        ...toPublicAgentRun(run),
        goal: await this.goals.get(run.id, run.tenantId?.trim() || 'legacy'),
      })),
    );
  }

  async summary(limit = 500) {
    const runs = await this.runRepo.find({
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 2000),
    });
    const completed = runs.filter((run) => run.status === 'completed').length;
    const failed = runs.filter((run) => run.status === 'failed').length;
    const cancelled = runs.filter((run) => run.status === 'cancelled').length;
    const waitingApproval = runs.filter(
      (run) => run.status === 'waiting_approval',
    ).length;
    const terminal = completed + failed + cancelled;
    const runtimeMetrics = await Promise.all(
      runs.map((run) =>
        this.events.metrics(
          run.threadId,
          run.id,
          run.tenantId?.trim() || 'legacy',
        ),
      ),
    );
    const taskCompleted = runtimeMetrics.reduce(
      (sum, item) => sum + item.tasksCompleted,
      0,
    );
    const taskFailed = runtimeMetrics.reduce(
      (sum, item) => sum + item.tasksFailed,
      0,
    );
    const toolResults = runtimeMetrics.reduce(
      (sum, item) => sum + item.toolResults,
      0,
    );
    const recoveredToolCalls = runtimeMetrics.reduce(
      (sum, item) => sum + item.recoveredToolCalls,
      0,
    );
    const toolCalls = runtimeMetrics.reduce(
      (sum, item) => sum + item.toolCalls,
      0,
    );
    const toolFailures = runtimeMetrics.reduce(
      (sum, item) => sum + item.toolFailures,
      0,
    );
    const deliveryReady = runs.filter(
      (run) => run.status === 'completed' && Boolean(run.resultSummary?.trim()),
    ).length;
    const totalV2ChildTokens = runs.reduce((sum, run) => {
      if (!run.orchestrationParentRunId) return sum;
      return sum + Math.max(0, Number(run.tokenCount || 0));
    }, 0);
    const costRecordedRuns = runs.filter(
      (run) => Number(run.costUsd || 0) > 0,
    ).length;
    return {
      available: true,
      scanned: runs.length,
      statusCounts: {
        running: runs.filter((run) => run.status === 'running').length,
        waitingApproval,
        completed,
        failed,
        cancelled,
      },
      successRate: terminal ? completed / terminal : 0,
      failureRate: terminal ? failed / terminal : 0,
      totalCostUsd: runs.reduce(
        (sum, run) => sum + Number(run.costUsd || 0),
        0,
      ),
      totalV2ChildTokens,
      costRecordedRuns,
      totalToolCalls: runs.reduce((sum, run) => sum + run.toolCallCount, 0),
      totalRetries: runs.reduce((sum, run) => sum + run.retryCount, 0),
      budgetExceededRuns: runs.filter((run) => run.requiresApproval).length,
      stepAccuracy:
        taskCompleted + taskFailed
          ? taskCompleted / (taskCompleted + taskFailed)
          : 0,
      recoveryRate: toolResults ? recoveredToolCalls / toolResults : 0,
      runtime: { taskCompleted, taskFailed, toolResults, recoveredToolCalls },
      qualityLayers: {
        runSuccessRate: terminal ? completed / terminal : 0,
        toolSuccessRate: toolCalls ? (toolCalls - toolFailures) / toolCalls : 0,
        taskAccuracy:
          taskCompleted + taskFailed
            ? taskCompleted / (taskCompleted + taskFailed)
            : 0,
        deliveryReadyRate: terminal ? deliveryReady / terminal : 0,
      },
    };
  }

  async findLatestByThread(
    threadId: string,
    tenantId?: string,
    runId?: string,
  ) {
    return this.runRepo.findOne({
      where: {
        threadId,
        ...(tenantId?.trim() ? { tenantId: tenantId.trim() } : {}),
        ...(runId ? { id: runId } : {}),
      },
      order: { createdAt: 'DESC' },
    });
  }

  async get(id: string, tenantId?: string) {
    const run = await this.runRepo.findOne({
      where: { id, ...(tenantId?.trim() ? { tenantId: tenantId.trim() } : {}) },
    });
    if (!run) throw new NotFoundException(`agent run ${id} not found`);
    const eventTenantId = run.tenantId?.trim() || 'legacy';
    const actions = await this.actionRepo.find({
      where: { runId: id },
      order: { createdAt: 'ASC' },
    });
    const events = await this.events.list(run.threadId, id, eventTenantId);
    return {
      ...toPublicAgentRun(run),
      actions,
      events,
      metrics: await this.events.metrics(run.threadId, id, eventTenantId),
      goal: await this.goals.get(id, eventTenantId),
      failureOnset: this.runtime.analyzeFailureOnset(
        events.map((event) => ({
          sequence: event.sequence,
          eventType: event.eventType,
          actor: event.actor ?? undefined,
          target: event.target ?? undefined,
          payload: event.payload,
        })),
      ),
    };
  }

  private stringify(value: unknown): string | null {
    if (value == null) return null;
    return typeof value === 'string'
      ? value.slice(0, 20000)
      : JSON.stringify(value).slice(0, 20000);
  }

  private async emitBudgetExceeded(
    run: AgentRunEntity,
    runId: string,
    budget: 'tool_calls' | 'delegations',
    target?: string,
    payload: Record<string, unknown> = {},
  ): Promise<void> {
    await this.events.emit({
      threadId: run.threadId,
      tenantId: run.tenantId ?? 'legacy',
      runId,
      eventType: 'budget.exceeded',
      actor: run.mode,
      target,
      payload: { budget, ...payload },
    });
  }
}
