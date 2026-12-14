import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { JsonValue } from '../types.ts'
import { ProjectIncidents } from './ProjectIncidents.tsx'
import { ProjectRunbooks } from './ProjectRunbooks.tsx'
import type { OperationsProjectReference } from './operations-project-reference.ts'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationOperations']
type Translate = PropsLocale<typeof NS>['t']
const logLevels = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'WARNING', 'ERROR', 'FATAL'] as const
const toolNames = ['alerts', 'logs', 'traces', 'metrics', 'changes'] as const
type ToolName = typeof toolNames[number]
const diagnosticCodes = [
  'provider_not_configured', 'provider_denied', 'provider_unreachable', 'provider_response_invalid',
  'provider_response_too_large', 'provider_timeout', 'invalid_window', 'invalid_source', 'invalid_trace_id',
  'trace_id_required', 'metric_not_allowed', 'diagnostic_failed',
] as const

function diagnosticReason(code: string, t: Translate) {
  const known = diagnosticCodes.find(key => key === code)
  return known ? t(`collaboration.ops.code.${known}`) : <code>{code}</code>
}

type Evidence = { timestamp: string } & (
  | { kind: 'log'; level?: string; traceId?: string; summary?: string; summaryTruncated?: true }
  | { kind: 'span'; traceId: string; spanId: string; status?: string }
  | { kind: 'metric'; metric: string; value: string }
  | { kind: 'alert'; alertName: string }
  | { kind: 'change'; changeId: string; changeType: string; revision?: string; outcome?: string }
)
type ToolResult =
  | { status: 'completed'; evidence: Evidence[]; limited: boolean }
  | { status: 'failed' | 'unavailable' | 'skipped'; code: string }
type Source = {
  id: string
  label: string
  service: string
  environment: string
  knowledgeBase?: { id: string; name: string }
  runbookLinks: { title: string; url: string }[]
  tools: Partial<Record<ToolName, 'configured' | 'unavailable'>>
  metricNames: string[]
}
type Profile = { canRun: boolean; sources: Source[] }
type Receipt = {
  runId: string
  taskId: string
  sourceId: string
  service: string
  environment: string
  from: string
  to: string
  queriedAt?: string
  tools: Partial<Record<ToolName, ToolResult>>
  report?: DiagnosticReport
}
type ReportEvidence = Evidence & { id: string; sourceId: string; service: string; environment: string }
type SharedAlert = Pick<Receipt, 'runId' | 'service' | 'environment' | 'from' | 'to' | 'queriedAt'> & {
  projectId: string
  sourceId: string
  evidence: ReportEvidence
}
type LinkedGroup = { id: string; name: string }

type DiagnosticReport = {
  version: 1
  conclusion: 'cause_unconfirmed'
  evidence: ReportEvidence[]
  gaps: { tool: ToolName; reason: 'unavailable' | 'failed' | 'skipped' | 'empty' | 'truncated'; code?: string }[]
  conflicts: { kind: 'span_status' | 'change_outcome'; evidenceIds: string[] }[]
  hypotheses: {
    kind: 'trace_failure' | 'recent_change'
    relationship: 'same_trace' | 'temporal_proximity'
    confidence: 'limited' | 'low'
    evidenceIds: string[]
  }[]
}

async function valueOf<T>(request: ReturnType<Remote>): Promise<T> {
  const response = await request
  if (!response.ok) throw response.error
  return response.value as T
}

function safeLink(value: string) {
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
  return undefined
}

function localInput(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function ObservationTime({ value, t }: { value: string | undefined; t: Translate }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!value) return
    const tick = setInterval(() => { setNow(Date.now()) }, 30_000)
    return () => { clearInterval(tick) }
  }, [value])
  if (!value) return null
  const stale = now - Date.parse(value) > 900_000
  return <p>{t('collaboration.ops.queriedAt')} <time dateTime={value}>{value}</time>
    {stale && <> · {t('collaboration.ops.observationOld')}</>}
  </p>
}

