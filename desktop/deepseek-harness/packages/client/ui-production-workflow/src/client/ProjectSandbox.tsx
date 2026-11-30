import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'
import { saveArtifactDownload } from './artifact-download.ts'

type Remote = Context['remote']['ragAgentOps']['collaborationSandbox']
async function sandboxResult<T>(call: ReturnType<Remote>): Promise<T> {
  const reply = await call
  if (!reply.ok) throw reply.error
  return reply.value as T
}

type Role = 'frontend' | 'backend' | 'qa'
type Source = {
  id: string
  title: string
  roles: Role[]
  repository: { provider: string; name: string } | null
}
type Sources = { items: Source[]; nextCursor: string | null }
type Status = {
  active: boolean
  ready: boolean
  expired?: boolean
  artifactId?: string
  repository?: { fullName: string; branch: string }
  devServer?: { port: number; startedAt: string } | null
}
type Command = 'lint' | 'test' | 'build'
type CommandResult = {
  command: string
  output: string
  exitCode: number | null
  timedOut: boolean
  outputTruncated: boolean
  at?: string
}
type Export = { id: string; filename: string }
type PreviewTicket = { ticket: string }

const PREVIEW_PORTS = [5173, 4173, 3000, 8080] as const

export function ProjectSandbox({ projectId, threadId, requestSandbox, editable, t }: {
  projectId: string
  threadId: string
  requestSandbox: Remote
  editable: boolean
  t: PropsLocale<typeof NS>['t']
}) {
  const [status, setStatus] = useState<Status>()
  const [sources, setSources] = useState<Sources>()
  const [selection, setSelection] = useState('')
  const [role, setRole] = useState<Role>()
  const [origin, setOrigin] = useState<'zip' | 'git'>('zip')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<CommandResult[]>([])
  const [archive, setArchive] = useState<Export>()
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [previewPort, setPreviewPort] = useState<(typeof PREVIEW_PORTS)[number]>(5173)
  const [previewScript, setPreviewScript] = useState<'dev' | 'preview'>('dev')
  const [previewTicket, setPreviewTicket] = useState('')
  const pending = useRef<AbortController | undefined>(undefined)

  useEffect(() => () => pending.current?.abort(), [])

  async function work(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      await operation(controller.signal)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (pending.current === controller) pending.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function refreshHistory(signal: AbortSignal) {
    const history = await sandboxResult<{ items: CommandResult[] }>(
      requestSandbox(projectId, threadId, 'commandHistory', null, signal),
    )
    if (!signal.aborted) setLogs(history.items)
  }

  useEffect(() => {
    const controller = new AbortController()
    void sandboxResult<Status>(requestSandbox(projectId, threadId, 'status', null, controller.signal))
      .then(async (value) => {
        if (controller.signal.aborted) return
        setStatus(value)
        if (value.active) await refreshHistory(controller.signal)
      })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [projectId, threadId, requestSandbox])

  const selected = sources?.items.find((item) => item.id === selection)
  function loadSources(cursor?: string) {
    void work(async (signal) => {
      const page = await sandboxResult<Sources>(requestSandbox(projectId, threadId, 'sources', cursor ?? null, signal))
      if (!signal.aborted) setSources((current) => cursor && current ? {
        items: [...current.items, ...page.items.filter((item) => !current.items.some((prior) => prior.id === item.id))],
        nextCursor: page.nextCursor,
      } : page)
    })
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || !role) return
    void work(async (signal) => {
      const next = await sandboxResult<Status>(requestSandbox(projectId, threadId, 'start', { artifactId: selected.id, origin, role }, signal))
      if (!signal.aborted) setStatus(next)
    })
  }

  function runCommand(task: Command) {
    void work(async (signal) => {
      await sandboxResult<CommandResult>(requestSandbox(projectId, threadId, 'commands', { task }, signal))
      if (!signal.aborted) await refreshHistory(signal)
    })
  }

  function exportWorkspace() {
    void work(async (signal) => {
      const result = await sandboxResult<Export>(requestSandbox(projectId, threadId, 'export', null, signal))
      if (!signal.aborted) setArchive(result)
    })
  }

  function discardWorkspace() {
    void work(async (signal) => {
      await sandboxResult(requestSandbox(projectId, threadId, 'destroy', { confirmDiscard: true }, signal))
      if (!signal.aborted) {
        setStatus({ active: false, ready: false })
        setConfirmDiscard(false)
        setLogs([])
        setPreviewTicket('')
      }
    })
  }

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.sandbox.panel')}>
    <p role="status">{status ? status.expired ? t('collaboration.sandbox.state.expired') : status.ready ? t('collaboration.sandbox.state.ready') :
      status.active ? t('collaboration.sandbox.state.unavailable') : t('collaboration.sandbox.state.inactive') : t('collaboration.sandbox.state.loading')}</p>
    {status?.artifactId && <p>{t('collaboration.sandbox.base')} <code>{status.artifactId}</code></p>}
    {status?.repository && <p>{status.repository.fullName} · <code>{status.repository.branch}</code></p>}
    {status?.devServer && <p role="status">{t('collaboration.sandbox.devRunning', { port: status.devServer.port })}</p>}
    {error && <p role="alert">{error}</p>}
    <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => void work(async (signal) => {
      const value = await sandboxResult<Status>(requestSandbox(projectId, threadId, 'status', null, signal))
      if (!signal.aborted) {
        setStatus(value)
        if (value.active) await refreshHistory(signal)
      }
    })}>{t('collaboration.sandbox.refresh')}</button>
    {editable && status?.active && !status.expired && <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() =>
      void work(async (signal) => {
        const value = await sandboxResult<Status>(requestSandbox(projectId, threadId, 'resume', null, signal))
        if (!signal.aborted) setStatus(value)
      })}>{t('collaboration.sandbox.resume')}</button>}
    {editable && status?.ready && <>
      {(['lint', 'test', 'build'] as const).map((task) => <button key={task} className={styles.secondaryButton}
        type="button" disabled={busy} onClick={() => runCommand(task)}>{t('collaboration.sandbox.command', { task })}</button>)}
      <button className={styles.secondaryButton} type="button" disabled={busy}
        onClick={exportWorkspace}>{t('collaboration.sandbox.export')}</button>
      <label>{t('collaboration.sandbox.previewScript')} <select value={previewScript} disabled={busy}
        onChange={(event) => setPreviewScript(event.target.value === 'preview' ? 'preview' : 'dev')}>
        <option value="dev">{t('collaboration.sandbox.script.dev')}</option>
        <option value="preview">{t('collaboration.sandbox.script.preview')}</option>
      </select></label>
      <label>{t('collaboration.sandbox.previewPort')} <select value={previewPort} disabled={busy}
        onChange={(event) => setPreviewPort(Number(event.target.value) as (typeof PREVIEW_PORTS)[number])}>
        {PREVIEW_PORTS.map((port) => <option key={port} value={port}>{port}</option>)}
      </select></label>
      <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => void work(async (signal) => {
        const next = await sandboxResult<Status>(requestSandbox(projectId, threadId, 'devServerStart', {
          port: previewPort, script: previewScript,
        }, signal))
        if (!signal.aborted) setStatus(next)
      })}>{t('collaboration.sandbox.startPreview')}</button>
      <button className={styles.secondaryButton} type="button" disabled={busy || !status.devServer} onClick={() => void work(async (signal) => {
        await sandboxResult(requestSandbox(projectId, threadId, 'devServerStop', null, signal))
        const next = await sandboxResult<Status>(requestSandbox(projectId, threadId, 'status', null, signal))
        if (!signal.aborted) {
          setStatus(next)
          setPreviewTicket('')
        }
      })}>{t('collaboration.sandbox.stopPreview')}</button>
      <button className={styles.secondaryButton} type="button" disabled={busy || !status.devServer} onClick={() => void work(async (signal) => {
        const ticket = await sandboxResult<PreviewTicket>(requestSandbox(projectId, threadId, 'previewTicket', {
          port: previewPort,
        }, signal))
        if (!signal.aborted) setPreviewTicket(ticket.ticket)
      })}>{t('collaboration.sandbox.openPreview')}</button>
    </>}
    {previewTicket && <p><code aria-label={t('collaboration.sandbox.previewFrame')}>{previewTicket}</code></p>}
    {archive && <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => void work(async (signal) => {
      const file = await sandboxResult<{ filename: string; base64: string }>(requestSandbox(projectId, threadId, 'download', archive.id, signal))
      signal.throwIfAborted()
      saveArtifactDownload(file)
    })}>{t('collaboration.sandbox.download', { name: archive.filename })}</button>}
    {logs.length > 0 && <section aria-label={t('collaboration.sandbox.log')}>
      {logs.map((log, index) => <article key={`${log.command}-${log.at ?? index}`}>
        <p>{log.command} · {log.timedOut ? t('collaboration.sandbox.timedOut') :
          log.exitCode === null ? t('collaboration.sandbox.noExitCode') : t('collaboration.qaExitCode', { code: log.exitCode })}</p>
        <pre className={collaborationStyles.outputPreview}>{log.output}</pre>
        {log.outputTruncated && <p>{t('collaboration.qaOutputTruncated')}</p>}
      </article>)}
    </section>}
    {editable && status?.active && (confirmDiscard ? <div>
      <p>{t('collaboration.sandbox.discardMessage')}</p>
      <button className={styles.secondaryButton} type="button" disabled={busy}
        onClick={discardWorkspace}>{t('collaboration.sandbox.discardConfirm')}</button>
      <button className={styles.secondaryButton} type="button" disabled={busy}
        onClick={() => setConfirmDiscard(false)}>{t('collaboration.sandbox.discardCancel')}</button>
    </div> : <button className={styles.secondaryButton} type="button" disabled={busy}
      onClick={() => setConfirmDiscard(true)}>{t('collaboration.sandbox.discard')}</button>)}
    {editable && status && !status.active && <>
      {!sources && <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => loadSources()}>{t('collaboration.sandbox.choose')}</button>}
      {sources && <form className={collaborationStyles.roster} onSubmit={start}>
        <label>{t('collaboration.sandbox.base')} <select value={selection} disabled={busy} onChange={(event) => {
          const id = event.currentTarget.value
          setSelection(id)
          setRole(sources.items.find((item) => item.id === id)?.roles[0])
          setOrigin('zip')
        }}>
          <option value="">{t('collaboration.sandbox.chooseOption')}</option>
          {sources.items.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {selected && <label>{t('collaboration.sandbox.role')} <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value as Role)}>
          {selected.roles.map((value) => <option key={value} value={value}>{t(`collaboration.sandbox.role.${value}`)}</option>)}
        </select></label>}
        {selected?.repository && <label>{t('collaboration.sandbox.origin')} <select value={origin} disabled={busy} onChange={(event) =>
          setOrigin(event.target.value === 'git' ? 'git' : 'zip')}>
          <option value="zip">{t('collaboration.sandbox.zip')}</option>
          <option value="git">{t('collaboration.sandbox.git', { name: selected.repository.name })}</option>
        </select></label>}
        {sources.nextCursor && <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => loadSources(sources.nextCursor!)}>{t('collaboration.sandbox.more')}</button>}
        {sources.items.length === 0 && !sources.nextCursor && <p>{t('collaboration.sandbox.empty')}</p>}
        <button className={styles.secondaryButton} type="submit" disabled={busy || !selected || !role}>{t('collaboration.sandbox.start')}</button>
      </form>}
    </>}
  </section>
}
