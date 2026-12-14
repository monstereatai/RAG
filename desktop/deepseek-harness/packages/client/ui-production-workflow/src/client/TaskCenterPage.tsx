import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  ProductionArtifactTarget,
  ProductionRole,
  StartProductionWorkflowRequest,
} from '../types.ts'
import {
  IconCheckOutlineRegular,
  IconChevronRightOutlineRegular,
  IconClockOutlineRegular,
  IconCloseOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import clsx from 'clsx'
import { NS, type ProductionWorkflowKey } from './locales.ts'
import styles from './TaskCenterPage.module.css'

type JsonRecord = Record<string, unknown>
type Role = 'frontend' | 'backend' | 'qa'
type CodingTaskKind = 'code' | 'verify'
type Awaitable = void | Promise<unknown>

export interface CodingTaskRequest {
  threadId: string
  artifactId: string
  instruction: string
  role: Role
  task: CodingTaskKind
  parentTaskId?: string
}

export interface TaskCenterPageProps {
  t: TranslateNS<typeof NS>
  workflows: unknown[]
  tasks: unknown[]
  globalTasks?: unknown[]
  globalTaskQuery?: string
  globalTasksLoading?: boolean
  artifacts: unknown[]
  events: unknown[]
  loading: boolean
  error?: string | null
  selectedThreadId?: string | null
  selectedTaskId?: string | null
  globalTasksHasMore?: boolean
  loadingMoreTasks?: boolean
  onLoadMoreTasks?: () => Awaitable
  onSearchGlobalTasks?: (query: string) => Awaitable
  taskDetail?: unknown
  onStartWorkflow: (request: StartProductionWorkflowRequest) => Awaitable
  onGenerateArtifact: (threadId: string, target: ProductionArtifactTarget) => Awaitable
  onSelectWorkflow: (threadId: string) => void
  onSelectTask?: (taskId: string, threadId?: string) => void
  onRefresh: () => Awaitable
  onLogout?: () => Awaitable
  onSubmitCodingTask: (request: CodingTaskRequest) => Awaitable
  onResumeTask: (threadId: string, taskId: string) => Awaitable
  onCancelTask: (threadId: string, taskId: string, reason?: string) => Awaitable
  onReviewTask: (
    threadId: string,
    taskId: string,
    decision: 'approved' | 'rejected',
    comment?: string,
    remediationTaskId?: string,
  ) => Awaitable
}

const ROLE_KEYS: Record<string, ProductionWorkflowKey> = {
  product: 'role.product',
  design: 'role.design',
  frontend: 'role.frontend',
  backend: 'role.backend',
  qa: 'role.qa',
  operations: 'role.operations',
}

const ROLE_MARK_KEYS: Record<string, ProductionWorkflowKey> = {
  product: 'role.mark.product',
  design: 'role.mark.design',
  frontend: 'role.mark.frontend',
  backend: 'role.mark.backend',
  qa: 'role.mark.qa',
  operations: 'role.mark.operations',
}

const ROLE_DESCRIPTION_KEYS: Record<string, ProductionWorkflowKey> = {
  product: 'role.description.product',
  design: 'role.description.design',
  frontend: 'role.description.frontend',
  backend: 'role.description.backend',
  qa: 'role.description.qa',
  operations: 'role.description.operations',
}

const STATUS_KEYS: Record<string, ProductionWorkflowKey> = {
  pending: 'status.pending',
  queued: 'status.queued',
  accepted: 'status.accepted',
  running: 'status.running',
  active: 'status.active',
  waiting_review: 'status.waiting_review',
  waiting_approval: 'status.waiting_approval',
  blocked: 'status.blocked',
  failed: 'status.failed',
  cancelled: 'status.cancelled',
  canceled: 'status.canceled',
  completed: 'status.completed',
  approved: 'status.approved',
  rejected: 'status.rejected',
  succeeded: 'status.succeeded',
}

const ROLE_ORDER = ['product', 'design', 'backend', 'frontend', 'qa', 'operations']
const WORKFLOW_ROLES: ProductionRole[] = ['product', 'design', 'frontend', 'backend', 'qa', 'operations']

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {}
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function formatDate(value: unknown): string {
  if (typeof value !== 'string' && !(value instanceof Date)) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(undefined, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
}

function dateValue(value: unknown): number {
  if (typeof value !== 'string' && !(value instanceof Date)) return 0
  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value
}

function labelForStatus(status: string, t: TranslateNS<typeof NS>): string {
  const key = STATUS_KEYS[status]
  return key ? t(key) : (status || t('status.unknown'))
}

function statusTone(status: string): string {
  if (['failed', 'blocked', 'rejected'].includes(status)) return styles.danger ?? ''
  if (['running', 'active', 'queued', 'accepted'].includes(status)) return styles.active ?? ''
  if (['completed', 'approved', 'succeeded'].includes(status)) return styles.success ?? ''
  if (['waiting_review', 'waiting_approval'].includes(status)) return styles.review ?? ''
  return styles.neutral ?? ''
}

function getWorkflow(item: unknown, t: TranslateNS<typeof NS>) {
  const row = asRecord(item)
  return {
    ...row,
    threadId: asString(row.threadId),
    projectId: asString(row.projectId, t('project.untitled')),
    status: asString(row.status, 'unknown'),
    currentRole: asString(row.currentRole),
    selectedRoles: asArray(row.selectedRoles).map(String),
    completedRoles: asArray(row.completedRoles).map(String),
    updatedAt: row.updatedAt,
  }
}

function getTask(item: unknown, t: TranslateNS<typeof NS>) {
  const row = asRecord(item)
  let codingContext = asRecord(row.codingContext)
  if (typeof row.codingContext === 'string') {
    try {
      codingContext = asRecord(JSON.parse(row.codingContext) as unknown)
    } catch {
      codingContext = {}
    }
  }
  const rawTaskType = asString(row.taskType)
  const codingKind = asString(codingContext.task,
    rawTaskType === 'code' || rawTaskType === 'verify' ? rawTaskType : '')
  let verification = row.verification
  if (typeof verification === 'string') {
    try {
      verification = JSON.parse(verification) as unknown
    } catch {
      // Keep a non-JSON verification message visible as-is.
    }
  }
  return {
    ...row,
    id: asString(row.id ?? row.taskId),
    threadId: asString(row.threadId),
    runId: asString(row.runId),
    title: asString(row.title, t('task.untitled')),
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
  }
}

function getArtifact(item: unknown, t: TranslateNS<typeof NS>) {
  const row = asRecord(item)
  return {
    id: asString(row.id ?? row.artifactId),
    name: asString(row.name, asString(row.filename, t('artifact.untitled'))),
    status: asString(row.status),
    kind: asString(row.kind),
  }
}

function displayRole(role: string, t: TranslateNS<typeof NS>): string {
  const key = ROLE_KEYS[role]
  return key ? t(key) : (role || t('role.unassigned'))
}

function displayTaskType(kind: string, t: TranslateNS<typeof NS>, codingKind = ''): string {
  if (codingKind === 'verify' || kind === 'verify') return t('task.type.verify')
  if (codingKind === 'code' || kind === 'code' || kind === 'coding_task') return t('task.type.code')
  return kind || t('task.type.workflow')
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function buildQaRemediationInstruction(task: {
  title: string
  error: string
  summary: string
  verification: unknown
  outputArtifactId: string
}): string {
  const report = asRecord(task.verification)
  const failedChecks = asArray(report.checks)
    .map(asRecord)
    .filter(check => !['passed', 'not_applicable'].includes(asString(check.status)))
    .slice(0, 3)
    .map(check => {
      const name = asString(check.name, '检查项')
      const summary = asString(check.summary).trim().slice(0, 500)
      return `- ${name}${summary ? `：${summary}` : ''}`
    })
  const suggestedFixes = asArray(report.suggestedFixes)
    .filter((item): item is string => typeof item === 'string')
    .slice(0, 5)
    .map(item => `- ${item.trim().slice(0, 300)}`)
  const diagnosis = asString(report.diagnosis).trim()
  const summary = asString(report.summary, task.summary).trim()
  const lines = [
    `修复 QA 任务「${task.title}」发现的问题。`,
    task.error ? `QA 任务状态：${task.error}` : '',
    diagnosis ? `QA 诊断：${diagnosis.slice(0, 1_000)}` : '',
    summary && summary !== diagnosis ? `QA 摘要：${summary.slice(0, 800)}` : '',
    failedChecks.length ? `未通过检查：\n${failedChecks.join('\n')}` : '',
    suggestedFixes.length ? `建议修复：\n${suggestedFixes.join('\n')}` : '',
    task.outputArtifactId ? `QA 报告 Artifact ID：${task.outputArtifactId}` : '',
    '修复后运行相关检查，并说明改动文件、检查命令和结果。',
  ].filter(Boolean)
  return lines.join('\n\n').slice(0, 4_000)
}

const ICONS = {
  refresh: IconRefreshOutlineRegular,
  plus: IconPlusOutlineRegular,
  arrow: IconChevronRightOutlineRegular,
  check: IconCheckOutlineRegular,
  clock: IconClockOutlineRegular,
  folder: IconFolderOpenOutlineRegular,
}

function Icon({ name }: { name: keyof typeof ICONS }) {
  const Glyph = ICONS[name]
  return <Glyph size={16} className={styles.icon} />
}

export function TaskCenterPage(props: TaskCenterPageProps) {
  const { t } = props
  const [formOpen, setFormOpen] = useState(false)
  const [workflowFormOpen, setWorkflowFormOpen] = useState(false)
  const [workflowProjectId, setWorkflowProjectId] = useState('')
  const [workflowBrief, setWorkflowBrief] = useState('')
  const [workflowRoles, setWorkflowRoles] = useState<ProductionRole[]>(['frontend', 'backend', 'qa'])
  const [workflowError, setWorkflowError] = useState('')
  const [formRole, setFormRole] = useState<Role>('frontend')
  const [formKind, setFormKind] = useState<CodingTaskKind>('code')
  const [formArtifactId, setFormArtifactId] = useState('')
  const [formInstruction, setFormInstruction] = useState('')
  const [formParentTaskId, setFormParentTaskId] = useState('')
  const [formError, setFormError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [reviewComment, setReviewComment] = useState('')
  const [showReview, setShowReview] = useState(false)
  const [roleFilter, setRoleFilter] = useState<string | null>(null)
  const [taskScope, setTaskScope] = useState<'workflow' | 'all'>('workflow')
  const [taskSearchDraft, setTaskSearchDraft] = useState(props.globalTaskQuery ?? '')

  useEffect(() => {
    setTaskSearchDraft(props.globalTaskQuery ?? '')
  }, [props.globalTaskQuery])

  useEffect(() => {
    if (!formOpen && !workflowFormOpen) return
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyAction) {
        setFormOpen(false)
        setWorkflowFormOpen(false)
      }
    }
    window.addEventListener('keydown', dismissOnEscape)
    return () => window.removeEventListener('keydown', dismissOnEscape)
  }, [formOpen, workflowFormOpen, busyAction])

  const workflows = useMemo(() => props.workflows.map(item => getWorkflow(item, t)).filter(item => item.threadId), [props.workflows, t])
  const selectedWorkflow = workflows.find(item => item.threadId === props.selectedThreadId) ?? workflows[0]
  const selectedThreadId = selectedWorkflow?.threadId ?? ''
  const workflowReadyForCoding = selectedWorkflow?.status === 'completed'
  const allTasks = useMemo(
    () => props.tasks.map(item => getTask(item, t)).filter(task => task.id)
      .sort((left, right) => dateValue(right.createdAt ?? right.updatedAt) - dateValue(left.createdAt ?? left.updatedAt)),
    [props.tasks, t],
  )
  const globalTaskRows = useMemo(
    () => (props.globalTasks ?? props.tasks).map(item => getTask(item, t)).filter(task => task.id)
      .sort((left, right) => dateValue(right.createdAt ?? right.updatedAt) - dateValue(left.createdAt ?? left.updatedAt)),
    [props.globalTasks, props.tasks, t],
  )
  const workflowTasks = useMemo(
    () => allTasks.filter(task => !task.threadId || task.threadId === selectedThreadId)
      .sort((left, right) => dateValue(left.createdAt) - dateValue(right.createdAt)),
    [allTasks, selectedThreadId],
  )
  const roleStages = useMemo(() => {
    const selected = selectedWorkflow?.selectedRoles ?? []
    return [...selected].sort((a, b) => {
      const ai = ROLE_ORDER.indexOf(a)
      const bi = ROLE_ORDER.indexOf(b)
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
    })
  }, [selectedWorkflow])
  const rosterRoles = selectedWorkflow ? roleStages : ROLE_ORDER
  const activeRoleFilter = roleFilter && roleStages.includes(roleFilter) ? roleFilter : null
  const visibleTasks = taskScope === 'all'
    ? globalTaskRows.slice(0, 500)
    : activeRoleFilter
      ? workflowTasks.filter(task => task.role === activeRoleFilter)
      : workflowTasks
  const selectedTaskRow = (taskScope === 'all' ? globalTaskRows : workflowTasks).find(task => task.id === props.selectedTaskId)
  const selectedTaskData = selectedTaskRow && props.taskDetail
    ? getTask({ ...selectedTaskRow, ...asRecord(props.taskDetail) }, t)
    : selectedTaskRow ?? (props.taskDetail ? getTask(props.taskDetail, t) : undefined)
  const selectedTask = selectedTaskData && (taskScope === 'all' || !activeRoleFilter || selectedTaskData.role === activeRoleFilter)
    ? selectedTaskData
    : undefined
  const selectedTaskId = selectedTask?.id ?? ''
  const artifacts = useMemo(
    () => props.artifacts.map(item => getArtifact(item, t)).filter(artifact => artifact.id),
    [props.artifacts, t],
  )
  const taskById = useMemo(() => new Map(allTasks.map(task => [task.id, task])), [allTasks])
  const taskEvents = useMemo(() => {
    const rows = props.events.map(asRecord)
    return rows.filter((event) => {
      const aggregateId = asString(event.aggregateId, asString(event.taskId))
      const threadId = asString(event.threadId)
      return (!threadId || threadId === selectedThreadId)
        && (!selectedTaskId || !aggregateId || aggregateId === selectedTaskId)
    })
  }, [props.events, selectedThreadId, selectedTaskId])

  async function runAction(name: string, action: () => Awaitable, onActionSuccess?: () => void) {
    setBusyAction(name)
    setActionError('')
    try {
      await action()
      onActionSuccess?.()
      await props.onRefresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('error.action'))
    } finally {
      setBusyAction('')
    }
  }

  function openSubmit(options: { role?: Role; task?: CodingTaskKind; parentTaskId?: string } = {}) {
    const parent = options.parentTaskId
      ? selectedTask?.id === options.parentTaskId
        ? selectedTask
        : taskById.get(options.parentTaskId)
      : undefined
    const filteredCodingRole = ['frontend', 'backend', 'qa'].includes(activeRoleFilter ?? '')
      ? activeRoleFilter as Role
      : undefined
    const defaultRole = parent?.role === 'qa'
      ? 'frontend'
      : parent
        ? 'qa'
        : filteredCodingRole ?? 'qa'
    setFormRole(options.role ?? defaultRole)
    setFormKind(options.task ?? (parent?.role === 'qa' || defaultRole !== 'qa' ? 'code' : 'verify'))
    setFormArtifactId(parent?.artifactId ?? parent?.outputArtifactId ?? artifacts[0]?.id ?? '')
    setFormInstruction(parent?.role === 'qa' ? buildQaRemediationInstruction(parent) : '')
    setFormParentTaskId(options.parentTaskId ?? '')
    setFormError('')
    setFormOpen(true)
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!workflowReadyForCoding) {
      setFormError(t('form.workflow.notReady'))
      return
    }
    if (!selectedThreadId || !formArtifactId || !formInstruction.trim()) {
      setFormError(t('form.validation'))
      return
    }
    setBusyAction('submit')
    setFormError('')
    try {
      await props.onSubmitCodingTask({
        threadId: selectedThreadId,
        artifactId: formArtifactId,
        instruction: formInstruction.trim(),
        role: formRole,
        task: formKind,
        ...(formParentTaskId ? { parentTaskId: formParentTaskId } : {}),
      })
      setFormOpen(false)
      await props.onRefresh()
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t('form.error.submit'))
    } finally {
      setBusyAction('')
    }
  }

  async function submitWorkflow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!workflowProjectId.trim() || workflowBrief.trim().length < 10 || workflowRoles.length === 0) {
      setWorkflowError(t('workflow.validation'))
      return
    }
    setBusyAction('start-workflow')
    setWorkflowError('')
    try {
      await props.onStartWorkflow({
        projectId: workflowProjectId.trim(),
        brief: workflowBrief.trim(),
        roles: workflowRoles,
      })
      setWorkflowFormOpen(false)
      setWorkflowProjectId('')
      setWorkflowBrief('')
      setWorkflowRoles(['frontend', 'backend', 'qa'])
    } catch (error) {
      setWorkflowError(error instanceof Error ? error.message : t('workflow.error.create'))
    } finally {
      setBusyAction('')
    }
  }

  async function generateArtifact() {
    if (!selectedThreadId) return
    if (!workflowReadyForCoding) {
      setFormError(t('form.workflow.notReady'))
      return
    }
    const target: ProductionArtifactTarget = formRole === 'backend' ? 'nestjs-api' : 'react-page'
    setBusyAction('generate-artifact')
    setFormError('')
    try {
      const result = asRecord(await props.onGenerateArtifact(selectedThreadId, target))
      const item = asRecord(asArray(result.items)[0])
      await props.onRefresh()
      const artifactId = asString(item.id ?? item.artifactId)
      if (artifactId) setFormArtifactId(artifactId)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t('form.error.artifact'))
    } finally {
      setBusyAction('')
    }
  }

  async function review(decision: 'approved' | 'rejected') {
    if (!selectedTask) return
    if (decision === 'rejected' && !reviewComment.trim()) {
      setActionError(t('form.error.review'))
      return
    }
    const label = t(decision === 'approved' ? 'action.approve' : 'action.return')
    if (!window.confirm(t('task.review.confirm', { decision: label, title: selectedTask.title }))) return
    await runAction(`review-${decision}`, () => props.onReviewTask(
      selectedThreadId,
      selectedTask.id,
      decision,
      reviewComment.trim() || undefined,
    ), () => {
      setShowReview(false)
      setReviewComment('')
    })
  }

  const isCodingTask = selectedTask?.taskType === 'coding_task'
  const qaParent = selectedTask && isCodingTask
    && (selectedTask.role === 'qa' || selectedTask.codingKind === 'verify')
  const canReview = isCodingTask && selectedTask?.status === 'waiting_review'
  const resumeEvents = [...asArray(asRecord(props.taskDetail).events), ...taskEvents].map(asRecord)
  const selectedRunId = asString(selectedTask?.runId, asString(asRecord(props.taskDetail).runId))
  const hasResumeCheckpoint = Boolean(selectedRunId) && resumeEvents.some(event =>
    asString(event.eventType, asString(event.type)) === 'agent.loop.checkpoint.saved'
      && asString(event.runId) === selectedRunId,
  )
  const canResume = isCodingTask && selectedTask
    && ['failed', 'blocked'].includes(selectedTask.status)
    && hasResumeCheckpoint
  const canCancel = isCodingTask && selectedTask && ['pending', 'queued', 'accepted', 'running', 'active'].includes(selectedTask.status)
  const canStartQa = isCodingTask && selectedTask?.codingKind === 'code'
    && ['completed', 'waiting_review'].includes(selectedTask.status)
  const selectedParent = selectedTask?.parentTaskId ? taskById.get(selectedTask.parentTaskId) : undefined
  const children = selectedTask ? workflowTasks.filter(task => task.parentTaskId === selectedTask.id) : []

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <div className={styles.mark}><Icon name="check" /></div>
          <div>
            <div className={styles.eyebrow}>{t('page.eyebrow')}</div>
            <h1>{t('page.title')}</h1>
          </div>
        </div>
        <div className={styles.headerMeta}>
          <span className={styles.liveDot} />
          <span>{t('page.live')}</span>
          <button className={styles.iconButton} type="button" onClick={() => void runAction('refresh', props.onRefresh)} disabled={props.loading || !!busyAction} title={t('action.refresh')}>
            <Icon name="refresh" />
          </button>
          {props.onLogout && <button className={styles.secondaryButton} type="button" onClick={() => void runAction('logout', () => props.onLogout?.())} disabled={props.loading || !!busyAction}>{t('action.logout')}</button>}
          <button className={styles.primaryButton} type="button" onClick={() => selectedThreadId ? openSubmit() : setWorkflowFormOpen(true)} disabled={props.loading || !!busyAction}>
            <Icon name="plus" /> {selectedThreadId ? t('action.create') : t('workflow.create.button')}
          </button>
        </div>
      </header>

      {props.error && <div className={styles.errorBanner} role="alert">{props.error}</div>}

      <div className={styles.workspace}>
        <aside className={styles.projectPane}>
          <div className={styles.paneHeading}>
            <div><span className={styles.sectionLabel}>{t('workspaces.label')}</span><h2>{t('workspaces.heading')}</h2></div>
            <div className={styles.headerMeta}>
              <span className={styles.count}>{workflows.length}</span>
              {workflows.length > 0 && <button type="button" className={styles.iconButton} onClick={() => setWorkflowFormOpen(true)} disabled={props.loading || !!busyAction} aria-label={t('workflow.create.button')} title={t('workflow.create.button')}><Icon name="plus" /></button>}
            </div>
          </div>
          {props.loading && workflows.length === 0 ? (
            <div className={styles.loadingState}>{t('workspaces.loading')}</div>
          ) : workflows.length === 0 ? (
            <div className={styles.emptyProject}><span className={styles.emptyIcon}><Icon name="folder" /></span><strong>{t('workspaces.empty.title')}</strong><span>{t('workspaces.empty.description')}</span><button type="button" className={styles.primaryButton} onClick={() => setWorkflowFormOpen(true)} disabled={!!busyAction}><Icon name="plus" /> {t('workflow.create.button')}</button></div>
          ) : (
            <div className={styles.projectList}>
              {workflows.map((workflow) => {
                const selected = workflow.threadId === selectedThreadId
                const count = props.tasks.map(item => getTask(item, t)).filter(task => task.threadId === workflow.threadId).length
                return (
                  <button key={workflow.threadId} type="button" className={clsx(styles.projectCard, selected && styles.projectSelected)} onClick={() => props.onSelectWorkflow(workflow.threadId)}>
                    <span className={clsx(styles.projectGlyph, selected && styles.projectGlyphSelected)}><Icon name="folder" /></span>
                    <span className={styles.projectInfo}>
                      <span className={styles.projectName}>{workflow.projectId}</span>
                      <span className={styles.projectMeta}>{t('workspaces.taskCount', { count, date: formatDate(workflow.updatedAt) })}</span>
                    </span>
                    <span className={clsx(styles.statusPill, statusTone(workflow.status))}>{labelForStatus(workflow.status, t)}</span>
                  </button>
                )
              })}
            </div>
          )}
          <section className={styles.rolesPane} aria-label={t('roles.heading')}>
            <div className={styles.rolesHeading}>
              <div><span className={styles.sectionLabel}>{t('roles.eyebrow')}</span><h3>{t('roles.heading')}</h3></div>
              <span className={styles.count}>{rosterRoles.length}</span>
            </div>
            <div className={styles.roleList}>
              {rosterRoles.map((role) => {
                const completed = selectedWorkflow?.completedRoles.includes(role) ?? false
                const current = !!selectedWorkflow && !completed && selectedWorkflow.currentRole === role
                const taskCount = workflowTasks.filter(task => task.role === role).length
                const statusKey = !selectedWorkflow
                  ? 'role.state.available'
                  : completed
                    ? 'role.state.completed'
                    : current
                      ? 'role.state.current'
                      : 'role.state.waiting'
                const markKey = ROLE_MARK_KEYS[role]
                const descriptionKey = ROLE_DESCRIPTION_KEYS[role]
                const selected = activeRoleFilter === role
                return (
                  <button
                    key={role}
                    type="button"
                    className={clsx(styles.roleCard, selected && styles.roleCardSelected)}
                    aria-pressed={selected}
                    disabled={!selectedWorkflow}
                    onClick={() => setRoleFilter(value => value === role ? null : role)}
                  >
                    <span
                      className={clsx(styles.roleMark, current && styles.roleMarkCurrent, completed && styles.roleMarkCompleted)}
                    >
                      {markKey ? t(markKey) : role.slice(0, 2).toUpperCase()}
                    </span>
                    <span className={styles.roleContent}>
                      <span className={styles.roleName}>{displayRole(role, t)}</span>
                      <span className={styles.roleDescription}>{descriptionKey ? t(descriptionKey) : ''}</span>
                      <span className={clsx(styles.roleState, current && styles.roleStateCurrent, completed && styles.roleStateCompleted)}>
                        <span className={styles.roleStateDot} />{t(statusKey)}<span className={styles.roleTaskCount}>{t('roles.taskCount', { count: taskCount })}</span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
          <div className={styles.projectFooter}><span className={styles.footerMark}><Icon name="check" /></span><span>{t('page.title')}</span><span className={styles.footerVersion}>{t('workspaces.local')}</span></div>
        </aside>

        <section className={styles.flowPane}>
          <div className={styles.flowHeader}>
            <div>
              <div className={styles.breadcrumb}><span>{t('workspace.breadcrumb')}</span><Icon name="arrow" /><b>{selectedWorkflow?.projectId ?? t('workspace.chooseProject')}</b></div>
              <h2>{selectedWorkflow?.projectId ?? t('workspace.taskFlow')}</h2>
              {selectedWorkflow && <div className={styles.subtleLine}>{t('workspace.updated', { date: formatDate(selectedWorkflow.updatedAt), id: shortId(selectedThreadId) })}</div>}
            </div>
            <span className={clsx(styles.statusPill, statusTone(selectedWorkflow?.status ?? ''))}>{selectedWorkflow ? labelForStatus(selectedWorkflow.status, t) : t('workspace.unselected')}</span>
          </div>

          {selectedWorkflow && roleStages.length > 0 && (
            <div className={styles.stageTrack}>
              {roleStages.map((role, index) => {
                const done = selectedWorkflow.completedRoles.includes(role)
                const current = selectedWorkflow.currentRole === role
                return (
                  <div className={clsx(styles.stage, done && styles.stageDone, current && styles.stageCurrent)} key={role}>
                    <span className={styles.stageDot}>{done ? <Icon name="check" /> : String(index + 1).padStart(2, '0')}</span>
                    <span>{displayRole(role, t)}</span>
                    {index < roleStages.length - 1 && <span className={styles.stageConnector} />}
                  </div>
                )
              })}
            </div>
          )}

          <div className={styles.taskListHeader}>
            <div><span className={styles.sectionLabel}>{t('taskFlow.label')}</span><h3>{taskScope === 'all' ? t('taskFlow.allHeading') : activeRoleFilter ? `${displayRole(activeRoleFilter, t)} · ${t('taskFlow.heading')}` : t('taskFlow.heading')} <span>{visibleTasks.length}</span></h3></div>
            <div className={styles.taskListActions}>
              <div className={styles.taskScopeSwitch} role="group" aria-label={t('taskFlow.scope.label')}>
                <button type="button" className={taskScope === 'workflow' ? styles.taskScopeActive : styles.taskScopeButton}
                  aria-pressed={taskScope === 'workflow'} onClick={() => { setTaskScope('workflow') }}>{t('taskFlow.scope.workflow')}</button>
                <button type="button" className={taskScope === 'all' ? styles.taskScopeActive : styles.taskScopeButton}
                  aria-pressed={taskScope === 'all'} onClick={() => { setRoleFilter(null); setTaskScope('all') }}>{t('taskFlow.scope.all')}</button>
              </div>
              {taskScope === 'workflow' && activeRoleFilter && <button type="button" className={styles.textButton} onClick={() => setRoleFilter(null)}>{t('roles.showAll')}</button>}
              <button type="button" className={styles.textButton} onClick={() => openSubmit()} disabled={!selectedThreadId}><Icon name="plus" /> {t('action.new')}</button>
            </div>
          </div>
          {taskScope === 'all' && <p className={styles.taskScopeNote}>{t('taskFlow.scope.recent')}</p>}
          {taskScope === 'all' && props.onSearchGlobalTasks && (
            <form
              className={styles.taskSearch}
              role="search"
              onSubmit={(event) => {
                event.preventDefault()
                void props.onSearchGlobalTasks?.(taskSearchDraft.trim())
              }}
            >
              <input
                className={styles.taskSearchInput}
                type="search"
                aria-label={t('taskFlow.search.label')}
                placeholder={t('taskFlow.search.placeholder')}
                maxLength={120}
                value={taskSearchDraft}
                onChange={event => {
                  setTaskSearchDraft(event.currentTarget.value)
                }}
              />
              <button
                className={styles.taskSearchButton}
                type="submit"
                disabled={props.globalTasksLoading === true
                  && taskSearchDraft.trim() === (props.globalTaskQuery ?? '')}
              >
                {props.globalTasksLoading ? t('taskFlow.search.loading') : t('taskFlow.search.submit')}
              </button>
            </form>
          )}

          {(props.loading || taskScope === 'all' && props.globalTasksLoading === true) && visibleTasks.length === 0 ? (
            <div className={styles.loadingState}>{taskScope === 'all' ? t('taskFlow.search.loading') : t('taskFlow.syncing')}</div>
          ) : visibleTasks.length === 0 ? (
            <div className={styles.emptyTask}>
              <span className={styles.emptyOrb}><Icon name="check" /></span>
              <strong>{taskScope === 'all' && props.globalTaskQuery
                ? t('taskFlow.search.empty')
                : selectedWorkflow
                  ? activeRoleFilter ? t('taskFlow.empty.role') : t('taskFlow.empty.title')
                  : t('taskFlow.empty.choose')}</strong>
              <span>{taskScope === 'all' && props.globalTaskQuery
                ? t('taskFlow.search.emptyDescription')
                : selectedWorkflow
                  ? activeRoleFilter ? t('taskFlow.empty.roleDescription') : t('taskFlow.empty.description')
                  : t('taskFlow.empty.description')}</span>
              {taskScope === 'workflow' && selectedWorkflow && !activeRoleFilter && <button type="button" className={styles.primaryButton} onClick={() => openSubmit()}><Icon name="plus" /> {t('action.create.first')}</button>}
            </div>
          ) : (
            <div className={styles.taskTimeline}>
              {visibleTasks.map((task, index) => {
                const parent = task.parentTaskId ? taskById.get(task.parentTaskId) : undefined
                const isSelected = task.id === selectedTaskId
                const taskWorkflow = workflows.find(workflow => workflow.threadId === task.threadId)
                return (
                  <div className={styles.timelineRow} key={task.id}>
                    <div className={styles.timelineRail}>
                      <span className={clsx(styles.timelineNode, statusTone(task.status))} />
                      {index < visibleTasks.length - 1 && <span className={styles.timelineStem} />}
                    </div>
                    <button type="button" className={clsx(styles.taskCard, isSelected && styles.taskSelected)} onClick={() => props.onSelectTask?.(task.id, task.threadId)}>
                      <div className={styles.taskTopline}>
                        <span className={styles.taskRole}>{displayRole(task.role, t)}</span>
                        <span className={styles.taskType}>{displayTaskType(task.taskType, t, task.codingKind)}</span>
                        <span className={clsx(styles.statusPill, statusTone(task.status))}>{labelForStatus(task.status, t)}</span>
                      </div>
                      {taskScope === 'all' && taskWorkflow && <span className={styles.parentLink}>{taskWorkflow.projectId}</span>}
                      <strong className={styles.taskTitle}>{task.title}</strong>
                      {parent && <span className={styles.parentLink}>↳ {t('task.parentLink', { title: parent.title })}</span>}
                      <div className={styles.taskBottom}>
                        <span>{formatDate(task.updatedAt ?? task.createdAt)}</span>
                        <span className={styles.taskId}>{shortId(task.id)}</span>
                      </div>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          {taskScope === 'all' && props.globalTasksHasMore && props.onLoadMoreTasks && (
            <button
              type="button"
              className={styles.textButton}
              disabled={props.loadingMoreTasks === true || props.globalTasksLoading === true || props.loading}
              onClick={() => { void props.onLoadMoreTasks?.() }}
            >
              {props.loadingMoreTasks ? t('taskFlow.loadingMore') : t('taskFlow.loadMore')}
            </button>
          )}
        </section>

        <aside className={styles.detailPane}>
          {!selectedTask ? (
            <div className={styles.detailEmpty}>
              <div className={styles.detailEmptyGlyph}><Icon name="clock" /></div>
              <span className={styles.sectionLabel}>{t('overview.label')}</span>
              <h2>{t('overview.heading')}</h2>
              {selectedWorkflow ? (
                <>
                  <p>{t('overview.chooseTask')}</p>
                  <div className={styles.overviewStats}><div><strong>{workflowTasks.length}</strong><span>{t('overview.taskCount')}</span></div><div><strong>{selectedWorkflow.completedRoles.length}/{selectedWorkflow.selectedRoles.length}</strong><span>{t('overview.roleCount')}</span></div></div>
                  <div className={styles.overviewBrief}><span className={styles.sectionLabel}>{t('overview.status')}</span><strong>{labelForStatus(selectedWorkflow.status, t)}</strong><span>{t('overview.currentRole', { role: displayRole(selectedWorkflow.currentRole, t) })}</span></div>
                </>
              ) : <p>{t('overview.chooseWorkspace')}</p>}
            </div>
          ) : (
            <div className={styles.detailScroll}>
              <div className={styles.detailHeader}>
                <span className={styles.sectionLabel}>{t('task.detail')}</span>
                <span className={clsx(styles.statusPill, statusTone(selectedTask.status))}>{labelForStatus(selectedTask.status, t)}</span>
              </div>
              <h2 className={styles.detailTitle}>{selectedTask.title}</h2>
              <div className={styles.detailBadges}>
                <span>{displayRole(selectedTask.role, t)}</span>
                <span>{displayTaskType(selectedTask.taskType, t, selectedTask.codingKind)}</span>
                <span>{shortId(selectedTask.id)}</span>
              </div>

              {actionError && <div className={styles.formError} role="alert">{actionError}</div>}
              <div className={styles.actionRow}>
                {canResume && <button type="button" className={styles.primaryButton} disabled={!!busyAction} onClick={() => void runAction('resume', () => props.onResumeTask(selectedThreadId, selectedTask.id))}>{t('action.resume')}</button>}
                {canCancel && <button type="button" className={styles.secondaryButton} disabled={!!busyAction} onClick={() => {
                  if (window.confirm(t('task.cancel.confirm', { title: selectedTask.title }))) void runAction('cancel', () => props.onCancelTask(selectedThreadId, selectedTask.id, t('task.cancel.reason')))
                }}>{t('action.cancel')}</button>}
                {canReview && !showReview && <button type="button" className={styles.secondaryButton} onClick={() => setShowReview(true)}>{t('action.review')}</button>}
              </div>
              {showReview && (
                <div className={styles.reviewBox}>
                  <label htmlFor="task-review-comment">{t('task.review.comment')}</label>
                  <textarea id="task-review-comment" value={reviewComment} onChange={event => setReviewComment(event.target.value)} placeholder={t('task.review.placeholder')} rows={3} />
                  <div className={styles.reviewActions}>{!qaParent && <button type="button" className={styles.secondaryButton} onClick={() => void review('rejected')} disabled={!!busyAction}>{t('action.return')}</button>}<button type="button" className={styles.primaryButton} onClick={() => void review('approved')} disabled={!!busyAction}>{t('action.approve')}</button></div>
                </div>
              )}

              <section className={styles.detailSection}><h3>{t('task.instruction')}</h3><p className={styles.detailText}>{selectedTask.instruction || selectedTask.description || t('task.instruction.empty')}</p></section>
              {selectedTask.summary && <section className={styles.detailSection}><h3>{t('task.summary')}</h3><p className={styles.detailText}>{selectedTask.summary}</p></section>}
              {selectedTask.error && <section className={styles.errorCard}><strong>{t('task.error')}</strong><p>{selectedTask.error}</p></section>}

              <section className={styles.detailSection}>
                <h3>{t('task.relations')} <span>{children.length + (selectedParent ? 1 : 0)}</span></h3>
                {selectedParent && <button type="button" className={styles.relationCard} onClick={() => props.onSelectTask?.(selectedParent.id)}><span className={styles.relationDot} /> <span><b>{t('task.parent')}</b><small>{selectedParent.title}</small></span><Icon name="arrow" /></button>}
                {children.map(child => <button type="button" className={styles.relationCard} key={child.id} onClick={() => props.onSelectTask?.(child.id)}><span className={styles.relationDot} /> <span><b>{t('task.child', { role: displayRole(child.role, t) })}</b><small>{child.title}</small></span><span className={clsx(styles.statusPill, statusTone(child.status))}>{labelForStatus(child.status, t)}</span></button>)}
                {!selectedParent && children.length === 0 && <p className={styles.mutedText}>{t('task.relations.empty')}</p>}
              </section>

              {qaParent && <div className={styles.nextActionCard}><div><span className={styles.sectionLabel}>{t('task.qaIssue.label')}</span><strong>{t('task.qaIssue')}</strong><p>{t('task.qaIssue.description')}</p></div><button type="button" className={styles.primaryButton} onClick={() => openSubmit({ role: 'frontend', task: 'code', parentTaskId: selectedTask.id })}><Icon name="plus" /> {t('action.createFix')}</button><button type="button" className={styles.secondaryButton} onClick={() => openSubmit({ role: 'backend', task: 'code', parentTaskId: selectedTask.id })}>{t('action.backendFix')}</button></div>}
              {canStartQa && <div className={styles.nextActionCard}><div><span className={styles.sectionLabel}>{t('task.nextStep.label')}</span><strong>{t('task.nextStep')}</strong><p>{t('task.nextStep.description')}</p></div><button type="button" className={styles.primaryButton} onClick={() => openSubmit({ role: 'qa', task: 'verify', parentTaskId: selectedTask.id })}><Icon name="plus" /> {t('action.startQa')}</button></div>}

              {selectedTask.verification !== undefined && selectedTask.verification !== null && <section className={styles.detailSection}><h3>{t('task.verification')}</h3><pre className={styles.codeBlock}>{stringify(selectedTask.verification)}</pre></section>}
              {selectedTask.outputArtifactId && <section className={styles.artifactCard}><span className={styles.sectionLabel}>{t('task.outputArtifact.label')}</span><strong>{shortId(selectedTask.outputArtifactId)}</strong><span>{t('task.outputArtifact')}</span></section>}

              <section className={styles.detailSection}>
                <h3>{t('task.events')} <span>{taskEvents.length}</span></h3>
                {taskEvents.length === 0 ? <p className={styles.mutedText}>{t('task.events.empty')}</p> : <div className={styles.eventList}>{taskEvents.slice(-12).reverse().map((event, index) => <div className={styles.eventRow} key={`${asString(event.id, String(index))}-${index}`}><span className={styles.eventDot} /><div><strong>{asString(event.eventType, asString(event.type, t('task.events.updated')))}</strong><p>{asString(event.summary, asString(event.description, asString(event.status)))}</p><time>{formatDate(event.createdAt ?? event.timestamp)}</time></div></div>)}</div>}
              </section>

              <div className={styles.detailFooter}><span>{t('task.created', { date: formatDate(selectedTask.createdAt) })}</span><span>{t('task.updated', { date: formatDate(selectedTask.updatedAt) })}</span></div>
            </div>
          )}
        </aside>
      </div>

      {workflowFormOpen && (
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyAction) setWorkflowFormOpen(false) }}>
          <form className={styles.modal} role="dialog" aria-modal="true" aria-label={t('workflow.create.title')} onSubmit={event => void submitWorkflow(event)}>
            <div className={styles.modalHeader}><div><span className={styles.sectionLabel}>{t('workflow.create.eyebrow')}</span><h2>{t('workflow.create.title')}</h2></div><button type="button" className={styles.closeButton} onClick={() => setWorkflowFormOpen(false)} disabled={busyAction === 'start-workflow'} aria-label={t('action.close')}><IconCloseOutlineRegular size={12} /></button></div>
            <div className={styles.formHint}>{t('workflow.create.description')}</div>
            <label className={styles.formField}><span>{t('workflow.project')}</span><input value={workflowProjectId} onChange={event => setWorkflowProjectId(event.target.value)} maxLength={128} placeholder={t('workflow.project.placeholder')} required /></label>
            <label className={styles.formField}><span>{t('workflow.brief')}</span><textarea value={workflowBrief} onChange={event => setWorkflowBrief(event.target.value)} rows={5} minLength={10} maxLength={50000} placeholder={t('workflow.brief.placeholder')} required /></label>
            <fieldset className={styles.workflowRoles}>
              <legend>{t('workflow.roles')}</legend>
              {WORKFLOW_ROLES.map(role => (
                <label key={role} className={styles.workflowRoleOption}>
                  <input type="checkbox" checked={workflowRoles.includes(role)} onChange={() => setWorkflowRoles(current => current.includes(role) ? current.filter(item => item !== role) : [...current, role])} />
                  <span>{t(ROLE_KEYS[role] ?? 'role.unassigned')}</span>
                </label>
              ))}
            </fieldset>
            {workflowError && <div className={styles.formError} role="alert">{workflowError}</div>}
            <div className={styles.modalFooter}><button type="button" className={styles.secondaryButton} onClick={() => setWorkflowFormOpen(false)} disabled={busyAction === 'start-workflow'}>{t('action.dismiss')}</button><button type="submit" className={styles.primaryButton} disabled={busyAction === 'start-workflow'}>{busyAction === 'start-workflow' ? t('workflow.create.busy') : t('workflow.create.submit')}</button></div>
          </form>
        </div>
      )}

      {formOpen && (
        <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyAction) setFormOpen(false) }}>
          <form className={styles.modal} role="dialog" aria-modal="true" aria-label={t('form.new.title')} onSubmit={event => void submitTask(event)}>
            <div className={styles.modalHeader}><div><span className={styles.sectionLabel}>{t('form.label')}</span><h2>{formParentTaskId ? t('form.related.title') : t('form.new.title')}</h2></div><button type="button" className={styles.closeButton} onClick={() => setFormOpen(false)} disabled={!!busyAction} aria-label={t('action.close')}><IconCloseOutlineRegular size={12} /></button></div>
            {formParentTaskId && <div className={styles.formHint}>{t('form.related.description', { title: taskById.get(formParentTaskId)?.title ?? shortId(formParentTaskId) })}</div>}
            {!workflowReadyForCoding && <div className={styles.formHint} role="status">{t('form.workflow.notReady')}</div>}
            <label className={styles.formField}><span>{t('form.role')}</span><select value={formRole} onChange={event => setFormRole(event.target.value as Role)}><option value="frontend">{t('role.frontend')}</option><option value="backend">{t('role.backend')}</option><option value="qa">{t('role.qa')}</option></select></label>
            <label className={styles.formField}><span>{t('form.kind')}</span><select value={formKind} onChange={event => setFormKind(event.target.value as CodingTaskKind)}><option value="code">{t('task.type.code')}</option><option value="verify">{t('task.type.verify')}</option></select></label>
            <label className={styles.formField}><span>{t('form.artifact')}</span><select value={formArtifactId} onChange={event => setFormArtifactId(event.target.value)}><option value="">{t('form.artifact.choose')}</option>{artifacts.filter(artifact => !artifact.status || artifact.status === 'ready').map(artifact => <option key={artifact.id} value={artifact.id}>{artifact.name} · {shortId(artifact.id)}</option>)}</select>{artifacts.length === 0 && <small>{t('form.artifact.empty')}</small>}</label>
            <button type="button" className={styles.secondaryButton} onClick={() => void generateArtifact()} disabled={!!busyAction || !workflowReadyForCoding || !selectedThreadId}>{busyAction === 'generate-artifact' ? t('form.artifact.generate.busy') : formRole === 'backend' ? t('form.artifact.generate.backend') : t('form.artifact.generate.frontend')}</button>
            <label className={styles.formField}><span>{t('form.instruction')}</span><textarea value={formInstruction} onChange={event => setFormInstruction(event.target.value)} rows={5} maxLength={4000} placeholder={formKind === 'verify' ? t('form.instruction.verify') : t('form.instruction.code')} required /></label>
            {formError && <div className={styles.formError} role="alert">{formError}</div>}
            <div className={styles.modalFooter}><button type="button" className={styles.secondaryButton} onClick={() => setFormOpen(false)} disabled={busyAction === 'submit'}>{t('action.dismiss')}</button><button type="submit" className={styles.primaryButton} disabled={busyAction === 'submit' || !formArtifactId || !workflowReadyForCoding}>{busyAction === 'submit' ? t('form.submit.busy') : t('action.submit')}</button></div>
          </form>
        </div>
      )}
    </main>
  )
}
