import { history } from '@umijs/max';
import React from 'react';
import {
  downloadProductionWorkspaceCodingTaskLogs,
  downloadProductionWorkspaceCodingTaskReport,
} from '../../agent-ops/workspace-service';
import type {
  ProductionCodingVerification,
  ProductionQAReport,
} from '../../agent-ops/workflow-detail/workflow-detail-shared';
import { workflowDetailPath } from './qa-convert';
import {
  canRunWorkbenchTaskAction,
  useWorkbenchTasks,
  WORKBENCH_TASK_STATUS_LABELS,
  type WorkbenchTask,
  type WorkbenchTaskPanelViewState,
  type WorkbenchTaskSource,
  type WorkbenchTaskStatus,
} from './workbench-tasks';
import { safeWorkspaceFilename } from './workspace-data';
import styles from './task-progress-panel.module.less';

const ACTIONS = [
  { key: 'approve', label: '批准' },
  { key: 'reject', label: '驳回' },
  { key: 'cancel', label: '取消' },
  { key: 'resume', label: '恢复' },
  { key: 'retry', label: '重试' },
] as const;

type TaskAction = (typeof ACTIONS)[number]['key'];

const SOURCE_LABELS: Record<WorkbenchTask['source'], string> = {
  'agent-task': 'Agent 任务',
  'coding-task': '工作区任务',
  workflow: '工作流',
};

function taskKey(task: WorkbenchTask) {
  return `${task.source}:${task.id}`;
}

function taskTypeLabel(task: WorkbenchTask) {
  if (task.taskType === 'verify') return '验证任务';
  if (task.taskType === 'code') return '编码任务';
  return task.taskType || SOURCE_LABELS[task.source];
}

