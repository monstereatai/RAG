import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import type { ChangeSpec } from './runtime';
import { DeliveryCiService } from './ci.service';
import {
  type CiAssessment,
  type CiTriggerRequest,
  type DeliveryCiReport,
  type DeliveryCiState,
  assessCiReports,
  ciBatchId,
} from './ci';
import { DeliveryStateStore } from './delivery-store';
import { appendEvent, asError } from './delivery.helpers';
import type {
  DeliveryCandidate,
  DeliveryRecord,
  DeliveryView,
  PersistedDeliveryStatus,
} from './delivery.types';
import { triageFailure, type FailureTriage } from './failure-attribution';
import { shouldTriggerSupervisor, startSupervisor } from './supervisor';

export interface CiCallbackAck {
  ok: true;
  duplicate: boolean;
  status: DeliveryView['status'];
}

function ciStatusFromAssessment(
  assessment: CiAssessment,
): DeliveryCiState['status'] {
  if (assessment.status === 'passed') return 'passed';
  if (assessment.status === 'failed') return 'failed';
  if (assessment.status === 'infra_error') return 'infra_error';
  return 'incomplete';
}

function transitionForCi(
  assessment: CiAssessment,
  remaining: boolean,
): {
  status: PersistedDeliveryStatus;
  error: string;
  rework: DeliveryRecord['rework'];
} {
  if (assessment.status === 'passed') {
    return { status: 'awaiting_review', error: '', rework: null };
  }
  if (assessment.status === 'failed' && remaining) {
    return {
      status: 'rework_required',
      error: assessment.message,
      rework: null,
    };
  }
  return {
    status: 'blocked',
    error: assessment.message,
    rework: null,
  };
}

function failureTriageFor(
  current: DeliveryRecord,
  state: DeliveryCiState,
  reports: DeliveryCiReport[],
): FailureTriage | null {
  const candidate = current.candidate;
  if (!candidate) return null;
  try {
    const tasks = (current.plan?.tasks ?? [])
      .filter((task) =>
        ['frontend', 'backend', 'qa', 'design', 'ui', 'product'].includes(
          task.role,
        ),
      )
      .map((task) => ({
        taskId: task.taskId,
        role: task.role as never,
        writePaths: [...task.writePaths],
        acceptanceIds: [...task.acceptanceIds],
        checks: task.toolPermissions.includes('run_local_checks')
          ? [...state.requiredChecks]
          : [],
      }));
    return triageFailure({
      runId: candidate.runId || current.threadId,
      candidateDigest: candidate.digest,
      checkBatchId: state.batchId,
      specDigest: candidate.specDigest,
      ...(candidate.commit ? { commit: candidate.commit } : {}),
      environment: candidate.environment,
      reports: reports.map((report) => ({
        name: report.name,
        status: report.status,
        evidenceId: report.evidenceId,
        ...(report.output ? { output: report.output.slice(0, 20_000) } : {}),
        ...(report.logUrl ? { logUrl: report.logUrl } : {}),
        ...(report.acceptanceIds?.length
          ? { acceptanceIds: report.acceptanceIds }
          : {}),
      })),
      requiredChecks: [...state.requiredChecks],
      ...(tasks.length ? { tasks } : {}),
    });
  } catch {
    return null;
  }
}

