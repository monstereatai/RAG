import { authRequest } from '@/services/rag-admin/api';

export type V2RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface V2Capabilities {
  entryVersion: 'v2';
  enabled: boolean;
  defaultEntry: string;
  orchestration: string[];
  workerModes: string[];
  executors: Array<{ id: string; capabilities: string[] }>;
  budgets: Record<string, number>;
  controls: string[];
  note?: string;
}

export interface V2TaskState {
  task: {
    taskId: string;
    taskType: string;
    executor: string;
    agentRole?: string;
    objective: string;
    dependsOn: string[];
    workerMode: string;
    status: V2RunStatus | 'pending' | 'ready';
  };
  attempts: number;
  artifactId?: string;
  childRun?: Record<string, unknown>;
  error?: string;
  updatedAt: string;
}

export interface V2RunRecord {
  runId: string;
  traceId: string;
  threadId: string;
  entryVersion: 'v2';
  status: V2RunStatus;
  plan: {
    planId: string;
    planVersion: number;
    schemaVersion: string;
    objective: string;
    taskType: string;
    orchestration: {
      coordinator: string;
      execution: string;
      scheduler: string;
      planner?: string;
      strategyChain?: string[];
    };
    tasks: V2TaskState['task'][];
    completionCriteria: string[];
  };
  taskStates: Record<string, V2TaskState>;
  artifacts: Record<string, Record<string, unknown>>;
  budget: {
    limits: Record<string, number>;
    used: Record<string, number>;
    startedAt: string;
    deadlineAt: string;
  };
  result?: unknown;
  error?: string;
  failureAttribution?: string;
  createdAt: string;
  updatedAt: string;
  cancellationReason?: string;
}

export interface V2RunEvent {
  id: string;
  sequence: number;
  eventType: string;
  actor: string;
  taskId?: string | null;
  createdAt: string;
  payload: unknown;
}

export interface StartV2RunInput {
  objective: string;
  taskType?: string;
  context?: Record<string, unknown>;
  options: {
    planningMode: 'auto' | 'rules' | 'llm';
    allowDynamicReplanning: boolean;
    approvalMode: 'policy' | 'always';
  };
}

function unwrap<T>(response: unknown): T {
  let value = response;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!value || typeof value !== 'object') return value as T;
    const record = value as Record<string, unknown>;
    if ('available' in record) {
      if (record.available !== true) {
        throw new Error(
          typeof record.error === 'string'
            ? record.error
            : `V2 接口暂不可用（HTTP ${String(record.status ?? '未知')}）`,
        );
      }
      value = record.data;
      continue;
    }
    if (
      'data' in record &&
      ('code' in record || Object.keys(record).length === 1)
    ) {
      value = record.data;
      continue;
    }
    return value as T;
  }
  return value as T;
}

async function requestV2<T>(
  path: string,
  options?: Parameters<typeof authRequest>[1],
) {
  return unwrap<T>(
    await authRequest<unknown>(`/api/admin/agent-ops/v2${path}`, options),
  );
}

export function getV2Capabilities() {
  return requestV2<V2Capabilities>('/capabilities');
}

export function startV2Run(input: StartV2RunInput) {
  return requestV2<{ runId: string; status: V2RunStatus; planId: string }>(
    '/runs',
    {
      method: 'POST',
      data: input,
    },
  );
}

export function getV2Run(runId: string) {
  return requestV2<V2RunRecord>(`/runs/${encodeURIComponent(runId)}`);
}

export function getV2RunEvents(runId: string) {
  return requestV2<V2RunEvent[]>(`/runs/${encodeURIComponent(runId)}/events`, {
    params: { limit: 200 },
  });
}

export function resumeV2Run(
  runId: string,
  body: { approval?: 'approved' | 'rejected'; feedback?: string } = {},
) {
  return requestV2RunAction(runId, 'resume', body);
}

export function cancelV2Run(runId: string, reason: string) {
  return requestV2RunAction(runId, 'cancel', { reason });
}

function requestV2RunAction(
  runId: string,
  action: 'resume' | 'cancel',
  data: unknown,
) {
  return requestV2<V2RunRecord>(
    `/runs/${encodeURIComponent(runId)}/${action}`,
    {
      method: 'POST',
      data,
    },
  );
}
