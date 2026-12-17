import type { ChangeSpec } from './runtime';
import type { DeliveryCiState } from './ci';
import type { ChangePlan } from './planner';
import type { ScheduleResult } from './planning-scheduler';
import type { FailureTriage } from './failure-attribution';
import type { WorkerTaskOrder } from './runtime-control';
import type {
  SupervisorInvestigationPlan,
  SupervisorSession,
  SupervisorTriggerDecision,
} from './supervisor';

export const DELIVERY_STATUSES = [
  'not_applicable',
  'not_started',
  'awaiting_spec',
  'spec_pending',
  'spec_rejected',
  'spec_approved',
  'coding',
  'paused',
  'ci_pending',
  'awaiting_review',
  'rework_required',
  'blocked',
  'cancelled',
  'accepted',
  'stale',
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type PersistedDeliveryStatus = Exclude<
  DeliveryStatus,
  'not_applicable' | 'not_started' | 'awaiting_spec' | 'stale'
>;

export type DeliveryCandidateStatus =
  | 'pending_review'
  | 'accepted'
  | 'rejected'
  | 'superseded';

export interface DeliveryCandidateDiff {
  candidateDigest: string;
  commit: string;
  baseCommit: string;
  branch?: string;
  diff: string;
  outputTruncated?: boolean;
}

export interface DeliveryRuntimeUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  llmCalls: number;
  durationMs: number;
  costUsd: number | null;
  tokensCaptured: boolean;
  model?: string;
  agent: string;
  tools: string[];
  capturedAt: string;
}

export interface DeliverySpecSnapshot {
  spec: ChangeSpec;
  supersededAt: string;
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
  environment: string;
  checkBatchId: string;
  attempt: number;
  createdAt: string;
  status: DeliveryCandidateStatus;
}

