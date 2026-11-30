import React from 'react';
import {
  cancelProductionWorkflow,
  getAgentTasks,
  getProductionWorkflow,
  resumeProductionWorkflow,
  retryAgentTask,
  unwrapData,
} from '../../agent-ops/service';
import {
  cancelProductionWorkspaceCodingTask,
  getProductionWorkspaceCodingTask,
  resumeProductionWorkspaceCodingTask,
  reviewProductionWorkspaceCodingTask,
} from '../../agent-ops/workspace-service';
import type { ProductionCodingTask } from '../../agent-ops/workflow-detail/workflow-detail-shared';
import type {
  ProductionCodingVerification,
  ProductionQAReport,
} from '../../agent-ops/workflow-detail/workflow-detail-shared';
import type { ProductionWorkflow } from '../../agent-ops/service';
import { requireAvailableWorkbenchRead } from '../qa-ops-controller-utils';

export type WorkbenchTaskSource = 'agent-task' | 'coding-task' | 'workflow';
export type WorkbenchTaskStatus =
  | 'queued'
  | 'running'
  | 'approval'
  | 'input'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown';

export interface WorkbenchTask {
  id: string;
  threadId: string;
  source: WorkbenchTaskSource;
  title: string;
  description?: string;
  rawStatus: string;
  status: WorkbenchTaskStatus;
  summary?: string;
  error?: string;
  role?: string;
  taskType?: string;
  updatedAt?: string;
  createdAt?: string;
  parentTaskId?: string | null;
  parentRunId?: string | null;
  artifactId?: string;
  outputArtifactId?: string | null;
  verification?: ProductionCodingVerification | ProductionQAReport | null;
  attempt?: number;
  lastCompletedStep?: number;
  eventTypes?: Array<{ sequence: number; type: string; createdAt: string }>;
  workflow?: Pick<
    ProductionWorkflow,
    | 'currentRole'
    | 'stageIndex'
    | 'stepCount'
    | 'maxSteps'
    | 'pendingApprovalRoles'
    | 'results'
    | 'revisionNumber'
    | 'revisionHistory'
  >;
}

export interface WorkbenchTaskSnapshot {
  threadId: string;
  tasks: WorkbenchTask[];
  loading: boolean;
  error?: string;
}

export interface WorkbenchTaskPanelViewState {
  openTaskKeys: string[];
  activeTaskKey?: string;
  lastSeenAtByTask: Record<string, string>;
  statusFilter?: WorkbenchTaskStatus | 'all';
  sourceFilter?: WorkbenchTaskSource | 'all';
}

type AgentTaskRecord = {
  id: string;
  threadId: string;
  runId?: string | null;
  taskType?: string;
  title?: string;
  description?: string;
  role?: string;
  status?: string;
  resultSummary?: string | null;
  errorMessage?: string | null;
  updatedAt?: string;
  createdAt?: string;
};

const activeStatuses = new Set(['queued', 'pending', 'running', 'in_progress']);

