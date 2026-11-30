export type RuntimeExecutorId = 'rag' | 'loop' | 'workflow' | 'coding_task';

export type RuntimeCapabilityKey =
  | 'streaming'
  | 'checkpointedResume'
  | 'approvalGate'
  | 'cancellation'
  | 'multiRoleDag'
  | 'sandboxExecution'
  | 'asyncQueue';

export type RuntimeCapabilities = Record<RuntimeCapabilityKey, boolean>;

export type RuntimeRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'revision_required'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface RuntimeActorContext {
  userId: string;
  tenantId?: string;
  threadId?: string;
}

export interface RuntimeEvent {
  id?: string;
  sequence?: number;
  eventType: string;
  actor?: string;
  timestamp?: string;
  payload?: unknown;
}

export interface RuntimeDegradationInfo {
  requestedCapabilities: RuntimeCapabilityKey[];
  missingCapabilities: RuntimeCapabilityKey[];
  reason: string;
}

export interface RuntimeStartInput {
  actor: RuntimeActorContext;
  objective?: string;
  requiredCapabilities?: RuntimeCapabilityKey[];
  preferredExecutor?: RuntimeExecutorId;
  allowDegradation?: boolean;
  onEvent?: (event: RuntimeEvent) => void;
  payload: Record<string, unknown>;
}

export interface RuntimeStatusInput {
  actor: RuntimeActorContext;
  runId?: string;
  threadId?: string;
  taskId?: string;
  omitEvents?: boolean;
}

export interface RuntimeCancelInput {
  actor: RuntimeActorContext;
  runId?: string;
  threadId?: string;
  taskId?: string;
  reason?: string;
  expectedRunId?: string;
}

export interface RuntimeResumeInput {
  actor: RuntimeActorContext;
  runId?: string;
  threadId?: string;
  taskId?: string;
  onEvent?: (event: RuntimeEvent) => void;
  payload?: Record<string, unknown>;
}

export interface RuntimeExecutionResult {
  executor: RuntimeExecutorId;
  status: RuntimeRunStatus;
  rawStatus: string;
  runId?: string;
  threadId?: string;
  taskId?: string;
  summary?: string;
  output?: unknown;
  events?: RuntimeEvent[];
  capabilities: RuntimeCapabilities;
  degraded?: RuntimeDegradationInfo;
}

export type RuntimeErrorCode =
  | 'INVALID_INPUT'
  | 'UNSUPPORTED_CAPABILITY'
  | 'EXECUTOR_NOT_FOUND'
  | 'NOT_RESUMABLE'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'EXECUTION_FAILED'
  | 'CANCELLED';

export class RuntimeAdapterError extends Error {
  constructor(
    readonly code: RuntimeErrorCode,
    message: string,
    readonly executor?: RuntimeExecutorId,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RuntimeAdapterError';
  }
}

export interface RuntimeAdapter {
  readonly id: RuntimeExecutorId;
  readonly capabilities: RuntimeCapabilities;
  start(input: RuntimeStartInput): Promise<RuntimeExecutionResult>;
  status(input: RuntimeStatusInput): Promise<RuntimeExecutionResult>;
  cancel(input: RuntimeCancelInput): Promise<RuntimeExecutionResult>;
  resume(input: RuntimeResumeInput): Promise<RuntimeExecutionResult>;
}
