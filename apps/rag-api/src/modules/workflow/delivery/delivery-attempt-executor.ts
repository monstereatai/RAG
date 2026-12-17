import { ServiceUnavailableException } from '@nestjs/common';
import type { LlmProvider } from '../../../providers/llm/llm.provider';
import type { CodingTask } from './coding-harness';
import type { DeliveryCiCoordinator } from './ci-coordinator';
import type { DeliveryStateStore } from './delivery-store';
import type { WorkspaceCodingHarness } from './workspace-coding-harness';
import { assertValidCodingResult, assessCandidate } from './workflow';
import type {
  DeliveryRecord,
  DeliveryRuntimeUsage,
  PersistedDeliveryStatus,
} from './delivery.types';
import {
  appendEvent,
  asError,
  buildCandidate,
  buildCheckReports,
  failureReason,
  isAbort,
} from './delivery.helpers';
import { isLocalDeliveryCheck } from './runtime';

/**
 * 单次编码 attempt 的收口：校验候选 diff、记录本地检查结果、登记候选，
 * 并在本地门禁通过后创建独立 CI 门禁。真实的 CI 触发由 DeliveryCiCoordinator 完成。
 */
export class DeliveryAttemptExecutor {
  constructor(
    private readonly store: DeliveryStateStore,
    private readonly harness: WorkspaceCodingHarness | undefined,
    private readonly ciFlow: DeliveryCiCoordinator,
    private readonly llm?: LlmProvider,
    private readonly costEstimator?: {
      estimateCostUsd(inputTokens: number, outputTokens: number): number;
    },
    private readonly validateAttempt?: (
      record: DeliveryRecord,
      task: CodingTask,
    ) => Promise<void>,
  ) {}