function withFailureRepair(
  current: DeliveryRecord,
  state: DeliveryCiState,
  reports: DeliveryCiReport[],
  now: string,
): {
  failureTriages?: FailureTriage[];
  repairBatches?: DeliveryRecord['repairBatches'];
  supervisor?: DeliveryRecord['supervisor'];
} {
  const triage = failureTriageFor(current, state, reports);
  if (!triage) return {};
  const failureTriages = [
    ...(current.failureTriages ?? []).filter(
      (item) => item.order.orderId !== triage.order.orderId,
    ),
    triage,
  ].slice(-20);
  const repair = {
    repairId: triage.order.orderId,
    kind: 'ci' as const,
    reason: triage.order.summary,
    acceptanceIds: [...triage.order.affectedAcceptanceIds],
    candidateDigest: state.candidateDigest,
    attempt: current.attempt.current,
    status: 'queued' as const,
    createdAt: now,
  };
  const repairBatches = [
    ...(current.repairBatches ?? []).filter(
      (item) => item.repairId !== repair.repairId,
    ),
    repair,
  ].slice(-50);
  let supervisor = current.supervisor ?? null;
  try {
    const attribution = triage.attribution;
    const signal = {
      attribution: {
        category: attribution.category,
        evidenceConflict: attribution.evidenceConflict,
        conflicts: attribution.conflicts,
        affectedTasks: attribution.affectedTasks,
        digest: attribution.digest,
      },
    };
    const trigger = shouldTriggerSupervisor(signal);
    if (trigger.required) {
      const started = startSupervisor({
        runId: current.candidate?.runId || current.threadId,
        signal,
        policy: {
          maxRounds: 2,
          budget: {
            maxCalls: 4,
            maxTokens: 4000,
            maxDurationMs: 120000,
            maxCostUsd: 0.2,
          },
          executionMode: 'single_executor',
        },
      });
      if (started.started) {
        supervisor = {
          trigger: started.trigger,
          session: started.session,
          investigation: started.investigation,
          updatedAt: now,
        };
      }
    }
  } catch {
    // Supervisor 触发判断失败不阻塞失败归因/人工处理；保持现有状态。
  }
  return {
    failureTriages,
    repairBatches,
    ...(supervisor ? { supervisor } : {}),
  };
}

export class DeliveryCiCoordinator {
  constructor(
    private readonly store: DeliveryStateStore,
    private readonly ci: DeliveryCiService | undefined,
    private readonly logger: Logger,
  ) {}

  createState(
    candidate: DeliveryCandidate,
    spec: ChangeSpec,
    retry = 0,
  ): DeliveryCiState {
    return {
      provider: this.ci?.name ?? 'unconfigured',
      batchId: ciBatchId(candidate.digest, candidate.attempt, retry),
      candidateDigest: candidate.digest,
      ...(candidate.commit ? { commit: candidate.commit } : {}),
      environment: candidate.environment,
      requiredChecks: [...spec.requiredChecks],
      status: 'pending',
      reports: [],
      seenEventIds: [],
      attempts: 1,
      startedAt: new Date().toISOString(),
    };
  }

  /** 触发独立 CI；同步 Provider 可立即收口，异步 Provider 等签名回调。 */
  async trigger(
    threadId: string,
    spec: ChangeSpec,
    candidate: DeliveryCandidate,
    state: DeliveryCiState,
    remaining: boolean,
  ): Promise<void> {
    if (!this.ci?.isConfigured()) {
      await this.markUnavailable(threadId, state, remaining);
      return;
    }
    const request: CiTriggerRequest = {
      threadId,
      specDigest: spec.digest,
      candidateDigest: candidate.digest,
      ...(candidate.commit ? { commit: candidate.commit } : {}),
      ...(candidate.branch ? { branch: candidate.branch } : {}),
      ...(candidate.baseCommit ? { baseCommit: candidate.baseCommit } : {}),
      environment: candidate.environment,
      batchId: state.batchId,
      requiredChecks: [...state.requiredChecks],
    };
    try {
      const result = await this.ci.trigger(request);
      if (result.reports && result.reports.length) {
        await this.applyReports(
          threadId,
          state,
          result.reports,
          remaining,
          result.externalRunId,
          result.externalUrl,
        );
        return;
      }
      if (result.status === 'infra_error') {
        await this.markInfraError(
          threadId,
          state,
          result.message ?? '独立 CI 触发失败。',
          remaining,
          result.externalRunId,
          result.externalUrl,
        );
        return;
      }
      await this.store.mutate(threadId, (current) => {
        if (!current) throw new ConflictException('交付状态不存在。');
        if (
          current.status !== 'ci_pending' ||
          current.ci?.batchId !== state.batchId
        ) {
          return current;
        }
        return {
          ...current,
          ci: {
            ...current.ci,
            status: 'running',
            attempts: current.ci.attempts + 1,
            ...(result.externalRunId
              ? { externalRunId: result.externalRunId }
              : {}),
            ...(result.externalUrl ? { externalUrl: result.externalUrl } : {}),
            ...(result.message ? { message: result.message } : {}),
          },
          events: appendEvent(current.events, 'ci.triggered', {
            batchId: state.batchId,
            candidateDigest: state.candidateDigest,
            externalRunId: result.externalRunId ?? null,
            externalUrl: result.externalUrl ?? null,
          }),
        };
      });
    } catch (error) {
      this.logger.warn(
        `delivery ${threadId} CI trigger failed: ${asError(error).message}`,
      );
      await this.markInfraError(
        threadId,
        state,
        `独立 CI 触发失败：${asError(error).message}`,
        remaining,
      );
    }
  }