export function mapWorkbenchTaskStatus(status?: string): WorkbenchTaskStatus {
  switch ((status ?? '').toLowerCase()) {
    case 'queued':
    case 'pending':
      return 'queued';
    case 'running':
    case 'in_progress':
      return 'running';
    case 'pending_approval':
    case 'waiting_approval':
    case 'waiting_review':
    case 'waiting_reconciliation':
    case 'blocked':
      return 'approval';
    case 'waiting_human_input':
    case 'waiting_input':
    case 'awaiting_input':
      return 'input';
    case 'completed':
    case 'approved':
      return 'completed';
    case 'failed':
    case 'verification_failed':
    case 'budget_exceeded':
    case 'rejected':
      return 'failed';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

export const WORKBENCH_TASK_STATUS_LABELS: Record<WorkbenchTaskStatus, string> = {
  queued: '排队中',
  running: '执行中',
  approval: '等待处理',
  input: '等待人工输入',
  completed: '已完成',
  failed: '已失败',
  cancelled: '已取消',
  unknown: '状态未知',
};

function toAgentTask(value: AgentTaskRecord, threadId: string): WorkbenchTask {
  const status = value.status ?? '';
  return {
    id: value.id,
    threadId,
    source: 'agent-task',
    title: value.title || value.role || 'Agent 任务',
    description: value.description,
    rawStatus: status,
    status: mapWorkbenchTaskStatus(status),
    summary: value.resultSummary ?? undefined,
    error: value.errorMessage ?? undefined,
    role: value.role,
    taskType: value.taskType,
    updatedAt: value.updatedAt,
    createdAt: value.createdAt,
  };
}

function toCodingTask(value: ProductionCodingTask, threadId: string): WorkbenchTask {
  const status = String(value.status ?? '');
  return {
    id: value.taskId,
    threadId,
    source: 'coding-task',
    title: value.taskType === 'verify' ? '工作区验证任务' : '工作区编码任务',
    role: value.role,
    taskType: value.taskType,
    rawStatus: status,
    status: mapWorkbenchTaskStatus(status),
    summary: value.summary ?? undefined,
    error: value.failureReason ?? value.error ?? undefined,
    updatedAt: value.updatedAt,
    createdAt: value.createdAt,
    parentTaskId: value.parentTaskId,
    parentRunId: value.parentRunId,
    artifactId: value.artifactId,
    outputArtifactId: value.outputArtifactId,
    verification: value.verification,
    attempt: value.attempt,
    lastCompletedStep: value.lastCompletedStep,
    // Event payloads can contain prompts, source text, or credentials. Keep only
    // the event type and timestamp returned by the server.
    eventTypes: (value.events ?? [])
      .filter((event) => event.eventType.startsWith('task.'))
      .map((event) => ({
        sequence: event.sequence,
        type: event.eventType,
        createdAt: event.createdAt,
      })),
  };
}

function toWorkflowTask(value: ProductionWorkflow, threadId: string): WorkbenchTask {
  const status = String(value.status ?? '');
  return {
    id: `workflow:${threadId}`,
    threadId,
    source: 'workflow',
    title: '产研工作流',
    description: value.brief,
    rawStatus: status,
    status: mapWorkbenchTaskStatus(status),
    summary: value.error || undefined,
    workflow: {
      currentRole: value.currentRole,
      stageIndex: value.stageIndex,
      stepCount: value.stepCount,
      maxSteps: value.maxSteps,
      pendingApprovalRoles: value.pendingApprovalRoles ?? [],
      results: value.results ?? {},
      revisionNumber: value.revisionNumber,
      revisionHistory: value.revisionHistory ?? [],
    },
  };
}

function asAgentTasks(value: unknown): AgentTaskRecord[] {
  const data = unwrapData<unknown>(value);
  const rows = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { tasks?: unknown }).tasks)
      ? (data as { tasks: unknown[] }).tasks
      : [];
  return rows.filter(
    (item): item is AgentTaskRecord =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as AgentTaskRecord).id === 'string' &&
      typeof (item as AgentTaskRecord).threadId === 'string',
  );
}

export function buildWorkbenchTasks(input: {
  threadId: string;
  agentTasks?: AgentTaskRecord[];
  codingTasks?: ProductionCodingTask[];
  workflow?: ProductionWorkflow | null;
}): WorkbenchTask[] {
  const { threadId } = input;
  const tasks = (input.agentTasks ?? [])
    .filter((task) => task.threadId === threadId && task.taskType !== 'coding_task')
    .map((task) => toAgentTask(task, threadId));
  tasks.push(
    ...(input.codingTasks ?? [])
      .filter((task) => task.threadId === threadId)
      .map((task) => toCodingTask(task, threadId)),
  );
  if (input.workflow?.threadId === threadId) {
    tasks.push(toWorkflowTask(input.workflow, threadId));
  }
  return tasks.sort((left, right) =>
    (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''),
  );
}

