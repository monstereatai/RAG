import { authRequest } from '@/services/rag-admin/api';
import { unwrapData } from '../service';

export type DeliveryStatus =
  | 'not_applicable'
  | 'not_started'
  | 'awaiting_spec'
  | 'spec_pending'
  | 'spec_rejected'
  | 'spec_approved'
  | 'coding'
  | 'paused'
  | 'ci_pending'
  | 'awaiting_review'
  | 'rework_required'
  | 'blocked'
  | 'cancelled'
  | 'accepted'
  | 'stale';

export type DeliverySource =
  | {
      kind: 'repository';
      provider: 'github' | 'gitee' | 'gitlab';
      repositoryId: string;
    }
  | { kind: 'artifact'; artifactId: string };

export interface DeliverySpec {
  changeId: string;
  revision: number;
  baseCommit: string;
  acceptanceIds: string[];
  writePaths: string[];
  requiredChecks: string[];
  handoffDigest: string;
  digest: string;
  responsibilities: Array<'frontend' | 'backend'>;
  executorRole?: 'frontend' | 'backend';
  source?: DeliverySource;
  sources: Array<{
    role: string;
    revision: number;
    artifactId?: string;
    schemaDigest?: string;
    evidenceDigest?: string;
    promptVersion?: string;
  }>;
}

export interface DeliverySpecApproval {
  status: 'pending' | 'approved' | 'rejected';
  actorUserId?: string;
  decidedAt?: string;
  comment?: string;
}

export interface DeliveryCandidate {
  candidateId: string;
  digest: string;
  specDigest: string;
  revision: string;
  commit?: string;
  branch?: string;
  baseCommit?: string;
  taskId?: string;
  runId?: string;
  changedPaths: string[];
  environment?: string;
  checkBatchId?: string;
  attempt: number;
  createdAt: string;
  status: 'pending_review' | 'accepted' | 'rejected' | 'superseded';
}

export interface DeliveryCheck {
  reportId: string;
  candidateDigest: string;
  checkBatchId: string;
  environment: string;
  name: string;
  status: 'passed' | 'failed' | 'skipped' | 'infra_error';
  evidenceId: string;
  output?: string;
  recordedAt: string;
}

export type DeliveryCheckDecision =
  | 'awaiting_review'
  | 'triage'
  | 'incomplete'
  | 'recover_environment'
  | 'blocked'
  | null;

export type DeliveryCiStatus =
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'incomplete'
  | 'infra_error'
  | 'stale'
  | 'not_configured';

export type DeliveryCiFailureKind =
  | 'code'
  | 'test'
  | 'contract'
  | 'environment'
  | 'unknown';

export interface DeliveryCiReport {
  name: string;
  status: DeliveryCheck['status'];
  evidenceId: string;
  output?: string;
  logUrl?: string;
  screenshotUrl?: string;
  acceptanceIds?: string[];
  recordedAt?: string;
}

export interface DeliveryCiState {
  provider: string;
  batchId: string;
  candidateDigest: string;
  commit?: string;
  environment: string;
  requiredChecks: string[];
  status: DeliveryCiStatus;
  externalRunId?: string;
  externalUrl?: string;
  reports: DeliveryCiReport[];
  seenEventIds?: string[];
  attempts?: number;
  startedAt?: string;
  completedAt?: string;
  failureKind?: DeliveryCiFailureKind;
  message?: string;
}

export type DeliveryDeploymentStatus =
  | 'pending'
  | 'deploying'
  | 'deployed'
  | 'failed'
  | 'timed_out'
  | 'rolled_back'
  | 'stale';

export type DeliverySmokeStatus = 'pending' | 'passed' | 'failed' | 'skipped';

export interface DeliveryDeploymentSmoke {
  status: DeliverySmokeStatus;
  checkedAt?: string;
  url?: string;
  checks: Array<{
    name: string;
    status: 'passed' | 'failed';
    output?: string;
  }>;
}

export interface DeliveryDeployment {
  deploymentId: string;
  provider: string;
  environment: string;
  candidateDigest: string;
  specDigest?: string;
  revision?: string;
  commit?: string;
  requestId?: string;
  status: DeliveryDeploymentStatus;
  externalId?: string;
  url?: string;
  logUrl?: string;
  logs?: string[];
  smoke?: DeliveryDeploymentSmoke;
  startedAt?: string;
  completedAt?: string;
  rolledBackAt?: string;
  rollbackActorUserId?: string;
  rollbackReason?: string;
  previousDeploymentId?: string;
  error?: string;
}

export type DeliveryAcceptanceItemStatus =
  | 'pending'
  | 'passed'
  | 'rejected'
  | 'needs_retest';

