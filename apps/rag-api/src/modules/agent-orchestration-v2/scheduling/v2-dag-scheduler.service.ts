import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { LlmProvider } from '../../../providers/llm/llm.provider';
import { AgentRunsService } from '../../agent-runs/agent-runs.service';
import { AgentRuntimeEventsService } from '../../agent-runtime-events/agent-runtime-events.service';
import { deriveV2StrategyChain } from '../contracts/orchestration-v2.types';
import type {
  PlannedTask,
  V2ActorContext,
  V2Artifact,
  V2ExecutorInput,
  V2ExecutorResult,
  V2RunRecord,
  V2RunTaskState,
} from '../contracts/orchestration-v2.types';
import { V2EvaluatorService } from '../evaluation/evaluator.service';
import { V2TargetedReplannerService } from '../evaluation/targeted-replanner.service';
import { V2ExecutorRegistryService } from '../executors/v2-executor.registry';
import { V2PlanValidatorService } from '../planning/plan-validator.service';
import { V2RunStoreService } from '../runtime/v2-run-store.service';

interface ScheduledRun {
  controller: AbortController;
}

class V2BudgetExceededError extends Error {
  constructor(
    message: string,
    readonly attribution:
      | 'llm_miss'
      | 'tool_miss'
      | 'execution_miss'
      | 'planning_miss' = 'llm_miss',
  ) {
    super(message);
    this.name = 'V2BudgetExceededError';
  }
}

class V2ChildUsageTrackingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'V2ChildUsageTrackingError';
  }
}

class V2LeaseLostError extends Error {
  constructor() {
    super('V2 Run 执行租约丢失，当前 Worker 已停止');
    this.name = 'V2LeaseLostError';
  }
}

@Injectable()
export class V2DagSchedulerService {
  private readonly logger = new Logger(V2DagSchedulerService.name);
  private readonly activeRuns = new Map<string, ScheduledRun>();
  private readonly rescheduleAfterActive = new Map<string, V2ActorContext>();
  private readonly lockTtlSeconds: number;
  private readonly estimatedCostPerModelCallUsd: number;

  constructor(
    private readonly store: V2RunStoreService,
    private readonly executors: V2ExecutorRegistryService,
    private readonly validator: V2PlanValidatorService,
    private readonly evaluator: V2EvaluatorService,
    private readonly replanner: V2TargetedReplannerService,
    private readonly events: AgentRuntimeEventsService,
    private readonly llm: LlmProvider,
    private readonly agentRuns: AgentRunsService,
    config: ConfigService,
  ) {
    this.lockTtlSeconds = Math.max(
      60,
      config.get<number>('agentOrchestrationV2.lockTtlSeconds') ?? 3_900,
    );
    this.estimatedCostPerModelCallUsd = Math.max(
      0,
      config.get<number>('agentOrchestrationV2.estimatedCostPerModelCallUsd') ??
        0.02,
    );
  }

  schedule(
    runId: string,
    actor: V2ActorContext,
    retryAfterActive = false,
  ): boolean {
    if (this.activeRuns.has(runId)) {
      if (retryAfterActive) this.rescheduleAfterActive.set(runId, actor);
      return false;
    }
    const controller = new AbortController();
    this.activeRuns.set(runId, { controller });
    setImmediate(() => {
      void this.executeRun(runId, actor, controller.signal).finally(() => {
        if (this.activeRuns.get(runId)?.controller === controller) {
          this.activeRuns.delete(runId);
        }
        const queuedActor = this.rescheduleAfterActive.get(runId);
        if (queuedActor) {
          this.rescheduleAfterActive.delete(runId);
          this.schedule(runId, queuedActor);
        }
      });
    });
    return true;
  }

  async cancel(
    runId: string,
    actor: V2ActorContext,
    reason: string,
  ): Promise<V2RunRecord> {
    let run = await this.store.get(runId, actor);
    if (this.isTerminal(run.status)) return run;
    await this.store.requestCancellation(runId, reason);
    const active = this.activeRuns.get(runId);
    active?.controller.abort(new Error(reason));
    if (active) return this.store.get(runId, actor);

    const lockToken = await this.store.acquireRunLock(
      runId,
      this.lockTtlSeconds,
    );
    if (!lockToken) return this.store.get(runId, actor);
    try {
      run = await this.store.get(runId, actor);
      if (this.isTerminal(run.status)) return run;
      const cancellationReason =
        (await this.store.cancellationReason(runId)) ?? reason;
      await this.cancelChildExecutors(run, actor, cancellationReason);
      run.status = 'cancelled';
      run.cancellationReason = cancellationReason;
      run.updatedAt = new Date().toISOString();
      for (const state of Object.values(run.taskStates)) {
        if (
          ['pending', 'ready', 'running', 'waiting_approval'].includes(
            state.task.status,
          )
        ) {
          state.task.status = 'cancelled';
        }
      }
      await this.store.save(run);
      await this.emit(run, 'run.cancelled', undefined, {
        reasonCode: 'user_cancelled',
      });
      return run;
    } finally {
      await this.store.releaseRunLock(runId, lockToken).catch(() => undefined);
    }
  }

