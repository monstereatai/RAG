import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { LlmProvider } from '../../../providers/llm/llm.provider';
import { McpProvider } from '../../../providers/mcp/mcp.provider';
import { AgentRuntimeEventsService } from '../../agent-runtime-events/agent-runtime-events.service';
import type { JwtPayload } from '../../../common/interfaces/api-response.interface';
import {
  startRunRequestSchema,
  type StartRunRequest,
  type V2ActorContext,
  type V2RunRecord,
} from '../contracts/orchestration-v2.types';
import { V2DagSchedulerService } from '../scheduling/v2-dag-scheduler.service';
import { V2PlanValidatorService } from '../planning/plan-validator.service';
import { V2TaskRouterService } from '../routing/task-router.service';
import { V2TypedPlanBuilderService } from '../planning/typed-plan-builder.service';
import { V2ExecutorRegistryService } from '../executors/v2-executor.registry';
import { V2RunStoreService } from '../runtime/v2-run-store.service';

@Injectable()
export class AgentOrchestrationV2Service {
  private readonly logger = new Logger(AgentOrchestrationV2Service.name);

  constructor(
    private readonly config: ConfigService,
    private readonly llm: LlmProvider,
    private readonly mcp: McpProvider,
    private readonly router: V2TaskRouterService,
    private readonly planner: V2TypedPlanBuilderService,
    private readonly validator: V2PlanValidatorService,
    private readonly store: V2RunStoreService,
    private readonly scheduler: V2DagSchedulerService,
    private readonly executors: V2ExecutorRegistryService,
    private readonly runtimeEvents: AgentRuntimeEventsService,
  ) {}

