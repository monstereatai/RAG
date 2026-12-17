export interface RagAguiStreamQuery {
  query: string;
  mode?: "simple" | "agentic" | "auto";
  model?: "qwen" | "deepseek" | "zhipu";
  userId?: string;
  threadId?: string;
  rolePresetId?: string;
  pluginKeys?: string[];
  attachmentIds?: string[];
}

export interface RagArtifactCreateInput {
  ownerUserId: string;
  threadId?: string;
  title: string;
  kind: "markdown" | "word" | "excel" | "architecture" | "image";
  sourceText: string;
  prompt?: string;
}

export type DeliveryStatus =
  | "not_applicable"
  | "not_started"
  | "awaiting_spec"
  | "spec_pending"
  | "spec_rejected"
  | "spec_approved"
  | "coding"
  | "paused"
  | "ci_pending"
  | "awaiting_review"
  | "rework_required"
  | "blocked"
  | "cancelled"
  | "accepted"
  | "stale";

export type DeliverySpecSource =
  | {
      kind: "repository";
      provider: "github" | "gitee" | "gitlab";
      repositoryId: string;
    }
  | { kind: "artifact"; artifactId: string };

export interface DeliverySpec {
  changeId: string;
  revision: number;
  baseCommit: string;
  acceptanceIds: string[];
  writePaths: string[];
  requiredChecks: string[];
  handoffDigest: string;
  digest: string;
  responsibilities: Array<"frontend" | "backend">;
  executorRole?: "frontend" | "backend";
  source?: DeliverySpecSource;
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
  status: "pending" | "approved" | "rejected";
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
  status: "pending_review" | "accepted" | "rejected" | "superseded";
}

export interface DeliveryCheck {
  reportId: string;
  candidateDigest: string;
  checkBatchId: string;
  environment: string;
  name: string;
  status: "passed" | "failed" | "skipped" | "infra_error";
  evidenceId: string;
  output?: string;
  recordedAt: string;
}

export type DeliveryCheckDecision =
  | "awaiting_review"
  | "triage"
  | "incomplete"
  | "recover_environment"
  | "blocked"
  | null;

export interface DeliveryReview {
  reviewId: string;
  candidateDigest: string;
  decision: "approved" | "rejected";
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
  status: "pending" | "active" | "done" | "blocked" | "not_available";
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

export interface DeliveryCandidateDiff {
  candidateDigest: string;
  commit: string;
  baseCommit: string;
  branch?: string;
  diff: string;
  outputTruncated?: boolean;
}

export interface DeliveryCiReport {
  name: string;
  status: "passed" | "failed" | "skipped" | "infra_error";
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
  status:
    | "pending"
    | "running"
    | "passed"
    | "failed"
    | "incomplete"
    | "infra_error"
    | "stale"
    | "not_configured";
  externalRunId?: string;
  externalUrl?: string;
  reports: DeliveryCiReport[];
  seenEventIds?: string[];
  attempts?: number;
  startedAt?: string;
  completedAt?: string;
  failureKind?: "code" | "test" | "contract" | "environment" | "unknown";
  message?: string;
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
  status:
    | "pending"
    | "deploying"
    | "deployed"
    | "failed"
    | "timed_out"
    | "rolled_back"
    | "stale";
  externalId?: string;
  url?: string;
  logUrl?: string;
  logs?: string[];
  smoke?: {
    status: "pending" | "passed" | "failed" | "skipped";
    checkedAt?: string;
    url?: string;
    checks: Array<{
      name: string;
      status: "passed" | "failed";
      output?: string;
    }>;
  };
  startedAt?: string;
  completedAt?: string;
  rolledBackAt?: string;
  rollbackActorUserId?: string;
  rollbackReason?: string;
  error?: string;
}

export interface DeliveryAcceptanceItem {
  acceptanceId: string;
  status: "pending" | "passed" | "rejected" | "needs_retest";
  decidedBy?: string;
  decidedAt?: string;
  comment?: string;
  candidateDigest?: string;
  revision?: string;
  evidenceIds?: string[];
}

export interface DeliveryBusinessAcceptance {
  status: "pending" | "in_progress" | "passed" | "rejected" | "stale";
  items: DeliveryAcceptanceItem[];
  updatedAt?: string;
  rejectedCount?: number;
}

export interface DeliveryRepairBatch {
  repairId: string;
  kind: "review" | "ci" | "acceptance";
  reason: string;
  acceptanceIds: string[];
  candidateDigest?: string;
  attempt: number;
  status: "queued" | "in_progress" | "completed" | "exhausted";
  createdAt: string;
}

export interface DeliveryPullRequest {
  provider: "github" | "gitee" | "gitlab";
  repositoryId?: string;
  repositoryFullName?: string;
  number: number;
  url: string;
  state: "open" | "closed" | "merged";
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

export interface DeliveryView {
  threadId: string;
  revisionNumber: number;
  handoffDigest: string | null;
  status: DeliveryStatus;
  codeDeliveryStatus: DeliveryStatus;
  applicable: boolean;
  stale: boolean;
  spec: DeliverySpec | null;
  specApproval: DeliverySpecApproval | null;
  availableAcceptanceIds?: string[];
  availableRoles?: Array<"frontend" | "backend">;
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
  mergeCheck?: DeliveryMergeCheck;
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
  source: DeliverySpecSource;
}

export interface DeliverySpecApprovalInput {
  digest: string;
  decision: "approved" | "rejected";
  comment?: string;
}

export interface DeliveryStartCodingInput {
  specDigest: string;
  requestId?: string;
}

export interface DeliveryCancelInput {
  reason?: string;
}

export interface DeliveryReviewInput {
  candidateDigest: string;
  decision: "approved" | "rejected";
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
  confirmRollback: boolean;
  reason?: string;
}

export interface DeliveryAcceptanceInput {
  acceptanceId: string;
  decision: "passed" | "rejected";
  comment?: string;
}

export interface DeliveryPullRequestInput {
  confirmCreatePullRequest: boolean;
  title?: string;
  body?: string;
}
