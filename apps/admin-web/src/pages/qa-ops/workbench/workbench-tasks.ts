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
import type { ProductionWorkflow } from '../../agent-ops/service';

export type WorkbenchTaskSource = 'agent-task' | 'coding-task' | 'workflow';
export type WorkbenchTaskStatus =
  | 'queued'
  | 'running'
  | 'approval'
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
  updatedAt?: string;
  attempt?: number;
  lastCompletedStep?: number;
  eventTypes?: Array<{ sequence: number; type: string; createdAt: string }>;
}

export interface WorkbenchTaskSnapshot {
  threadId: string;
  tasks: WorkbenchTask[];
  loading: boolean;
  error?: string;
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
    updatedAt: value.updatedAt ?? value.createdAt,
  };
}

function toCodingTask(value: ProductionCodingTask, threadId: string): WorkbenchTask {
  const status = String(value.status ?? '');
  return {
    id: value.taskId,
    threadId,
    source: 'coding-task',
    title: value.taskType === 'verify' ? '工作区验证任务' : '工作区编码任务',
    description: value.role ? `执行岗位：${value.role}` : undefined,
    rawStatus: status,
    status: mapWorkbenchTaskStatus(status),
    summary: value.summary ?? undefined,
    error: value.failureReason ?? value.error ?? undefined,
    updatedAt: value.updatedAt,
    attempt: value.attempt,
    lastCompletedStep: value.lastCompletedStep,
    // Event payloads can contain prompts, source text, or credentials. Keep only
    // the event type and timestamp returned by the server.
    eventTypes: (value.events ?? []).map((event) => ({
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

export function useWorkbenchTasks(threadId?: string) {
  const [snapshot, setSnapshot] = React.useState<WorkbenchTaskSnapshot>({
    threadId: '',
    tasks: [],
    loading: false,
  });
  const [actionBusy, setActionBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string>();
  const requestVersion = React.useRef(0);
  const activeRequests = React.useRef(new Set<number>());

  const refresh = React.useCallback(async () => {
    if (!threadId) return;
    const version = requestVersion.current;
    if (activeRequests.current.has(version)) return;
    activeRequests.current.add(version);
    try {
      const [agentResult, workflowResult] = await Promise.allSettled([
        getAgentTasks(threadId),
        getProductionWorkflow(threadId),
      ]);
      if (version !== requestVersion.current) return;

      const agentTasks =
        agentResult.status === 'fulfilled'
          ? asAgentTasks(agentResult.value).filter((task) => task.threadId === threadId)
          : [];
      const codingRecords = agentTasks.filter((task) => task.taskType === 'coding_task');
      const codingResults = await Promise.allSettled(
        codingRecords.map((task) => getProductionWorkspaceCodingTask(threadId, task.id)),
      );
      if (version !== requestVersion.current) return;
      const codingTasks = codingResults.flatMap((result) => {
        if (result.status !== 'fulfilled') return [];
        const value = unwrapData<ProductionCodingTask | null>(result.value);
        return value?.taskId && value.threadId === threadId ? [value] : [];
      });
      const workflow =
        workflowResult.status === 'fulfilled'
          ? unwrapData<ProductionWorkflow | null>(workflowResult.value)
          : null;
      setSnapshot({
        threadId,
        tasks: buildWorkbenchTasks({
          threadId,
          agentTasks,
          codingTasks,
          workflow,
        }),
        loading: false,
        error:
          agentResult.status === 'rejected' && workflowResult.status === 'rejected'
            ? '任务状态暂时无法读取'
            : undefined,
      });
    } catch {
      if (version === requestVersion.current) {
        setSnapshot({ threadId, tasks: [], loading: false, error: '任务状态暂时无法读取' });
      }
    } finally {
      activeRequests.current.delete(version);
    }
  }, [threadId]);

  React.useEffect(() => {
    const version = ++requestVersion.current;
    setActionError(undefined);
    if (!threadId) {
      setSnapshot({ threadId: '', tasks: [], loading: false });
      return;
    }
    let active = true;
    setSnapshot((current) => ({
      threadId,
      tasks: current.threadId === threadId ? current.tasks : [],
      loading: true,
    }));
    const load = async () => {
      if (!active) return;
      await refresh();
    };
    void load();
    const timer = window.setInterval(() => void load(), 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
      requestVersion.current = Math.max(requestVersion.current, version + 1);
    };
  }, [refresh, threadId]);

  const runAction = React.useCallback(
    async (task: WorkbenchTask, action: 'cancel' | 'resume' | 'approve' | 'reject' | 'retry') => {
      if (!threadId || task.threadId !== threadId) return;
      setActionBusy(true);
      setActionError(undefined);
      try {
        if (task.source === 'workflow') {
          if (action === 'cancel') await cancelProductionWorkflow(threadId);
          else if (action === 'approve' || action === 'reject') {
            await resumeProductionWorkflow(threadId, {
              approval: action === 'approve' ? 'approved' : 'rejected',
            });
          }
        } else if (task.source === 'coding-task') {
          if (action === 'cancel') await cancelProductionWorkspaceCodingTask(threadId, task.id);
          else if (action === 'resume') await resumeProductionWorkspaceCodingTask(threadId, task.id);
          else if (action === 'approve' || action === 'reject') {
            await reviewProductionWorkspaceCodingTask(threadId, task.id, {
              reviewId: crypto.randomUUID(),
              decision: action === 'approve' ? 'approved' : 'rejected',
            });
          }
        } else if (action === 'retry') {
          await retryAgentTask(task.id);
        }
        await refresh();
      } catch {
        setActionError('操作未完成，请稍后重试');
      } finally {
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
