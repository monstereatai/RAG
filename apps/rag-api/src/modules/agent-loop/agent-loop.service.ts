import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AgentRuntimeEventsService } from '../agent-runtime-events/agent-runtime-events.service';
import { RedisProvider } from '../../providers/redis/redis.provider';
import { McpProvider } from '../../providers/mcp/mcp.provider';
import { ToolExecutionService } from '../../tools/tool-execution.service';
import type {
  AgentLoopDecision,
  AgentLoopCheckpoint,
  AgentLoopInput,
  AgentLoopResult,
  AgentLoopToolAction,
} from './agent-loop.types';
import { AgentLoopResumeError as AgentLoopResumeErrorClass } from './agent-loop.types';

/**
 * 受控 Agent Loop：只负责“决策 → 模型／工具动作 → 结果回填 → 再决策”。
 * 业务 DAG、工具实现和审批规则仍由现有模块负责，避免模型越权改写工作流。
 */
@Injectable()
export class AgentLoopService {
  /**
   * 受预算约束的通用执行循环。这里集中处理步数、工具次数、总时限、检查点与审计事件，
   * 业务模块只能提供 `decide`／`reduce`，不能绕过工具权限策略自行执行副作用。
   */
  private readonly logger = new Logger(AgentLoopService.name);
  private static readonly CANCEL_TTL_SECONDS = 24 * 60 * 60;

  constructor(
    private readonly tools: ToolExecutionService,
    private readonly events: AgentRuntimeEventsService,
    private readonly redis: RedisProvider,
    @Optional() private readonly mcpProvider?: McpProvider,
  ) {}