function EvidenceContent({ row, t }: { row: Evidence; t: Translate }) {
  return <>
    <time dateTime={row.timestamp}>{row.timestamp}</time>
    {row.kind === 'log' && row.level && <> · {t('collaboration.ops.level')} <code>{row.level}</code></>}
    {row.kind === 'log' && row.summary && <> · <code style={{ overflowWrap: 'anywhere' }}>{row.summary}</code></>}
    {row.kind === 'log' && row.summaryTruncated && <> · {t('collaboration.ops.summaryLimited')}</>}
    {row.kind === 'log' && row.traceId && <> · {t('collaboration.ops.traceLabel')} <code>{row.traceId}</code></>}
    {row.kind === 'span' && <>
      {' · '}{t('collaboration.ops.traceLabel')} <code>{row.traceId}</code>{' · '}{t('collaboration.ops.spanLabel')} <code>{row.spanId}</code>
      {row.status && <> · <code>{row.status}</code></>}
    </>}
    {row.kind === 'metric' && <> · <code>{row.metric}</code> = <code>{row.value}</code></>}
    {row.kind === 'alert' && <> · <code>{row.alertName}</code></>}
    {row.kind === 'change' && <>
      {' · '}<code>{row.changeType}</code>{' · '}<code>{row.changeId}</code>
      {row.revision && <> · <code>{row.revision}</code></>}
      {row.outcome && <> · <code>{row.outcome}</code></>}
    </>}
  </>
}

function Report({ report, projectId, runId, request, initialEvidenceId, groups, t }: {
  report: DiagnosticReport
  projectId: string
  runId: string
  request: Remote
  initialEvidenceId: string | undefined
  groups: readonly LinkedGroup[]
  t: Translate
}) {
  const [selected, setSelected] = useState<{ id: string; data?: ReportEvidence; failed?: boolean }>()
  const pending = useRef<AbortController>()
  const sharing = useRef<AbortController>()
  const [shareStatus, setShareStatus] = useState<{ id: string; state: 'sending' | 'sent' | 'failed' }>()
  const evidenceButtons = useRef(new Map<string, HTMLButtonElement>())
  useEffect(() => () => {
    pending.current?.abort()
    sharing.current?.abort()
  }, [])

  const openEvidence = useCallback((id: string) => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setSelected({ id })
    void valueOf<ReportEvidence>(request(projectId, 'evidence', { runId, evidenceId: id }, controller.signal)).then((data) => {
      if (data.id !== id) throw new Error('Unexpected evidence ID')
      if (!controller.signal.aborted) setSelected({ id, data })
    }).catch(() => {
      if (!controller.signal.aborted) setSelected({ id, failed: true })
    })
  }, [projectId, request, runId])

  useEffect(() => {
    if (!initialEvidenceId) return
    evidenceButtons.current.get(initialEvidenceId)?.focus()
    openEvidence(initialEvidenceId)
  }, [initialEvidenceId, openEvidence])

  function shareEvidence(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault()
    const groupId = new FormData(event.currentTarget).get('operationsGroup')
    if (sharing.current || typeof groupId !== 'string' || !groups.some(group => group.id === groupId)) return
    const controller = new AbortController()
    sharing.current = controller
    setShareStatus({ id, state: 'sending' })
    void valueOf(request(projectId, 'shareEvidence', { runId, evidenceId: id, groupId }, controller.signal)).then(() => {
      if (!controller.signal.aborted) setShareStatus({ id, state: 'sent' })
    }).catch(() => {
      if (!controller.signal.aborted) setShareStatus({ id, state: 'failed' })
    }).finally(() => {
      if (!controller.signal.aborted) sharing.current = undefined
    })
  }

  function references(ids: string[]) {
    return <ul>{ids.map((id) => {
      const index = report.evidence.findIndex(row => row.id === id)
      if (index < 0) return null
      return <li key={id}><button type="button" className={styles.secondaryButton}
        onClick={() => evidenceButtons.current.get(id)?.focus()}>
        {t('collaboration.ops.evidence')} {index + 1}
      </button></li>
    })}</ul>
  }

  return <section aria-label={t('collaboration.ops.report')}>
    <h5>{t('collaboration.ops.report')}</h5>
    <p>{t('collaboration.ops.causeUnconfirmed')}</p>
    {report.hypotheses.length > 0 && <>
      <h6>{t('collaboration.ops.hypotheses')}</h6>
      <ul>{report.hypotheses.map(item => <li key={item.kind}>
        {t(`collaboration.ops.hypothesis.${item.kind}`)} · {t(`collaboration.ops.relationship.${item.relationship}`)} · {t(`collaboration.ops.confidence.${item.confidence}`)}
        {references(item.evidenceIds)}
      </li>)}</ul>
    </>}
    {report.conflicts.length > 0 && <>
      <h6>{t('collaboration.ops.conflicts')}</h6>
      <ul>{report.conflicts.map(item => <li key={item.kind + item.evidenceIds.join(':')}>
        {t(`collaboration.ops.conflict.${item.kind}`)}
        {references(item.evidenceIds)}
      </li>)}</ul>
    </>}
    {report.gaps.length > 0 && <>
      <h6>{t('collaboration.ops.gaps')}</h6>
      <ul>{report.gaps.map(item => <li key={item.tool + item.reason}>
        {t(`collaboration.ops.tool.${item.tool}`)} · {t(`collaboration.ops.gap.${item.reason}`)}
        {item.code && <>{' · '}{diagnosticReason(item.code, t)}</>}
      </li>)}</ul>
    </>}
    {selected?.failed && !report.evidence.some(row => row.id === selected.id)
      && <p role="alert">{t('collaboration.ops.evidenceFailed')}</p>}
    {report.evidence.length > 0 && <>
      <h6>{t('collaboration.ops.evidence')}</h6>
      <ol>{report.evidence.map((row, index) => <li key={row.id}>
        <EvidenceContent row={row} t={t} />{' '}
        <button type="button" className={styles.secondaryButton} ref={(element) => {
          if (element) evidenceButtons.current.set(row.id, element)
          else evidenceButtons.current.delete(row.id)
        }} aria-label={`${t('collaboration.ops.openEvidence')} ${index + 1}`}
        onClick={() => { openEvidence(row.id) }}>
          {t('collaboration.ops.openEvidence')}
        </button>
        {selected?.id === row.id && (selected.failed
          ? <p role="alert">{t('collaboration.ops.evidenceFailed')}</p>
          : selected.data
            ? <>
              <p role="status">{t('collaboration.ops.evidenceVerified')} · <EvidenceContent row={selected.data} t={t} /> · <code>{selected.data.id}</code></p>
              {selected.data.kind === 'alert' && groups.length > 0 && <form onSubmit={(event) => { shareEvidence(event, row.id) }}>
                <label className={styles.formField}>{t('collaboration.ops.shareGroup')}
                  <select name="operationsGroup" defaultValue="" required disabled={shareStatus?.state === 'sending'}>
                    <option value="">{t('collaboration.pick')}</option>
                    {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
                <button type="submit" className={styles.secondaryButton} disabled={shareStatus?.state === 'sending'}>
                  {t('collaboration.ops.shareAlert')}
                </button>
                {shareStatus?.id === row.id && <p role={shareStatus.state === 'failed' ? 'alert' : 'status'}>
                  {t(`collaboration.ops.share.${shareStatus.state}`)}
                </p>}
              </form>}
            </>
            : <p role="status">{t('collaboration.ops.pending')}</p>)}
      </li>)}</ol>
    </>}
  </section>
}

