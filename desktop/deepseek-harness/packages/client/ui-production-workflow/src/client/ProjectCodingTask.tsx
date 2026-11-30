import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import { saveArtifactDownload } from './artifact-download.ts'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationCodingTask']
type TaskProps = { projectId: string; threadId: string; requestTask: Remote; t: PropsLocale<typeof NS>['t'] }

async function taskResult<T = TaskDetail>(input: ReturnType<Remote>): Promise<T> {
  const result = await input
  if (!result.ok) throw result.error
  return result.value as T
}

type QaDecision = 'approved' | 'rejected'
type QaCheckStatus = 'passed' | 'failed' | 'not_run' | 'not_applicable'
type VerificationCheck = {
  name: 'lint' | 'test' | 'build'; status: QaCheckStatus; command: string | null
  exitCode?: number | null; summary?: string; reason?: string | null; outputTruncated?: boolean
}
type CodingVerification = {
  checkedAt: string | null
  checks: VerificationCheck[]
  delivery?: { artifactId: string; filesSha256: string } | null
  changes: {
    added: { path: string; sha256: string }[]
    modified: { path: string; seedSha256: string; workspaceSha256: string }[]
    deleted: { path: string; sha256: string }[]
    truncated: boolean
  } | null
}
type FileComparison = { baseId: string; headId: string | null } & (
  | { kind: 'summary' }
  | { kind: 'lines'; lines: { type: 'context' | 'added' | 'removed'; text: string; oldLine: number | null; newLine: number | null; terminated: boolean }[] }
)
type QaReport = {
  artifactVersion: string | null
  status: QaCheckStatus | 'incomplete' | null
  checks: VerificationCheck[]
  diagnosis: string | null
  suggestedFixes: string[]
  canReview: boolean
  reportAvailable: boolean
  logsAvailable: boolean
  sourceAvailable: boolean
  review: { decision: QaDecision; reviewerUserId: string; reviewedAt: string; comment?: string | null } | null
}

type TaskDetail = {
  taskId: string
  runId: string
  parentRunId: string | null
  status: string
  attempt: number
  summary: string | null
  qa?: QaReport
  codingVerification?: CodingVerification
}
type TaskAction = 'resume' | 'cancel'
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)
const cancellable = new Set(['queued', 'running'])

