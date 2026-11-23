import { useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import styles from './TaskCenterPage.module.css';
import { getReadyCodeZipArtifacts } from './task-center-artifacts.js';
import type { ProductionArtifactTarget } from '../types.js';

type JsonRecord = Record<string, unknown>;
type Role = 'frontend' | 'backend' | 'qa';
type CodingTaskKind = 'code' | 'verify';
type Awaitable = void | Promise<unknown>;

export interface CodingTaskRequest {
  threadId: string;
  artifactId: string;
  instruction: string;
  role: Role;
  task: CodingTaskKind;
  parentTaskId?: string;
}

export interface TaskCenterPageProps {
  workflows: unknown[];
  tasks: unknown[];
  artifacts: unknown[];
  events: unknown[];
  loading: boolean;
  error?: string | null;
  selectedThreadId?: string | null;
  selectedTaskId?: string | null;
  taskDetail?: unknown;
  onSelectWorkflow: (threadId: string) => void;
  onSelectTask?: (taskId: string) => void;
  onRefresh: () => Awaitable;
  onGenerateArtifact: (threadId: string, target: ProductionArtifactTarget) => Awaitable;
  onSubmitCodingTask: (request: CodingTaskRequest) => Awaitable;
  onResumeTask: (threadId: string, taskId: string) => Awaitable;
  onCancelTask: (threadId: string, taskId: string, reason?: string) => Awaitable;
  onReviewTask: (
    threadId: string,
    taskId: string,
    decision: 'approved' | 'rejected',
    comment?: string,
    remediationTaskId?: string,
  ) => Awaitable;
}

const ROLE_LABELS: Record<string, string> = {
  product: '产品',
  design: '设计',
  frontend: '前端',
  backend: '后端',
  qa: '测试',
  ops: '运营',
};

const STATUS_LABELS: Record<string, string> = {
  pending: '待开始',
  queued: '排队中',
  accepted: '已受理',
  running: '执行中',
  active: '执行中',
  waiting_review: '待审核',
  waiting_approval: '待审批',
  blocked: '已阻塞',
  failed: '失败',
  cancelled: '已取消',
  canceled: '已取消',
  completed: '已完成',
  approved: '已通过',
  rejected: '未通过',
  succeeded: '已完成',
};

const ROLE_ORDER = ['product', 'design', 'backend', 'frontend', 'qa', 'ops'];

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function formatDate(value: unknown): string {
  if (typeof value !== 'string' && !(value instanceof Date)) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
}

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

function labelForStatus(status: string): string {
  return STATUS_LABELS[status] ?? (status || '未知状态');
}

function statusTone(status: string): string {
  if (['failed', 'blocked', 'rejected'].includes(status)) return styles.danger;
  if (['running', 'active', 'queued', 'accepted'].includes(status)) return styles.active;
  if (['completed', 'approved', 'succeeded'].includes(status)) return styles.success;
  if (['waiting_review', 'waiting_approval'].includes(status)) return styles.review;
  return styles.neutral;
}

function getWorkflow(item: unknown) {
  const row = asRecord(item);
  return {
    ...row,
    threadId: asString(row.threadId),
    projectId: asString(row.projectId, '未命名项目'),
    status: asString(row.status, 'unknown'),
    currentRole: asString(row.currentRole),
    selectedRoles: asArray(row.selectedRoles).map(String),
    completedRoles: asArray(row.completedRoles).map(String),
    updatedAt: row.updatedAt,
  };
}

function getTask(item: unknown) {
  const row = asRecord(item);
  let codingContext = asRecord(row.codingContext);
  if (typeof row.codingContext === 'string') {
    try {
      codingContext = asRecord(JSON.parse(row.codingContext) as unknown);
    } catch {
      codingContext = {};
    }
  }
  const rawTaskType = asString(row.taskType);
  const codingKind = asString(codingContext.task,
    rawTaskType === 'code' || rawTaskType === 'verify' ? rawTaskType : '');
  let verification = row.verification;
  if (typeof verification === 'string') {
    try {
      verification = JSON.parse(verification) as unknown;
    } catch {
      // Keep a non-JSON verification message visible as-is.
    }
  }
  return {
    ...row,
    id: asString(row.id ?? row.taskId),
    threadId: asString(row.threadId),
    title: asString(row.title, '未命名任务'),
    description: asString(row.description),
    role: asString(row.role),
    status: asString(row.status, 'unknown'),
    taskType: ['code', 'verify'].includes(rawTaskType)
      ? 'coding_task'
      : asString(rawTaskType, codingKind),
    codingKind,
    artifactId: asString(row.artifactId, asString(codingContext.artifactId)),
    instruction: asString(row.instruction, asString(codingContext.instruction)),
    parentTaskId: asString(row.parentTaskId),
    summary: asString(row.summary, asString(row.resultSummary)),
    error: asString(row.error, asString(row.errorMessage)),
    verification,
    outputArtifactId: asString(row.outputArtifactId),
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
  };
}

function displayRole(role: string): string {
  return ROLE_LABELS[role] ?? (role || '未分配');
}

function displayTaskType(kind: string, codingKind = ''): string {
  if (codingKind === 'verify') return '质量验证';
  if (codingKind === 'code') return '代码执行';
  if (kind === 'verify') return '质量验证';
  if (kind === 'code' || kind === 'coding_task') return '代码执行';
  return kind || '工作流任务';
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function Icon({ name }: { name: 'refresh' | 'plus' | 'arrow' | 'check' | 'clock' | 'folder' }) {
  const paths: Record<string, ReactNode> = {
    refresh: <><path d="M20 7v5h-5" /><path d="M4.9 9A8 8 0 0 1 18.6 6L20 7M4 17v-5h5" /><path d="M19.1 15A8 8 0 0 1 5.4 18L4 17" /></>,
    plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
    arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    folder: <><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M3 9h18" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={styles.icon}>{paths[name]}</svg>;
}

export function TaskCenterPage(props: TaskCenterPageProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [formRole, setFormRole] = useState<Role>('frontend');
  const [formKind, setFormKind] = useState<CodingTaskKind>('code');
  const [formArtifactId, setFormArtifactId] = useState('');
  const [formInstruction, setFormInstruction] = useState('');
  const [formParentTaskId, setFormParentTaskId] = useState('');
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [artifactError, setArtifactError] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [showReview, setShowReview] = useState(false);

  const workflows = useMemo(() => props.workflows.map(getWorkflow).filter((item) => item.threadId), [props.workflows]);
  const selectedWorkflow = workflows.find((item) => item.threadId === props.selectedThreadId) ?? workflows[0];
  const selectedThreadId = selectedWorkflow?.threadId ?? '';
  const workflowTasks = useMemo(
    () => props.tasks.map(getTask).filter((task) => task.id && (!task.threadId || task.threadId === selectedThreadId)),
    [props.tasks, selectedThreadId],
  );
  const selectedTaskRow = workflowTasks.find((task) => task.id === props.selectedTaskId);
  const selectedTask = selectedTaskRow && props.taskDetail
    ? getTask({ ...selectedTaskRow, ...asRecord(props.taskDetail) })
    : selectedTaskRow ?? (props.taskDetail ? getTask(props.taskDetail) : undefined);
  const selectedTaskId = selectedTask?.id ?? '';
  const artifacts = useMemo(
    () => getReadyCodeZipArtifacts(props.artifacts),
    [props.artifacts],
  );
  const taskById = useMemo(() => new Map(workflowTasks.map((task) => [task.id, task])), [workflowTasks]);
  const taskEvents = useMemo(() => {
    const rows = props.events.map(asRecord);
    return rows.filter((event) => {
      const aggregateId = asString(event.aggregateId, asString(event.taskId));
      const threadId = asString(event.threadId);
      return (!threadId || threadId === selectedThreadId)
        && (!selectedTaskId || !aggregateId || aggregateId === selectedTaskId);
    });
  }, [props.events, selectedThreadId, selectedTaskId]);

  const roleStages = useMemo(() => {
    const selected = selectedWorkflow?.selectedRoles ?? [];
    return [...selected].sort((a, b) => {
      const ai = ROLE_ORDER.indexOf(a);
      const bi = ROLE_ORDER.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
  }, [selectedWorkflow]);

  async function runAction(name: string, action: () => Awaitable) {
    setBusyAction(name);
    setActionError('');
    try {
      await action();
      await props.onRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '操作失败，请稍后重试。');
    } finally {
      setBusyAction('');
    }
  }

  async function generateArtifact(target: ProductionArtifactTarget) {
    if (!selectedThreadId) return;
    setBusyAction(`artifact-${target}`);
    setArtifactError('');
    try {
      await props.onGenerateArtifact(selectedThreadId, target);
      await props.onRefresh();
    } catch (error) {
      setArtifactError(error instanceof Error ? error.message : '代码 ZIP 生成失败，请稍后重试。');
    } finally {
      setBusyAction('');
    }
  }

  function openSubmit(options: { role?: Role; task?: CodingTaskKind; parentTaskId?: string; artifactId?: string } = {}) {
    const parent = options.parentTaskId ? taskById.get(options.parentTaskId) : undefined;
    setFormRole(options.role ?? (parent ? (parent.role === 'qa' ? 'frontend' : 'qa') : 'frontend'));
    setFormKind(options.task ?? (parent ? (parent.role === 'qa' ? 'code' : 'verify') : 'code'));
    const preferredArtifactId = options.artifactId ?? parent?.artifactId ?? parent?.outputArtifactId;
    setFormArtifactId(artifacts.find((artifact) => artifact.id === preferredArtifactId)?.id ?? artifacts[0]?.id ?? '');
    setFormInstruction('');
    setFormParentTaskId(options.parentTaskId ?? '');
    setFormError('');
    setFormOpen(true);
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedThreadId || !formArtifactId || !formInstruction.trim()) {
      setFormError('请选择代码产物，并填写任务说明。');
      return;
    }
    setBusyAction('submit');
    setFormError('');
    try {
      await props.onSubmitCodingTask({
        threadId: selectedThreadId,
        artifactId: formArtifactId,
        instruction: formInstruction.trim(),
        role: formRole,
        task: formKind,
        ...(formParentTaskId ? { parentTaskId: formParentTaskId } : {}),
      });
      setFormOpen(false);
      await props.onRefresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '提交失败，请稍后重试。');
    } finally {
      setBusyAction('');
    }
  }

  async function review(decision: 'approved' | 'rejected') {
    if (!selectedTask) return;
    if (decision === 'rejected' && !reviewComment.trim()) {
      setActionError('退回 QA 结果时请填写需要修复的问题。');
      return;
    }
    const label = decision === 'approved' ? '通过' : '退回';
    if (!window.confirm(`确认${label}「${selectedTask.title}」？`)) return;
    await runAction(`review-${decision}`, () => props.onReviewTask(
      selectedThreadId,
      selectedTask.id,
      decision,
      reviewComment.trim() || undefined,
    ));
    setShowReview(false);
    setReviewComment('');
  }

  const isCodingTask = selectedTask?.taskType === 'coding_task';
  const qaParent = selectedTask && isCodingTask
    && (selectedTask.role === 'qa' || selectedTask.codingKind === 'verify');
  const canReview = isCodingTask && selectedTask?.status === 'waiting_review';
  const canResume = isCodingTask && selectedTask && ['failed', 'blocked'].includes(selectedTask.status);
  const canCancel = isCodingTask && selectedTask && ['pending', 'queued', 'accepted', 'running', 'active'].includes(selectedTask.status);
  const canStartQa = isCodingTask && selectedTask?.codingKind === 'code'
    && ['completed', 'waiting_review'].includes(selectedTask.status);
  const canGenerateArtifacts = selectedWorkflow?.status === 'completed';
  const selectedParent = selectedTask?.parentTaskId ? taskById.get(selectedTask.parentTaskId) : undefined;
  const children = selectedTask ? workflowTasks.filter((task) => task.parentTaskId === selectedTask.id) : [];

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <div className={styles.mark}>T</div>
          <div>
            <div className={styles.eyebrow}>研发协作空间</div>
            <h1>任务中心</h1>
          </div>
        </div>
        <div className={styles.headerMeta}>
          <span className={styles.liveDot} />
          <span>任务状态由工作流服务实时管理</span>
          <button className={styles.iconButton} type="button" onClick={() => void runAction('refresh', props.onRefresh)} disabled={props.loading || !!busyAction} title="刷新任务">
            <Icon name="refresh" />
          </button>
          <button className={styles.primaryButton} type="button" onClick={() => openSubmit()} disabled={!selectedThreadId || props.loading}>
            <Icon name="plus" /> 创建任务
          </button>
        </div>
      </header>

      {props.error && <div className={styles.errorBanner} role="alert">{props.error}</div>}

      <div className={styles.workspace}>
        <aside className={styles.projectPane}>
          <div className={styles.paneHeading}>
            <div><span className={styles.sectionLabel}>WORKSPACES</span><h2>项目工作区</h2></div>
            <span className={styles.count}>{workflows.length}</span>
          </div>
          {props.loading && workflows.length === 0 ? (
            <div className={styles.loadingState}>正在加载工作区…</div>
          ) : workflows.length === 0 ? (
            <div className={styles.emptyProject}><span className={styles.emptyIcon}><Icon name="folder" /></span><strong>还没有工作流</strong><span>启动产研工作流后，项目会显示在这里。</span></div>
          ) : (
            <div className={styles.projectList}>
              {workflows.map((workflow) => {
                const selected = workflow.threadId === selectedThreadId;
                const count = props.tasks.map(getTask).filter((task) => task.threadId === workflow.threadId).length;
                return (
                  <button key={workflow.threadId} type="button" className={`${styles.projectCard} ${selected ? styles.projectSelected : ''}`} onClick={() => props.onSelectWorkflow(workflow.threadId)}>
                    <span className={`${styles.projectGlyph} ${selected ? styles.projectGlyphSelected : ''}`}><Icon name="folder" /></span>
                    <span className={styles.projectInfo}>
                      <span className={styles.projectName}>{workflow.projectId}</span>
                      <span className={styles.projectMeta}>{count} 个任务 · 更新于 {formatDate(workflow.updatedAt)}</span>
                    </span>
                    <span className={`${styles.statusPill} ${statusTone(workflow.status)}`}>{labelForStatus(workflow.status)}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className={styles.projectFooter}><span className={styles.footerMark}>D</span><span>DeepSeek Harness</span><span className={styles.footerVersion}>本地桌面版</span></div>
        </aside>

        <section className={styles.flowPane}>
          <div className={styles.flowHeader}>
            <div>
              <div className={styles.breadcrumb}><span>工作区</span><Icon name="arrow" /><b>{selectedWorkflow?.projectId ?? '选择一个项目'}</b></div>
              <h2>{selectedWorkflow?.projectId ?? '项目任务流'}</h2>
              {selectedWorkflow && <div className={styles.subtleLine}>更新于 {formatDate(selectedWorkflow.updatedAt)} <span>·</span> {shortId(selectedThreadId)}</div>}
            </div>
            <span className={`${styles.statusPill} ${statusTone(selectedWorkflow?.status ?? '')}`}>{selectedWorkflow ? labelForStatus(selectedWorkflow.status) : '未选择'}</span>
          </div>

          {selectedWorkflow && roleStages.length > 0 && (
            <div className={styles.stageTrack}>
              {roleStages.map((role, index) => {
                const done = selectedWorkflow.completedRoles.includes(role);
                const current = selectedWorkflow.currentRole === role;
                return (
                  <div className={`${styles.stage} ${done ? styles.stageDone : ''} ${current ? styles.stageCurrent : ''}`} key={role}>
                    <span className={styles.stageDot}>{done ? <Icon name="check" /> : String(index + 1).padStart(2, '0')}</span>
                    <span>{displayRole(role)}</span>
                    {index < roleStages.length - 1 && <span className={styles.stageConnector} />}
                  </div>
                );
              })}
            </div>
          )}

          {selectedWorkflow && (
            <section className={styles.artifactPanel} aria-label="工作区代码产物">
              <div className={styles.artifactPanelHeader}>
                <div><span className={styles.sectionLabel}>CODE ARTIFACTS</span><h3>工作区代码 ZIP <span>{artifacts.length}</span></h3></div>
                <div className={styles.artifactActions}>
                  <button type="button" className={styles.secondaryButton} onClick={() => void generateArtifact('react-page')} disabled={!canGenerateArtifacts || !!busyAction || props.loading}>
                    {busyAction === 'artifact-react-page' ? '生成中…' : '生成前端 ZIP'}
                  </button>
                  <button type="button" className={styles.secondaryButton} onClick={() => void generateArtifact('nestjs-api')} disabled={!canGenerateArtifacts || !!busyAction || props.loading}>
                    {busyAction === 'artifact-nestjs-api' ? '生成中…' : '生成后端 ZIP'}
                  </button>
                </div>
              </div>
              {!canGenerateArtifacts && <p className={styles.artifactHint}>工作流完成并通过岗位交接后，才能生成代码 ZIP。</p>}
              {artifactError && <div className={styles.formError} role="alert">{artifactError}</div>}
              {artifacts.length === 0 ? (
                <p className={styles.artifactHint}>还没有可用的 ZIP。生成后即可在 Coding / QA 任务中选择。</p>
              ) : (
                <div className={styles.artifactList}>
                  {artifacts.map((artifact) => (
                    <div className={styles.artifactRow} key={artifact.id}>
                      <span><strong>{artifact.name}</strong><small>{artifact.filename}</small></span>
                      <button type="button" className={styles.textButton} onClick={() => openSubmit({
                        role: artifact.target === 'nestjs-api' ? 'backend' : 'frontend',
                        task: 'code',
                        artifactId: artifact.id,
                      })}>用于新任务</button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <div className={styles.taskListHeader}>
            <div><span className={styles.sectionLabel}>TASK FLOW</span><h3>关联任务 <span>{workflowTasks.length}</span></h3></div>
            <button type="button" className={styles.textButton} onClick={() => openSubmit()} disabled={!selectedThreadId}><Icon name="plus" /> 新建</button>
          </div>

          {props.loading && workflowTasks.length === 0 ? (
            <div className={styles.loadingState}>正在同步任务…</div>
          ) : workflowTasks.length === 0 ? (
            <div className={styles.emptyTask}><span className={styles.emptyOrb}>✦</span><strong>{selectedWorkflow ? '这个工作区还没有任务' : '选择一个工作区开始'}</strong><span>你可以创建编码任务，也可以从工作流产物发起 QA 验证。</span>{selectedWorkflow && <button type="button" className={styles.primaryButton} onClick={() => openSubmit()}><Icon name="plus" /> 创建第一个任务</button>}</div>
          ) : (
            <div className={styles.taskTimeline}>
              {workflowTasks.map((task, index) => {
                const parent = task.parentTaskId ? taskById.get(task.parentTaskId) : undefined;
                const isSelected = task.id === selectedTaskId;
                return (
                  <div className={styles.timelineRow} key={task.id}>
                    <div className={styles.timelineRail}>
                      <span className={`${styles.timelineNode} ${statusTone(task.status)}`} />
                      {index < workflowTasks.length - 1 && <span className={styles.timelineStem} />}
                    </div>
                    <button type="button" className={`${styles.taskCard} ${isSelected ? styles.taskSelected : ''}`} onClick={() => props.onSelectTask?.(task.id)}>
                      <div className={styles.taskTopline}>
                        <span className={styles.taskRole}>{displayRole(task.role)}</span>
                        <span className={styles.taskType}>{displayTaskType(task.taskType, task.codingKind)}</span>
                        <span className={`${styles.statusPill} ${statusTone(task.status)}`}>{labelForStatus(task.status)}</span>
                      </div>
                      <strong className={styles.taskTitle}>{task.title}</strong>
                      {parent && <span className={styles.parentLink}>↳ 基于 {parent.title}</span>}
                      <div className={styles.taskBottom}><span>{formatDate(task.updatedAt ?? task.createdAt)}</span><span className={styles.taskId}>{shortId(task.id)}</span></div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className={styles.detailPane}>
          {!selectedTask ? (
            <div className={styles.detailEmpty}>
              <div className={styles.detailEmptyGlyph}><Icon name="clock" /></div>
              <span className={styles.sectionLabel}>TASK OVERVIEW</span>
              <h2>工作流概览</h2>
              {selectedWorkflow ? (
                <>
                  <p>选择中间的任务，可以查看执行详情、验证结果和关联修复链。</p>
                  <div className={styles.overviewStats}><div><strong>{workflowTasks.length}</strong><span>关联任务</span></div><div><strong>{selectedWorkflow.completedRoles.length}/{selectedWorkflow.selectedRoles.length}</strong><span>完成岗位</span></div></div>
                  <div className={styles.overviewBrief}><span className={styles.sectionLabel}>工作流状态</span><strong>{labelForStatus(selectedWorkflow.status)}</strong><span>当前岗位：{displayRole(selectedWorkflow.currentRole)}</span></div>
                </>
              ) : <p>选择一个项目工作区查看任务运行情况。</p>}
            </div>
          ) : (
            <div className={styles.detailScroll}>
              <div className={styles.detailHeader}>
                <span className={styles.sectionLabel}>TASK DETAIL</span>
                <span className={`${styles.statusPill} ${statusTone(selectedTask.status)}`}>{labelForStatus(selectedTask.status)}</span>
              </div>
              <h2 className={styles.detailTitle}>{selectedTask.title}</h2>
              <div className={styles.detailBadges}><span>{displayRole(selectedTask.role)}</span><span>{displayTaskType(selectedTask.taskType, selectedTask.codingKind)}</span><span>{shortId(selectedTask.id)}</span></div>

              {actionError && <div className={styles.formError} role="alert">{actionError}</div>}
              <div className={styles.actionRow}>
                {canResume && <button type="button" className={styles.primaryButton} disabled={!!busyAction} onClick={() => void runAction('resume', () => props.onResumeTask(selectedThreadId, selectedTask.id))}>继续执行</button>}
                {canCancel && <button type="button" className={styles.secondaryButton} disabled={!!busyAction} onClick={() => {
                  if (window.confirm(`确认取消「${selectedTask.title}」？`)) void runAction('cancel', () => props.onCancelTask(selectedThreadId, selectedTask.id, '用户在任务中心取消'));
                }}>取消任务</button>}
                {canReview && !showReview && <button type="button" className={styles.secondaryButton} onClick={() => setShowReview(true)}>审核结果</button>}
              </div>
              {showReview && (
                <div className={styles.reviewBox}>
                  <label htmlFor="task-review-comment">审核意见</label>
                  <textarea id="task-review-comment" value={reviewComment} onChange={(event) => setReviewComment(event.target.value)} placeholder="填写通过意见或需要修复的内容" rows={3} />
                  <div className={styles.reviewActions}>{!qaParent && <button type="button" className={styles.secondaryButton} onClick={() => void review('rejected')} disabled={!!busyAction}>退回修改</button>}<button type="button" className={styles.primaryButton} onClick={() => void review('approved')} disabled={!!busyAction}>通过</button></div>
                </div>
              )}

              <section className={styles.detailSection}><h3>任务说明</h3><p className={styles.detailText}>{selectedTask.instruction || selectedTask.description || '未填写说明。'}</p></section>
              {selectedTask.summary && <section className={styles.detailSection}><h3>执行摘要</h3><p className={styles.detailText}>{selectedTask.summary}</p></section>}
              {selectedTask.error && <section className={styles.errorCard}><strong>执行异常</strong><p>{selectedTask.error}</p></section>}

              <section className={styles.detailSection}>
                <h3>关联链 <span>{children.length + (selectedParent ? 1 : 0)}</span></h3>
                {selectedParent && <button type="button" className={styles.relationCard} onClick={() => props.onSelectTask?.(selectedParent.id)}><span className={styles.relationDot} /> <span><b>上游任务</b><small>{selectedParent.title}</small></span><Icon name="arrow" /></button>}
                {children.map((child) => <button type="button" className={styles.relationCard} key={child.id} onClick={() => props.onSelectTask?.(child.id)}><span className={styles.relationDot} /> <span><b>下游任务 · {displayRole(child.role)}</b><small>{child.title}</small></span><span className={`${styles.statusPill} ${statusTone(child.status)}`}>{labelForStatus(child.status)}</span></button>)}
                {!selectedParent && children.length === 0 && <p className={styles.mutedText}>还没有关联任务。新建修复或回归任务后，会自动形成上下游链路。</p>}
              </section>

              {qaParent && <div className={styles.nextActionCard}><div><span className={styles.sectionLabel}>QA ISSUE</span><strong>问题需要修复？</strong><p>把这个测试问题交给前端或后端处理，并保留任务关联。</p></div><button type="button" className={styles.primaryButton} onClick={() => openSubmit({ role: 'frontend', task: 'code', parentTaskId: selectedTask.id })}><Icon name="plus" /> 创建修复</button><button type="button" className={styles.secondaryButton} onClick={() => openSubmit({ role: 'backend', task: 'code', parentTaskId: selectedTask.id })}>后端修复</button></div>}
              {canStartQa && <div className={styles.nextActionCard}><div><span className={styles.sectionLabel}>NEXT STEP</span><strong>修复完成后发起回归</strong><p>QA 回归任务将作为当前任务的下游任务。</p></div><button type="button" className={styles.primaryButton} onClick={() => openSubmit({ role: 'qa', task: 'verify', parentTaskId: selectedTask.id })}><Icon name="plus" /> 发起 QA 回归</button></div>}

              {selectedTask.verification !== undefined && selectedTask.verification !== null && <section className={styles.detailSection}><h3>验证报告</h3><pre className={styles.codeBlock}>{stringify(selectedTask.verification)}</pre></section>}
              {selectedTask.outputArtifactId && <section className={styles.artifactCard}><span className={styles.sectionLabel}>OUTPUT ARTIFACT</span><strong>{shortId(selectedTask.outputArtifactId)}</strong><span>任务产物已由工作流服务记录</span></section>}

              <section className={styles.detailSection}>
                <h3>生命周期事件 <span>{taskEvents.length}</span></h3>
                {taskEvents.length === 0 ? <p className={styles.mutedText}>暂无事件记录。</p> : <div className={styles.eventList}>{taskEvents.slice(-12).reverse().map((event, index) => <div className={styles.eventRow} key={`${asString(event.id, String(index))}-${index}`}><span className={styles.eventDot} /><div><strong>{asString(event.eventType, asString(event.type, '状态更新'))}</strong><p>{asString(event.summary, asString(event.description, asString(event.status)))}</p><time>{formatDate(event.createdAt ?? event.timestamp)}</time></div></div>)}</div>}
              </section>

              <div className={styles.detailFooter}><span>创建于 {formatDate(selectedTask.createdAt)}</span><span>更新于 {formatDate(selectedTask.updatedAt)}</span></div>
            </div>
          )}
        </aside>
      </div>

      {formOpen && (
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFormOpen(false); }}>
          <form className={styles.modal} onSubmit={(event) => void submitTask(event)}>
            <div className={styles.modalHeader}><div><span className={styles.sectionLabel}>NEW CODING TASK</span><h2>{formParentTaskId ? '创建关联任务' : '新建执行任务'}</h2></div><button type="button" className={styles.closeButton} onClick={() => setFormOpen(false)} aria-label="关闭">×</button></div>
            {formParentTaskId && <div className={styles.formHint}>该任务会关联到「{taskById.get(formParentTaskId)?.title ?? shortId(formParentTaskId)}」。</div>}
            <label className={styles.formField}><span>执行岗位</span><select value={formRole} onChange={(event) => setFormRole(event.target.value as Role)}><option value="frontend">前端</option><option value="backend">后端</option><option value="qa">测试</option></select></label>
            <label className={styles.formField}><span>任务类型</span><select value={formKind} onChange={(event) => setFormKind(event.target.value as CodingTaskKind)}><option value="code">代码执行</option><option value="verify">质量验证</option></select></label>
            <label className={styles.formField}><span>代码产物 ZIP</span><select value={formArtifactId} onChange={(event) => setFormArtifactId(event.target.value)}><option value="">选择产物</option>{artifacts.map((artifact) => <option key={artifact.id} value={artifact.id}>{artifact.name} · {shortId(artifact.id)}</option>)}</select>{artifacts.length === 0 && <small>当前工作区没有可选产物，请先生成前端或后端代码 ZIP。</small>}</label>
            <label className={styles.formField}><span>任务说明</span><textarea value={formInstruction} onChange={(event) => setFormInstruction(event.target.value)} rows={5} maxLength={4000} placeholder={formKind === 'verify' ? '说明要验证的修复内容、复现步骤和通过标准' : '描述要修改的内容、问题现象和验收标准'} required /></label>
            {formError && <div className={styles.formError} role="alert">{formError}</div>}
            <div className={styles.modalFooter}><button type="button" className={styles.secondaryButton} onClick={() => setFormOpen(false)} disabled={busyAction === 'submit'}>取消</button><button type="submit" className={styles.primaryButton} disabled={busyAction === 'submit' || !formArtifactId}>{busyAction === 'submit' ? '提交中…' : '提交任务'}</button></div>
          </form>
        </div>
      )}
    </main>
  );
}