const TASK_POLL_INTERVAL = 2_500;
const IDLE_POLL_INTERVAL = 15_000;
const HIDDEN_POLL_INTERVAL = 30_000;
const MAX_POLL_BACKOFF = 30_000;
const CODING_TASK_CONCURRENCY = 3;

function isTerminalTaskStatus(status?: string | null) {
  return [
    'completed',
    'approved',
    'failed',
    'verification_failed',
    'budget_exceeded',
    'rejected',
    'cancelled',
    'canceled',
  ].includes((status ?? '').toLowerCase());
}

export function getWorkbenchTaskPollDelay(
  snapshot: WorkbenchTaskSnapshot,
  threadId: string,
  visibility: 'visible' | 'hidden',
  failures = 0,
) {
  if (
    failures === 0 &&
    snapshot.threadId === threadId &&
    snapshot.tasks.length > 0 &&
    snapshot.tasks.every((task) => isTerminalTaskStatus(task.rawStatus))
  ) {
    return undefined;
  }
  if (visibility === 'hidden') return HIDDEN_POLL_INTERVAL;
  const tasks = snapshot.threadId === threadId ? snapshot.tasks : [];
  const hasActiveTask = tasks.some((task) =>
    activeStatuses.has(task.rawStatus.toLowerCase()),
  );
  const baseDelay = hasActiveTask ? TASK_POLL_INTERVAL : IDLE_POLL_INTERVAL;
  return Math.min(baseDelay * 2 ** failures, MAX_POLL_BACKOFF);
}

async function mapSettledWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(values.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), values.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < values.length) {
        const index = cursor++;
        try {
          results[index] = { status: 'fulfilled', value: await mapper(values[index]) };
        } catch (reason) {
          results[index] = { status: 'rejected', reason };
        }
      }
    }),
  );
  return results;
}

function getHttpStatus(error: unknown) {
  if (!error || typeof error !== 'object') return undefined;
  const value = error as {
    status?: unknown;
    response?: { status?: unknown };
  };
  const status = value.response?.status ?? value.status;
  return typeof status === 'number' ? status : undefined;
}

export function classifyWorkbenchTaskReadError(
  error: unknown,
  offline = typeof navigator !== 'undefined' && !navigator.onLine,
) {
  const status = getHttpStatus(error);
  if (status === 404) return '任务接口未找到（404），请确认任务仍存在。';
  if (status === 401 || status === 403) return '当前账号无权读取这些任务。';
  if (offline || error instanceof TypeError) return '网络连接失败，恢复后将自动重试。';
  return '任务状态暂时无法读取，将稍后重试。';
}