  private async executeRun(
    runId: string,
    actor: V2ActorContext,
    signal: AbortSignal,
  ): Promise<void> {
    let lockToken: string | null = null;
    let lockRenewTimer: ReturnType<typeof setInterval> | undefined;
    let cancellationPollTimer: ReturnType<typeof setInterval> | undefined;
    let renewingLock = false;
    let pollingCancellation = false;
    let run: V2RunRecord | undefined;
    try {
      lockToken = await this.store.acquireRunLock(runId, this.lockTtlSeconds);
      if (!lockToken) {
        this.logger.debug(
          JSON.stringify({
            event: 'v2.run.claim_skipped',
            runId,
            reasonCode: 'lease_unavailable',
          }),
        );
        return;
      }
      run = await this.store.get(runId, actor);
      if (this.isTerminal(run.status)) return;

      lockRenewTimer = setInterval(
        () => {
          if (renewingLock || signal.aborted || !lockToken) return;
          renewingLock = true;
          void this.store
            .renewRunLock(runId, lockToken, this.lockTtlSeconds)
            .then((renewed) => {
              if (!renewed && !signal.aborted) {
                this.activeRuns
                  .get(runId)
                  ?.controller.abort(new V2LeaseLostError());
              }
            })
            .catch(() => {
              if (!signal.aborted)
                this.activeRuns
                  .get(runId)
                  ?.controller.abort(new V2LeaseLostError());
            })
            .finally(() => {
              renewingLock = false;
            });
        },
        Math.max(10_000, Math.floor((this.lockTtlSeconds * 1_000) / 3)),
      );
      cancellationPollTimer = setInterval(() => {
        if (pollingCancellation || signal.aborted) return;
        pollingCancellation = true;
        void this.store
          .cancellationReason(runId)
          .then((reason) => {
            if (reason && !signal.aborted) {
              this.activeRuns.get(runId)?.controller.abort(new Error(reason));
            }
          })
          .catch(() => undefined)
          .finally(() => {
            pollingCancellation = false;
          });
      }, 500);

      this.reconcileInterruptedTasks(run);
      run.status = 'running';
      await this.store.save(run);
      await this.emit(run, 'run.resumed', undefined, { status: run.status });
      this.logger.log(
        JSON.stringify({
          event: 'v2.run.execution_started',
          runId: run.runId,
          traceId: run.traceId,
          planVersion: run.plan.planVersion,
          taskType: run.plan.taskType,
          planner: run.plan.orchestration.planner ?? 'deterministic',
          strategyChain: run.plan.orchestration.strategyChain,
          taskCount: run.plan.tasks.length,
          executors: [...new Set(run.plan.tasks.map((task) => task.executor))],
        }),
      );
      if (run.plan.orchestration.coordinator === 'supervisor') {
        const workerCount = run.plan.tasks.filter(
          (task) => task.agentRole,
        ).length;
        await this.emit(run, 'supervisor.started', undefined, {
          strategy: 'super_agent',
          workerCount,
          planVersion: run.plan.planVersion,
        });
        this.logger.log(
          JSON.stringify({
            event: 'v2.supervisor.started',
            runId: run.runId,
            traceId: run.traceId,
            planVersion: run.plan.planVersion,
            workerCount,
          }),
        );
      }

      for (
        let iteration = 0;
        iteration < run.budget.limits.maxGraphNodes * 4;
        iteration += 1
      ) {
        const cancelReason = await this.store.cancellationReason(runId);
        if (signal.aborted || cancelReason) {
          if (signal.reason instanceof V2LeaseLostError) return;
          if (signal.reason instanceof V2BudgetExceededError) {
            run.status = 'failed';
            run.failureAttribution = signal.reason.attribution;
            run.error = this.trimError(signal.reason.message);
            this.markUnfinishedTasks(run, run.error);
            await this.store.save(run);
            await this.emit(run, 'run.failed', undefined, {
              reasonCode: budgetReasonCode(signal.reason.attribution),
            });
            return;
          }
          await this.cancelChildExecutors(
            run,
            actor,
            cancelReason ?? 'cancelled',
          );
          run.status = 'cancelled';
          run.cancellationReason = cancelReason ?? 'cancelled';
          for (const state of Object.values(run.taskStates)) {
            if (
              ['pending', 'ready', 'running', 'waiting_approval'].includes(
                state.task.status,
              )
            ) {
              state.task.status = 'cancelled';
            }
          }
          await this.store.save(run);
          await this.emit(run, 'run.cancelled', undefined, {
            reasonCode: 'user_cancelled',
          });
          return;
        }
        if (Date.now() >= Date.parse(run.budget.deadlineAt)) {
          run.status = 'failed';
          run.failureAttribution = 'execution_miss';
          run.error = 'V2 Run 达到总执行时限';
          this.markUnfinishedTasks(run, run.error);
          await this.store.save(run);
          await this.emit(run, 'run.failed', undefined, {
            reasonCode: 'duration_budget_exceeded',
          });
          return;
        }
        this.blockTasksWithFailedDependencies(run);
        const ready = this.findReadyTasks(run);
        const approvalTasks = ready.filter(
          (state) =>
            (run!.approvalMode === 'always' ||
              state.task.approvalPolicy.required ||
              state.task.executor === 'coding_task') &&
            !state.approvalDecision,
        );
        if (approvalTasks.length > 0) {
          for (const state of approvalTasks) {
            state.task.status = 'waiting_approval';
            state.updatedAt = new Date().toISOString();
          }
          run.status = 'waiting_approval';
          await this.store.save(run);
          await this.emit(run, 'approval.requested', undefined, {
            taskCount: approvalTasks.length,
            reasonCode: 'plan_policy_approval',
          });
          await this.emit(run, 'run.paused', undefined, {
            status: 'waiting_approval',
          });
          return;
        }

        const rejectedApprovals = ready.filter(
          (state) => state.approvalDecision === 'rejected' && !state.childRun,
        );
        for (const state of rejectedApprovals) {
          state.task.status = 'blocked';
          state.error = state.approvalFeedback || '审批被拒绝';
          state.evaluation = { attribution: 'policy_block' };
          state.updatedAt = new Date().toISOString();
          await this.emit(run, 'task.failed', state.task.taskId, {
            executor: state.task.executor,
            reasonCode: 'policy_block',
            status: 'blocked',
          });
        }
        if (rejectedApprovals.length > 0) {
          this.blockTasksWithFailedDependencies(run);
          await this.store.save(run);
        }
        const dispatchable = ready.filter(
          (state) => state.task.status === 'ready',
        );

        if (dispatchable.length === 0) {
          const taskStates = Object.values(run.taskStates);
          if (
            taskStates.length > 0 &&
            taskStates.every((state) => state.task.status === 'completed')
          ) {
            if (run.budget.used.steps > run.budget.limits.maxSteps) {
              run.status = 'failed';
              run.failureAttribution = 'execution_miss';
              run.error = 'V2 Run 达到最大执行步数';
              this.markUnfinishedTasks(run, run.error);
              await this.store.save(run);
              await this.emit(run, 'run.failed', undefined, {
                reasonCode: 'step_budget_exceeded',
              });
              return;
            }
            await this.evaluateAndFinishOrReplan(run, actor, signal);
            if (run.status === 'running') continue;
            return;
          }
          if (
            taskStates.some((state) => state.task.status === 'waiting_approval')
          ) {
            run.status = 'waiting_approval';
            await this.store.save(run);
            await this.emit(run, 'run.paused', undefined, {
              status: 'waiting_approval',
            });
            return;
          }
          const hasBlocked = taskStates.some(
            (state) => state.task.status === 'blocked',
          );
          run.status = hasBlocked ? 'blocked' : 'failed';
          run.failureAttribution = hasBlocked
            ? 'policy_block'
            : 'execution_miss';
          run.error = hasBlocked
            ? '任务图包含被策略阻止或不可恢复的任务'
            : '任务图无可调度节点且未完成';
          await this.store.save(run);
          await this.emit(
            run,
            hasBlocked ? 'run.paused' : 'run.failed',
            undefined,
            {
              reasonCode: hasBlocked ? 'task_blocked' : 'scheduler_deadlock',
            },
          );
          return;
        }

        const remainingSteps =
          run.budget.limits.maxSteps - run.budget.used.steps;
        if (remainingSteps <= 0) {
          run.status = 'failed';
          run.failureAttribution = 'execution_miss';
          run.error = 'V2 Run 达到最大执行步数';
          this.markUnfinishedTasks(run, run.error);
          await this.store.save(run);
          await this.emit(run, 'run.failed', undefined, {
            reasonCode: 'step_budget_exceeded',
          });
          return;
        }
        const nextLoop = dispatchable.find(
          (state) => state.task.executor === 'loop',
        );
        const batch = nextLoop
          ? [nextLoop]
          : dispatchable.slice(
              0,
              Math.min(run.budget.limits.maxParallelTasks, remainingSteps),
            );
        if (run.budget.used.modelCalls >= run.budget.limits.maxModelCalls) {
          run.status = 'failed';
          run.failureAttribution = 'llm_miss';
          run.error = 'V2 Run 达到最大模型调用数';
          this.markUnfinishedTasks(run, run.error);
          await this.store.save(run);
          await this.emit(run, 'run.failed', undefined, {
            reasonCode: 'model_call_budget_exceeded',
          });
          return;
        }
        const freshTasks = batch.filter((state) => state.attempts === 0).length;
        const hasDispatchedTask = Object.values(run.taskStates).some(
          (state) => state.attempts > 0,
        );
        const newDelegations = Math.max(
          0,
          freshTasks - (hasDispatchedTask ? 0 : 1),
        );
        if (
          run.budget.used.delegations + newDelegations >
          run.budget.limits.maxDelegations
        ) {
          run.status = 'failed';
          run.failureAttribution = 'planning_miss';
          run.error = 'V2 Run 达到最大 Agent 委派数';
          this.markUnfinishedTasks(run, run.error);
          await this.store.save(run);
          await this.emit(run, 'run.failed', undefined, {
            reasonCode: 'delegation_budget_exceeded',
          });
          return;
        }

        for (const state of batch) {
          if (state.attempts === 0)
            run.budget.used.delegations +=
              hasDispatchedTask || state !== batch[0] ? 1 : 0;
          state.task.status = 'running';
          state.attempts += 1;
          state.updatedAt = new Date().toISOString();
          if (state.task.executor !== 'loop') run.budget.used.steps += 1;
          if (state.attempts === 1) {
            await this.emit(run, 'task.ready', state.task.taskId, {
              executor: state.task.executor,
            });
          }
          await this.emit(run, 'task.started', state.task.taskId, {
            executor: state.task.executor,
            attempt: state.attempts,
          });
          this.logger.log(
            JSON.stringify({
              event: 'v2.task.started',
              runId: run.runId,
              traceId: run.traceId,
              planVersion: run.plan.planVersion,
              taskId: state.task.taskId,
              taskType: state.task.taskType,
              executor: state.task.executor,
              attempt: state.attempts,
            }),
          );
          if (state.task.agentRole) {
            const delegation = {
              role: state.task.agentRole,
              executor: state.task.executor,
              dependsOn: state.task.dependsOn,
              planVersion: run.plan.planVersion,
            };
            await this.emit(
              run,
              'agent.delegated',
              state.task.taskId,
              delegation,
            );
            this.logger.log(
              JSON.stringify({
                event: 'v2.agent.delegated',
                runId: run.runId,
                traceId: run.traceId,
                taskId: state.task.taskId,
                ...delegation,
              }),
            );
          }
        }
        await this.store.save(run);

        const results = await Promise.all(
          batch.map((state) => this.executeTask(run!, state, actor, signal)),
        );
        for (let index = 0; index < batch.length; index += 1) {
          const state = batch[index];
          const result = results[index];
          if (state.task.agentRole) {
            const agentEventType =
              result.status === 'completed'
                ? 'agent.completed'
                : result.status === 'waiting_approval'
                  ? 'agent.waiting_approval'
                  : 'agent.failed';
            const agentResult = {
              role: state.task.agentRole,
              executor: state.task.executor,
              status: result.status,
              artifactType: result.artifactType,
              ...(typeof asRecord(result.childRun).agentRunId === 'string'
                ? { workerRunId: asRecord(result.childRun).agentRunId }
                : {}),
            };
            await this.emit(
              run,
              agentEventType,
              state.task.taskId,
              agentResult,
            );
            this.logger.log(
              JSON.stringify({
                event: `v2.${agentEventType}`,
                runId: run.runId,
                traceId: run.traceId,
                taskId: state.task.taskId,
                ...agentResult,
              }),
            );
          }
          this.logger.log(
            JSON.stringify({
              event: 'v2.task.result',
              runId: run.runId,
              traceId: run.traceId,
              planVersion: run.plan.planVersion,
              taskId: state.task.taskId,
              taskType: state.task.taskType,
              executor: state.task.executor,
              status: result.status,
              artifactType: result.artifactType,
              referenceCount: result.sourceRefs?.length ?? 0,
            }),
          );
        }
        if (signal.aborted || (await this.store.cancellationReason(runId))) {
          if (signal.reason instanceof V2LeaseLostError) return;
          if (signal.reason instanceof V2BudgetExceededError) {
            run.status = 'failed';
            run.failureAttribution = signal.reason.attribution;
            run.error = this.trimError(signal.reason.message);
            this.markUnfinishedTasks(run, run.error);
            await this.store.save(run);
            await this.emit(run, 'run.failed', undefined, {
              reasonCode: budgetReasonCode(signal.reason.attribution),
            });
          } else {
            await this.cancelChildExecutors(
              run,
              actor,
              run.cancellationReason ?? 'cancelled',
            );
            run.status = 'cancelled';
            run.cancellationReason = run.cancellationReason ?? 'cancelled';
            for (const state of Object.values(run.taskStates)) {
              if (
                ['pending', 'ready', 'running', 'waiting_approval'].includes(
                  state.task.status,
                )
              )
                state.task.status = 'cancelled';
            }
            await this.store.save(run);
            await this.emit(run, 'run.cancelled', undefined, {
              reasonCode: 'user_cancelled',
            });
          }
          return;
        }
        for (let index = 0; index < batch.length; index += 1) {
          const state = batch[index];
          const result = results[index];
          const resultChildRun = preserveChildUsage(
            state.childRun,
            result.childRun,
          );
          const childStats = asRecord(resultChildRun);
          run.budget.used.steps += positiveInteger(childStats.steps);
          if (result.status === 'completed') {
            let artifact: V2Artifact;
            try {
              artifact = this.createArtifact(state.task, result);
            } catch (error) {
              state.task.status = 'failed';
              state.error = this.trimError(
                error instanceof Error ? error.message : String(error),
              );
              state.evaluation = { attribution: 'planning_miss' };
              state.updatedAt = new Date().toISOString();
              await this.emit(run, 'task.failed', state.task.taskId, {
                executor: state.task.executor,
                reasonCode: 'output_contract_failed',
              });
              continue;
            }
            state.artifactId = artifact.artifactId;
            state.childRun = resultChildRun;
            state.task.status = 'completed';
            state.error = undefined;
            run.artifacts[artifact.artifactId] = artifact;
            await this.emit(run, 'task.completed', state.task.taskId, {
              executor: state.task.executor,
              artifactType: artifact.artifactType,
              referenceCount: artifact.sourceRefs.length,
            });
          } else if (result.status === 'waiting_approval') {
            state.task.status = 'waiting_approval';
            state.childRun = resultChildRun;
            state.error = result.error;
            state.evaluation = {
              attribution: result.attribution ?? 'policy_block',
            };
            await this.emit(run, 'approval.requested', state.task.taskId, {
              executor: state.task.executor,
              reasonCode: result.attribution ?? 'executor_approval',
            });
          } else if (result.status === 'blocked') {
            state.task.status = 'blocked';
            state.childRun = resultChildRun;
            state.error = this.trimError(result.error ?? '任务被策略阻止');
            state.evaluation = {
              attribution: result.attribution ?? 'policy_block',
            };
            await this.emit(run, 'task.failed', state.task.taskId, {
              executor: state.task.executor,
              reasonCode: result.attribution ?? 'policy_block',
              status: 'blocked',
            });
          } else {
            state.childRun = resultChildRun;
            state.error = this.trimError(result.error ?? '执行器执行失败');
            if (this.canRetry(run, state, result.error)) {
              state.task.status = 'pending';
              run.budget.used.retries += 1;
              await this.emit(run, 'task.ready', state.task.taskId, {
                executor: state.task.executor,
                retry: true,
                retryCount: run.budget.used.retries,
              });
            } else {
              state.task.status = 'failed';
              state.evaluation = {
                attribution: result.attribution ?? 'execution_miss',
              };
              const errorCode = classifyV2Failure(result.error);
              const failure = {
                executor: state.task.executor,
                reasonCode: result.attribution ?? 'execution_miss',
                errorCode,
              };
              await this.emit(run, 'task.failed', state.task.taskId, failure);
              this.logger.error(
                JSON.stringify({
                  event: 'v2.task.failed',
                  runId: run.runId,
                  traceId: run.traceId,
                  planVersion: run.plan.planVersion,
                  taskId: state.task.taskId,
                  status: 'failed',
                  ...failure,
                }),
              );
            }
          }
          state.updatedAt = new Date().toISOString();
        }
        await this.store.save(run);

        if (batch.some((state) => state.task.status === 'waiting_approval')) {
          run.status = 'waiting_approval';
          await this.store.save(run);
          await this.emit(run, 'run.paused', undefined, {
            status: 'waiting_approval',
          });
          return;
        }
        if (
          batch.some((state) =>
            ['failed', 'blocked'].includes(state.task.status),
          )
        ) {
          this.blockTasksWithFailedDependencies(run);
          run.status = Object.values(run.taskStates).some(
            (state) => state.task.status === 'blocked',
          )
            ? 'blocked'
            : 'failed';
          run.failureAttribution = 'execution_miss';
          run.error = '一个或多个任务失败，未完成的依赖任务已停止';
          await this.store.save(run);
          await this.emit(
            run,
            run.status === 'blocked' ? 'run.paused' : 'run.failed',
            undefined,
            {
              reasonCode: 'task_execution_failed',
            },
          );
          return;
        }
      }
      if (run) {
        run.status = 'failed';
        run.error = 'Scheduler 达到最大迭代次数';
        run.failureAttribution = 'planning_miss';
        this.markUnfinishedTasks(run, run.error);
        await this.store.save(run);
        await this.emit(run, 'run.failed', undefined, {
          reasonCode: 'scheduler_iteration_limit',
        });
      }
    } catch (error) {
      if (!run) {
        try {
          run = await this.store.get(runId, actor);
        } catch {
          return;
        }
      }
      if (signal.reason instanceof V2LeaseLostError) {
        this.logger.error(
          `V2 Run lease lost runId=${runId}; execution stopped without state overwrite`,
        );
      } else if (signal.reason instanceof V2BudgetExceededError) {
        run.status = 'failed';
        run.failureAttribution = signal.reason.attribution;
        run.error = this.trimError(signal.reason.message);
        this.markUnfinishedTasks(run, run.error);
        await this.store.save(run).catch(() => undefined);
        await this.emit(run, 'run.failed', undefined, {
          reasonCode: budgetReasonCode(signal.reason.attribution),
        }).catch(() => undefined);
      } else if (signal.reason instanceof V2ChildUsageTrackingError) {
        await this.cancelChildExecutors(run, actor, signal.reason.message);
        run.status = 'failed';
        run.failureAttribution = 'execution_miss';
        run.error = this.trimError(signal.reason.message);
        this.markUnfinishedTasks(run, run.error);
        await this.store.save(run).catch(() => undefined);
        await this.emit(run, 'run.failed', undefined, {
          reasonCode: 'child_usage_tracking_failed',
        }).catch(() => undefined);
      } else if (
        signal.aborted ||
        (await this.store.cancellationReason(runId).catch(() => null))
      ) {
        await this.cancelChildExecutors(
          run,
          actor,
          run.cancellationReason ?? 'cancelled',
        );
        run.status = 'cancelled';
        run.cancellationReason = run.cancellationReason ?? 'cancelled';
        await this.store.save(run).catch(() => undefined);
        await this.emit(run, 'run.cancelled', undefined, {
          reasonCode: 'user_cancelled',
        }).catch(() => undefined);
      } else {
        run.status = 'failed';
        run.failureAttribution = 'execution_miss';
        run.error = this.trimError(
          error instanceof Error ? error.message : String(error),
        );
        this.markUnfinishedTasks(run, run.error);
        await this.store.save(run).catch(() => undefined);
        await this.emit(run, 'run.failed', undefined, {
          reasonCode: 'scheduler_error',
        }).catch(() => undefined);
        this.logger.error(`V2 Run failed runId=${runId}: ${run.error}`);
      }
    } finally {
      if (lockRenewTimer) clearInterval(lockRenewTimer);
      if (cancellationPollTimer) clearInterval(cancellationPollTimer);
      if (run) {
        this.logger.log(
          JSON.stringify({
            event: 'v2.run.execution_finished',
            runId: run.runId,
            traceId: run.traceId,
            status: run.status,
            failureAttribution: run.failureAttribution,
            planVersion: run.plan.planVersion,
            planner: run.plan.orchestration.planner ?? 'deterministic',
            strategyChain: run.plan.orchestration.strategyChain,
            taskCount: Object.keys(run.taskStates).length,
            artifactCount: Object.keys(run.artifacts).length,
            budgetUsed: {
              steps: run.budget.used.steps,
              modelCalls: run.budget.used.modelCalls,
              toolCalls: run.budget.used.toolCalls,
              tokens: run.budget.used.tokens,
            },
          }),
        );
      }
      if (lockToken)
        await this.store
          .releaseRunLock(runId, lockToken)
          .catch(() => undefined);
    }
  }