export interface DeliveryAcceptanceItem {
  acceptanceId: string;
  status: DeliveryAcceptanceItemStatus;
  decidedBy?: string;
  decidedAt?: string;
  comment?: string;
  candidateDigest?: string;
  revision?: string;
  evidenceIds?: string[];
}

export interface DeliveryBusinessAcceptance {
  status: 'pending' | 'in_progress' | 'passed' | 'rejected' | 'stale';
  items: DeliveryAcceptanceItem[];
  updatedAt?: string;
  rejectedCount?: number;
}

export interface DeliveryRepairBatch {
  repairId: string;
  kind: 'review' | 'ci' | 'acceptance';
  reason: string;
  acceptanceIds: string[];
  candidateDigest?: string;
  attempt: number;
  status: 'queued' | 'in_progress' | 'completed' | 'exhausted';
  createdAt: string;
}

export interface DeliveryArchive {
  archiveId: string;
  archivedAt: string;
  candidateDigest: string;
  commit?: string;
  revision?: string;
  reviewId: string;
  ciBatchId?: string;
  deploymentId?: string;
  acceptanceIds: string[];
  digest: string;
}

export interface DeliveryPullRequest {
  provider: 'github' | 'gitee' | 'gitlab';
  repositoryId?: string;
  repositoryFullName?: string;
  number: number;
  url: string;
  state: 'open' | 'closed' | 'merged';
  merged: boolean;
  mergeable: boolean | null;
  conflict: boolean;
  headBranch: string;
  baseBranch: string;
  commit?: string;
  headSha?: string;
  createdBy?: string;
  createdAt?: string;
  refreshedAt?: string;
}

export interface DeliveryMergeCheck {
  ready: boolean;
  blockers: string[];
  candidateDigest: string | null;
  commit?: string;
  pullRequestUrl?: string;
}

export type DeliveryPlanStrategy = 'single_executor' | 'split' | 'readonly';

export interface DeliveryPlanJustification {
  reason: string;
  evidence: string;
}

export interface DeliveryPlanRationale {
  strategy: DeliveryPlanStrategy | string;
  summary: string;
  justifications: DeliveryPlanJustification[];
}

export interface DeliveryPlanTask {
  taskId: string;
  key?: string;
  changeId?: string;
  role: string;
  kind?: string;
  readOnly?: boolean;
  dependsOn?: string[];
  writePaths?: string[];
  acceptanceIds?: string[];
  toolPermissions?: string[];
  rationale?: string;
  inputs?: string[];
  outputs?: string[];
  baseCommit?: string;
  priority?: number;
  branchName?: string;
  fingerprint?: string;
}

export interface DeliveryPlan {
  schemaVersion?: number;
  changeId?: string;
  revision?: number;
  version: number;
  requirement?: string;
  requirementDigest?: string;
  risk: string;
  baseCommit?: string;
  acceptanceIds?: string[];
  allowedWritePaths?: string[];
  tasks: DeliveryPlanTask[];
  rationale?: DeliveryPlanRationale;
  planDigest: string;
  supersedesPlanDigest?: string;
  replanReason?: string;
}

export interface DeliveryScheduleWave {
  index: number;
  taskIds: string[];
  changeIds?: string[];
  parallel: boolean;
}

export interface DeliveryDeferredTask {
  taskId: string;
  reason: string;
}

export interface DeliverySchedule {
  digest: string;
  planDigests?: string[];
  maxParallel: number;
  waves: DeliveryScheduleWave[];
  pendingTaskIds?: string[];
  skipped?: DeliveryDeferredTask[];
  blocked?: DeliveryDeferredTask[];
}

export interface DeliveryWorkerBudget {
  maxCalls?: number;
  maxTokens?: number;
  maxDurationMs?: number;
  maxCostUsd?: number;
}

export interface DeliveryWorkerInputVersion {
  kind: string;
  id: string;
  version: string;
  digest?: string;
}

export interface DeliveryWorkerSkillVersion {
  skillId?: string;
  name?: string;
  version?: string;
  digest?: string;
  tools?: string[];
}

export interface DeliveryWorkerOrder {
  orderId: string;
  digest: string;
  taskId: string;
  runId: string;
  role: string;
  model?: string;
  objective?: string;
  specDigest?: string;
  specRevision?: number;
  baseCommit?: string;
  writePaths?: string[];
  acceptanceIds?: string[];
  allowedTools?: string[];
  requiredTools?: string[];
  budget?: DeliveryWorkerBudget;
  inputVersions?: DeliveryWorkerInputVersion[];
  skillVersions?: DeliveryWorkerSkillVersion[];
}