export function ProjectCodingTaskForm({ projectId, threadId, requestTask, t, artifact, onAccepted, onClose }: TaskProps & {
  artifact: { id: string; title: string }
  onAccepted: (task: TaskDetail) => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<{ key: string; id: string }>()
  const inFlight = useRef<AbortController>()
  useEffect(() => () => inFlight.current?.abort(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const fields = new FormData(event.currentTarget)
    const role = String(fields.get('role'))
    const instruction = String(fields.get('instruction')).trim()
    if (!instruction) {
      setError(t('collaboration.codingInstructionRequired'))
      return
    }
    const key = JSON.stringify([role, instruction])
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    const controller = new AbortController()
    inFlight.current = controller
    setBusy(true)
    setError('')
    try {
      const task = await taskResult(requestTask(projectId, threadId, 'submit', null,
        { artifactId: artifact.id, role, task: role === 'qa' ? 'verify' : 'code', instruction, requestId: request.current.id },
        controller.signal))
      if (!controller.signal.aborted) onAccepted(task)
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure))
    } finally {
      inFlight.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <form className={collaborationStyles.roster} aria-label={t('collaboration.codingForm')} onSubmit={(event) => void submit(event)}>
    <p>{artifact.title}</p>
    <label>{t('collaboration.codingRole')}<select name="role" disabled={busy}>
      <option value="frontend">{t('collaboration.codingFrontend')}</option>
      <option value="backend">{t('collaboration.codingBackend')}</option>
      <option value="qa">{t('collaboration.codingQA')}</option>
    </select></label>
    <label>{t('collaboration.codingInstruction')}<textarea name="instruction" rows={3} required maxLength={4000} disabled={busy} /></label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className={styles.primaryButton} disabled={busy}>{t('collaboration.codingSubmit')}</button>
    <button type="button" className={styles.secondaryButton} disabled={busy} onClick={onClose}>{t('collaboration.codingCloseForm')}</button>
  </form>
}

export function ProjectCodingTaskDetail({ projectId, threadId, requestTask, t, taskId, canResume, onChanged }: TaskProps & {
  taskId: string
  canResume: boolean
  onChanged: (task: TaskDetail) => void
}) {
  const [task, setTask] = useState<TaskDetail>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [revision, setRevision] = useState(0)
  const action = useRef<AbortController>()

  useEffect(() => () => action.current?.abort(), [projectId, threadId, taskId])
  useEffect(() => {
    const controller = new AbortController()
    void taskResult(requestTask(projectId, threadId, 'detail', taskId, null, controller.signal))
      .then((value) => { if (!controller.signal.aborted) setTask(value) })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(messageOf(failure)) })
    return () => controller.abort()
  }, [projectId, threadId, taskId, requestTask, revision])

  function refresh() {
    setError('')
    setRevision((value) => value + 1)
  }

  async function mutate(operation: TaskAction) {
    if (action.current) return
    const controller = new AbortController()
    action.current = controller
    setBusy(true)
    setError('')
    try {
      const updated = await taskResult(requestTask(projectId, threadId, operation, taskId, null, controller.signal))
      if (!controller.signal.aborted) {
        setConfirmCancel(false)
        setTask((value) => value && { ...value, status: updated.status, attempt: updated.attempt ?? value.attempt })
        refresh()
        onChanged(updated)
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure))
    } finally {
      action.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section aria-label={t('collaboration.codingDetail')}>
    {error && <p role="alert">{error}</p>}
    {!task && !error && <p role="status">{t('workbuddy.loading')}</p>}
    {task && <>
      <p>{t('collaboration.codingIdentity', { task: task.taskId, run: task.runId, status: task.status })}</p>
      {task.parentRunId && <p>{t('collaboration.codingParentRun', { run: task.parentRunId })}</p>}
      {task.summary && <p>{task.summary}</p>}
    </>}
    {task?.qa && <ProjectQaDetails projectId={projectId} threadId={threadId} taskId={taskId} requestTask={requestTask} t={t} qa={task.qa} editable={canResume} onReview={(updated) => {
      setTask((value) => value?.qa ? { ...value, status: updated.status, qa: { ...value.qa, canReview: false } } : value)
      refresh()
      onChanged(updated)
    }} />}
    {task?.codingVerification && <CodingVerificationDetails projectId={projectId} threadId={threadId} taskId={taskId} requestTask={requestTask} verification={task.codingVerification} t={t} />}
    <button type="button" className={styles.secondaryButton} disabled={busy} onClick={refresh}>{t('collaboration.codingRefresh')}</button>
    {task && canResume && ['failed', 'blocked'].includes(task.status) &&
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void mutate('resume')}>{t('collaboration.codingResume')}</button>}
    {task && cancellable.has(task.status) && (confirmCancel ? <>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void mutate('cancel')}>{t('collaboration.codingConfirmCancel')}</button>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setConfirmCancel(false)}>{t('collaboration.codingKeep')}</button>
    </> : <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setConfirmCancel(true)}>{t('collaboration.codingCancel')}</button>)}
  </section>
}

function CheckResults({ checks, t }: { checks: VerificationCheck[]; t: PropsLocale<typeof NS>['t'] }) {
  if (!checks.length) return null
  return <ul>{checks.map((check) => <li key={check.name}>
    <p>{check.name} · {t(`collaboration.qaStatus.${check.status}`)}{check.exitCode == null ? '' : ` · ${t('collaboration.qaExitCode', { code: check.exitCode })}`}</p>
    {check.command && <code>{check.command}</code>}
    {check.reason && <p>{check.reason}</p>}
    {check.summary && <details><summary>{t('collaboration.qaShowOutput')}</summary><pre className={collaborationStyles.outputPreview}>{check.summary}</pre></details>}
    {check.outputTruncated && <p>{t('collaboration.qaOutputTruncated')}</p>}
  </li>)}</ul>
}