export function ProjectOperations({ projectId, active, request, reference, groups, t }: {
  projectId: string
  active: boolean
  request: Remote
  reference: OperationsProjectReference | undefined
  groups: readonly LinkedGroup[]
  t: Translate
}) {
  const [profile, setProfile] = useState<Profile>()
  const [sourceId, setSourceId] = useState('')
  const [from, setFrom] = useState(() => localInput(new Date(Date.now() - 3_600_000)))
  const [to, setTo] = useState(() => localInput(new Date()))
  const [traceId, setTraceId] = useState('')
  const [metric, setMetric] = useState('')
  const [logLevel, setLogLevel] = useState('')
  const [runId, setRunId] = useState('')
  const [receipt, setReceipt] = useState<Receipt>()
  const [sharedAlert, setSharedAlert] = useState<SharedAlert>()
  const [busy, setBusy] = useState(false)
  const [profileError, setProfileError] = useState(false)
  const [error, setError] = useState<'invalidWindow' | 'requestFailed'>()
  const pending = useRef<AbortController>()

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    void valueOf<Profile>(request(projectId, 'profile', null, controller.signal)).then((result) => {
      if (!controller.signal.aborted) setProfile(result)
    }).catch(() => {
      if (!controller.signal.aborted) setProfileError(true)
    })
    return () => { controller.abort() }
  }, [projectId, request])

  useEffect(() => {
    if (!reference || reference.kind === 'incident') return
    const controller = new AbortController()
    const { signal } = controller
    setBusy(true)
    async function loadTarget(target: Exclude<OperationsProjectReference, { kind: 'incident' }>) {
      if (target.kind === 'alert') {
        const result = await valueOf<SharedAlert>(request(projectId, 'sharedAlert', {
          shareId: target.shareId, groupId: target.groupId,
        }, signal))
        if (!signal.aborted) {
          setSharedAlert(result)
          setSourceId(result.sourceId)
        }
        return
      }
      const id = target.kind === 'run' ? target.runId : (await valueOf<{ runId: string }>(
        request(projectId, 'task', target.taskId, signal),
      )).runId
      const result = await valueOf<Receipt>(request(projectId, 'receipt', id, signal))
      if (!signal.aborted) {
        setReceipt(result)
        setSourceId(result.sourceId)
        setRunId(result.runId)
      }
    }
    void loadTarget(reference).catch(() => {
      if (!signal.aborted) setError('requestFailed')
    }).finally(() => {
      if (!signal.aborted) setBusy(false)
    })
    return () => { controller.abort() }
  }, [projectId, reference, request])

  const source = profile?.sources.find(({ id }) => id === sourceId) ?? (profile?.sources.length === 1 ? profile.sources[0] : undefined)
  const canRun = active && profile?.canRun === true
  const hasTools = source && toolNames.some(name => source.tools[name] === 'configured')

  function submit(operation: 'run' | 'receipt', input: JsonValue) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError(undefined)
    setReceipt(undefined)
    setSharedAlert(undefined)
    void valueOf<Receipt>(request(projectId, operation, input, controller.signal)).then((result) => {
      if (!controller.signal.aborted) {
        setReceipt(result)
        setSourceId(result.sourceId)
        setRunId(result.runId)
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('requestFailed')
    }).finally(() => {
      if (!controller.signal.aborted) {
        pending.current = undefined
        setBusy(false)
      }
    })
  }

  function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canRun || !source || !hasTools) return
    const begin = new Date(from)
    const end = new Date(to)
    const duration = end.getTime() - begin.getTime()
    if (!Number.isFinite(duration) || duration <= 0 || duration > 86_400_000 || end.getTime() > Date.now() + 300_000) {
      setError('invalidWindow')
      return
    }
    const trace = traceId.trim().toLowerCase()
    submit('run', {
      sourceId: source.id, from: begin.toISOString(), to: end.toISOString(),
      ...(trace && source.tools.traces === 'configured' ? { traceId: trace } : {}),
      ...(metric && source.tools.metrics === 'configured' ? { metric } : {}),
      ...(logLevel && source.tools.logs === 'configured' ? { logLevel } : {}),
    })
  }

  return <section aria-label={t('collaboration.ops.heading')}>
    <h4>{t('collaboration.ops.heading')}</h4>
    {profileError && <p role="alert">{t('collaboration.ops.profileFailed')}</p>}
    {!profile && !profileError && <p role="status">{t('collaboration.ops.loading')}</p>}
    {profile?.sources.length === 0 && <p>{t('collaboration.ops.noSources')}</p>}
    {(profile?.sources.length ?? 0) > 1 && <label className={styles.formField}>{t('collaboration.ops.source')}
      <select value={sourceId} disabled={busy} onChange={(event) => {
        setSourceId(event.currentTarget.value)
        setTraceId('')
        setMetric('')
        setLogLevel('')
        setRunId('')
        setReceipt(undefined)
        setSharedAlert(undefined)
        setError(undefined)
      }}>
        <option value="">{t('collaboration.pick')}</option>
        {profile?.sources.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>}
    {source && <section aria-label={t('collaboration.ops.serviceOverview')}>
      <h5>{t('collaboration.ops.serviceOverview')}</h5>
      <p>{source.label} · {source.service} · {source.environment}</p>
      {source.knowledgeBase && <p>{t('collaboration.ops.knowledge')} {source.knowledgeBase.name}</p>}
      <ul>
        {toolNames.map(name => <li key={name}>
          {t(`collaboration.ops.tool.${name}`)} · {t(`collaboration.ops.state.${source.tools[name] ?? 'unavailable'}`)}
        </li>)}
      </ul>
      <h5>{t('collaboration.ops.repairReferences')}</h5>
      {source.runbookLinks.length === 0 ? <p>{t('collaboration.ops.noRepairReferences')}</p> :
        <ul>{source.runbookLinks.map(({ title, url }) => {
          const link = safeLink(url)
          return link && <li key={title + link}><a href={link} target="_blank" rel="noopener noreferrer">{title}</a></li>
        })}</ul>}
    </section>}
    <ProjectIncidents projectId={projectId} active={active} request={request}
      targetId={reference?.kind === 'incident' ? reference.incidentId : undefined}
      onOpenDiagnostic={(id) => { submit('receipt', id) }} t={t} />
    <ProjectRunbooks projectId={projectId} active={active} diagnostic={receipt} request={request}
      onOpenDiagnostic={(id) => { submit('receipt', id) }} t={t} />
    {canRun && source && hasTools && <form onSubmit={run}>
      <fieldset disabled={busy}>
        <legend>{t('collaboration.ops.run')}</legend>
        <label className={styles.formField}>{t('collaboration.ops.from')}
          <input type="datetime-local" required value={from} onChange={(event) => { setFrom(event.currentTarget.value) }} />
        </label>
        <label className={styles.formField}>{t('collaboration.ops.to')}
          <input type="datetime-local" required value={to} onChange={(event) => { setTo(event.currentTarget.value) }} />
        </label>
        {source.tools.traces === 'configured' && <label className={styles.formField}>{t('collaboration.ops.traceId')}
          <input value={traceId} maxLength={32} pattern="[A-Fa-f0-9]{32}" onChange={(event) => { setTraceId(event.currentTarget.value) }} />
        </label>}
        {source.tools.logs === 'configured' && <label className={styles.formField}>{t('collaboration.ops.logLevel')}
          <select value={logLevel} onChange={(event) => { setLogLevel(event.currentTarget.value) }}>
            <option value="">{t('collaboration.ops.allLevels')}</option>
            {logLevels.map(level => <option key={level}>{level}</option>)}
          </select>
        </label>}
        {source.tools.metrics === 'configured' && <label className={styles.formField}>{t('collaboration.ops.metric')}
          <select value={metric} onChange={(event) => { setMetric(event.currentTarget.value) }}>
            <option value="">{t('collaboration.ops.defaultMetric')}</option>
            {source.metricNames.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        <button type="submit" className={styles.primaryButton}>{t('collaboration.ops.run')}</button>
      </fieldset>
    </form>}
    {profile && <form className={collaborationStyles.actions} onSubmit={(event) => {
      event.preventDefault()
      submit('receipt', runId.trim())
    }}>
      <label className={styles.formField}>{t('collaboration.ops.runId')}
        <input value={runId} required maxLength={64} onChange={(event) => { setRunId(event.currentTarget.value) }} />
      </label>
      <button className={styles.secondaryButton} type="submit" disabled={busy}>{t('collaboration.ops.open')}</button>
    </form>}
    {busy && <p role="status">{t('collaboration.ops.pending')}</p>}
    {error && <p role="alert">{t(`collaboration.ops.${error}`)}</p>}
    {sharedAlert && <section aria-label={t('collaboration.ops.sharedAlert')}>
      <h5>{t('collaboration.ops.sharedAlert')}</h5>
      <p>{sharedAlert.service} · {sharedAlert.environment} · <time dateTime={sharedAlert.from}>{sharedAlert.from}</time> –
        <time dateTime={sharedAlert.to}>{sharedAlert.to}</time></p>
      <ObservationTime value={sharedAlert.queriedAt} t={t} />
      <p><EvidenceContent row={sharedAlert.evidence} t={t} /> · <code>{sharedAlert.evidence.id}</code></p>
    </section>}
    {receipt && <section aria-label={t('collaboration.ops.receipt')}>
      <h5>{t('collaboration.ops.receipt')}</h5>
      <p>{t('collaboration.ops.runId')} <code>{receipt.runId}</code> · {t('collaboration.ops.taskId')} <code>{receipt.taskId}</code></p>
      <p>{receipt.service} · {receipt.environment} · <time dateTime={receipt.from}>{receipt.from}</time> –
        <time dateTime={receipt.to}>{receipt.to}</time></p>
      <ObservationTime value={receipt.queriedAt} t={t} />
      {receipt.report?.version === 1 && <Report report={receipt.report} projectId={projectId} runId={receipt.runId} request={request} t={t}
        initialEvidenceId={reference?.kind === 'run' && reference.runId === receipt.runId ? reference.evidenceId : undefined}
        groups={canRun ? groups : []} />}
      {toolNames.map((name) => {
        const result = receipt.tools[name]
        if (!result) return null
        return <details key={name} open>
          <summary>{t(`collaboration.ops.tool.${name}`)} · {t(`collaboration.ops.state.${result.status}`)}</summary>
          {result.status !== 'completed' ? <p>{diagnosticReason(result.code, t)}</p>
            : <>
              {result.limited && <p>{t('collaboration.ops.limited')}</p>}
              {result.evidence.length === 0 ? <p>{t('collaboration.ops.noEvidence')}</p>
                : <ul>{result.evidence.map((row, index) => <li key={index}><EvidenceContent row={row} t={t} /></li>)}</ul>}
            </>}
        </details>
      })}
    </section>}
  </section>
}