export interface DeliveryFailureEvidenceRef {
  evidenceId: string;
  kind?: string;
  source?: string;
  checkName?: string;
  excerpt?: string;
  excerptDigest?: string;
  acceptanceIds?: string[];
  logUrl?: string;
  path?: string;
}

export interface DeliveryFailureAttribution {
  attributionId?: string;
  category: string;
  confidence: 'high' | 'medium' | 'low' | string;
  evidenceConflict?: boolean;
  conflicts?: string[];
  failedChecks?: string[];
  failedEvidenceIds?: string[];
  affectedPaths?: string[];
  affectedAcceptanceIds?: string[];
  affectedTasks?: string[];
  evidenceRefs?: DeliveryFailureEvidenceRef[];
  digest?: string;
}

export interface DeliveryFailureRerun {
  directTaskIds?: string[];
  taskIds?: string[];
  checks?: string[];
  acceptanceIds?: string[];
  paths?: string[];
  unmapped?: boolean;
}

export interface DeliveryFailureOrder {
  orderId?: string;
  summary: string;
  strategy: string;
  evidenceRefs?: DeliveryFailureEvidenceRef[];
  reproductionSteps?: string[];
  affectedPaths?: string[];
  affectedAcceptanceIds?: string[];
  affectedTasks?: string[];
  requiresFullCi?: boolean;
  rerun?: DeliveryFailureRerun;
  digest?: string;
}

export interface DeliveryFailureTriage {
  attribution: DeliveryFailureAttribution;
  order: DeliveryFailureOrder;
  digest?: string;
}

export interface DeliveryObservabilityAlert {
  code: string;
  severity: 'warning' | 'critical' | string;
  value: number;
  threshold: number;
  message: string;
}

export interface DeliveryObservabilityTimelineEntry {
  eventId: string;
  sequence: number;
  occurredAt: string;
  kind: string;
  summary: string;
  taskId?: string;
  candidateId?: string;
  candidateDigest?: string;
  batchId?: string;
  failureKind?: string;
  evidenceCount?: number;
}

export interface DeliveryObservabilityTimeline {
  runId?: string;
  traceDigest?: string;
  total: number;
  entries: DeliveryObservabilityTimelineEntry[];
}

export interface DeliveryObservabilityStatistics {
  runId?: string;
  eventCount: number;
  firstEventAt?: string | null;
  lastEventAt?: string | null;
  spanMs?: number;
  terminal?: 'completed' | 'failed' | 'cancelled' | null;
  invocationCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  invocationDurationMs?: number;
  retryCount?: number;
  failureCount?: number;
  failureRate?: number;
  failureKinds?: Record<string, number>;
  stalledMs?: number;
  stalledAt?: string | null;
  conflicts?: number;
  conflictCount?: number;
  evidenceCount?: number;
  evidenceByKind?: Record<string, number>;
  taskCount?: number;
  candidateCount?: number;
  batchCount?: number;
}

export interface DeliveryObservabilityReplay {
  runId?: string;
  mode?: string;
  readOnly: boolean;
  writeOperations: number;
  traceDigest?: string;
  replayDigest?: string;
  eventCount?: number;
  orderedEventIds?: string[];
  alerts?: DeliveryObservabilityAlert[];
  issues?: string[];
}

export interface DeliveryObservabilitySnapshot {
  version?: number;
  digest?: string;
  run?: {
    runId?: string;
    threadId?: string;
    tenantId?: string;
    ownerUserId?: string;
    revisionNumber?: number;
    baseCommit?: string;
    specDigest?: string;
    createdAt?: string;
  };
  events?: unknown[];
}

export interface DeliveryObservabilityEvidenceSummary {
  candidateDigest: string | null;
  commit?: string;
  ciBatchId?: string;
  deploymentId?: string;
  reviewId?: string;
  archivedAt?: string;
}

export interface DeliveryObservabilityView {
  snapshot: DeliveryObservabilitySnapshot;
  timeline: DeliveryObservabilityTimeline;
  statistics: DeliveryObservabilityStatistics;
  replay: DeliveryObservabilityReplay;
  planDigest: string | null;
  workerOrderDigest: string | null;
  evidenceSummary: DeliveryObservabilityEvidenceSummary;
  alerts?: DeliveryObservabilityAlert[];
}

export interface DeliveryReview {
  reviewId: string;
  candidateDigest: string;
  decision: 'approved' | 'rejected';
  actorUserId: string;
  comment: string;
  reviewedAt: string;
}

export interface DeliveryRework {
  round: number;
  maxRounds: number;
  reason: string;
}