  async execute(
    initialRecord: DeliveryRecord,
    task: CodingTask,
    controller: AbortController,
    expectedLeaseId?: string,
  ) {
    const attemptId = initialRecord.coding?.attemptId;
    if (!attemptId) return;
    try {
      if (this.validateAttempt) {
        await this.validateAttempt(initialRecord, task);
      }
      if (!this.harness) {
        throw new ServiceUnavailableException('数字工程师编码执行器未配置。');
      }
      const executeStartedAt = Date.now();
      let inputTokens = 0;
      let outputTokens = 0;
      let llmCalls = 0;
      const runHarness = () => this.harness!.execute(task, controller.signal);
      const result = this.llm
        ? await this.llm.runWithUsage((usage) => {
            inputTokens += usage.inputTokens ?? 0;
            outputTokens += usage.outputTokens ?? 0;
            llmCalls += 1;
          }, runHarness)
        : await runHarness();
      const runtimeUsage: DeliveryRuntimeUsage = {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        llmCalls,
        durationMs: Date.now() - executeStartedAt,
        costUsd: this.costEstimator
          ? this.costEstimator.estimateCostUsd(inputTokens, outputTokens)
          : null,
        tokensCaptured: Boolean(this.llm),
        ...(process.env.DEEPSEEK_MODEL || process.env.LLM_PROVIDER
          ? { model: process.env.DEEPSEEK_MODEL || process.env.LLM_PROVIDER }
          : {}),
        agent: 'production-workspace-agent',
        tools: ['workspace_agent_command'],
        capturedAt: new Date().toISOString(),
      };
      assertValidCodingResult(task, result);
      const candidate = buildCandidate(task, result);
      const localChecks = task.spec.requiredChecks.filter(isLocalDeliveryCheck);
      const reports = localChecks.length
        ? buildCheckReports(task, candidate, result.checks ?? [], localChecks)
        : [];
      const decision = localChecks.length
        ? assessCandidate(task.spec, candidate, reports, localChecks)
        : 'awaiting_review';
      const remaining = task.attempt < initialRecord.attempt.max;
      const localPassed = decision === 'awaiting_review';
      const ciState = localPassed
        ? this.ciFlow.createState(candidate, task.spec)
        : null;
      const nextStatus: PersistedDeliveryStatus = localPassed
        ? 'ci_pending'
        : remaining
          ? 'rework_required'
          : 'blocked';
      const reason = failureReason(decision);
      await this.store.mutate(task.threadId, (current) => {
        if (!current) return initialRecord;
        if (
          current.status !== 'coding' ||
          current.coding?.attemptId !== attemptId ||
          (expectedLeaseId && current.coding?.leaseId !== expectedLeaseId) ||
          controller.signal.aborted
        ) {
          return current;
        }
        return {
          ...current,
          status: nextStatus,
          candidate,
          candidates: [
            ...current.candidates.filter(
              (item) => item.candidateId !== candidate.candidateId,
            ),
            candidate,
          ],
          checks: reports,
          ci: ciState,
          runtimeUsage,
          checkDecision: decision,
          checkBatchId: candidate.checkBatchId,
          environment: candidate.environment,
          coding: {
            ...current.coding,
            status: 'completed',
            completedAt: new Date().toISOString(),
          },
          rework:
            nextStatus === 'rework_required'
              ? {
                  round: task.attempt,
                  maxRounds: current.attempt.max,
                  reason,
                }
              : null,
          error: localPassed ? '' : reason,
          events: appendEvent(
            appendEvent(
              current.events,
              'candidate.registered',
              {
                candidateId: candidate.candidateId,
                candidateDigest: candidate.digest,
                specDigest: candidate.specDigest,
                revision: candidate.revision,
                ...(candidate.commit ? { commit: candidate.commit } : {}),
                changedPaths: candidate.changedPaths,
                attempt: task.attempt,
              },
              task.ownerUserId,
            ),
            'checks.completed',
            {
              candidateDigest: candidate.digest,
              checkBatchId: candidate.checkBatchId,
              environment: candidate.environment,
              decision,
              reports: reports.map((report) => ({
                name: report.name,
                status: report.status,
                evidenceId: report.evidenceId,
              })),
            },
            task.ownerUserId,
          ),
        };
      });
      if (localPassed && ciState) {
        await this.ciFlow.trigger(
          task.threadId,
          task.spec,
          candidate,
          ciState,
          remaining,
        );
      }
    } catch (error) {
      const failure = asError(error);
      if (isAbort(failure) || controller.signal.aborted) {
        // cancel() 已经写入 cancelled 与证据；后台失败不得覆盖终态。
        await this.store.mutate(task.threadId, (current) => {
          if (!current) return initialRecord;
          if (
            current.coding?.attemptId === attemptId &&
            (!expectedLeaseId || current.coding?.leaseId === expectedLeaseId) &&
            current.status === 'coding'
          ) {
            return {
              ...current,
              status: 'cancelled',
              coding: {
                ...current.coding,
                status: 'cancelled',
                completedAt: new Date().toISOString(),
              },
              error: current.error || '已取消。',
              events: appendEvent(current.events, 'coding.cancelled', {
                attempt: task.attempt,
              }),
            };
          }
          return current;
        });
        return;
      }
      await this.store.mutate(task.threadId, (current) => {
        if (!current) return initialRecord;
        if (
          current.coding?.attemptId !== attemptId ||
          (expectedLeaseId && current.coding?.leaseId !== expectedLeaseId) ||
          current.status !== 'coding'
        ) {
          return current;
        }
        const remaining = task.attempt < current.attempt.max;
        const nextStatus: PersistedDeliveryStatus = remaining
          ? 'rework_required'
          : 'blocked';
        return {
          ...current,
          status: nextStatus,
          coding: {
            ...current.coding,
            status: 'failed',
            completedAt: new Date().toISOString(),
            error: failure.message.slice(0, 2_000),
          },
          rework: remaining
            ? {
                round: task.attempt,
                maxRounds: current.attempt.max,
                reason: failure.message.slice(0, 2_000),
              }
            : null,
          error: failure.message.slice(0, 2_000),
          events: appendEvent(
            current.events,
            'coding.failed',
            {
              attempt: task.attempt,
              error: failure.message.slice(0, 2_000),
            },
            task.ownerUserId,
          ),
        };
      });
    }
  }
}
