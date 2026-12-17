import { Annotation } from '@langchain/langgraph';

export const PRODUCTION_ROLES = [
  'product',
  'design',
  'frontend',
  'backend',
  'qa',
  'operations',
] as const;

export type ProductionRole = (typeof PRODUCTION_ROLES)[number];
export type ProductionWorkflowApprovalMode = 'auto' | 'required' | 'risk_based';
export type ProductionProcessType =
  | 'sequential'
  | 'hierarchical'
  | 'conditional';
export type ProductionRiskLevel = 'low' | 'medium' | 'high';
export type WorkflowApproval = 'approved' | 'rejected' | null;
export type ProductionWorkflowStatus =
  | 'running'
  | 'pending_approval'
  | 'revision_required'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ProductionStageResult {
  role: ProductionRole;
  revision: number;
  promptVersion?: string;
  instructionDigest?: string;
  reviewStatus: 'pending' | 'approved' | 'rejected' | 'stale';
  summary: string;
  deliverables: ProductionDeliverable[];
  lowCodeSchemas: ProductionLowCodeSchema[];
  claims: ProductionClaim[];
  evidence: ProductionEvidence[];
  evidenceCoverage: number;
  issues: string[];
  downstreamRisks: string[];
  riskLevel: ProductionRiskLevel;
  toolExecutions: ProductionToolExecution[];
  generatedArtifact?: ProductionGeneratedArtifact;
  readyForApproval: boolean;
  completedAt: string;
}

export interface ProductionRevisionRecord {
  revision: number;
  rejectedAt: string;
  feedback: string;
  rejectedRoles: ProductionRole[];
  staleRoles: ProductionRole[];
  supplementalMaterials?: string;
  revisedAt?: string;
  rerunRoles?: ProductionRole[];
  results: Partial<Record<ProductionRole, ProductionStageResult>>;
}

export interface ProductionDeliverable {
  type: string;
  title: string;
  markdown: string;
}

export type ProductionLowCodeSchemaKind =
  | 'pageSchema'
  | 'apiSchema'
  | 'trackingSchema'
  | 'validationSchema'
  | 'acceptanceSchema';

export interface ProductionLowCodeSchema {
  schemaVersion: 1;
  role: ProductionRole;
  kind: ProductionLowCodeSchemaKind;
  title: string;
  source: 'llm' | 'fallback';
  components?: Array<Record<string, unknown>>;
  apis?: Array<Record<string, unknown>>;
  events?: Array<Record<string, unknown>>;
  rules?: Array<Record<string, unknown>>;
  checks?: Array<Record<string, unknown>>;
  notes?: string[];
}

export interface ProductionClaim {
  statement: string;
  evidenceIds: string[];
  status: 'supported' | 'pending_confirmation';
}

export interface ProductionEvidence {
  id: string;
  docId: string;
  chunkIndex: number;
  excerpt: string;
  totalScore: number;
  headingPath?: string[];
  sourceStart?: number | null;
  sourceEnd?: number | null;
  docVersion?: string | null;
}

export interface ProductionToolExecution {
  tool: string;
  status: 'success' | 'degraded' | 'failed' | 'blocked';
  durationMs: number;
  evidenceCount: number;
  fallback?: string;
  error?: string;
}

export interface ProductionGeneratedArtifact {
  id: string;
  title: string;
  kind: string;
  status: string;
}

export const ProductionWorkflowState = Annotation.Root({
  threadId: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  projectId: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  collaborationProjectId: Annotation<string | undefined>({
    reducer: (_previous, next) => next,
    default: () => undefined,
  }),
  userId: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  /**
   * 队列／多实例恢复时携带的租户上下文。旧 checkpoint 没有该字段时仍按
   * userId 兼容读取；新工作流必须在创建时写入，避免 Worker 丢失租户边界。
   */
  tenantId: Annotation<string | undefined>({
    reducer: (_previous, next) => next,
    default: () => undefined,
  }),
  runId: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  orchestrationParentRunId: Annotation<string | undefined>({
    reducer: (_previous, next) => next,
    default: () => undefined,
  }),
  pluginKeys: Annotation<string[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  pluginTools: Annotation<string[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  brief: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  processType: Annotation<ProductionProcessType>({
    reducer: (_previous, next) => next,
    default: () => 'sequential',
  }),
  /** 旧检查点继续走 executeBatch；新任务按岗位分别检查点。 */
  workflowVersion: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 1,
  }),
  currentRole: Annotation<ProductionRole>({
    reducer: (_previous, next) => next,
    default: () => 'product',
  }),
  parallelRole: Annotation<ProductionRole | null>({
    reducer: (_previous, next) => next,
    default: () => null,
  }),
  selectedRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [...PRODUCTION_ROLES],
  }),
  executionBatches: Annotation<ProductionRole[][]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  batchIndex: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 0,
  }),
  currentBatch: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  batchRoleCursor: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 0,
  }),
  rolePhase: Annotation<'idle' | 'generated'>({
    reducer: (_previous, next) => next,
    default: () => 'idle',
  }),
  currentRoleModelError: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  completedRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  stageIndex: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 0,
  }),
  stepCount: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 0,
  }),
  maxSteps: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 18,
  }),
  approvalMode: Annotation<ProductionWorkflowApprovalMode>({
    reducer: (_previous, next) => next,
    default: () => 'auto',
  }),
  approvalRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  riskApprovalThreshold: Annotation<ProductionRiskLevel>({
    reducer: (_previous, next) => next,
    default: () => 'high',
  }),
  pendingApprovalRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  rerunRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  qualityBlockedRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  staleRoles: Annotation<ProductionRole[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  revisionNumber: Annotation<number>({
    reducer: (_previous, next) => next,
    default: () => 1,
  }),
  followupExecutionId: Annotation<string | undefined>({
    reducer: (_previous, next) => next,
    default: () => undefined,
  }),
  revisionHistory: Annotation<ProductionRevisionRecord[]>({
    reducer: (_previous, next) => next,
    default: () => [],
  }),
  status: Annotation<ProductionWorkflowStatus>({
    reducer: (_previous, next) => next,
    default: () => 'running',
  }),
  approval: Annotation<WorkflowApproval>({
    reducer: (_previous, next) => next,
    default: () => null,
  }),
  /** Tenant project editor who made the latest human approval decision. */
  approvalActorUserId: Annotation<string | null>({
    reducer: (_previous, next) => next,
    default: () => null,
  }),
  approvalDecidedAt: Annotation<string | null>({
    reducer: (_previous, next) => next,
    default: () => null,
  }),
  feedback: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  supplementalMaterials: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
  results: Annotation<Partial<Record<ProductionRole, ProductionStageResult>>>({
    reducer: (previous, next) => ({ ...previous, ...next }),
    default: () => ({}),
  }),
  error: Annotation<string>({
    reducer: (_previous, next) => next,
    default: () => '',
  }),
});

export type ProductionWorkflowStateType = typeof ProductionWorkflowState.State;
