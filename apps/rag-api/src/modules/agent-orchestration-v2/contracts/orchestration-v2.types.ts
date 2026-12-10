import { z } from 'zod';

export const V2_ENTRY_VERSION = 'v2' as const;

export const taskTypeSchema = z.enum([
  'rag_qa',
  'research',
  'analysis',
  'tool_task',
  'workflow',
  'coding_task',
  'multi_agent',
]);
export type V2TaskType = z.infer<typeof taskTypeSchema>;

export const executorIdSchema = z.enum([
  'rag_v2',
  'loop',
  'workflow',
  'coding_task',
]);
export type V2ExecutorId = z.infer<typeof executorIdSchema>;

export const workerModeSchema = z.enum(['direct', 'react']);
export type V2WorkerMode = z.infer<typeof workerModeSchema>;

export const orchestrationStrategySchema = z.enum([
  'direct',
  'plan_execute',
  'super_agent',
  'react',
  'workflow',
]);
export type V2OrchestrationStrategy = z.infer<
  typeof orchestrationStrategySchema
>;

export const workerRoleSchema = z.enum([
  'generalist',
  'researcher',
  'planner',
  'analyst',
  'product_analyst',
  'risk_analyst',
  'market_analyst',
  'technical_analyst',
  'compliance_analyst',
  'customer_analyst',
  'synthesizer',
  'reviewer',
]);
export type V2WorkerRole = z.infer<typeof workerRoleSchema>;

export const orchestrationBudgetSchema = z
  .object({
    maxSteps: z.number().int().min(1).max(200),
    maxModelCalls: z.number().int().min(0).max(200),
    maxToolCalls: z.number().int().min(0).max(500),
    maxDelegations: z.number().int().min(0).max(100),
    maxRetries: z.number().int().min(0).max(20),
    maxReplans: z.number().int().min(0).max(10),
    maxTokens: z.number().int().min(1).max(2_000_000),
    maxCost: z.number().min(0).max(10_000),
    maxDurationMs: z.number().int().min(1_000).max(3_600_000),
    maxParallelTasks: z.number().int().min(1).max(32),
    maxGraphNodes: z.number().int().min(1).max(100),
  })
  .strict();
export type OrchestrationBudget = z.infer<typeof orchestrationBudgetSchema>;

export const taskClassificationSchema = z
  .object({
    taskType: taskTypeSchema,
    complexity: z.enum(['simple', 'moderate', 'complex']),
    needsRetrieval: z.boolean(),
    needsTools: z.boolean(),
    needsMultipleWorkers: z.boolean(),
    needsHumanApproval: z.boolean(),
    requiredCapabilities: z.array(z.string().min(1).max(64)).max(16),
    confidence: z.number().min(0).max(1),
    reasonCode: z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/),
  })
  .strict();
export type TaskClassification = z.infer<typeof taskClassificationSchema>;

export const plannedTaskSchema = z
  .object({
    taskId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
    taskType: z.string().min(1).max(64),
    executor: executorIdSchema,
    agentRole: workerRoleSchema.optional(),
    objective: z.string().trim().min(1).max(8_000),
    dependsOn: z.array(z.string().min(1).max(64)).max(100),
    workerMode: workerModeSchema,
    inputRefs: z.array(z.string().min(1).max(128)).max(100),
    input: z.record(z.string(), z.unknown()).default({}),
    outputSchema: z.record(z.string(), z.unknown()).default({}),
    retryPolicy: z
      .object({
        maxRetries: z.number().int().min(0).max(5),
        retryableErrors: z.array(z.string().min(1).max(64)).max(16),
      })
      .strict(),
    approvalPolicy: z
      .object({
        required: z.boolean(),
        reason: z.string().max(500).optional(),
      })
      .strict(),
    status: z.enum([
      'pending',
      'ready',
      'running',
      'completed',
      'failed',
      'blocked',
      'waiting_approval',
      'cancelled',
    ]),
  })
  .strict();
export type PlannedTask = z.infer<typeof plannedTaskSchema>;

export const executionPlanV2Schema = z
  .object({
    planId: z.string().uuid(),
    planVersion: z.number().int().min(1),
    schemaVersion: z.literal('2.0'),
    objective: z.string().trim().min(1).max(10_000),
    taskType: taskTypeSchema,
    classification: taskClassificationSchema,
    orchestration: z
      .object({
        coordinator: z.enum(['none', 'supervisor']),
        execution: z.enum(['direct', 'plan_execute']),
        scheduler: z.enum(['single', 'dag']),
        planner: z.enum(['deterministic', 'model', 'model_fallback']),
        strategyChain: z.array(orchestrationStrategySchema).min(1).max(5),
      })
      .strict(),
    tasks: z.array(plannedTaskSchema).min(1).max(100),
    budget: orchestrationBudgetSchema,
    completionCriteria: z.array(z.string().min(1).max(500)).min(1).max(32),
  })
  .strict();