export function useWorkbenchTasks(threadId?: string) {
  const [snapshot, setSnapshot] = React.useState<WorkbenchTaskSnapshot>({
    threadId: '',
    tasks: [],
    loading: false,
  });
  const [actionBusy, setActionBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string>();
  const requestVersion = React.useRef(0);
  const activeRequest = React.useRef<AbortController>(undefined);
  const actionLock = React.useRef(false);
  const snapshotRef = React.useRef(snapshot);
  const pollingFailures = React.useRef(0);
  snapshotRef.current = snapshot;

  const refresh = React.useCallback(async () => {
    if (!threadId || activeRequest.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    activeRequest.current = controller;
    const publish = (next: WorkbenchTaskSnapshot) => {
      snapshotRef.current = next;
      setSnapshot(next);
    };
    const previous = snapshotRef.current.threadId === threadId
      ? snapshotRef.current.tasks
      : [];
    try {
      const [agentResult, workflowResult] = await Promise.allSettled([
        getAgentTasks(threadId, signal).then(requireAvailableWorkbenchRead),
        getProductionWorkflow(threadId, signal)
          .then(requireAvailableWorkbenchRead)
          .catch((error: unknown) => {
            if (getHttpStatus(error) === 404) return null;
            throw error;
          }),
      ]);
      if (signal.aborted) return;

      const agentTasks =
        agentResult.status === 'fulfilled'
          ? asAgentTasks(agentResult.value).filter((task) => task.threadId === threadId)
          : [];
      const codingRecords = agentTasks.filter((task) => task.taskType === 'coding_task');
      const previousCodingById = new Map(
        previous
          .filter((task) => task.source === 'coding-task')
          .map((task) => [task.id, task]),
      );
      // Skip detail fetches for coding tasks that already reached a terminal status.
      const codingRecordsToFetch = codingRecords.filter((task) => {
        if (!isTerminalTaskStatus(task.status)) return true;
        return !previousCodingById.has(task.id);
      });
      const codingResults = await mapSettledWithConcurrency(
        codingRecordsToFetch,
        CODING_TASK_CONCURRENCY,
        (task) => {
          signal.throwIfAborted();
          return getProductionWorkspaceCodingTask(threadId, task.id, signal)
            .then(requireAvailableWorkbenchRead);
        },
      );
      if (signal.aborted) return;
      const fetchedCodingTasks = codingResults.flatMap((result) => {
        if (result.status !== 'fulfilled') return [];
        const value = unwrapData<ProductionCodingTask | null>(result.value);
        return value?.taskId && value.threadId === threadId ? [value] : [];
      });
      const reusedTerminalCoding = codingRecords.flatMap((task) => {
        if (codingRecordsToFetch.some((item) => item.id === task.id)) return [];
        const previousTask = previousCodingById.get(task.id);
        return previousTask ? [previousTask] : [];
      });
      const workflow =
        workflowResult.status === 'fulfilled'
          ? unwrapData<ProductionWorkflow | null>(workflowResult.value)
          : null;
      const failedResults = [
        ...(agentResult.status === 'rejected' ? [agentResult.reason] : []),
        ...(workflowResult.status === 'rejected' ? [workflowResult.reason] : []),
        ...codingResults.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : [],
        ),
      ];
      const failedCodingIds = new Set(codingRecordsToFetch.flatMap((task, index) =>
        codingResults[index]?.status === 'rejected' ? [task.id] : [],
      ));
      const stale = previous.filter((task) => {
        if (task.source === 'workflow') return workflowResult.status === 'rejected';
        if (task.source === 'coding-task' && reusedTerminalCoding.some((item) => item.id === task.id)) {
          return false;
        }
        return agentResult.status === 'rejected' ||
          (task.source === 'coding-task' && failedCodingIds.has(task.id));
      });
      publish({
        threadId,
        tasks: [
          ...buildWorkbenchTasks({
            threadId,
            agentTasks,
            codingTasks: fetchedCodingTasks,
            workflow,
          }),
          ...reusedTerminalCoding,
          ...stale,
        ],
        loading: false,
        error: failedResults.length
          ? classifyWorkbenchTaskReadError(failedResults[0])
          : undefined,
      });
      pollingFailures.current = failedResults.length
        ? pollingFailures.current + 1
        : 0;
    } catch {
      if (!signal.aborted) {
        pollingFailures.current += 1;
        publish({
          threadId,
          tasks: previous,
          loading: false,
          error: classifyWorkbenchTaskReadError(undefined),
        });
      }
    } finally {
      if (activeRequest.current === controller) activeRequest.current = undefined;
    }
  }, [threadId]);

  React.useEffect(() => {
    const version = ++requestVersion.current;
    pollingFailures.current = 0;
    setActionError(undefined);
    if (!threadId) {
      setSnapshot({ threadId: '', tasks: [], loading: false });
      return;
    }
    let active = true;
    let timer: number | undefined;
    setSnapshot((current) => ({
      threadId,
      tasks: current.threadId === threadId ? current.tasks : [],
      loading: true,
    }));
    const clearTimer = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };
    const nextDelay = () => {
      return getWorkbenchTaskPollDelay(
        snapshotRef.current,
        threadId,
        document.visibilityState === 'hidden' ? 'hidden' : 'visible',
        pollingFailures.current,
      );
    };
    const schedule = () => {
      clearTimer();
      const delay = nextDelay();
      if (!active || delay === undefined) return;
      timer = window.setTimeout(async () => {
        timer = undefined;
        if (!active) return;
        if (document.visibilityState !== 'hidden') await refresh();
        schedule();
      }, delay);
    };
    const onVisibilityChange = () => {
      clearTimer();
      if (document.visibilityState === 'hidden') {
        schedule();
        return;
      }
      void refresh().finally(schedule);
    };
    void refresh().finally(schedule);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      clearTimer();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      activeRequest.current?.abort();
      activeRequest.current = undefined;
      requestVersion.current = Math.max(requestVersion.current, version + 1);
    };
  }, [refresh, threadId]);

  const runAction = React.useCallback(
    async (
      task: WorkbenchTask,
      action: 'cancel' | 'resume' | 'approve' | 'reject' | 'retry',
      comment?: string,
    ) => {
      if (!threadId || task.threadId !== threadId) return;
      const actionRequestVersion = requestVersion.current;
      if (action === 'reject' && !comment?.trim()) {
        setActionError('驳回前请填写原因。');
        return;
      }
      if (actionLock.current) return;
      actionLock.current = true;
      setActionBusy(true);
      setActionError(undefined);
      try {
        if (task.source === 'workflow') {
          if (action === 'cancel') await cancelProductionWorkflow(threadId);
          else if (action === 'approve' || action === 'reject') {
            await resumeProductionWorkflow(threadId, {
              approval: action === 'approve' ? 'approved' : 'rejected',
              feedback: action === 'reject' ? comment : undefined,
            });
          }
        } else if (task.source === 'coding-task') {
          if (action === 'cancel') await cancelProductionWorkspaceCodingTask(threadId, task.id);
          else if (action === 'resume') await resumeProductionWorkspaceCodingTask(threadId, task.id);
          else if (action === 'approve' || action === 'reject') {
            await reviewProductionWorkspaceCodingTask(threadId, task.id, {
              reviewId: crypto.randomUUID(),
              decision: action === 'approve' ? 'approved' : 'rejected',
              comment: action === 'reject' ? comment : undefined,
            });
          }
        } else if (action === 'retry') {
          await retryAgentTask(task.id);
        }
        if (requestVersion.current === actionRequestVersion) await refresh();
      } catch {
        if (requestVersion.current === actionRequestVersion) {
          setActionError('操作未完成，请稍后重试');
        }
      } finally {
        actionLock.current = false;
        setActionBusy(false);
      }
    },
    [refresh, threadId],
  );

  const matchesThread = snapshot.threadId === (threadId ?? '');
  return {
    threadId: threadId ?? '',
    tasks: matchesThread ? snapshot.tasks : [],
    loading: Boolean(threadId) && (!matchesThread || snapshot.loading),
    error: matchesThread ? snapshot.error : undefined,
    actionError,
    actionBusy,
    refresh,
    runAction,
  };
}

export function canRunWorkbenchTaskAction(
  task: WorkbenchTask,
  action: 'cancel' | 'resume' | 'approve' | 'reject' | 'retry',
) {
  if (task.source === 'workflow') {
    if (action === 'cancel') return task.rawStatus === 'running';
    if (action === 'approve' || action === 'reject') {
      return task.rawStatus === 'pending_approval';
    }
    return false;
  }
  if (task.source === 'coding-task') {
    if (action === 'cancel') return activeStatuses.has(task.rawStatus);
    if (action === 'resume') return ['failed', 'blocked'].includes(task.rawStatus);
    if (action === 'approve' || action === 'reject') {
      return task.rawStatus === 'waiting_review';
    }
    return false;
  }
  if (action === 'retry') return task.rawStatus === 'failed';
  return false;
}