  /**
   * 执行「决策 → 动作 → 状态归约」直到完成、阻断或预算耗尽。
   * 任一轮成功后才写检查点，因此未知副作用结果不会被自动安全地假定为可重放。
   */
  async run<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
  ): Promise<AgentLoopResult<TState, TOutput>> {
    return this.execute(input, input.initialState, 0, 0);
  }

  /** 从最后一个成功检查点继续；身份或运行标识不符时拒绝盲目重放。 */
  async resume<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
  ): Promise<AgentLoopResult<TState, TOutput>> {
    const checkpoint = await this.readResumeCheckpoint(input);
    return this.execute(
      input,
      checkpoint.state,
      checkpoint.step,
      checkpoint.toolCalls,
      Math.max(0, checkpoint.elapsedMs ?? 0),
    );
  }

  async resumeIfAvailable<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
  ): Promise<AgentLoopResult<TState, TOutput>> {
    try {
      return await this.resume(input);
    } catch (error) {
      if (
        error instanceof AgentLoopResumeErrorClass &&
        error.code === 'missing_checkpoint'
      ) {
        return this.run(input);
      }
      throw error;
    }
  }

  async assertCanResume<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
  ): Promise<void> {
    await this.readResumeCheckpoint(input);
  }

  async requestCancellation(input: {
    threadId: string;
    runId: string;
    checkpointNamespace: string;
  }): Promise<void> {
    await this.redis.setRequiredOrThrow(
      `${input.checkpointNamespace}:cancel:${input.threadId}:${input.runId}`,
      'cancelled',
      AgentLoopService.CANCEL_TTL_SECONDS,
    );
  }

  private async readResumeCheckpoint<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
  ): Promise<AgentLoopCheckpoint<TState>> {
    if (!this.redis.isEnabled()) {
      throw new AgentLoopResumeErrorClass(
        'redis_unavailable',
        'Agent Loop 恢复需要 Redis 检查点',
      );
    }
    let raw: string | null;
    try {
      raw = await this.redis.get(
        this.checkpointKey(
          input.threadId,
          input.actor,
          input.runId,
          input.checkpointNamespace,
          input.taskId,
        ),
      );
    } catch {
      throw new AgentLoopResumeErrorClass(
        'redis_unavailable',
        'Agent Loop 检查点存储不可用，拒绝恢复',
      );
    }
    if (!raw) {
      throw new AgentLoopResumeErrorClass(
        'missing_checkpoint',
        '未找到可恢复的 Agent Loop 检查点',
      );
    }
    let checkpoint: AgentLoopCheckpoint<TState>;
    try {
      checkpoint = JSON.parse(raw) as AgentLoopCheckpoint<TState>;
    } catch {
      throw new AgentLoopResumeErrorClass(
        'invalid_checkpoint',
        'Agent Loop 检查点损坏，拒绝恢复',
      );
    }
    const maxSteps = Math.max(1, input.maxSteps);
    const maxToolCalls = Math.max(0, input.maxToolCalls);
    const updatedAt = Date.parse(checkpoint.updatedAt);
    const checkpointTtlMs =
      Math.max(1, input.checkpointTtlSeconds ?? 86_400) * 1_000;
    if (
      checkpoint.version !== 1 ||
      checkpoint.threadId !== input.threadId ||
      checkpoint.actor !== input.actor ||
      checkpoint.runId !== input.runId ||
      checkpoint.taskId !== input.taskId ||
      !Number.isInteger(checkpoint.step) ||
      checkpoint.step < 0 ||
      !Number.isInteger(checkpoint.toolCalls) ||
      checkpoint.toolCalls < 0 ||
      !Number.isFinite(checkpoint.elapsedMs ?? 0) ||
      (checkpoint.elapsedMs ?? 0) < 0 ||
      !Number.isFinite(updatedAt) ||
      updatedAt > Date.now()
    ) {
      throw new AgentLoopResumeErrorClass(
        'identity_mismatch',
        'Agent Loop 检查点身份、计数或运行标识不匹配，拒绝恢复',
      );
    }
    if (Date.now() - updatedAt > checkpointTtlMs) {
      throw new AgentLoopResumeErrorClass(
        'checkpoint_expired',
        'Agent Loop 检查点已过期，拒绝恢复',
      );
    }
    if (
      checkpoint.step >= maxSteps ||
      (checkpoint.elapsedMs ?? 0) >= input.timeoutMs ||
      checkpoint.toolCalls > maxToolCalls
    ) {
      throw new AgentLoopResumeErrorClass(
        'budget_exceeded',
        'Agent Loop 检查点已耗尽执行预算，拒绝恢复',
      );
    }
    if (await this.isCancellationRequested(input)) {
      throw new AgentLoopResumeErrorClass(
        'cancelled',
        '已取消的 Agent Loop 不可恢复',
      );
    }
    return checkpoint;
  }

  private async execute<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
    initialState: TState,
    completedSteps: number,
    initialToolCalls: number,
    initialElapsedMs = 0,
  ): Promise<AgentLoopResult<TState, TOutput>> {
    // 恢复不能把已经消耗的时间预算重置为完整 timeoutMs。
    const startedAt = Date.now() - Math.max(0, initialElapsedMs);
    const maxSteps = Math.max(1, input.maxSteps);
    const maxToolCalls = Math.max(0, input.maxToolCalls);
    let state = initialState;
    let toolCalls = initialToolCalls;

    await this.emit(input, 'agent.loop.started', {
      maxSteps,
      maxToolCalls,
      timeoutMs: input.timeoutMs,
    });

    for (let step = completedSteps + 1; step <= maxSteps; step += 1) {
      if (await this.isCancellationRequested(input)) {
        return this.finish(
          input,
          state,
          step - 1,
          toolCalls,
          'cancelled',
          'Agent Loop 已被用户取消',
        );
      }
      const remainingMs = input.timeoutMs - (Date.now() - startedAt);
      if (remainingMs <= 0) {
        return this.finish(
          input,
          state,
          step - 1,
          toolCalls,
          'failed',
          'Agent Loop 总超时',
        );
      }

      await this.emit(input, 'agent.loop.round.started', {
        step,
        toolCalls,
        remainingMs,
      });
      let decision: AgentLoopDecision<TState, TOutput>;
      try {
        decision = await this.withTimeout(
          (signal) =>
            Promise.resolve(
              input.decide(state, {
                step,
                toolCalls,
                remainingMs,
                signal,
                mcpTools: this.mcpProvider?.getMcpTools(input.tenantId) ?? [],
              }),
            ),
          remainingMs,
          'Agent Loop decision',
          input,
        );
      } catch (error) {
        const cancelled =
          input.signal?.aborted || (await this.isCancellationRequested(input));
        return this.finish(
          input,
          state,
          step,
          toolCalls,
          cancelled ? 'cancelled' : 'failed',
          error instanceof Error ? error.message : String(error),
        );
      }

      if (await this.isCancellationRequested(input)) {
        return this.finish(
          input,
          state,
          step,
          toolCalls,
          'cancelled',
          'Agent Loop 已被用户取消',
        );
      }

      const actionRemainingMs = input.timeoutMs - (Date.now() - startedAt);
      if (actionRemainingMs <= 0) {
        return this.finish(
          input,
          state,
          step,
          toolCalls,
          'failed',
          'Agent Loop 总超时',
        );
      }

      if (decision.type === 'complete') {
        return this.finish(
          input,
          state,
          step,
          toolCalls,
          'completed',
          decision.reason,
          decision.output,
        );
      }
      if (decision.type === 'blocked') {
        return this.finish(
          input,
          state,
          step,
          toolCalls,
          'blocked',
          decision.reason,
        );
      }

      // 工具动作经过 ToolExecutionService 的权限、审批和幂等保护；模型动作则受同一剩余时限约束。
      if (decision.type === 'tool') {
        if (toolCalls >= maxToolCalls) {
          return this.finish(
            input,
            state,
            step,
            toolCalls,
            'budget_exceeded',
            `工具调用达到上限 ${maxToolCalls}`,
          );
        }
        toolCalls += 1;
        const execution = await this.executeTool(
          input,
          decision,
          actionRemainingMs,
        );
        if (
          input.signal?.aborted ||
          (await this.isCancellationRequested(input))
        ) {
          return this.finish(
            input,
            state,
            step,
            toolCalls,
            'cancelled',
            'Agent Loop 已被用户取消',
          );
        }
        if (execution.status === 'blocked') {
          return this.finish(
            input,
            state,
            step,
            toolCalls,
            'blocked',
            execution.error ?? `${decision.name} 被阻断`,
          );
        }
        if (execution.status === 'unknown') {
          return this.finish(
            input,
            state,
            step,
            toolCalls,
            'blocked',
            execution.error ??
              `${decision.name} 的副作用结果未知，已停止后续动作；查询执行结果并人工确认后再继续。`,
          );
        }
        if (execution.status === 'failed' || execution.output === undefined) {
          return this.finish(
            input,
            state,
            step,
            toolCalls,
            'failed',
            execution.error ?? `${decision.name} 执行失败`,
          );
        }
        const toolResult = decision.preserveFullOutput
          ? execution.output
          : execution.contextOutput;
        state = decision.reduce(state, toolResult);
      } else {
        const actionStartedAt = Date.now();
        await this.emit(input, 'agent.loop.model.started', {
          step,
          action: decision.name,
        });
        try {
          const result = await this.withTimeout(
            (signal) => decision.execute(signal),
            actionRemainingMs,
            decision.name,
            input,
          );
          state = decision.reduce(state, result);
          await this.emit(input, 'agent.loop.model.completed', {
            step,
            action: decision.name,
            durationMs: Date.now() - actionStartedAt,
          });
        } catch (error) {
          const cancelled =
            input.signal?.aborted ||
            (await this.isCancellationRequested(input));
          return this.finish(
            input,
            state,
            step,
            toolCalls,
            cancelled ? 'cancelled' : 'failed',
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      await this.checkpoint(
        input,
        state,
        step,
        toolCalls,
        Date.now() - startedAt,
      );
      await this.emit(input, 'agent.loop.round.completed', { step, toolCalls });
    }

    return this.finish(
      input,
      state,
      maxSteps,
      toolCalls,
      'budget_exceeded',
      `执行步数达到上限 ${maxSteps}`,
    );
  }

  private executeTool<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
    action: AgentLoopToolAction<TState, unknown>,
    remainingMs: number,
  ) {
    return this.withTimeout(
      (signal) =>
        this.tools.execute({
          toolName: action.name,
          threadId: input.threadId,
          runId: input.runId,
          actor: input.actor,
          ownerUserId: action.ownerUserId,
          mode: action.mode,
          role: action.role,
          tenantId: input.tenantId,
          pluginKeys: action.pluginKeys,
          allowedToolNames: action.allowedToolNames,
          input: action.input,
          taskId: input.taskId,
          eventMetadata: input.eventMetadata,
          approvalPolicy: action.approvalPolicy,
          approvalGranted: action.approvalGranted,
          approvalGrantedBy: action.approvalGrantedBy,
          idempotencyKey: action.idempotencyKey,
          sideEffect: action.sideEffect,
          createOutputArtifact: !action.preserveFullOutput,
          signal,
          execute: (toolSignal) =>
            this.mcpProvider?.hasAgentTool(action.name, input.tenantId)
              ? this.mcpProvider.invokeTool(
                  action.name,
                  action.input,
                  toolSignal,
                  input.tenantId,
                )
              : action.execute(toolSignal),
        }),
      remainingMs,
      action.name,
      input,
    );
  }

  private async checkpoint<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
    state: TState,
    step: number,
    toolCalls: number,
    elapsedMs: number,
  ) {
    const snapshot = JSON.stringify({
      version: 1,
      threadId: input.threadId,
      actor: input.actor,
      runId: input.runId,
      taskId: input.taskId,
      step,
      toolCalls,
      elapsedMs,
      state,
      updatedAt: new Date().toISOString(),
    } satisfies AgentLoopCheckpoint<TState>);
    const redisEnabled = this.redis.isEnabled();
    if (redisEnabled) {
      await this.redis.set(
        this.checkpointKey(
          input.threadId,
          input.actor,
          input.runId,
          input.checkpointNamespace,
          input.taskId,
        ),
        snapshot,
        input.checkpointTtlSeconds ?? 86_400,
      );
    }
    await this.emit(
      input,
      redisEnabled
        ? 'agent.loop.checkpoint.saved'
        : 'agent.loop.checkpoint.skipped',
      {
        step,
        toolCalls,
        redisEnabled,
        stateHash: createHash('sha256')
          .update(snapshot)
          .digest('hex')
          .slice(0, 16),
      },
    );
  }

  private async isCancellationRequested<TState, TOutput>(
    input: Pick<
      AgentLoopInput<TState, TOutput>,
      'threadId' | 'runId' | 'signal' | 'checkpointNamespace'
    >,
  ): Promise<boolean> {
    if (input.signal?.aborted) return true;
    const runId = input.runId ?? 'anonymous';
    const value = await this.redis.get(
      `${input.checkpointNamespace ?? 'agent-loop'}:cancel:${input.threadId}:${runId}`,
    );
    return value === 'cancelled';
  }

  private async finish<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
    state: TState,
    steps: number,
    toolCalls: number,
    status: AgentLoopResult<TState, TOutput>['status'],
    terminationReason: string,
    output?: TOutput,
  ): Promise<AgentLoopResult<TState, TOutput>> {
    const result = {
      status,
      state,
      output,
      steps,
      toolCalls,
      terminationReason,
    };
    await this.emit(input, `agent.loop.${status}`, {
      steps,
      toolCalls,
      terminationReason,
    });
    return result;
  }

  private async emit<TState, TOutput>(
    input: AgentLoopInput<TState, TOutput>,
    eventType: string,
    payload: unknown,
  ) {
    try {
      await this.events.emit({
        tenantId: input.tenantId?.trim() || 'legacy',
        threadId: input.threadId,
        runId: input.runId,
        taskId: input.taskId,
        eventType,
        actor: input.actor,
        payload: this.addEventMetadata(payload, input.eventMetadata),
      });
    } catch (error) {
      this.logger.warn(
        `Agent Loop event skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private checkpointKey(
    threadId: string,
    actor: string,
    runId?: string,
    namespace?: string,
    taskId?: string,
  ) {
    const taskScope = namespace ? `:${taskId ?? 'default'}` : '';
    const scope = createHash('sha256')
      .update(`${threadId}:${actor}:${runId ?? 'anonymous'}${taskScope}`)
      .digest('hex');
    return `${namespace ?? 'agent-loop'}:checkpoint:${scope}`;
  }

  private addEventMetadata(
    payload: unknown,
    metadata?: Record<string, unknown>,
  ): unknown {
    if (!metadata) return payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return { ...(payload as Record<string, unknown>), ...metadata };
    }
    return { value: payload, ...metadata };
  }

  private async withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    label: string,
    input: Pick<
      AgentLoopInput<unknown, unknown>,
      'threadId' | 'runId' | 'signal'
    >,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    let poll: NodeJS.Timeout | undefined;
    let onParentAbort: (() => void) | undefined;
    const controller = new AbortController();
    try {
      if (input.signal?.aborted) {
        throw new Error('Agent Loop 已被用户取消');
      }
      return await Promise.race([
        Promise.resolve().then(() => operation(controller.signal)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort(new Error(`${label} timeout`));
            reject(new Error(`${label} timeout after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
        new Promise<never>((_, reject) => {
          poll = setInterval(() => {
            void this.isCancellationRequested(input)
              .then((cancelled) => {
                if (!cancelled || controller.signal.aborted) return;
                controller.abort(new Error('Agent Loop 已被用户取消'));
                reject(new Error('Agent Loop 已被用户取消'));
              })
              .catch(() => undefined);
          }, 250);
          poll.unref?.();
          onParentAbort = () => {
            controller.abort(input.signal?.reason);
            reject(new Error('Agent Loop 已被用户取消'));
          };
          input.signal?.addEventListener('abort', onParentAbort, {
            once: true,
          });
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
      if (onParentAbort)
        input.signal?.removeEventListener('abort', onParentAbort);
    }
  }
}
