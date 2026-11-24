import React from 'react';
import {
  canRunWorkbenchTaskAction,
  useWorkbenchTasks,
  WORKBENCH_TASK_STATUS_LABELS,
  type WorkbenchTask,
} from './workbench-tasks';
import styles from './task-progress-panel.module.less';

const ACTIONS = [
  { key: 'approve', label: '批准' },
  { key: 'reject', label: '驳回' },
  { key: 'cancel', label: '取消' },
  { key: 'resume', label: '恢复' },
  { key: 'retry', label: '重试' },
] as const;

const SOURCE_LABELS: Record<WorkbenchTask['source'], string> = {
  'agent-task': 'Agent 任务',
  'coding-task': '工作区任务',
  workflow: '工作流',
};

function TaskCard({
  task,
  actionBusy,
  selected,
  onAction,
}: {
  task: WorkbenchTask;
  actionBusy: boolean;
  selected: boolean;
  onAction: (task: WorkbenchTask, action: (typeof ACTIONS)[number]['key']) => void;
}) {
  return (
    <article className={`${styles.taskCard}${selected ? ` ${styles.selected}` : ''}`}>
      <div className={styles.taskHeading}>
        <strong>{task.title}</strong>
        <span className={styles.status}>{WORKBENCH_TASK_STATUS_LABELS[task.status]}</span>
      </div>
      <div className={styles.meta}>
        <span>{SOURCE_LABELS[task.source]}</span>
        <span>{task.rawStatus || '未知状态'}</span>
        {task.updatedAt && <time dateTime={task.updatedAt}>{task.updatedAt}</time>}
      </div>
      {task.description && <p className={styles.description}>{task.description}</p>}
      {task.summary && <p className={styles.summary}>{task.summary}</p>}
      {task.error && <p className={styles.error}>{task.error}</p>}
      {task.source === 'coding-task' && (
        <div className={styles.progressMeta}>
          {task.attempt !== undefined && <span>尝试 {task.attempt}</span>}
          {task.lastCompletedStep !== undefined && (
            <span>已完成步骤 {task.lastCompletedStep}</span>
          )}
        </div>
      )}
      {task.eventTypes && task.eventTypes.length > 0 && (
        <details className={styles.events}>
          <summary>运行事件（{task.eventTypes.length}）</summary>
          <ul>
            {task.eventTypes.map((event) => (
              <li key={`${event.sequence}-${event.type}`}>
                <span>{event.type}</span>
                <time dateTime={event.createdAt}>{event.createdAt}</time>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className={styles.actions}>
        {ACTIONS.filter(({ key }) => canRunWorkbenchTaskAction(task, key)).map(
          ({ key, label }) => (
            <button
              disabled={actionBusy}
              key={key}
              onClick={() => onAction(task, key)}
              type="button"
            >
              {label}
            </button>
          ),
        )}
      </div>
    </article>
  );
}

export interface TaskProgressPanelProps {
  threadId?: string;
  onWorkflowDetected?: (isWorkflow: boolean) => void;
  onTasksChange?: (threadId: string, tasks: WorkbenchTask[]) => void;
  selectedTaskKey?: string;
}

export function TaskProgressPanel({
  threadId,
  onWorkflowDetected,
  onTasksChange,
  selectedTaskKey,
}: TaskProgressPanelProps) {
  const state = useWorkbenchTasks(threadId);

  React.useEffect(() => {
    if (state.loading || state.error) return;
    onWorkflowDetected?.(state.tasks.some((task) => task.source === 'workflow'));
  }, [onWorkflowDetected, state.error, state.loading, state.tasks]);

  React.useEffect(() => {
    if (!state.threadId || state.loading || state.error) return;
    onTasksChange?.(state.threadId, state.tasks);
  }, [onTasksChange, state.error, state.loading, state.tasks, state.threadId]);

  return (
    <section aria-label="当前会话任务" className={styles.panel}>
      <div className={styles.panelHeader}>
        <strong>任务进度</strong>
        <button
          aria-label="刷新任务状态"
          disabled={!threadId || state.loading}
          onClick={() => void state.refresh()}
          type="button"
        >
          刷新
        </button>
      </div>
      {!threadId ? (
        <p className={styles.empty}>选择会话后显示关联任务。</p>
      ) : state.loading && state.tasks.length === 0 ? (
        <p className={styles.empty}>正在恢复当前会话任务…</p>
      ) : state.tasks.length === 0 ? (
        <p className={styles.empty}>当前会话暂无 Agent 任务。</p>
      ) : (
        <div className={styles.taskList}>
          {state.tasks.map((task) => (
            <TaskCard
              actionBusy={state.actionBusy}
              key={`${task.source}:${task.id}`}
              onAction={(item, action) => void state.runAction(item, action)}
              selected={selectedTaskKey === `${task.source}:${task.id}`}
              task={task}
            />
          ))}
        </div>
      )}
      {state.error && <p className={styles.error}>{state.error}</p>}
      {state.actionError && <p className={styles.error}>{state.actionError}</p>}
    </section>
  );
}
