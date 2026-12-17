import { createHash } from 'node:crypto';
import type { DeliveryEvent, DeliveryRecord } from './delivery.types';
import {
  ObservabilityLedger,
  type EvidenceRef,
  type ObservationDraft,
  type ObservationKind,
  type ObservabilityAccess,
  type ObservabilityTraceSnapshot,
  type ReplayReport,
  type RunStats,
  type TraceTimeline,
} from './observability';
import { requiresCodingWorker } from './planner';

function statusToken(type: string, sequence: number): string {
  const base = type
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${base || 'event'}_${sequence}`.slice(0, 48);
}

function evidenceDigest(value: string | undefined, seed: string): string {
  if (value && /^[a-f0-9]{64}$/i.test(value)) return value.toLowerCase();
  return createHash('sha256')
    .update(`${seed}\n${value ?? ''}`)
    .digest('hex');
}

function observationKind(
  type: string,
  record: DeliveryRecord,
): ObservationKind {
  if (type === 'spec.proposed' && record.plan) return 'plan.decided';
  if (type === 'candidate.registered') return 'task.created';
  return 'status.changed';
}

function eventDraft(
  record: DeliveryRecord,
  event: DeliveryEvent,
  previousStatus: string | null,
): ObservationDraft {
  const kind = observationKind(event.type, record);
  const payload = event.payload ?? {};
  const candidateId =
    typeof payload.candidateId === 'string'
      ? payload.candidateId
      : record.candidate?.candidateId;
  const candidateDigest =
    typeof payload.candidateDigest === 'string'
      ? payload.candidateDigest
      : record.candidate?.digest;
  const batchId =
    typeof payload.batchId === 'string'
      ? payload.batchId
      : typeof payload.checkBatchId === 'string'
        ? payload.checkBatchId
        : record.ci?.batchId;
  const taskId =
    typeof payload.taskId === 'string'
      ? payload.taskId
      : (record.candidate?.taskId ?? record.coding?.taskId);
  return {
    kind,
    occurredAt: event.createdAt,
    sourceEventId: `delivery:${event.sequence}:${event.type}`,
    ...(taskId ? { taskId } : {}),
    ...(kind === 'run.failed'
      ? {
          failureKind:
            payload.status === 'infra_error' || event.type === 'ci.infra_error'
              ? ('environment' as const)
              : ('code' as const),
          ...(typeof payload.error === 'string'
            ? { error: payload.error.slice(0, 2000) }
            : typeof payload.status === 'string'
              ? { error: `CI status=${payload.status}` }
              : {}),
        }
      : {}),
    ...(kind === 'status.changed'
      ? {
          statusChange: {
            resource: 'run' as const,
            from: previousStatus,
            to: statusToken(event.type, event.sequence),
            reason: event.type,
          },
        }
      : {}),
    ...(candidateId ? { candidateId } : {}),
    ...(candidateDigest ? { candidateDigest } : {}),
    ...(batchId ? { batchId } : {}),
    ...(record.plan && event.type === 'spec.proposed'
      ? {
          planning: {
            strategy:
              record.plan.rationale.strategy === 'split'
                ? ('multi_worker' as const)
                : record.plan.rationale.strategy === 'readonly'
                  ? ('read_only' as const)
                  : ('single_worker' as const),
            selectedCapabilities: [
              ...new Set(record.plan.tasks.map((task) => task.role)),
            ],
            splitRationale: record.plan.rationale.summary,
            workerCount: record.plan.tasks.filter(requiresCodingWorker).length,
            tasks: record.plan.tasks.map((task) => ({
              taskId: task.taskId,
              role: task.role,
              dependsOn: [...task.dependsOn],
              readOnly: task.readOnly,
            })),
            plannerVersion: 'template-v1',
            revision: record.plan.version,
          },
        }
      : {}),
    ...(payload && Object.keys(payload).length ? { payload } : {}),
  };
}

export interface DeliveryObservabilityView {
  snapshot: ObservabilityTraceSnapshot;
  timeline: TraceTimeline;
  statistics: RunStats;
  replay: ReplayReport;
  planDigest: string | null;
  workerOrderDigest: string | null;
  evidenceSummary: {
    candidateDigest: string | null;
    commit?: string;
    ciBatchId?: string;
    deploymentId?: string;
    reviewId?: string;
    archivedAt?: string;
  };
}

/**
 * 把已持久化的 delivery 事件、计划、Worker 任务单与审批/CI/部署/验收证据投影成
 * 可校验的只读 trace。不会触发任何写操作或外部调用。
 */
export function buildDeliveryObservability(
  record: DeliveryRecord,
  access: ObservabilityAccess,
): DeliveryObservabilityView {
  const runId =
    record.candidate?.runId ||
    record.coding?.runId ||
    record.workerOrder?.runId ||
    record.threadId;
  const tenantId = record.tenantId || 'legacy';
  const ledger = ObservabilityLedger.start({
    runId,
    tenantId,
    ownerUserId: record.ownerUserId,
    threadId: record.threadId,
    revisionNumber: record.revisionNumber,
    baseCommit: record.spec.baseCommit,
    specDigest: record.spec.digest,
    createdAt: record.createdAt,
  });
  let previousStatus: string | null = null;
  for (const event of record.events) {
    const draft = eventDraft(record, event, previousStatus);
    if (draft.statusChange) previousStatus = draft.statusChange.to;
    ledger.record(draft);
  }
  if (record.runtimeUsage) {
    const usage = record.runtimeUsage;
    const invocationId = `invocation:${createHash('sha256')
      .update(`${runId}:${record.attempt.current}:${usage.capturedAt}`)
      .digest('hex')
      .slice(0, 32)}`;
    const failed = ['failed', 'blocked', 'rework_required'].includes(
      record.status,
    );
    ledger.record({
      kind: 'invocation.completed',
      occurredAt: usage.capturedAt,
      sourceEventId: `delivery:invocation:${record.attempt.current}`,
      ...(record.coding?.taskId ? { taskId: record.coding.taskId } : {}),
      ...(record.candidate?.digest &&
      /^[a-f0-9]{64}$/.test(record.candidate.digest)
        ? { candidateDigest: record.candidate.digest }
        : {}),
      invocation: {
        invocationId,
        agent: {
          id: usage.agent,
          ...(record.coding?.role ? { role: record.coding.role } : {}),
        },
        ...(usage.model
          ? { model: { provider: 'configured', name: usage.model } }
          : {}),
        ...(record.workerOrder?.skillVersions?.length
          ? {
              skill: {
                name: record.workerOrder.skillVersions[0].skillId,
                version: record.workerOrder.skillVersions[0].version,
              },
            }
          : {}),
        ...(usage.tools.length ? { tool: { name: usage.tools[0] } } : {}),
        usage: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          ...(usage.llmCalls > 0 ? { calls: usage.llmCalls } : {}),
        },
        costUsd: usage.costUsd ?? 0,
        durationMs: usage.durationMs,
        failureKind: failed ? ('code' as const) : ('none' as const),
        status: failed ? ('failed' as const) : ('completed' as const),
        attempt: record.attempt.current,
      },
    });
  }
  const candidate = record.candidate;
  const evidence: EvidenceRef[] = [];
  if (candidate) {
    evidence.push({
      kind: 'diff',
      evidenceId: candidate.digest,
      digest: evidenceDigest(candidate.revision, `diff:${candidate.digest}`),
      candidateDigest: candidate.digest,
      status: candidate.status,
      ...(candidate.commit ? { summary: `commit ${candidate.commit}` } : {}),
      recordedAt: candidate.createdAt,
    });
  }
  for (const report of record.ci?.reports ?? []) {
    evidence.push({
      kind: 'ci',
      evidenceId: report.evidenceId,
      digest: evidenceDigest(report.evidenceId, `ci:${report.evidenceId}`),
      ...(candidate ? { candidateDigest: candidate.digest } : {}),
      ...(record.ci?.batchId ? { batchId: record.ci.batchId } : {}),
      status: report.status,
      ...(report.logUrl ? { url: report.logUrl } : {}),
      recordedAt: report.recordedAt,
    });
  }
  if (record.deployment) {
    evidence.push({
      kind: 'deployment',
      evidenceId: record.deployment.deploymentId,
      digest: record.deployment.candidateDigest,
      candidateDigest: record.deployment.candidateDigest,
      status: record.deployment.status,
      ...(record.deployment.url ? { url: record.deployment.url } : {}),
      ...(record.deployment.completedAt
        ? { recordedAt: record.deployment.completedAt }
        : {}),
    });
  }
  if (record.review) {
    evidence.push({
      kind: 'approval',
      evidenceId: record.review.reviewId,
      digest: record.review.candidateDigest,
      candidateDigest: record.review.candidateDigest,
      status: record.review.decision,
      recordedAt: record.review.reviewedAt,
    });
  }
  for (const item of record.businessAcceptance?.items ?? []) {
    evidence.push({
      kind: 'acceptance',
      evidenceId: `acceptance:${item.acceptanceId}:${item.candidateDigest ?? 'unknown'}`,
      digest: item.candidateDigest ?? record.spec.digest,
      ...(item.candidateDigest
        ? { candidateDigest: item.candidateDigest }
        : {}),
      status: item.status,
      ...(item.decidedAt ? { recordedAt: item.decidedAt } : {}),
      ...(item.comment ? { summary: item.comment.slice(0, 200) } : {}),
    });
  }
  if (evidence.length) {
    ledger.record({
      kind: 'evidence.linked',
      occurredAt: new Date().toISOString(),
      evidence,
      sourceEventId: 'delivery:evidence:snapshot',
    });
  }
  const snapshot = ledger.snapshot();
  return {
    snapshot,
    timeline: ledger.timeline(access),
    statistics: ledger.statistics(access),
    replay: ledger.replay(access),
    planDigest: record.plan?.planDigest ?? null,
    workerOrderDigest: record.workerOrder?.digest ?? null,
    evidenceSummary: {
      candidateDigest: candidate?.digest ?? null,
      ...(candidate?.commit ? { commit: candidate.commit } : {}),
      ...(record.ci?.batchId ? { ciBatchId: record.ci.batchId } : {}),
      ...(record.deployment?.deploymentId
        ? { deploymentId: record.deployment.deploymentId }
        : {}),
      ...(record.review?.reviewId ? { reviewId: record.review.reviewId } : {}),
      ...(record.archivedAt ? { archivedAt: record.archivedAt } : {}),
    },
  };
}