  private async markUnavailable(
    threadId: string,
    state: DeliveryCiState,
    _remaining: boolean,
  ): Promise<void> {
    void _remaining;
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'ci_pending' ||
        current.ci?.batchId !== state.batchId
      ) {
        return current;
      }
      return {
        ...current,
        status: 'blocked',
        error: '独立 CI（Jenkins）未配置，不能进入人工审核。',
        ci: {
          ...current.ci,
          status: 'not_configured',
          message: '独立 CI（Jenkins）未配置。',
          completedAt: new Date().toISOString(),
        },
        events: appendEvent(current.events, 'ci.unavailable', {
          batchId: state.batchId,
          candidateDigest: state.candidateDigest,
        }),
      };
    });
  }

  private async markInfraError(
    threadId: string,
    state: DeliveryCiState,
    message: string,
    _remaining: boolean,
    externalRunId?: string,
    externalUrl?: string,
  ): Promise<void> {
    void _remaining;
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'ci_pending' ||
        current.ci?.batchId !== state.batchId
      ) {
        return current;
      }
      return {
        ...current,
        status: 'blocked',
        error: message.slice(0, 2_000),
        ci: {
          ...current.ci,
          status: 'infra_error',
          failureKind: 'environment',
          message: message.slice(0, 2_000),
          completedAt: new Date().toISOString(),
          ...(externalRunId ? { externalRunId } : {}),
          ...(externalUrl ? { externalUrl } : {}),
        },
        events: appendEvent(current.events, 'ci.infra_error', {
          batchId: state.batchId,
          candidateDigest: state.candidateDigest,
          message: message.slice(0, 500),
        }),
      };
    });
  }

  private async applyReports(
    threadId: string,
    state: DeliveryCiState,
    reports: DeliveryCiReport[],
    remaining: boolean,
    externalRunId?: string,
    externalUrl?: string,
  ): Promise<void> {
    const assessment = assessCiReports(state.requiredChecks, reports);
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'ci_pending' ||
        current.ci?.batchId !== state.batchId ||
        current.candidate?.digest !== state.candidateDigest
      ) {
        return current;
      }
      const transition = transitionForCi(assessment, remaining);
      const nextCi: DeliveryCiState = {
        ...current.ci,
        reports,
        status: ciStatusFromAssessment(assessment),
        failureKind: assessment.failureKind,
        message: assessment.message,
        completedAt: new Date().toISOString(),
        ...(externalRunId ? { externalRunId } : {}),
        ...(externalUrl ? { externalUrl } : {}),
      };
      const now = new Date().toISOString();
      return {
        ...current,
        status: transition.status,
        ci: nextCi,
        ...(assessment.status === 'passed'
          ? {
              repairBatches: (current.repairBatches ?? []).map((batch) =>
                batch.kind === 'ci' && batch.status === 'queued'
                  ? { ...batch, status: 'completed' as const }
                  : batch,
              ),
            }
          : withFailureRepair(current, state, reports, now)),
        rework:
          transition.status === 'rework_required'
            ? {
                round: current.attempt.current,
                maxRounds: current.attempt.max,
                reason: assessment.message,
              }
            : null,
        error: transition.error,
        review: null,
        events: appendEvent(
          current.events,
          assessment.status === 'passed' ? 'ci.passed' : 'ci.failed',
          {
            batchId: state.batchId,
            candidateDigest: state.candidateDigest,
            status: assessment.status,
            failureKind: assessment.failureKind,
            requiredChecks: state.requiredChecks,
            reports: reports.map((report) => ({
              name: report.name,
              status: report.status,
              evidenceId: report.evidenceId,
            })),
          },
        ),
      };
    });
  }

  /**
   * 验证签名后收口异步 CI 回调。重复 eventId 幂等；旧候选、旧批次、旧环境、
   * 取消/已终态及伪造签名一律拒绝；只有完整 passed 报告可放行人工审核。
   */
  async handleCallback(
    threadId: string,
    signature: string | undefined,
    rawPayload: unknown,
  ): Promise<CiCallbackAck> {
    if (!this.ci) {
      throw new ForbiddenException('CI callback provider is not configured.');
    }
    if (!this.ci.verifyCallback(signature, rawPayload)) {
      throw new ForbiddenException('CI callback signature is invalid.');
    }
    const payload = this.ci.parseCallback(rawPayload);
    if (payload.threadId !== threadId) {
      throw new BadRequestException('CI callback threadId mismatch.');
    }
    let response: CiCallbackAck | undefined;
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (current.ci?.seenEventIds.includes(payload.eventId)) {
        response = {
          ok: true,
          duplicate: true,
          status: current.status,
        };
        return current;
      }
      if (
        !current.candidate ||
        current.candidate.digest !== payload.candidateDigest ||
        current.ci?.batchId !== payload.batchId ||
        current.ci.environment !== payload.environment ||
        (current.ci.commit && payload.commit !== current.ci.commit) ||
        current.candidate.environment !== payload.environment
      ) {
        throw new ConflictException(
          'CI callback does not match the current candidate or check batch.',
        );
      }
      if (current.status !== 'ci_pending') {
        throw new ConflictException(
          'CI callback is stale for the current delivery status.',
        );
      }
      if (
        payload.reports.some(
          (report) => !current.ci!.requiredChecks.includes(report.name),
        )
      ) {
        throw new BadRequestException(
          'CI callback contains a report that is not a required check.',
        );
      }
      const assessment = assessCiReports(
        current.ci.requiredChecks,
        payload.reports,
      );
      const remaining = current.attempt.current < current.attempt.max;
      const transition = transitionForCi(assessment, remaining);
      const nextCi: DeliveryCiState = {
        ...current.ci,
        reports: payload.reports,
        seenEventIds: [...current.ci.seenEventIds, payload.eventId].slice(-100),
        status: ciStatusFromAssessment(assessment),
        failureKind: assessment.failureKind,
        message: assessment.message,
        completedAt: new Date().toISOString(),
      };
      const callbackNow = new Date().toISOString();
      const next: DeliveryRecord = {
        ...current,
        status: transition.status,
        ci: nextCi,
        ...(assessment.status === 'passed'
          ? {
              repairBatches: (current.repairBatches ?? []).map((batch) =>
                batch.kind === 'ci' && batch.status === 'queued'
                  ? { ...batch, status: 'completed' as const }
                  : batch,
              ),
            }
          : withFailureRepair(current, nextCi, payload.reports, callbackNow)),
        rework:
          transition.status === 'rework_required'
            ? {
                round: current.attempt.current,
                maxRounds: current.attempt.max,
                reason: assessment.message,
              }
            : null,
        error: transition.error,
        review: null,
        events: appendEvent(
          appendEvent(current.events, 'ci.callback', {
            eventId: payload.eventId,
            batchId: payload.batchId,
            candidateDigest: payload.candidateDigest,
          }),
          assessment.status === 'passed' ? 'ci.passed' : 'ci.failed',
          {
            eventId: payload.eventId,
            batchId: payload.batchId,
            candidateDigest: payload.candidateDigest,
            status: assessment.status,
            failureKind: assessment.failureKind,
            reports: payload.reports.map((report) => ({
              name: report.name,
              status: report.status,
              evidenceId: report.evidenceId,
            })),
          },
        ),
      };
      response = {
        ok: true,
        duplicate: false,
        status: next.status,
      };
      return next;
    });
    return response ?? { ok: true, duplicate: false, status: 'ci_pending' };
  }
}