export interface DeliveryCheckReport {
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

export interface DeliverySpecApproval {
  status: 'pending' | 'approved' | 'rejected';
  actorUserId?: string;
  decidedAt?: string;
  comment?: string;
}

export interface DeliveryReview {
  reviewId: string;
  candidateDigest: string;
  decision: 'approved' | 'rejected';
  actorUserId: string;
  comment: string;
  reviewedAt: string;
}

export type DeliveryDeploymentStatus =
  | 'pending'
  | 'deploying'
  | 'deployed'
  | 'failed'
  | 'timed_out'
  | 'rolled_back'
  | 'stale';

export interface DeliveryDeploymentSmoke {
  status: 'pending' | 'passed' | 'failed' | 'skipped';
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
  specDigest: string;
  revision: string;
  commit?: string;
  requestId?: string;
  status: DeliveryDeploymentStatus;
  externalId?: string;
  url?: string;
  logUrl?: string;
  logs: string[];
  smoke: DeliveryDeploymentSmoke;
  startedAt: string;
  completedAt?: string;
  rolledBackAt?: string;
  rollbackActorUserId?: string;
  rollbackReason?: string;
  previousDeploymentId?: string;
  error?: string;
}

export interface DeliveryAcceptanceItem {
  acceptanceId: string;
  status: 'pending' | 'passed' | 'rejected' | 'needs_retest';
  decidedBy?: string;
  decidedAt?: string;
  comment?: string;
  candidateDigest?: string;
  revision?: string;
  evidenceIds: string[];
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
  revision: string;
  reviewId: string;
  ciBatchId?: string;
  deploymentId?: string;
  acceptanceIds: string[];
  digest: string;
}

export interface DeliveryPullRequest {
  provider: 'github' | 'gitee' | 'gitlab';
  repositoryId: string;
  repositoryFullName: string;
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
  createdBy: string;
  createdAt: string;
  refreshedAt: string;
}

export interface DeliveryMergeCheck {
  ready: boolean;
  blockers: string[];
  candidateDigest: string | null;
  commit?: string;
  pullRequestUrl?: string;
}

export interface DeliveryEvent {
  sequence: number;
  type: string;
  createdAt: string;
  actorUserId?: string;
  payload: Record<string, unknown>;
}

export interface DeliveryRecord {
  version: 1;
  threadId: string;
  ownerUserId: string;
  tenantId?: string;
  revisionNumber: number;
  handoffDigest: string;
  status: PersistedDeliveryStatus;
  spec: ChangeSpec;
  specApproval: DeliverySpecApproval;
  attempt: { current: number; max: number };
  coding: {
    attemptId: string;
    taskId: string;
    runId: string;
    role: 'frontend' | 'backend';
    status:
      | 'queued'
      | 'running'
      | 'paused'
      | 'completed'
      | 'failed'
      | 'cancelled';
    startedAt: string;
    completedAt?: string;
    error?: string;
    jobId?: string;
    dispatchMode?: 'queue' | 'inline';
    instruction?: string;
    feedback?: string;
    leaseId?: string;
    leaseOwner?: string;
    leaseExpiresAt?: number;
    heartbeatAt?: string;
    recoveryCount?: number;
  } | null;
  candidate: DeliveryCandidate | null;
  candidates: DeliveryCandidate[];
  checks: DeliveryCheckReport[];
  ci?: DeliveryCiState | null;
  deployment?: DeliveryDeployment | null;
  deployments?: DeliveryDeployment[];
  businessAcceptance?: DeliveryBusinessAcceptance | null;
  repairBatches?: DeliveryRepairBatch[];
  pullRequest?: DeliveryPullRequest | null;
  specHistory?: DeliverySpecSnapshot[];
  plan?: ChangePlan | null;
  planSchedule?: ScheduleResult | null;
  planningError?: string;
  workerOrder?: WorkerTaskOrder | null;
  workerOrders?: WorkerTaskOrder[];
  failureTriages?: FailureTriage[];
  runtimeUsage?: DeliveryRuntimeUsage | null;
  supervisor?: {
    trigger: SupervisorTriggerDecision;
    session: SupervisorSession | null;
    investigation: SupervisorInvestigationPlan | null;
    updatedAt: string;
  } | null;
  archive?: DeliveryArchive | null;
  archivedAt?: string;
  checkDecision:
    | 'awaiting_review'
    | 'triage'
    | 'incomplete'
    | 'recover_environment'
    | 'blocked'
    | null;
  checkBatchId: string | null;
  environment: string | null;
  review: DeliveryReview | null;
  rework: { round: number; maxRounds: number; reason: string } | null;
  error: string;
  events: DeliveryEvent[];
  lastStartRequestId?: string;
  lastStartRequestHash?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryView {
  threadId: string;
  revisionNumber: number;
  handoffDigest: string | null;
  status: DeliveryStatus;
  codeDeliveryStatus: DeliveryStatus;
  applicable: boolean;
  stale: boolean;
  spec: ChangeSpec | null;
  specApproval: DeliverySpecApproval | null;
  availableAcceptanceIds: string[];
  availableRoles: Array<'frontend' | 'backend'>;
  attempt: { current: number; max: number; running: boolean };
  candidate: DeliveryCandidate | null;
  candidates: DeliveryCandidate[];
  checks: DeliveryCheckReport[];
  ci: DeliveryCiState | null;
  deployment: DeliveryDeployment | null;
  deployments: DeliveryDeployment[];
  businessAcceptance: DeliveryBusinessAcceptance | null;
  repairBatches: DeliveryRepairBatch[];
  pullRequest: DeliveryPullRequest | null;
  mergeCheck: DeliveryMergeCheck;
  specHistory: DeliverySpecSnapshot[];
  plan: ChangePlan | null;
  planSchedule: ScheduleResult | null;
  planningError: string;
  workerOrder: WorkerTaskOrder | null;
  failureTriages: FailureTriage[];
  runtimeUsage: DeliveryRuntimeUsage | null;
  supervisor: {
    trigger: SupervisorTriggerDecision;
    session: SupervisorSession | null;
    investigation: SupervisorInvestigationPlan | null;
    updatedAt: string;
  } | null;
  archive: DeliveryArchive | null;
  archivedAt: string | null;
  checkDecision: DeliveryRecord['checkDecision'];
  review: DeliveryReview | null;
  rework: DeliveryRecord['rework'];
  error: string;
  events: DeliveryEvent[];
  stages: Array<{
    key: string;
    label: string;
    status: 'pending' | 'active' | 'done' | 'blocked' | 'not_available';
  }>;
  allowedActions: {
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
    retryCi: boolean;
  };
  createdAt: string | null;
  updatedAt: string | null;
}