  private async executeTask(
    run: V2RunRecord,
    state: V2RunTaskState,
    actor: V2ActorContext,
    signal: AbortSignal,
  ): Promise<V2ExecutorResult> {
    if (state.approvalDecision === 'rejected' && !state.childRun) {
      return {
        status: 'blocked',
        artifactType: `${state.task.executor}_result`,
        error: state.approvalFeedback || '审批被拒绝',
        attribution: 'policy_block',
      };
    }
    const executor = this.executors.get(state.task.executor);
    const dependencies = new Set(state.task.dependsOn);
    const inputs = Object.values(run.taskStates)
      .filter(
        (candidate) =>
          dependencies.has(candidate.task.taskId) && candidate.artifactId,
      )
      .map((candidate) => run.artifacts[candidate.artifactId!])
      .filter((artifact): artifact is V2Artifact => Boolean(artifact));
    const controller = new AbortController();
    const childUsageWrites: Promise<void>[] = [];
    let childUsageWriteError: unknown;
    let startedModelCalls = 0;
    let meteredModelCalls = 0;
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    const meter = (usage: {
      inputTokens: number;
      outputTokens: number;
      totalTokens?: number;
    }) => {
      const tokens =
        usage.totalTokens ?? usage.inputTokens + usage.outputTokens;
      run.budget.used.tokens += Math.max(0, tokens);
      if (meteredModelCalls < startedModelCalls) {
        meteredModelCalls += 1;
      } else {
        run.budget.used.modelCalls += 1;
        run.budget.used.estimatedCostUsd += this.estimatedCostPerModelCallUsd;
      }
      if (
        run.budget.used.tokens > run.budget.limits.maxTokens ||
        run.budget.used.estimatedCostUsd > run.budget.limits.maxCost ||
        run.budget.used.modelCalls > run.budget.limits.maxModelCalls
      ) {
        const error = new V2BudgetExceededError(
          'V2 Run 模型/Token/费用预算耗尽',
        );
        controller.abort(error);
        this.activeRuns.get(run.runId)?.controller.abort(error);
      }
      void this.store.save(run).catch((error: unknown) => {
        this.logger.warn(
          `V2 Run budget checkpoint failed runId=${run.runId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
      const child = asRecord(state.childRun);
      if (typeof child.agentRunId === 'string') {
        childUsageWrites.push(
          this.agentRuns
            .recordV2ChildModelUsage(child.agentRunId, run.runId, usage)
            .catch((error: unknown) => {
              childUsageWriteError = error;
            }),
        );
      }
    };
    const executorInput: V2ExecutorInput = {
      run,
      task: state.task,
      actor,
      inputs,
      signal: controller.signal,
      approval: state.approvalDecision,
      feedback: state.approvalFeedback,
      onCheckpoint: async (childRun) => {
        state.childRun = preserveChildUsage(state.childRun, childRun);
        state.updatedAt = new Date().toISOString();
        await this.store.save(run);
      },
      onChildUsage: async (childRunId) => {
        try {
          const snapshot = await this.agentRuns.getV2ChildRunUsage(
            childRunId,
            run.runId,
            actor.userId,
            actor.tenantId,
          );
          if (!snapshot) {
            throw new V2ChildUsageTrackingError(
              `V2 child run usage scope missing childRunId=${childRunId}`,
            );
          }

          const previousChildRun = asRecord(state.childRun);
          const previousUsage = asRecord(previousChildRun.budgetUsage);
          const sameChildRun = previousUsage.runId === childRunId;
          const deltas = {
            modelCalls: nonNegativeDelta(
              snapshot.modelCalls,
              sameChildRun ? positiveInteger(previousUsage.modelCalls) : 0,
            ),
            tokens: nonNegativeDelta(
              snapshot.tokens,
              sameChildRun ? positiveInteger(previousUsage.tokens) : 0,
            ),
            toolCalls: nonNegativeDelta(
              snapshot.toolCalls,
              sameChildRun ? positiveInteger(previousUsage.toolCalls) : 0,
            ),
            steps: nonNegativeDelta(
              snapshot.steps,
              sameChildRun ? positiveInteger(previousUsage.steps) : 0,
            ),
            delegations: nonNegativeDelta(
              snapshot.delegations,
              sameChildRun ? positiveInteger(previousUsage.delegations) : 0,
            ),
          };
          run.budget.used.modelCalls += deltas.modelCalls;
          run.budget.used.tokens += deltas.tokens;
          run.budget.used.toolCalls += deltas.toolCalls;
          run.budget.used.steps += deltas.steps;
          run.budget.used.delegations += deltas.delegations;
          run.budget.used.estimatedCostUsd +=
            deltas.modelCalls * this.estimatedCostPerModelCallUsd;
          state.childRun = { ...previousChildRun, budgetUsage: snapshot };

          let exceededAttribution:
            | 'llm_miss'
            | 'tool_miss'
            | 'execution_miss'
            | 'planning_miss'
            | undefined;
          if (
            run.budget.used.modelCalls > run.budget.limits.maxModelCalls ||
            run.budget.used.tokens > run.budget.limits.maxTokens ||
            run.budget.used.estimatedCostUsd > run.budget.limits.maxCost
          ) {
            exceededAttribution = 'llm_miss';
          } else if (
            run.budget.used.toolCalls > run.budget.limits.maxToolCalls
          ) {
            exceededAttribution = 'tool_miss';
          } else if (run.budget.used.steps > run.budget.limits.maxSteps) {
            exceededAttribution = 'execution_miss';
          } else if (
            run.budget.used.delegations > run.budget.limits.maxDelegations
          ) {
            exceededAttribution = 'planning_miss';
          }
          if (
            Object.values(deltas).some((delta) => delta > 0) ||
            !sameChildRun
          ) {
            await this.store.save(run);
          }
          if (exceededAttribution) {
            const error = new V2BudgetExceededError(
              `V2 Run 子运行超过${budgetReasonCode(exceededAttribution)}预算`,
              exceededAttribution,
            );
            controller.abort(error);
            this.activeRuns.get(run.runId)?.controller.abort(error);
          }
        } catch (error) {
          if (error instanceof V2ChildUsageTrackingError) throw error;
          const detail = error instanceof Error ? error.message : String(error);
          throw new V2ChildUsageTrackingError(
            `V2 child usage tracking failed childRunId=${childRunId}: ${detail}`,
          );
        }
      },
      onEvent: async (eventType, taskId, payload) => {
        if (eventType === 'model.call.started') {
          if (
            run.budget.used.modelCalls >= run.budget.limits.maxModelCalls ||
            run.budget.used.estimatedCostUsd +
              this.estimatedCostPerModelCallUsd >
              run.budget.limits.maxCost
          ) {
            const error = new V2BudgetExceededError(
              'V2 Run 达到最大模型调用数或费用预算',
            );
            controller.abort(error);
            this.activeRuns.get(run.runId)?.controller.abort(error);
            throw error;
          }
          run.budget.used.modelCalls += 1;
          run.budget.used.estimatedCostUsd += this.estimatedCostPerModelCallUsd;
          startedModelCalls += 1;
          await this.store.save(run);
        }
        if (eventType === 'tool.called') {
          run.budget.used.toolCalls += 1;
          await this.store.save(run);
          if (run.budget.used.toolCalls > run.budget.limits.maxToolCalls) {
            const error = new V2BudgetExceededError(
              'V2 Run 达到最大工具调用数',
              'tool_miss',
            );
            controller.abort(error);
            this.activeRuns.get(run.runId)?.controller.abort(error);
          }
        }
        await this.emit(run, eventType, taskId, payload ?? {});
      },
    };
    try {
      const result = await this.llm.runWithUsage(meter, () =>
        this.llm.runWithRequestBudget(() => executor.execute(executorInput)),
      );
      await Promise.all(childUsageWrites);
      if (childUsageWriteError) {
        const detail =
          childUsageWriteError instanceof Error
            ? childUsageWriteError.message
            : 'unknown persistence error';
        throw new V2ChildUsageTrackingError(
          `V2 child model usage tracking failed childRunId=${String(asRecord(state.childRun).agentRunId)}: ${detail}`,
        );
      }
      return result;
    } catch (error) {
      await Promise.all(childUsageWrites);
      if (childUsageWriteError) {
        const detail =
          childUsageWriteError instanceof Error
            ? childUsageWriteError.message
            : 'unknown persistence error';
        const trackingError = new V2ChildUsageTrackingError(
          `V2 child model usage tracking failed childRunId=${String(asRecord(state.childRun).agentRunId)}: ${detail}`,
        );
        this.activeRuns.get(run.runId)?.controller.abort(trackingError);
        throw trackingError;
      }
      if (error instanceof V2ChildUsageTrackingError) {
        this.activeRuns.get(run.runId)?.controller.abort(error);
        throw error;
      }
      return {
        status: signal.aborted ? 'blocked' : 'failed',
        artifactType: `${state.task.executor}_result`,
        childRun: state.childRun,
        error: this.trimError(
          error instanceof Error ? error.message : String(error),
        ),
        attribution: signal.aborted ? 'policy_block' : 'execution_miss',
      };
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  private async evaluateAndFinishOrReplan(
    run: V2RunRecord,
    actor: V2ActorContext,
    signal: AbortSignal,
  ) {
    if (
      run.plan.classification.complexity !== 'simple' &&
      (run.budget.used.modelCalls >= run.budget.limits.maxModelCalls ||
        run.budget.used.tokens >= run.budget.limits.maxTokens ||
        run.budget.used.estimatedCostUsd >= run.budget.limits.maxCost)
    ) {
      run.status = 'failed';
      run.failureAttribution = 'llm_miss';
      run.error = 'V2 Run 达到最大模型调用数，无法完成最终评估';
      await this.store.save(run);
      await this.emit(run, 'run.failed', undefined, {
        reasonCode: 'model_call_budget_exceeded',
      });
      return;
    }
    const result = await this.llm.runWithUsage(
      (usage) => {
        run.budget.used.tokens +=
          usage.totalTokens ?? usage.inputTokens + usage.outputTokens;
        run.budget.used.modelCalls += 1;
        run.budget.used.estimatedCostUsd += this.estimatedCostPerModelCallUsd;
        void this.store.save(run).catch((error: unknown) => {
          this.logger.warn(
            `V2 Run evaluation budget checkpoint failed runId=${run.runId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      },
      () =>
        this.llm.runWithRequestBudget(() =>
          this.evaluator.evaluate(run, signal),
        ),
    );
    if (
      run.budget.used.tokens > run.budget.limits.maxTokens ||
      run.budget.used.modelCalls > run.budget.limits.maxModelCalls ||
      run.budget.used.estimatedCostUsd > run.budget.limits.maxCost
    ) {
      run.status = 'failed';
      run.failureAttribution = 'llm_miss';
      run.error = 'V2 Run 最终评估超过模型、Token 或费用预算';
      await this.store.save(run);
      await this.emit(run, 'run.failed', undefined, {
        reasonCode: 'model_budget_exceeded',
      });
      return;
    }
    await this.emit(run, 'evaluation.completed', undefined, {
      passed: result.passed,
      score: result.score ?? null,
      attribution: result.attribution,
      suggestedAction: result.suggestedAction,
      missingCriterionCount: result.missingCriteria.length,
      failedCheckCount: result.failedChecks.length,
    });
    if (result.passed) {
      run.status = 'completed';
      run.result = this.composeResult(run);
      run.failureAttribution = undefined;
      run.error = undefined;
      await this.store.save(run);
      await this.emit(run, 'run.completed', undefined, {
        artifactCount: Object.keys(run.artifacts).length,
      });
      this.logger.log(
        JSON.stringify({
          event: 'v2.run.completed',
          runId: run.runId,
          traceId: run.traceId,
          planVersion: run.plan.planVersion,
          planner: run.plan.orchestration.planner ?? 'deterministic',
          strategyChain: run.plan.orchestration.strategyChain,
          taskCount: Object.keys(run.taskStates).length,
          artifactCount: Object.keys(run.artifacts).length,
        }),
      );
      return;
    }

    const patch = this.replanner.createPatch(run, result);
    if (patch && patch.basePlanVersion === run.plan.planVersion) {
      const nextExecution =
        run.plan.orchestration.execution === 'direct'
          ? 'plan_execute'
          : run.plan.orchestration.execution;
      const nextTasks = [...run.plan.tasks, ...patch.addTasks];
      const nextPlan = {
        ...run.plan,
        planVersion: run.plan.planVersion + 1,
        tasks: nextTasks,
        orchestration: {
          ...run.plan.orchestration,
          execution: nextExecution,
          scheduler: 'dag' as const,
          planner: run.plan.orchestration.planner ?? 'deterministic',
          strategyChain: deriveV2StrategyChain({
            coordinator: run.plan.orchestration.coordinator,
            execution: nextExecution,
            tasks: nextTasks,
          }),
        },
        completionCriteria: [
          ...run.plan.completionCriteria,
          ...patch.addTasks.map((task) => `task:${task.taskId}:completed`),
        ],
      };
      run.plan = this.validator.validate(nextPlan, actor.tenantId);
      for (const task of patch.addTasks) {
        run.taskStates[task.taskId] = {
          task,
          attempts: 0,
          updatedAt: new Date().toISOString(),
        };
      }
      run.budget.used.replans += 1;
      run.status = 'running';
      await this.store.save(run);
      await this.emit(run, 'plan.revised', undefined, {
        planVersion: run.plan.planVersion,
        reasonCode: result.attribution,
        addedTaskCount: patch.addTasks.length,
      });
      this.logger.log(
        JSON.stringify({
          event: 'v2.plan.revised',
          runId: run.runId,
          traceId: run.traceId,
          planVersion: run.plan.planVersion,
          planner: run.plan.orchestration.planner ?? 'deterministic',
          strategyChain: run.plan.orchestration.strategyChain,
          reasonCode: result.attribution,
          addedTaskCount: patch.addTasks.length,
          addedTaskIds: patch.addTasks.map((task) => task.taskId),
        }),
      );
      return;
    }

    run.status =
      result.suggestedAction === 'request_human' ? 'blocked' : 'failed';
    run.failureAttribution = result.attribution;
    run.error =
      result.missingCriteria.join('；') ||
      result.failedChecks.join('；') ||
      'Evaluator 未通过';
    await this.store.save(run);
    await this.emit(
      run,
      run.status === 'blocked' ? 'run.paused' : 'run.failed',
      undefined,
      {
        reasonCode: result.attribution,
        suggestedAction: result.suggestedAction,
      },
    );
  }

  private createArtifact(
    task: PlannedTask,
    result: V2ExecutorResult,
  ): V2Artifact {
    const content =
      result.content &&
      typeof result.content === 'object' &&
      !Array.isArray(result.content)
        ? (result.content as Record<string, unknown>)
        : { summary: result.content };
    const required = Array.isArray(task.outputSchema.required)
      ? task.outputSchema.required.filter(
          (field): field is string => typeof field === 'string',
        )
      : [];
    for (const field of required) {
      if (!(field in content))
        throw new Error(`输出合同缺少字段 ${field}（task=${task.taskId}）`);
    }
    return {
      artifactId: randomUUID(),
      taskId: task.taskId,
      artifactType: result.artifactType,
      schemaVersion: '2.0',
      content,
      sourceRefs: result.sourceRefs ?? [],
      createdAt: new Date().toISOString(),
      producer: task.executor,
      validationStatus: 'passed',
      revision: 1,
    };
  }

  private composeResult(run: V2RunRecord) {
    const lastTask = [...run.plan.tasks]
      .reverse()
      .find((task) => run.taskStates[task.taskId]?.artifactId);
    const lastArtifact = lastTask
      ? run.artifacts[run.taskStates[lastTask.taskId].artifactId!]
      : undefined;
    const content =
      lastArtifact?.content && typeof lastArtifact.content === 'object'
        ? (lastArtifact.content as Record<string, unknown>)
        : {};
    return {
      summary:
        typeof content.summary === 'string' ? content.summary : 'V2 Run 已完成',
      artifacts: Object.values(run.artifacts).map((artifact) => ({
        artifactId: artifact.artifactId,
        taskId: artifact.taskId,
        artifactType: artifact.artifactType,
        sourceRefs: artifact.sourceRefs,
      })),
      evaluation: { status: 'passed' },
    };
  }

  private findReadyTasks(run: V2RunRecord): V2RunTaskState[] {
    for (const state of Object.values(run.taskStates)) {
      if (state.task.status !== 'pending' && state.task.status !== 'ready')
        continue;
      const dependencies = state.task.dependsOn.map(
        (id) => run.taskStates[id]?.task.status,
      );
      if (dependencies.every((status) => status === 'completed'))
        state.task.status = 'ready';
    }
    return Object.values(run.taskStates).filter(
      (state) => state.task.status === 'ready',
    );
  }

  private blockTasksWithFailedDependencies(run: V2RunRecord) {
    for (const state of Object.values(run.taskStates)) {
      if (!['pending', 'ready'].includes(state.task.status)) continue;
      if (
        state.task.dependsOn.some((id) =>
          ['failed', 'blocked', 'cancelled'].includes(
            run.taskStates[id]?.task.status ?? '',
          ),
        )
      ) {
        state.task.status = 'blocked';
        state.error = '依赖任务未完成';
      }
    }
  }

  private markUnfinishedTasks(run: V2RunRecord, reason: string): void {
    const updatedAt = new Date().toISOString();
    for (const state of Object.values(run.taskStates)) {
      if (
        !['pending', 'ready', 'running', 'waiting_approval'].includes(
          state.task.status,
        )
      )
        continue;
      state.task.status =
        state.task.status === 'running' ? 'failed' : 'blocked';
      state.error = reason;
      state.updatedAt = updatedAt;
    }
  }

  private reconcileInterruptedTasks(run: V2RunRecord) {
    for (const state of Object.values(run.taskStates)) {
      if (state.task.status !== 'running') continue;
      const sideEffectingLoop =
        state.task.executor === 'loop' &&
        Array.isArray(state.task.input.allowedTools) &&
        state.task.input.allowedTools.length > 0;
      if (sideEffectingLoop) {
        state.task.status = 'blocked';
        state.error = '运行中断时工具副作用结果未知，需人工对账后新建任务';
      } else {
        state.task.status = 'pending';
      }
    }
  }

  private canRetry(
    run: V2RunRecord,
    state: V2RunTaskState,
    error?: string,
  ): boolean {
    if (state.attempts > state.task.retryPolicy.maxRetries) return false;
    if (run.budget.used.retries >= run.budget.limits.maxRetries) return false;
    if (!error) return false;
    const retryable = state.task.retryPolicy.retryableErrors;
    return (
      retryable.some((pattern) => error.includes(pattern)) ||
      /timeout|temporar|ECONNRESET|\b429\b|\b503\b/i.test(error)
    );
  }

  private async cancelChildExecutors(
    run: V2RunRecord,
    actor: V2ActorContext,
    reason: string,
  ) {
    const controller = new AbortController();
    for (const state of Object.values(run.taskStates)) {
      if (
        !state.childRun ||
        !['running', 'waiting_approval'].includes(state.task.status)
      )
        continue;
      try {
        const executor = this.executors.get(state.task.executor);
        await executor.cancel?.(
          {
            run,
            task: state.task,
            actor,
            inputs: [],
            signal: controller.signal,
            onCheckpoint: async (childRun) => {
              state.childRun = childRun;
              state.updatedAt = new Date().toISOString();
              await this.store.save(run);
            },
            onChildUsage: () => Promise.resolve(),
            onEvent: async (eventType, taskId, payload) => {
              await this.emit(run, eventType, taskId, payload ?? {});
            },
          },
          reason,
        );
      } catch (error) {
        this.logger.warn(
          `Failed to cancel V2 child executor task=${state.task.taskId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async emit(
    run: V2RunRecord,
    eventType: string,
    taskId?: string,
    payload: Record<string, unknown> = {},
  ) {
    return this.events.emit({
      tenantId: run.tenantId,
      threadId: run.threadId,
      runId: run.runId,
      taskId,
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

  private isTerminal(status: V2RunRecord['status']): boolean {
    return ['completed', 'failed', 'cancelled'].includes(status);
  }

  private trimError(error: string): string {
    return error.slice(0, 1_000);
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function positiveInteger(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : 0;
}

function nonNegativeDelta(current: number, previous: number): number {
  return Math.max(0, current - previous);
}

function preserveChildUsage(
  previous: Record<string, unknown> | undefined,
  next: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!next) return previous;
  const previousRecord = asRecord(previous);
  const previousUsage = asRecord(previousRecord.budgetUsage);
  if (
    typeof previousUsage.runId === 'string' &&
    (typeof next.runId !== 'string' || next.runId === previousUsage.runId)
  ) {
    return { ...next, budgetUsage: previousRecord.budgetUsage };
  }
  return next;
}

function budgetReasonCode(
  attribution: 'llm_miss' | 'tool_miss' | 'execution_miss' | 'planning_miss',
): string {
  switch (attribution) {
    case 'tool_miss':
      return 'tool_budget_exceeded';
    case 'execution_miss':
      return 'step_budget_exceeded';
    case 'planning_miss':
      return 'delegation_budget_exceeded';
    case 'llm_miss':
      return 'model_budget_exceeded';
  }
}

function classifyV2Failure(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  if (/(\b429\b|rate[\s_-]?limit|quota exceeded|请求频率)/i.test(message))
    return 'provider_rate_limited';
  if (
    /(\b401\b|\b403\b|unauthorized|invalid api key|authentication)/i.test(
      message,
    )
  )
    return 'provider_auth_failed';
  if (
    /(\b408\b|\b504\b|timeout|timed out|ETIMEDOUT|ECONNABORTED)/i.test(message)
  )
    return 'provider_timeout';
  if (
    /(\b5\d\d\b|ECONNRESET|ECONNREFUSED|ENOTFOUND|service unavailable|upstream)/i.test(
      message,
    )
  )
    return 'provider_unavailable';
  return 'executor_error';
}