function CodingVerificationDetails({ projectId, threadId, taskId, requestTask, verification, t }: TaskProps & { taskId: string; verification: CodingVerification }) {
  const { checks, changes, checkedAt, delivery } = verification
  const [selectedPath, setSelectedPath] = useState<string>()
  const download = useRef<AbortController | undefined>(undefined)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  useEffect(() => () => download.current?.abort(), [projectId, threadId, taskId])

  async function downloadDelivery() {
    if (download.current) return
    const controller = new AbortController()
    download.current = controller
    setDownloading(true)
    setDownloadError('')
    try {
      const file = await taskResult<{ filename: string; base64: string }>(
        requestTask(projectId, threadId, 'delivery', taskId, null, controller.signal),
      )
      controller.signal.throwIfAborted()
      saveArtifactDownload(file)
    } catch (failure) {
      if (!controller.signal.aborted) setDownloadError(messageOf(failure))
    } finally {
      if (download.current === controller) download.current = undefined
      if (!controller.signal.aborted) setDownloading(false)
    }
  }
  return <section className={collaborationStyles.roster} aria-label={t('collaboration.codeVerification')}>
    <h4>{t('collaboration.codeVerification')}</h4>
    {checkedAt && <p><time dateTime={checkedAt}>{new Date(checkedAt).toLocaleString()}</time></p>}
    {!checks.length && <p>{t('collaboration.qaNoChecks')}</p>}
    <CheckResults checks={checks} t={t} />
    {delivery && <>
      <button type="button" className={styles.secondaryButton} disabled={downloading}
        onClick={() => void downloadDelivery()}>{t('collaboration.codeDownloadDelivery')}</button>
      <details><summary>{t('collaboration.codeDeliveryIdentity')}</summary>
        <pre className={collaborationStyles.outputPreview}>{delivery.artifactId}{'\n'}{delivery.filesSha256}</pre>
      </details>
      {downloadError && <p role="alert">{downloadError}</p>}
    </>}
    {changes && <section aria-label={t('collaboration.codeChanges')}>
      <h4>{t('collaboration.codeChanges')}</h4>
      <p>{t('collaboration.codeChangesBasis')}</p>
      {!changes.added.length && !changes.modified.length && !changes.deleted.length && <p>{t('collaboration.codeNoChanges')}</p>}
      {(['added', 'modified', 'deleted'] as const).map((kind) => changes[kind].length > 0 && (
        <details key={kind}>
          <summary>{t(`collaboration.codeChange.${kind}`)} · {changes[kind].length}</summary>
          <ul>{changes[kind].map((file) => <li key={file.path}>
            <code>{file.path}</code>
            <pre className={collaborationStyles.outputPreview}>{'seedSha256' in file
              ? `${t('collaboration.codeOriginalHash', { hash: file.seedSha256 })}\n${t('collaboration.codeCurrentHash', { hash: file.workspaceSha256 })}`
              : t('collaboration.codeHash', { hash: file.sha256 })}</pre>
            <button type="button" className={styles.secondaryButton} aria-expanded={selectedPath === file.path}
              onClick={() => setSelectedPath((path) => path === file.path ? undefined : file.path)}>{t('collaboration.codeCompare')}</button>
            {selectedPath === file.path && <WorkspaceFileComparison projectId={projectId} threadId={threadId} taskId={taskId} requestTask={requestTask} path={file.path} t={t} />}
          </li>)}</ul>
        </details>
      ))}
      {changes.truncated && <p>{t('collaboration.codeChangeLimit')}</p>}
    </section>}
  </section>
}


function WorkspaceFileComparison({ projectId, threadId, taskId, requestTask, path, t }: TaskProps & { taskId: string; path: string }) {
  const [file, setFile] = useState<FileComparison>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void taskResult<FileComparison>(requestTask(projectId, threadId, 'compare', taskId, path, controller.signal))
      .then((value) => { if (!controller.signal.aborted) setFile(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(messageOf(failure)); })
    return () => controller.abort()
  }, [projectId, threadId, taskId, requestTask, path])

  if (error) return <p role="alert">{error}</p>
  if (!file) return <p role="status">{t('collaboration.codeComparing')}</p>
  if (file.kind === 'summary') return <p role="status">{t('collaboration.codeComparisonSummary')}</p>
  return <section aria-label={t('collaboration.codeLineDiff')}>
    <p>{t('collaboration.codeBaseArtifact', { id: file.baseId })}</p>
    <p>{file.headId && t('collaboration.codeHeadArtifact', { id: file.headId })}</p>
    <pre className={collaborationStyles.outputPreview}>{file.lines.map((line) => {
      const sign = line.type === 'added' ? '+' : line.type === 'removed' ? '−' : ' '
      return `${line.oldLine ?? ''}\t${line.newLine ?? ''}\t${sign} ${line.text}${line.terminated ? '' : ` [${t('collaboration.codeMissingNewline')}]`}`
    }).join('\n')}</pre>
  </section>
}