  async start(raw: unknown, user: JwtPayload) {
    const body = this.parseStartRequest(raw);
    const actor = this.actor(user);
    this.assertV2Access(actor);
    const budget = this.validator.effectiveBudget(body.budget);
    if (body.options.planningMode === 'llm' && budget.maxModelCalls === 0) {
      throw new BadRequestException(
        'planningMode=llm 至少需要 1 次模型调用预算',
      );
    }
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          objective: body.objective,
          taskType: body.taskType,
          context: body.context,
          options: body.options,
          budget,
        }),
      )
      .digest('hex');

    if (body.idempotencyKey) {
      const existingRunId = await this.store.lookupIdempotency(
        actor,
        body.idempotencyKey,
        requestHash,
      );
      if (existingRunId) {
        const existing = await this.store.get(existingRunId, actor);
        if (['queued', 'running'].includes(existing.status))
          this.scheduler.schedule(existingRunId, actor);
        return this.startResponse(existing);
      }
    }

    let observedTokens = 0;
    let observedModelCalls = 0;
    const perCallEstimate = Math.max(
      0,
      this.config.get<number>(
        'agentOrchestrationV2.estimatedCostPerModelCallUsd',
      ) ?? 0.02,
    );
    const prepared = await this.llm.runWithRequestBudget(() =>
      this.llm.runWithUsage(
        (usage) => {
          observedTokens +=
            usage.totalTokens ?? usage.inputTokens + usage.outputTokens;
          observedModelCalls += 1;
        },
        async () => {
          const routingMode =
            budget.maxModelCalls === 0 ? 'rules' : body.options.planningMode;
          const routed = await this.router.classify({
            objective: body.objective,
            taskTypeHint: body.taskType,
            planningMode: routingMode,
          });
          const routingCalls = Math.max(observedModelCalls, routed.modelCalls);
          const remainingCalls = Math.max(
            0,
            budget.maxModelCalls - routingCalls,
          );
          const planningMode =
            remainingCalls > 0 || body.options.planningMode === 'rules'
              ? body.options.planningMode
              : 'rules';
          const trustedContext = this.trustedContext(body.context, actor);
          const built = await this.planner.build({
            objective: body.objective,
            context: trustedContext,
            classification: routed.classification,
            budget,
            planningMode,
          });
          const plan = this.validator.validate(built.plan, actor.tenantId);
          return {
            plan,
            modelCalls: Math.max(
              observedModelCalls,
              routed.modelCalls + built.modelCalls,
            ),
          };
        },
      ),
    );

    if (
      observedTokens > budget.maxTokens ||
      prepared.modelCalls > budget.maxModelCalls
    ) {
      throw new BadRequestException(
        '路由/计划生成已超过 V2 Run 模型或 Token 预算',
      );
    }
    const now = new Date();
    const runId = randomUUID();
    const createdAt = now.toISOString();
    const run: V2RunRecord = {
      runId,
      traceId: randomUUID(),
      threadId: `v2_${runId}`,
      entryVersion: 'v2',
      userId: actor.userId,
      tenantId: actor.tenantId,
      plan: prepared.plan,
      taskStates: Object.fromEntries(
        prepared.plan.tasks.map((task) => [
          task.taskId,
          { task, attempts: 0, updatedAt: createdAt },
        ]),
      ),
      artifacts: {},
      status: 'queued',
      allowDynamicReplanning: body.options.allowDynamicReplanning,
      approvalMode: body.options.approvalMode,
      createdAt,
      updatedAt: createdAt,
      budget: {
        limits: budget,
        used: {
          steps: 0,
          modelCalls: prepared.modelCalls,
          toolCalls: 0,
          delegations: 0,
          retries: 0,
          replans: 0,
          tokens: observedTokens,
          estimatedCostUsd: prepared.modelCalls * perCallEstimate,
        },
        startedAt: createdAt,
        deadlineAt: new Date(
          now.getTime() + budget.maxDurationMs,
        ).toISOString(),
      },
    };

    if (body.idempotencyKey) {
      const claimed = await this.store.claimIdempotency(
        actor,
        body.idempotencyKey,
        requestHash,
        runId,
      );
      if (!claimed) {
        const existingRunId = await this.store.lookupIdempotency(
          actor,
          body.idempotencyKey,
          requestHash,
        );
        if (existingRunId) {
          let existing: V2RunRecord;
          try {
            existing = await this.store.get(existingRunId, actor);
          } catch {
            throw new ConflictException(
              '相同 idempotencyKey 的 V2 Run 正在创建，请稍后重试',
            );
          }
          if (['queued', 'running'].includes(existing.status))
            this.scheduler.schedule(existingRunId, actor);
          return this.startResponse(existing);
        }
        throw new ConflictException(
          '相同 idempotencyKey 的 V2 Run 正在创建，请重试',
        );
      }
    }

    try {
      await this.store.create(run);
    } catch (error) {
      if (body.idempotencyKey) {
        await this.store
          .releaseIdempotency(actor, body.idempotencyKey, runId)
          .catch(() => undefined);
      }
      throw error;
    }
    if (body.idempotencyKey) {
      await this.store.finalizeIdempotency(
        actor,
        body.idempotencyKey,
        requestHash,
        runId,
      );
    }
    this.logger.log(
      JSON.stringify({
        event: 'v2.run.planned',
        runId: run.runId,
        traceId: run.traceId,
        planId: run.plan.planId,
        planVersion: run.plan.planVersion,
        planningMode: body.options.planningMode,
        planner: run.plan.orchestration.planner,
        taskType: run.plan.classification.taskType,
        complexity: run.plan.classification.complexity,
        confidence: run.plan.classification.confidence,
        reasonCode: run.plan.classification.reasonCode,
        strategyChain: run.plan.orchestration.strategyChain,
        taskCount: run.plan.tasks.length,
        executors: [...new Set(run.plan.tasks.map((task) => task.executor))],
        taskGraph: run.plan.tasks.map((task) => ({
          taskId: task.taskId,
          executor: task.executor,
          workerMode: task.workerMode,
          agentRole: task.agentRole ?? null,
          dependsOn: task.dependsOn,
        })),
      }),
    );
    await this.emit(run, 'run.created', {
      status: run.status,
      planId: run.plan.planId,
    });
    await this.emit(run, 'task.classified', {
      taskType: run.plan.classification.taskType,
      complexity: run.plan.classification.complexity,
      confidence: run.plan.classification.confidence,
      reasonCode: run.plan.classification.reasonCode,
      planningMode: body.options.planningMode,
      strategyChain: run.plan.orchestration.strategyChain,
    });
    await this.emit(run, 'orchestration.selected', {
      strategyChain: run.plan.orchestration.strategyChain,
      coordinator: run.plan.orchestration.coordinator,
      execution: run.plan.orchestration.execution,
      scheduler: run.plan.orchestration.scheduler,
      planner: run.plan.orchestration.planner,
      taskGraph: run.plan.tasks.map((task) => ({
        taskId: task.taskId,
        executor: task.executor,
        workerMode: task.workerMode,
        agentRole: task.agentRole ?? null,
        dependsOn: task.dependsOn,
      })),
    });
    await this.emit(run, 'plan.created', {
      planId: run.plan.planId,
      planVersion: run.plan.planVersion,
    });
    await this.emit(run, 'plan.validated', {
      planId: run.plan.planId,
      taskCount: run.plan.tasks.length,
    });
    this.scheduler.schedule(runId, actor);
    return this.startResponse(run);
  }

  private startResponse(run: V2RunRecord) {
    return {
      runId: run.runId,
      entryVersion: 'v2',
      status: run.status,
      planId: run.plan.planId,
      planVersion: run.plan.planVersion,
      planner: run.plan.orchestration.planner,
      strategyChain: run.plan.orchestration.strategyChain,
      selectedExecutor:
        run.plan.tasks.length === 1 ? run.plan.tasks[0].executor : 'dag',
      eventsUrl: `/api/v1/agent-runtime/v2/runs/${run.runId}/events`,
    };
  }

  async get(runId: string, user: JwtPayload) {
    const actor = this.actor(user);
    this.assertV2Access(actor, true);
    return this.store.get(runId, actor);
  }

  async events(
    runId: string,
    user: JwtPayload,
    beforeSequence?: number,
    limit = 200,
  ) {
    const actor = this.actor(user);
    this.assertV2Access(actor, true);
    const run = await this.store.get(runId, actor);
    return this.runtimeEvents.list(
      run.threadId,
      run.runId,
      actor.tenantId,
      beforeSequence,
      limit,
    );
  }

  async resume(
    runId: string,
    input: { approval?: 'approved' | 'rejected'; feedback?: string },
    user: JwtPayload,
  ) {
    const actor = this.actor(user);
    this.assertV2Access(actor, true);
    let run = await this.store.get(runId, actor);
    if (run.status === 'waiting_approval') {
      if (!input.approval)
        throw new BadRequestException('等待审批的 V2 Run 必须提交 approval');
      const lockTtlSeconds = Math.max(
        60,
        this.config.get<number>('agentOrchestrationV2.lockTtlSeconds') ?? 3_900,
      );
      const lockToken = await this.store.acquireRunLock(runId, lockTtlSeconds);
      if (!lockToken) {
        throw new ConflictException(
          'V2 Run 正在其他 Worker 更新，请稍后重试审批',
        );
      }
      try {
        run = await this.store.get(runId, actor);
        if (run.status !== 'waiting_approval') return run;
        const waiting = Object.values(run.taskStates).filter(
          (state) => state.task.status === 'waiting_approval',
        );
        if (waiting.length === 0)
          throw new ConflictException('V2 Run 没有待审批任务');
        const decisionAt = new Date().toISOString();
        for (const state of waiting) {
          state.task.status = 'pending';
          state.approvalDecision = input.approval;
          state.approvalFeedback =
            input.approval === 'rejected'
              ? input.feedback?.trim() || '审批被拒绝'
              : input.feedback;
          state.updatedAt = decisionAt;
        }
        run.status = 'queued';
        await this.store.save(run);
        await this.emit(run, 'run.resumed', {
          approval: input.approval,
          decidedBy: actor.userId,
          taskCount: waiting.length,
        });
      } finally {
        await this.store
          .releaseRunLock(runId, lockToken)
          .catch(() => undefined);
      }
      this.scheduler.schedule(runId, actor, true);
      return run;
    }
    if (!['queued', 'running'].includes(run.status)) {
      throw new ConflictException(`V2 Run 状态 ${run.status} 不支持恢复`);
    }
    this.scheduler.schedule(runId, actor);
    return run;
  }

  async cancel(runId: string, raw: unknown, user: JwtPayload) {
    const actor = this.actor(user);
    this.assertV2Access(actor, true);
    await this.store.get(runId, actor);
    const reason =
      raw &&
      typeof raw === 'object' &&
      'reason' in raw &&
      typeof raw.reason === 'string'
        ? raw.reason.trim().slice(0, 500)
        : '用户取消 V2 Run';
    return this.scheduler.cancel(runId, actor, reason || '用户取消 V2 Run');
  }

  capabilities(user: JwtPayload) {
    const actor = this.actor(user);
    const enabled = this.isAllowed(actor);
    return {
      entryVersion: 'v2',
      enabled,
      defaultEntry: 'v1',
      orchestration: [
        'direct',
        'plan_execute',
        'react',
        'workflow',
        'super_agent',
        'dag',
      ],
      workerModes: ['direct', 'react'],
      executors: enabled ? this.executors.capabilities() : [],
      budgets: this.validator.serverBudget(),
      controls: [
        'schema_validation',
        'tenant_acl',
        'approval_gate',
        'idempotency',
        'cancellation',
        'checkpointed_resume',
        'targeted_replanning',
      ],
      note: 'V2 仅由显式 API 调用；不会自动改道现有 Chat/RAG 请求。',
    };
  }

  private actor(user: JwtPayload): V2ActorContext {
    if (!user?.userId?.trim())
      throw new ForbiddenException('需要有效的认证主体');
    return {
      userId: user.userId,
      tenantId: user.tenantId?.trim() || 'legacy',
      roles: user.role ? [user.role] : [],
      departmentIds: Array.isArray(user.departmentIds)
        ? user.departmentIds
        : [],
    };
  }

  private parseStartRequest(raw: unknown): StartRunRequest {
    const parsed = startRunRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
      );
    }
    return parsed.data;
  }

  private trustedContext(
    context: Record<string, unknown>,
    actor: V2ActorContext,
  ): Record<string, unknown> {
    const safe = { ...context };
    for (const key of [
      'userId',
      'tenantId',
      'roles',
      'departmentIds',
      'allowedTools',
      'permissions',
      'budget',
      'approval',
    ]) {
      delete safe[key];
    }
    safe.allowedTools = this.mcp
      .getMcpTools(actor.tenantId)
      .map((tool) => tool.name);
    return safe;
  }

  private isAllowed(actor: V2ActorContext): boolean {
    if (this.config.get<boolean>('agentOrchestrationV2.enabled') === false)
      return false;
    const allowedUsers =
      this.config.get<string[]>('agentOrchestrationV2.allowedUsers') ?? [];
    const allowedTenants =
      this.config.get<string[]>('agentOrchestrationV2.allowedTenants') ?? [];
    return (
      (!allowedUsers.length || allowedUsers.includes(actor.userId)) &&
      (!allowedTenants.length || allowedTenants.includes(actor.tenantId))
    );
  }

  private assertV2Access(actor: V2ActorContext, allowDisabledRead = false) {
    if (this.isAllowed(actor)) return;
    if (
      allowDisabledRead &&
      this.config.get<boolean>('agentOrchestrationV2.enabled') === false
    )
      return;
    if (this.config.get<boolean>('agentOrchestrationV2.enabled') === false) {
      throw new ServiceUnavailableException(
        'Agent Orchestration V2 当前已关闭',
      );
    }
    throw new ForbiddenException(
      '当前用户或租户未在 Agent Orchestration V2 允许范围内',
    );
  }

  private async emit(
    run: V2RunRecord,
    eventType: string,
    payload: Record<string, unknown>,
  ) {
    return this.runtimeEvents.emit({
      tenantId: run.tenantId,
      threadId: run.threadId,
      runId: run.runId,
      eventType,
      actor: 'agent_orchestration_v2',
      payload: {
        entryVersion: 'v2',
        traceId: run.traceId,
        planVersion: run.plan.planVersion,
        ...payload,
      },
    });
  }
}
