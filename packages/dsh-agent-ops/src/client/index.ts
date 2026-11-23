import * as React from 'react';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-remotes/client';
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client';
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '../../lib/typert.remote-client.js';
import agentOpsRemote from '../../lib/typert.remote-client.js';
import { TaskCenterPage } from './TaskCenterPage.js';
import type { CodingTaskRequest } from './TaskCenterPage.js';
import type { ProductionArtifactTarget } from '../types.js';

export const inject = ['remote', 'slots'] as const;

const PANEL_ID = 'rag-agent-ops' as MainPanelId;

type AgentOpsRemote = Context['remote']['ragAgentOps'];

function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message);
  }
  return String(error);
}

async function unwrap<T>(request: Promise<{ ok: boolean; value?: T; error?: unknown }>): Promise<T> {
  const result = await request;
  if (!result.ok) throw new Error(messageOf(result.error));
  return result.value as T;
}

function asRows(value: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return [];
}

function PanelIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return React.createElement('span', {
    'aria-hidden': true,
    style: { fontSize: size, lineHeight: 1 },
  }, '▤');
}

function TaskCenterContainer({ ctx }: { ctx: Context }) {
  const remote = ctx.remote.ragAgentOps as AgentOpsRemote;
  const [workflows, setWorkflows] = React.useState<unknown[]>([]);
  const [tasks, setTasks] = React.useState<unknown[]>([]);
  const [artifacts, setArtifacts] = React.useState<unknown[]>([]);
  const [events, setEvents] = React.useState<unknown[]>([]);
  const [taskDetail, setTaskDetail] = React.useState<unknown>();
  const [selectedThreadId, setSelectedThreadId] = React.useState<string>();
  const [selectedTaskId, setSelectedTaskId] = React.useState<string>();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string>();

  const refresh = React.useCallback(async (threadId = selectedThreadId, taskId = selectedTaskId) => {
    setLoading(true);
    setError(undefined);
    try {
      const workflowRows = asRows(await unwrap(remote.workflows()), 'workflows', 'items');
      setWorkflows(workflowRows);
      const firstThreadId = workflowRows.find((item) =>
        item && typeof item === 'object' && typeof (item as Record<string, unknown>).threadId === 'string',
      ) as Record<string, unknown> | undefined;
      const targetThreadId = threadId ?? (typeof firstThreadId?.threadId === 'string' ? firstThreadId.threadId : undefined);
      if (!targetThreadId) {
        setSelectedThreadId(undefined);
        setSelectedTaskId(undefined);
        setTasks([]);
        setArtifacts([]);
        setEvents([]);
        setTaskDetail(undefined);
        return;
      }
      setSelectedThreadId(targetThreadId);
      const targetWorkflow = workflowRows.find((item) =>
        item && typeof item === 'object'
        && (item as Record<string, unknown>).threadId === targetThreadId,
      ) as Record<string, unknown> | undefined;
      const workflowReady = targetWorkflow?.status === 'completed';
      const [taskResult, artifactResult, eventResult] = await Promise.allSettled([
        unwrap(remote.tasks(targetThreadId)),
        workflowReady ? unwrap(remote.artifacts(targetThreadId)) : Promise.resolve([]),
        unwrap(remote.runtimeEvents(targetThreadId, undefined)),
      ]);
      if (taskResult.status === 'rejected') throw taskResult.reason;
      const taskRows = asRows(taskResult.value, 'tasks', 'items');
      setTasks(taskRows);
      setArtifacts(artifactResult.status === 'fulfilled'
        ? asRows(artifactResult.value, 'artifacts', 'items')
        : []);
      setEvents(eventResult.status === 'fulfilled'
        ? asRows(eventResult.value, 'events', 'items')
        : []);
      if (artifactResult.status === 'rejected') {
        setError(`工作流产物暂不可读取：${messageOf(artifactResult.reason)}`);
      } else if (eventResult.status === 'rejected') {
        setError(`生命周期事件暂不可读取：${messageOf(eventResult.reason)}`);
      }

      const taskIdToLoad = taskId ?? taskRows.find((item) =>
        item && typeof item === 'object' && typeof ((item as Record<string, unknown>).id ?? (item as Record<string, unknown>).taskId) === 'string',
      ) as Record<string, unknown> | undefined;
      const resolvedTaskId = typeof taskIdToLoad === 'string'
        ? taskIdToLoad
        : taskIdToLoad && typeof (taskIdToLoad.id ?? taskIdToLoad.taskId) === 'string'
          ? String(taskIdToLoad.id ?? taskIdToLoad.taskId)
          : undefined;
      setSelectedTaskId(resolvedTaskId);
      const selectedTask = taskRows.find((item) => item && typeof item === 'object'
        && String((item as Record<string, unknown>).id ?? (item as Record<string, unknown>).taskId) === resolvedTaskId) as Record<string, unknown> | undefined;
      if (resolvedTaskId && selectedTask?.taskType === 'coding_task') {
        setTaskDetail(await unwrap(remote.codingTask(targetThreadId, resolvedTaskId)));
      } else {
        setTaskDetail(undefined);
      }
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }, [remote, selectedTaskId, selectedThreadId]);

  React.useEffect(() => {
    void refresh(undefined, undefined);
  }, []);

  return React.createElement(TaskCenterPage, {
    workflows,
    tasks,
    artifacts,
    events,
    taskDetail,
    loading,
    error,
    selectedThreadId,
    selectedTaskId,
    onSelectWorkflow: (threadId) => {
      setSelectedTaskId(undefined);
      void refresh(threadId, undefined);
    },
    onSelectTask: (taskId) => void refresh(selectedThreadId, taskId),
    onRefresh: () => refresh(),
    onGenerateArtifact: async (threadId: string, target: ProductionArtifactTarget) => {
      await unwrap(remote.generateArtifacts(threadId, [target]));
    },
    onSubmitCodingTask: async (request: CodingTaskRequest) => {
      await unwrap(remote.submitCodingTask(request));
    },
    onResumeTask: async (threadId, taskId) => {
      await unwrap(remote.resumeCodingTask(threadId, taskId));
    },
    onCancelTask: async (threadId, taskId, reason) => {
      await unwrap(remote.cancelCodingTask(threadId, taskId, reason));
    },
    onReviewTask: async (threadId, taskId, decision, comment, remediationTaskId) => {
      await unwrap(remote.reviewCodingTask({
          threadId,
          taskId,
          decision,
          ...(comment ? { comment } : {}),
          ...(remediationTaskId ? { remediationTaskId } : {}),
      }));
    },
  });
}

function registerUi(ctx: Context): void {
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: () => ({ ctx }),
  }, TaskCenterContainer));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 18,
    label: '任务中心',
  }, PanelIcon));
}

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(agentOpsRemote);
  const ui = ctx.inject(['remote.ragAgentOps', 'slots'], registerUi);
  try {
    await ui;
  } catch (error) {
    await ui.dispose();
    await disposeRemote();
    throw error;
  }
  return async () => {
    await ui.dispose();
    await disposeRemote();
  };
}