export type ExecutionPlanV2 = z.infer<typeof executionPlanV2Schema>;

export function deriveV2StrategyChain(input: {
  coordinator: 'none' | 'supervisor';
  execution: 'direct' | 'plan_execute';
  tasks: PlannedTask[];
}): V2OrchestrationStrategy[] {
  const strategies: V2OrchestrationStrategy[] = [];
  if (input.execution === 'plan_execute') strategies.push('plan_execute');
  if (input.coordinator === 'supervisor') strategies.push('super_agent');
  if (input.tasks.some((task) => task.executor === 'loop')) {
    strategies.push('react');
  }
  if (input.tasks.some((task) => task.executor === 'workflow')) {
    strategies.push('workflow');
  }
  if (strategies.length === 0) strategies.push('direct');
  return strategies;
}

export const startRunRequestSchema = z
  .object({
    objective: z.string().trim().min(1).max(10_000),
    taskType: taskTypeSchema.optional(),
    context: z.record(z.string(), z.unknown()).default({}),
    options: z
      .object({
        planningMode: z.enum(['auto', 'rules', 'llm']).default('auto'),
        allowDynamicReplanning: z.boolean().default(true),
        approvalMode: z.enum(['policy', 'always']).default('policy'),
      })
      .strict()
      .default({
        planningMode: 'auto',
        allowDynamicReplanning: true,
        approvalMode: 'policy',
      }),
    budget: orchestrationBudgetSchema.partial().optional(),
    idempotencyKey: z.string().min(8).max(128).optional(),
  })
  .strict();
export type StartRunRequest = z.infer<typeof startRunRequestSchema>;

export const resumeRunRequestSchema = z
  .object({
    approval: z.enum(['approved', 'rejected']).optional(),
    feedback: z.string().max(4_000).optional(),
  })
  .strict();
export type ResumeRunRequest = z.infer<typeof resumeRunRequestSchema>;

export const cancelRunRequestSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict();

export type V2RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface V2Artifact {
  artifactId: string;
  taskId: string;
  artifactType: string;
  schemaVersion: '2.0';
  content: unknown;
  sourceRefs: string[];
  createdAt: string;
  producer: V2ExecutorId;
  validationStatus: 'passed';
  revision: number;
}

export interface V2RunBudgetState {
  limits: OrchestrationBudget;
  used: {
    steps: number;
    modelCalls: number;
    toolCalls: number;
    delegations: number;
    retries: number;
    replans: number;
    tokens: number;
    estimatedCostUsd: number;
  };
  startedAt: string;
  deadlineAt: string;
}

export interface V2RunTaskState {
  task: PlannedTask;
  attempts: number;
  approvalDecision?: 'approved' | 'rejected';
  approvalFeedback?: string;
  artifactId?: string;
  childRun?: Record<string, unknown>;
  error?: string;
  evaluation?: Record<string, unknown>;
  updatedAt: string;
}

export interface V2RunRecord {
  runId: string;
  traceId: string;
  threadId: string;
  entryVersion: typeof V2_ENTRY_VERSION;
  userId: string;
  tenantId: string;
  plan: ExecutionPlanV2;
  taskStates: Record<string, V2RunTaskState>;
  artifacts: Record<string, V2Artifact>;
  status: V2RunStatus;
  result?: unknown;
  error?: string;
  failureAttribution?: string;
  allowDynamicReplanning: boolean;
  approvalMode: 'policy' | 'always';
  createdAt: string;
  updatedAt: string;
  budget: V2RunBudgetState;
  cancellationReason?: string;
}

export interface V2ActorContext {
  userId: string;
  tenantId: string;
  roles: string[];
  departmentIds: string[];
}

export interface V2ExecutorInput {
  run: V2RunRecord;
  task: PlannedTask;
  actor: V2ActorContext;
  inputs: V2Artifact[];
  signal: AbortSignal;
  approval?: 'approved' | 'rejected';
  feedback?: string;
  onCheckpoint: (childRun: Record<string, unknown>) => Promise<void>;
  onChildUsage: (childRunId: string) => Promise<void>;
  onEvent: (
    eventType: string,
    taskId?: string,
    payload?: Record<string, unknown>,
  ) => Promise<void>;
}

export interface V2ExecutorResult {
  status: 'completed' | 'waiting_approval' | 'blocked' | 'failed';
  artifactType: string;
  content?: unknown;
  sourceRefs?: string[];
  childRun?: Record<string, unknown>;
  error?: string;
  attribution?: string;
}

export interface V2Executor {
  readonly id: V2ExecutorId;
  readonly capabilities: string[];
  execute(input: V2ExecutorInput): Promise<V2ExecutorResult>;
  cancel?(input: V2ExecutorInput, reason?: string): Promise<void>;
}