function recordDuration(task: WorkbenchTask) {
  if (!task.createdAt || !task.updatedAt) return undefined;
  const start = Date.parse(task.createdAt);
  const end = Date.parse(task.updatedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  const seconds = Math.floor((end - start) / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分钟`;
}

function isQaReport(
  verification: ProductionCodingVerification | ProductionQAReport,
): verification is ProductionQAReport {
  return !('diff' in verification);
}

function getVerificationChecks(
  verification: ProductionCodingVerification | ProductionQAReport,
) {
  if ('diff' in verification) {
    return Object.entries(verification.checks).map(([name, check]) => ({
      name,
      status: check.status,
      command: check.command,
      exitCode: check.exitCode,
      summary: check.reason,
      output: check.output,
    }));
  }
  return verification.checks.map((check) => ({
    name: check.name,
    status: check.status,
    command: undefined,
    exitCode: check.exitCode,
    summary: check.summary,
    output: check.logPreview ?? undefined,
  }));
}

function verificationStatusLabel(status: string) {
  switch (status) {
    case 'passed':
      return '通过';
    case 'failed':
      return '失败';
    case 'not_run':
      return '未运行';
    case 'not_applicable':
      return '不适用';
    case 'incomplete':
      return '未完成';
    default:
      return '状态未知';
  }
}

async function downloadTaskFile(task: WorkbenchTask, kind: 'report' | 'logs') {
  const response =
    kind === 'report'
      ? await downloadProductionWorkspaceCodingTaskReport(task.threadId, task.id)
      : await downloadProductionWorkspaceCodingTaskLogs(task.threadId, task.id);
  if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeWorkspaceFilename(`${task.id}-${kind}.txt`);
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function TaskVerification({ task }: { task: WorkbenchTask }) {
  const verification = task.verification;
  if (!verification) return null;
  const checks = getVerificationChecks(verification);
  const qaReport = isQaReport(verification) ? verification : undefined;
  const verificationTime = 'checkedAt' in verification
    ? verification.checkedAt
    : verification.updatedAt;

  return (
    <section aria-label="验证结果" className={styles.verification}>
      <div className={styles.verificationHeading}>
        <strong>验证中心</strong>
        {verificationTime && <time dateTime={verificationTime}>{verificationTime}</time>}
      </div>
      {'summary' in verification && verification.summary && (
        <p className={styles.summary}>{verification.summary}</p>
      )}
      <ul className={styles.checkList}>
        {checks.map((check) => (
          <li key={check.name}>
            <div className={styles.checkHeading}>
              <strong>{check.name.toLocaleUpperCase()}</strong>
              <span>{verificationStatusLabel(check.status)}</span>
              {check.exitCode !== null && check.exitCode !== undefined && (
                <small>退出码 {check.exitCode}</small>
              )}
            </div>
            {check.command && <code>{check.command}</code>}
            {check.summary && <p>{check.summary}</p>}
            {check.output && (
              <details>
                <summary>查看关键日志</summary>
                <pre>{check.output.slice(0, 8_000)}</pre>
                {check.output.length > 8_000 && <small>日志过长，仅显示前 8000 个字符。</small>}
              </details>
            )}
          </li>
        ))}
      </ul>
      {qaReport && (
        <>
          {qaReport.diagnosis && <p className={styles.description}>{qaReport.diagnosis}</p>}
          {qaReport.suggestedFixes.length > 0 && (
            <div>
              <strong>建议修复</strong>
              <ul>
                {[...new Set(qaReport.suggestedFixes)].map((fix) => <li key={fix}>{fix}</li>)}
              </ul>
            </div>
          )}
          <p className={styles.meta}>
            报告关联产物 {qaReport.artifactId} · 版本 {qaReport.artifactVersion}
          </p>
          {qaReport.review && (
            <section aria-label="验证报告审核" className={styles.progressMeta}>
              <strong>报告审核</strong>
              <span>审核人 {qaReport.review.reviewerUserId}</span>
              <span>{qaReport.review.decision === 'approved' ? '已批准' : '已驳回'}</span>
              <time dateTime={qaReport.review.reviewedAt}>{qaReport.review.reviewedAt}</time>
              {qaReport.review.comment && <p>{qaReport.review.comment}</p>}
            </section>
          )}
        </>
      )}
    </section>
  );
}

function WorkflowProgress({ task }: { task: WorkbenchTask }) {
  const workflow = task.workflow;
  if (!workflow) return null;
  const stageResults = Object.entries(workflow.results).flatMap(([role, result]) =>
    result ? [{ role, result }] : [],
  );

  return (
    <section aria-label="工作流阶段与修订" className={styles.events}>
      <div className={styles.progressMeta}>
        <strong>工作流阶段</strong>
        <span>当前岗位：{workflow.currentRole}</span>
        <span>阶段 {workflow.stageIndex} · 步骤 {workflow.stepCount}/{workflow.maxSteps}</span>
        <span>修订版本 {workflow.revisionNumber}</span>
        {workflow.pendingApprovalRoles.length > 0 && (
          <span>待审批岗位：{workflow.pendingApprovalRoles.join('、')}</span>
        )}
      </div>
      {stageResults.length > 0 && (
        <ul>
          {stageResults.map(({ role, result }) => (
            <li key={role}>
              <div>
                <strong>{role} · {result.reviewStatus}</strong>
                <p>{result.summary}</p>
                <time dateTime={result.completedAt}>完成于 {result.completedAt}</time>
                {result.toolExecutions.length > 0 && (
                  <ul>
                    {result.toolExecutions.map((execution, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: The server DTO has no execution ID and rows contain no interactive state.
                      <li key={`${execution.tool}:${index}`}>
                        {execution.tool} · {execution.status} · {execution.durationMs} ms
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {workflow.revisionHistory.length > 0 && (
        <details>
          <summary>修订记录（{workflow.revisionHistory.length}）</summary>
          <ul>
            {workflow.revisionHistory.map((revision) => (
              <li key={revision.revision}>
                <strong>第 {revision.revision} 版 · 驳回于 {revision.rejectedAt}</strong>
                <p>{revision.feedback}</p>
                {revision.rejectedRoles.length > 0 && (
                  <span>驳回岗位：{revision.rejectedRoles.join('、')}</span>
                )}
                {revision.revisedAt && (
                  <time dateTime={revision.revisedAt}>修订于 {revision.revisedAt}</time>
                )}
                {revision.rerunRoles && revision.rerunRoles.length > 0 && (
                  <span>重跑岗位：{revision.rerunRoles.join('、')}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function TaskCard({
  task,
  actionBusy,
  selected,
  isOpen,
  isUnread,
  onAction,
  onOpen,
}: {
  task: WorkbenchTask;
  actionBusy: boolean;
  selected: boolean;
  isOpen: boolean;
  isUnread: boolean;
  onAction: (task: WorkbenchTask, action: TaskAction, comment?: string) => void;
  onOpen: () => void;
}) {
  const [approvalAction, setApprovalAction] = React.useState<'approve' | 'reject'>();
  const [rejectReason, setRejectReason] = React.useState('');

  const confirmAction = () => {
    if (!approvalAction || (approvalAction === 'reject' && !rejectReason.trim())) return;
    onAction(task, approvalAction, approvalAction === 'reject' ? rejectReason.trim() : undefined);
    setApprovalAction(undefined);
    setRejectReason('');
  };

  return (
    <article className={`${styles.taskCard}${selected ? ` ${styles.selected}` : ''}`}>
      <div className={styles.taskHeading}>
        <strong>{task.title}</strong>
        <span className={styles.status}>{WORKBENCH_TASK_STATUS_LABELS[task.status]}</span>
      </div>
      <div className={styles.meta}>
        <span>{SOURCE_LABELS[task.source]}</span>
        <span>{taskTypeLabel(task)}</span>
        {task.role && <span>岗位：{task.role}</span>}
        <span>{task.rawStatus || '未知状态'}</span>
        {task.createdAt && <time dateTime={task.createdAt}>创建于 {task.createdAt}</time>}
        {task.updatedAt && <time dateTime={task.updatedAt}>更新于 {task.updatedAt}</time>}
        {recordDuration(task) && <span>创建至更新：{recordDuration(task)}</span>}
      </div>
      {task.description && <p className={styles.description}>{task.description}</p>}
      {task.summary && <p className={styles.summary}>{task.summary}</p>}
      {task.error && <p className={styles.error}>{task.error}</p>}
      {task.source === 'coding-task' && (
        <div className={styles.progressMeta}>
          {task.attempt !== undefined && <span>第 {task.attempt} 次尝试</span>}
          {task.lastCompletedStep !== undefined && (
            <span>已完成步骤 {task.lastCompletedStep}</span>
          )}
          {task.parentTaskId && <span>父任务 {task.parentTaskId}</span>}
          {task.parentRunId && <span>父运行 {task.parentRunId}</span>}
          {task.outputArtifactId && <span>交付产物 {task.outputArtifactId}</span>}
        </div>
      )}
      <WorkflowProgress task={task} />
      <TaskVerification task={task} />
      {task.eventTypes && task.eventTypes.length > 0 && (
        <details className={styles.events}>
          <summary>任务事件（{task.eventTypes.length}）</summary>
          <p>仅展示后端标记为 task.* 的事件；工具与运行时调试事件已隐藏。</p>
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
        {!isOpen && (
          <button onClick={onOpen} type="button">打开任务</button>
        )}
        {task.source === 'workflow' && (
          <button
            onClick={() => history.push(workflowDetailPath(task.threadId))}
            type="button"
          >
            查看产研详情
          </button>
        )}
        {ACTIONS.filter(({ key }) => canRunWorkbenchTaskAction(task, key)).map(
          ({ key, label }) => (
            <button
              disabled={actionBusy}
              key={key}
              onClick={() => {
                if (key === 'approve' || key === 'reject') {
                  setApprovalAction(key);
                  setRejectReason('');
                } else {
                  onAction(task, key);
                }
              }}
              type="button"
            >
              {label}
            </button>
          ),
        )}
      </div>
      {approvalAction && (
        <div aria-label={approvalAction === 'approve' ? '确认批准任务' : '填写驳回原因'} className={styles.approvalPrompt} role="alertdialog">
          {approvalAction === 'approve' ? (
            <p>确认批准任务“{task.title}”？</p>
          ) : (
            <label>
              驳回原因
              <textarea
                aria-label="驳回原因"
                onChange={(event) => setRejectReason(event.target.value)}
                placeholder="说明驳回原因"
                value={rejectReason}
              />
            </label>
          )}
          <div className={styles.actions}>
            <button disabled={actionBusy || (approvalAction === 'reject' && !rejectReason.trim())} onClick={confirmAction} type="button">
              确认{approvalAction === 'approve' ? '批准' : '驳回'}
            </button>
            <button disabled={actionBusy} onClick={() => setApprovalAction(undefined)} type="button">
              返回
            </button>
          </div>
        </div>
      )}
      {isUnread && <span className={styles.unreadBadge}>有更新</span>}
    </article>
  );
}

export interface TaskProgressPanelProps {
  threadId?: string;
  onWorkflowDetected?: (isWorkflow: boolean) => void;
  onTasksChange?: (threadId: string, tasks: WorkbenchTask[]) => void;
  selectedTaskKey?: string;
  searchRequestId?: number;
  onSearchSelectionConsumed?: (requestId: number) => void;
  onSelectedTaskChange?: (task?: WorkbenchTask) => void;
  viewState?: WorkbenchTaskPanelViewState;
  onViewStateChange?: (state: WorkbenchTaskPanelViewState) => void;
}

export function TaskProgressPanel({
  threadId,
  onWorkflowDetected,
  onTasksChange,
  selectedTaskKey,
  searchRequestId,
  onSearchSelectionConsumed,
  onSelectedTaskChange,
  viewState,
  onViewStateChange,
}: TaskProgressPanelProps) {
  const state = useWorkbenchTasks(threadId);
  const [localViewState, setLocalViewState] = React.useState<WorkbenchTaskPanelViewState>({
    openTaskKeys: [],
    lastSeenAtByTask: {},
    statusFilter: 'all',
    sourceFilter: 'all',
  });
  const panelViewState = viewState ?? localViewState;
  const lastThreadId = React.useRef<string | undefined>(undefined);
  const lastSearchRequestId = React.useRef<number | undefined>(undefined);
  const lastSearchTaskKey = React.useRef<string | undefined>(undefined);
  const lastSeenUpdateKey = React.useRef<string | undefined>(undefined);
  const [evidenceError, setEvidenceError] = React.useState<string>();
  const [selectionNotice, setSelectionNotice] = React.useState<string>();
  const [evidenceLoading, setEvidenceLoading] = React.useState<string | undefined>(undefined);
  const taskByKey = new Map(state.tasks.map((task) => [taskKey(task), task]));
  const openTasks = panelViewState.openTaskKeys
    .map((key) => taskByKey.get(key))
    .filter((task): task is WorkbenchTask => Boolean(task));
  const activeTask = panelViewState.activeTaskKey
    ? taskByKey.get(panelViewState.activeTaskKey)
    : undefined;
  const filteredTasks = state.tasks.filter((task) => {
    const statusFilter = panelViewState.statusFilter ?? 'all';
    const sourceFilter = panelViewState.sourceFilter ?? 'all';
    return (statusFilter === 'all' || task.status === statusFilter) &&
      (sourceFilter === 'all' || task.source === sourceFilter);
  });
  const failedCount = state.tasks.filter((task) => task.status === 'failed').length;
  const approvalCount = state.tasks.filter((task) => task.status === 'approval').length;

  const updateViewState = (next: WorkbenchTaskPanelViewState) => {
    if (!viewState) setLocalViewState(next);
    onViewStateChange?.(next);
  };

  const markTaskSeen = (next: WorkbenchTaskPanelViewState, task: WorkbenchTask) => {
    const updatedAt = task.updatedAt;
    if (!updatedAt) return next;
    return {
      ...next,
      lastSeenAtByTask: { ...next.lastSeenAtByTask, [taskKey(task)]: updatedAt },
    };
  };

  const openTask = (task: WorkbenchTask) => {
    const key = taskKey(task);
    const next = markTaskSeen(
      {
        ...panelViewState,
        openTaskKeys: panelViewState.openTaskKeys.includes(key)
          ? panelViewState.openTaskKeys
          : [...panelViewState.openTaskKeys, key],
        activeTaskKey: key,
      },
      task,
    );
    updateViewState(next);
    onSelectedTaskChange?.(task);
  };

  const closeTask = (key: string) => {
    const remainingKeys = panelViewState.openTaskKeys.filter((item) => item !== key);
    const nextKey = panelViewState.activeTaskKey === key
      ? remainingKeys[remainingKeys.length - 1]
      : panelViewState.activeTaskKey;
    const nextTask = nextKey ? taskByKey.get(nextKey) : undefined;
    const next = nextTask
      ? markTaskSeen({ ...panelViewState, openTaskKeys: remainingKeys, activeTaskKey: nextKey }, nextTask)
      : { ...panelViewState, openTaskKeys: remainingKeys, activeTaskKey: nextKey };
    updateViewState(next);
    onSelectedTaskChange?.(nextTask);
  };

  const selectTaskTab = (task: WorkbenchTask) => {
    const next = markTaskSeen({ ...panelViewState, activeTaskKey: taskKey(task) }, task);
    updateViewState(next);
    onSelectedTaskChange?.(task);
  };

  React.useEffect(() => {
    const threadChanged = lastThreadId.current !== threadId;
    if (!threadChanged) return;
    lastThreadId.current = threadId;
    if (viewState) return;
    setLocalViewState({
      openTaskKeys: [],
      lastSeenAtByTask: {},
      statusFilter: 'all',
      sourceFilter: 'all',
    });
    onSelectedTaskChange?.(undefined);
  }, [onSelectedTaskChange, threadId, viewState]);

  React.useEffect(() => {
    if (state.loading || state.error) return;
    onWorkflowDetected?.(state.tasks.some((task) => task.source === 'workflow'));
  }, [onWorkflowDetected, state.error, state.loading, state.tasks]);

  React.useEffect(() => {
    if (!state.threadId || state.loading || state.error) return;
    onTasksChange?.(state.threadId, state.tasks);
  }, [onTasksChange, state.error, state.loading, state.tasks, state.threadId]);

  React.useEffect(() => {
    if (!selectedTaskKey) {
      lastSearchTaskKey.current = undefined;
      return;
    }
    if (searchRequestId !== undefined) {
      if (lastSearchRequestId.current === searchRequestId) return;
      if (state.loading) return;
      const task = taskByKey.get(selectedTaskKey);
      if (!task) {
        setSelectionNotice(
          state.error
            ? '任务列表刷新失败，暂时无法定位此搜索结果。'
            : '搜索目标任务已不存在或已结束，任务列表已更新。',
        );
        lastSearchRequestId.current = searchRequestId;
        onSearchSelectionConsumed?.(searchRequestId);
        return;
      }
      setSelectionNotice(undefined);
      lastSearchRequestId.current = searchRequestId;
      openTask(task);
      onSearchSelectionConsumed?.(searchRequestId);
      return;
    }
    if (lastSearchTaskKey.current === selectedTaskKey || state.loading || state.error) return;
    const task = taskByKey.get(selectedTaskKey);
    if (!task) return;
    lastSearchTaskKey.current = selectedTaskKey;
    openTask(task);
  }, [
    onSearchSelectionConsumed,
    searchRequestId,
    selectedTaskKey,
    state.error,
    state.loading,
    state.tasks,
  ]);

  React.useEffect(() => {
    if (!activeTask?.updatedAt) return;
    const key = `${taskKey(activeTask)}:${activeTask.updatedAt}`;
    if (lastSeenUpdateKey.current === key) return;
    lastSeenUpdateKey.current = key;
    if (panelViewState.lastSeenAtByTask[taskKey(activeTask)] === activeTask.updatedAt) return;
    updateViewState(markTaskSeen(panelViewState, activeTask));
  }, [activeTask?.updatedAt, panelViewState, viewState]);

  const handleAction = async (task: WorkbenchTask, action: TaskAction, comment?: string) => {
    if (action === 'reject' && !comment?.trim()) return;
    await state.runAction(task, action, comment);
  };

  const handleEvidenceDownload = async (task: WorkbenchTask, kind: 'report' | 'logs') => {
    const key = `${taskKey(task)}:${kind}`;
    setEvidenceLoading(key);
    setEvidenceError(undefined);
    try {
      await downloadTaskFile(task, kind);
    } catch (cause) {
      setEvidenceError(cause instanceof Error ? cause.message : '验证文件下载失败');
    } finally {
      setEvidenceLoading(undefined);
    }
  };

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
      {selectionNotice && <p className={styles.error}>{selectionNotice}</p>}
      {!threadId ? (
        <p className={styles.empty}>选择会话后显示关联任务。</p>
      ) : state.loading && state.tasks.length === 0 ? (
        <p className={styles.empty}>正在恢复当前会话任务…</p>
      ) : state.tasks.length === 0 ? (
        <p className={styles.empty}>当前会话暂无 Agent 任务。</p>
      ) : (
        <>
          {openTasks.length > 0 && (
            <div aria-label="已打开任务" className={styles.taskTabs} role="tablist">
              {openTasks.map((task) => {
                const key = taskKey(task);
                const lastSeenAt = panelViewState.lastSeenAtByTask[key];
                const isUnread = Boolean(
                  task.updatedAt && lastSeenAt && Date.parse(task.updatedAt) > Date.parse(lastSeenAt),
                );
                return (
                  <div className={styles.taskTabItem} key={key}>
                    <button
                      aria-label={`${task.title}，${WORKBENCH_TASK_STATUS_LABELS[task.status]}${isUnread ? '，有更新' : ''}${task.updatedAt ? `，更新于 ${task.updatedAt}` : ''}`}
                      aria-selected={panelViewState.activeTaskKey === key}
                      className={styles.taskTab}
                      onClick={() => selectTaskTab(task)}
                      role="tab"
                      type="button"
                    >
                      <span>{task.title}</span>
                      <small>{WORKBENCH_TASK_STATUS_LABELS[task.status]}</small>
                      {task.updatedAt && <time dateTime={task.updatedAt}>{task.updatedAt}</time>}
                      {isUnread && <span className={styles.unreadDot}>有更新</span>}
                    </button>
                    <button
                      aria-label={`关闭 ${task.title} 标签`}
                      className={styles.closeTaskTab}
                      onClick={() => closeTask(key)}
                      type="button"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div className={styles.taskFilters}>
            <label>
              <span>状态</span>
              <select
                aria-label="按任务状态筛选"
                onChange={(event) => updateViewState({
                  ...panelViewState,
                  statusFilter: event.target.value as WorkbenchTaskStatus | 'all',
                })}
                value={panelViewState.statusFilter ?? 'all'}
              >
                <option value="all">全部状态</option>
                {Object.entries(WORKBENCH_TASK_STATUS_LABELS).map(([status, label]) => (
                  <option key={status} value={status}>{label}</option>
                ))}
              </select>
            </label>
            <label>
              <span>来源</span>
              <select
                aria-label="按任务来源筛选"
                onChange={(event) => updateViewState({
                  ...panelViewState,
                  sourceFilter: event.target.value as WorkbenchTaskSource | 'all',
                })}
                value={panelViewState.sourceFilter ?? 'all'}
              >
                <option value="all">全部来源</option>
                <option value="agent-task">Agent</option>
                <option value="coding-task">工作区</option>
                <option value="workflow">Workflow</option>
              </select>
            </label>
            <button
              aria-pressed={panelViewState.statusFilter === 'failed'}
              onClick={() => updateViewState({ ...panelViewState, statusFilter: 'failed' })}
              type="button"
            >
              失败 ({failedCount})
            </button>
            <button
              aria-pressed={panelViewState.statusFilter === 'approval'}
              onClick={() => updateViewState({ ...panelViewState, statusFilter: 'approval' })}
              type="button"
            >
              待审批 ({approvalCount})
            </button>
          </div>
          {activeTask ? (
            <div role="tabpanel">
              <TaskCard
                actionBusy={state.actionBusy}
                isOpen
                isUnread={false}
                onAction={(task, action, comment) => void handleAction(task, action, comment)}
                onOpen={() => openTask(activeTask)}
                selected
                task={activeTask}
              />
              {activeTask.source === 'coding-task' && activeTask.verification && (
                <div className={styles.evidenceActions}>
                  <button
                    disabled={Boolean(evidenceLoading)}
                    onClick={() => void handleEvidenceDownload(activeTask, 'report')}
                    type="button"
                  >
                    {evidenceLoading === `${taskKey(activeTask)}:report` ? '下载中…' : '下载验证报告'}
                  </button>
                  <button
                    disabled={Boolean(evidenceLoading)}
                    onClick={() => void handleEvidenceDownload(activeTask, 'logs')}
                    type="button"
                  >
                    {evidenceLoading === `${taskKey(activeTask)}:logs` ? '下载中…' : '下载验证日志'}
                  </button>
                </div>
              )}
              {evidenceError && <p className={styles.error}>{evidenceError}</p>}
            </div>
          ) : (
            <p className={styles.empty}>打开一个任务后查看其详情、验证结果和操作。</p>
          )}
          <div className={styles.taskList}>
            {filteredTasks
              .filter((task) => !panelViewState.openTaskKeys.includes(taskKey(task)))
              .map((task) => (
                <TaskCard
                  actionBusy={state.actionBusy}
                  isOpen={false}
                  isUnread={false}
                  key={taskKey(task)}
                  onAction={(item, action, comment) => void handleAction(item, action, comment)}
                  onOpen={() => openTask(task)}
                  selected={false}
                  task={task}
                />
              ))}
          </div>
        </>
      )}
      {state.error && <p className={styles.error}>{state.error}</p>}
      {state.actionError && <p className={styles.error}>{state.actionError}</p>}
    </section>
  );
}