export interface DeliveryEvent {
  sequence: number;
  type: string;
  createdAt: string;
  actorUserId?: string;
  payload: Record<string, unknown>;
}

export interface DeliveryStage {
  key: string;
  label: string;
  status: 'pending' | 'active' | 'done' | 'blocked' | 'not_available';
}

export interface DeliveryCandidateDiff {
  candidateDigest: string;
  commit: string;
  baseCommit: string;
  branch?: string;
  diff: string;
  outputTruncated?: boolean;
}

export interface DeliverySpecSnapshot {
  spec: DeliverySpec;
  supersededAt: string;
}

export interface DeliveryAllowedActions {
  proposeSpec: boolean;
  approveSpec: boolean;
  startCoding: boolean;
  review: boolean;
  rework: boolean;
  cancel: boolean;
  deploy: boolean;
  rollbackDeployment: boolean;
  decideAcceptance: boolean;
  archive: boolean;
  createPullRequest: boolean;
  refreshPullRequest: boolean;
  pause: boolean;
  resume: boolean;
  retryCi?: boolean;
}

export interface DeliveryView {
  threadId: string;
  revisionNumber: number;
  handoffDigest: string | null;
  status: DeliveryStatus;
  codeDeliveryStatus: DeliveryStatus;
  applicable: boolean;
  stale: boolean;
  spec: DeliverySpec | null;
  specHistory?: DeliverySpecSnapshot[];
  specApproval: DeliverySpecApproval | null;
  availableAcceptanceIds: string[];
  availableRoles?: Array<'frontend' | 'backend'>;
  attempt: { current: number; max: number; running: boolean };
  candidate: DeliveryCandidate | null;
  candidates: DeliveryCandidate[];
  checks: DeliveryCheck[];
  ci?: DeliveryCiState | null;
  deployment?: DeliveryDeployment | null;
  deployments?: DeliveryDeployment[];
  businessAcceptance?: DeliveryBusinessAcceptance | null;
  repairBatches?: DeliveryRepairBatch[];
  pullRequest?: DeliveryPullRequest | null;
  mergeCheck?: DeliveryMergeCheck | null;
  plan?: DeliveryPlan | null;
  planSchedule?: DeliverySchedule | null;
  planningError?: string;
  workerOrder?: DeliveryWorkerOrder | null;
  failureTriages?: DeliveryFailureTriage[];
  archive?: DeliveryArchive | null;
  archivedAt?: string | null;
  checkDecision: DeliveryCheckDecision;
  review: DeliveryReview | null;
  rework: DeliveryRework | null;
  error: string;
  events: DeliveryEvent[];
  stages: DeliveryStage[];
  allowedActions: DeliveryAllowedActions;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DeliverySpecInput {
  baseCommit: string;
  acceptanceIds: string[];
  writePaths: string[];
  requiredChecks: string[];
  source: DeliverySource;
  role?: 'frontend' | 'backend';
}

export interface DeliverySpecApprovalInput {
  digest: string;
  decision: 'approved' | 'rejected';
  comment?: string;
}

export interface DeliveryStartCodingInput {
  specDigest: string;
  requestId?: string;
}

export interface DeliveryReviewInput {
  candidateDigest: string;
  decision: 'approved' | 'rejected';
  comment: string;
  reviewId?: string;
}

export interface DeliveryReworkInput {
  feedback?: string;
}

export interface DeliveryDeploymentInput {
  environment?: string;
  requestId?: string;
}

export interface DeliveryRollbackInput {
  confirmRollback: true;
  reason?: string;
}

export interface DeliveryAcceptanceInput {
  acceptanceId: string;
  decision: 'passed' | 'rejected';
  comment?: string;
}

export interface DeliveryPullRequestInput {
  confirmCreatePullRequest: true;
  title?: string;
  body?: string;
}

const deliveryPath = (threadId: string) =>
  `/api/admin/agent-ops/workflows/${encodeURIComponent(threadId)}/delivery`;

const unwrapDelivery = (value: unknown): DeliveryView => {
  const view = unwrapData<DeliveryView>(value);
  if (
    !view ||
    typeof view !== 'object' ||
    typeof view.threadId !== 'string' ||
    typeof view.status !== 'string'
  ) {
    throw new Error('服务未返回有效的数字工程师交付状态');
  }
  return view;
};

const postDelivery = async (threadId: string, action: string, body: unknown) =>
  unwrapDelivery(
    await authRequest<unknown>(`${deliveryPath(threadId)}/${action}`, {
      method: 'POST',
      data: body,
    }),
  );

export const getProductionWorkflowDelivery = async (threadId: string) =>
  unwrapDelivery(await authRequest<unknown>(deliveryPath(threadId)));

export const proposeProductionWorkflowDeliverySpec = (
  threadId: string,
  input: DeliverySpecInput,
) => postDelivery(threadId, 'spec', input);

export const approveProductionWorkflowDeliverySpec = (
  threadId: string,
  input: DeliverySpecApprovalInput,
) => postDelivery(threadId, 'spec/approve', input);

export const startProductionWorkflowDeliveryCoding = (
  threadId: string,
  input: DeliveryStartCodingInput,
) => postDelivery(threadId, 'coding/start', input);

export const cancelProductionWorkflowDeliveryCoding = (
  threadId: string,
  input: { reason?: string } = {},
) => postDelivery(threadId, 'coding/cancel', input);

export const pauseProductionWorkflowDeliveryCoding = (threadId: string) =>
  postDelivery(threadId, 'coding/pause', {});

export const resumeProductionWorkflowDeliveryCoding = (threadId: string) =>
  postDelivery(threadId, 'coding/resume', {});

export const retryProductionWorkflowDeliveryCi = (threadId: string) =>
  postDelivery(threadId, 'ci/retry', {});

export const reviewProductionWorkflowDelivery = (
  threadId: string,
  input: DeliveryReviewInput,
) => postDelivery(threadId, 'review', input);

export const reworkProductionWorkflowDelivery = (
  threadId: string,
  input: DeliveryReworkInput = {},
) => postDelivery(threadId, 'rework', input);

export const deployProductionWorkflowDelivery = (
  threadId: string,
  input: DeliveryDeploymentInput = {},
) => postDelivery(threadId, 'deployment', input);

export const reconcileProductionWorkflowDeliveryDeployment = (
  threadId: string,
) => postDelivery(threadId, 'deployment/reconcile', {});

export const rollbackProductionWorkflowDeliveryDeployment = (
  threadId: string,
  input: DeliveryRollbackInput,
) => postDelivery(threadId, 'deployment/rollback', input);

export const decideProductionWorkflowDeliveryAcceptance = (
  threadId: string,
  input: DeliveryAcceptanceInput,
) => postDelivery(threadId, 'acceptance', input);

export const archiveProductionWorkflowDelivery = (threadId: string) =>
  postDelivery(threadId, 'archive', {});

export const createProductionWorkflowDeliveryPullRequest = (
  threadId: string,
  input: DeliveryPullRequestInput,
) => postDelivery(threadId, 'pull-request', input);

export const refreshProductionWorkflowDeliveryPullRequest = (
  threadId: string,
) => postDelivery(threadId, 'pull-request/refresh', {});

export const getProductionWorkflowDeliveryMergeCheck = async (
  threadId: string,
) => {
  const mergeCheck = unwrapData<DeliveryMergeCheck>(
    await authRequest<unknown>(`${deliveryPath(threadId)}/merge-check`),
  );
  if (
    !mergeCheck ||
    typeof mergeCheck !== 'object' ||
    typeof mergeCheck.ready !== 'boolean' ||
    !Array.isArray(mergeCheck.blockers)
  ) {
    throw new Error('服务未返回有效的合并前校验结果');
  }
  return mergeCheck;
};

export const getDeliveryObservability = async (threadId: string) => {
  const view = unwrapData<DeliveryObservabilityView>(
    await authRequest<unknown>(`${deliveryPath(threadId)}/observability`),
  );
  if (
    !view ||
    typeof view !== 'object' ||
    !view.snapshot ||
    typeof view.snapshot !== 'object' ||
    !view.timeline ||
    !Array.isArray(view.timeline.entries) ||
    !view.statistics ||
    typeof view.statistics !== 'object' ||
    typeof view.statistics.eventCount !== 'number' ||
    !view.replay ||
    typeof view.replay !== 'object' ||
    typeof view.replay.readOnly !== 'boolean' ||
    typeof view.replay.writeOperations !== 'number'
  ) {
    throw new Error('服务未返回有效的只读 trace / 回放数据');
  }
  return view;
};
export const getProductionWorkflowDeliveryCandidateDiff = async (
  threadId: string,
): Promise<DeliveryCandidateDiff> => {
  const value = unwrapData<DeliveryCandidateDiff>(
    await authRequest<unknown>(`${deliveryPath(threadId)}/candidate/diff`),
  );
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.commit !== 'string' ||
    typeof value.baseCommit !== 'string' ||
    typeof value.diff !== 'string'
  ) {
    throw new Error('服务未返回有效的候选代码 Diff');
  }
  return value;
};