function ProjectQaDetails({ projectId, threadId, taskId, requestTask, t, qa, editable, onReview }: TaskProps & {
  taskId: string
  qa: QaReport
  editable: boolean
  onReview: (result: TaskDetail) => void
}) {
  const [decision, setDecision] = useState<QaDecision>('approved')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController>()
  const reviewRequest = useRef<{ key: string; id: string }>()
  useEffect(() => () => pending.current?.abort(), [projectId, threadId, taskId])

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      await operation(controller.signal)
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure))
    } finally {
      pending.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const comment = String(new FormData(event.currentTarget).get('comment') ?? '').trim()
    if (decision === 'rejected' && !comment) {
      setError(t('collaboration.qaRejectionRequired'))
      return
    }
    void run(async (signal) => {
      const key = JSON.stringify([decision, comment])
      if (reviewRequest.current?.key !== key) reviewRequest.current = { id: crypto.randomUUID(), key }
      const result = await taskResult(requestTask(projectId, threadId, 'review', taskId,
        { reviewId: reviewRequest.current.id, decision, comment }, signal))
      if (!signal.aborted) onReview(result)
    })
  }

  function download(kind: 'report' | 'logs' | 'source') {
    void run(async (signal) => {
      const file = await taskResult<{ filename: string; base64: string }>(requestTask(projectId, threadId, kind, taskId, null, signal))
      signal.throwIfAborted()
      saveArtifactDownload(file)
    })
  }

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.qaResults')}>
    <h4>{t('collaboration.qaResults')}</h4>
    <p>{qa.status ? t(`collaboration.qaStatus.${qa.status}`) : t('collaboration.qaNoChecks')}</p>
    {qa.artifactVersion && <p>{t('collaboration.qaVersion', { version: qa.artifactVersion })}</p>}
    {qa.sourceAvailable && <button type="button" className={styles.secondaryButton} disabled={busy}
      onClick={() => download('source')}>{t('collaboration.qaDownloadSource')}</button>}
    {qa.diagnosis && <p>{qa.diagnosis}</p>}
    <CheckResults checks={qa.checks} t={t} />
    {qa.suggestedFixes.length > 0 && <>
      <h4>{t('collaboration.qaSuggestedFixes')}</h4>
      <ul>{qa.suggestedFixes.map((fix, index) => <li key={index}>{fix}</li>)}</ul>
    </>}
    {qa.reportAvailable && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() =>
      download('report')}>{t('collaboration.qaDownloadReport')}</button>}
    {qa.logsAvailable && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() =>
      download('logs')}>{t('collaboration.qaDownloadLogs')}</button>}
    {qa.review && <p>{t(qa.review.decision === 'approved' ? 'collaboration.qaApproved' : 'collaboration.qaRejected')} · {qa.review.reviewerUserId}
      {' · '}<time dateTime={qa.review.reviewedAt}>{new Date(qa.review.reviewedAt).toLocaleString()}</time>
      {qa.review.comment && <> · {qa.review.comment}</>}
    </p>}
    {error && <p role="alert">{error}</p>}
    {editable && qa.canReview && <form className={collaborationStyles.roster} aria-label={t('collaboration.qaReview')} onSubmit={submit}>
      <label>{t('collaboration.qaDecision')}<select value={decision} disabled={busy} onChange={(event) => setDecision(event.target.value === 'rejected' ? 'rejected' : 'approved')}>
        <option value="approved">{t('collaboration.qaApprove')}</option>
        <option value="rejected">{t('collaboration.qaReject')}</option>
      </select></label>
      <label>{t('collaboration.qaComment')}<textarea name="comment" rows={3} maxLength={2000} required={decision === 'rejected'} disabled={busy} /></label>
      <button type="submit" className={styles.primaryButton} disabled={busy}>{t('collaboration.qaSubmitReview')}</button>
    </form>}
  </section>
}
