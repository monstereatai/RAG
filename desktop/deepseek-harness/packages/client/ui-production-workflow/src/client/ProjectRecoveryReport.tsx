import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationOperations']
type Translate = PropsLocale<typeof NS>['t']
const signalNames = ['readiness', 'metrics', 'alerts', 'logs'] as const
type SignalName = typeof signalNames[number]
type Signal = { status: 'pass' | 'fail' | 'unknown' | 'observed'; reason: string; evidenceIds: string[] }
type Evidence = {
  id: string
  kind: string
  timestamp?: string
  sourceId?: string
  status?: 'healthy' | 'unhealthy' | 'unknown'
  alertName?: string
  level?: string
  summary?: string
  summaryTruncated?: true
  metric?: string
  value?: string
}
type Evaluation = { signals: Record<SignalName, Signal>; evidence: Evidence[] }
type Observation = {
  scope: { sourceId: string; service: string; environment: string; metric: string }
  window: { from: string; to: string }
  readiness: { status: 'healthy' | 'unhealthy' | 'unknown'; observedAt: string; code?: string }
}
type Report = {
  id: string
  planId: string
  executionStatus: 'applied' | 'failed' | 'rolled_back' | 'unknown'
  createdAt: string
  service: string
  environment: string
  diagnosticRunId?: string
  assessment: {
    status: 'recovered' | 'not_recovered' | 'insufficient_evidence'
    partial: boolean
    reasons: string[]
    before?: Evaluation
    after?: Evaluation
    limitations: string[]
  }
  before?: Observation
  after?: Observation
}
type Recovery = { status: 'unconfigured' | 'pending' | 'ready' | 'recorded'; notBefore?: string; report?: Report }

const reasonCodes = [
  'readiness_outside_freshness_window', 'readiness_healthy', 'readiness_unhealthy', 'readiness_unknown',
  'metric_threshold_breach', 'metric_conflicting_values', 'metrics_truncated', 'metric_samples_missing',
  'metric_samples_stale', 'metric_window_unstable', 'metrics_within_threshold', 'firing_alert_observed',
  'alerts_truncated', 'no_firing_alert_observed', 'error_logs_observed_truncated', 'error_logs_observed',
  'logs_truncated', 'logs_observed', 'no_logs_observed', 'causal_relationship_unconfirmed',
  'observation_scope_mismatch', 'observation_window_mismatch', 'recovery_policy_invalid',
  'baseline_fault_unproven', 'baseline_evidence_incomplete', 'fresh_readiness_metrics_alerts_clear',
] as const
const toolProblems = ['scope_mismatch', 'failed', 'skipped', 'unavailable'] as const

function reasonText(value: string, t: Translate) {
  const phase = value.startsWith('before:') ? 'baseline' : value.startsWith('after:') ? 'followup' : undefined
  const code = phase ? value.slice(value.indexOf(':') + 1) : value
  const known = reasonCodes.find(reason => reason === code)
  const tool = signalNames.find(signal => code.startsWith(signal + '_'))
  const problem = tool ? toolProblems.find(issue => code === tool + '_' + issue) : undefined
  const label = known ? t(`collaboration.recovery.reason.${known}`)
    : tool && problem ? t(`collaboration.recovery.signal.${tool}`) + ' · ' + t(`collaboration.recovery.problem.${problem}`)
      : <code>{code}</code>
  return phase ? <>{t(`collaboration.recovery.${phase}`)} · {label}</> : label
}

async function valueOf<T>(request: ReturnType<Remote>): Promise<T> {
  const response = await request
  if (!response.ok) throw response.error
  return response.value as T
}

function EvidenceRow({ row, t }: { row: Evidence; t: Translate }) {
  return <li>
    {row.timestamp && <time dateTime={row.timestamp}>{row.timestamp}</time>}
    {row.metric && <> · <code>{row.metric}</code> = <code>{row.value}</code></>}
    {row.alertName && <> · <code>{row.alertName}</code></>}
    {row.level && <> · <code>{row.level}</code></>}
    {row.summary && <> · <code style={{ overflowWrap: 'anywhere' }}>{row.summary}</code></>}
    {row.summaryTruncated && <> · {t('collaboration.ops.summaryLimited')}</>}
    {row.status && <> · {t(`collaboration.recovery.health.${row.status}`)}</>}
    {' · '}<code>{row.id}</code>
  </li>
}

function ObservationDetail({ title, observation, evaluation, t }: {
  title: string
  observation: Observation | undefined
  evaluation: Evaluation | undefined
  t: Translate
}) {
  return <section aria-label={title}>
    <h6>{title}</h6>
    {observation ? <>
      <p>{observation.scope.service} · {observation.scope.environment} · <code>{observation.scope.sourceId}</code></p>
      <p><time dateTime={observation.window.from}>{observation.window.from}</time> –{' '}
        <time dateTime={observation.window.to}>{observation.window.to}</time>
      </p>
      <p>{t('collaboration.recovery.healthObservedAt')}{' '}
        <time dateTime={observation.readiness.observedAt}>{observation.readiness.observedAt}</time>
        {' · '}{t(`collaboration.recovery.health.${observation.readiness.status}`)}
      </p>
    </> : <p>{t('collaboration.recovery.missingObservation')}</p>}
    {evaluation && <ul>{signalNames.map((kind) => {
      const signal = evaluation.signals[kind]
      const evidence = evaluation.evidence.filter(row => signal.evidenceIds.includes(row.id))
      return <li key={kind}>
        {t(`collaboration.recovery.signal.${kind}`)} · {t(`collaboration.recovery.signalState.${signal.status}`)}
        {' · '}{reasonText(signal.reason, t)}
        {evidence.length > 0 && <details>
          <summary>{t('collaboration.ops.evidence')} ({evidence.length})</summary>
          <ul>{evidence.map(row => <EvidenceRow key={row.id} row={row} t={t} />)}</ul>
        </details>}
      </li>
    })}</ul>}
  </section>
}

function Assessment({ report, onOpenDiagnostic, t }: {
  report: Report
  onOpenDiagnostic: (id: string) => void
  t: Translate
}) {
  const { assessment } = report
  const diagnosticId = report.diagnosticRunId
  return <section aria-label={t('collaboration.recovery.assessment')}>
    <h6>{t('collaboration.recovery.assessment')}</h6>
    <p><strong>{t(`collaboration.recovery.result.${assessment.status}`)}</strong>
      {assessment.partial && <> · {t('collaboration.recovery.partial')}</>}
    </p>
    <p>{report.service} · {report.environment} · <time dateTime={report.createdAt}>{report.createdAt}</time></p>
    <p>{t('collaboration.recovery.reportId')} <code>{report.id}</code> · {t('collaboration.runbook.planId')} <code>{report.planId}</code></p>
    <p>{t('collaboration.recovery.execution')} {t(`collaboration.runbook.status.${report.executionStatus}`)}</p>
    {assessment.reasons.length > 0 && <ul>{assessment.reasons.map(reason => <li key={reason}>{reasonText(reason, t)}</li>)}</ul>}
    {assessment.limitations.length > 0 && <>
      <h6>{t('collaboration.recovery.limitations')}</h6>
      <ul>{assessment.limitations.map(limit => <li key={limit}>{reasonText(limit, t)}</li>)}</ul>
    </>}
    <ObservationDetail title={t('collaboration.recovery.baseline')} observation={report.before} evaluation={assessment.before} t={t} />
    <ObservationDetail title={t('collaboration.recovery.followup')} observation={report.after} evaluation={assessment.after} t={t} />
    {diagnosticId && <button type="button" className={styles.secondaryButton}
      onClick={() => { onOpenDiagnostic(diagnosticId) }}>
      {t('collaboration.recovery.openDiagnostic')}
    </button>}
  </section>
}

export function ProjectRecoveryReport({ projectId, planId, canRecord, request, onOpenDiagnostic, t }: {
  projectId: string
  planId: string
  canRecord: boolean
  request: Remote
  onOpenDiagnostic: (id: string) => void
  t: Translate
}) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Recovery>()
  const [busy, setBusy] = useState(false)
  const [viewingExact, setViewingExact] = useState(false)
  const [error, setError] = useState(false)
  const pending = useRef<AbortController>()

  const load = useCallback((operation: 'runbookRecovery' | 'recordRunbookRecovery' | 'exactRecoveryReport', reportId?: string) => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    setBusy(true)
    setError(false)
    const input = reportId ? { planId, reportId } : planId
    void valueOf<Recovery>(request(projectId, operation, input, signal)).then((value) => {
      if (!signal.aborted) {
        setData(value)
        setViewingExact(operation === 'exactRecoveryReport')
      }
    }).catch(() => {
      if (!signal.aborted) setError(true)
    }).finally(() => {
      if (!signal.aborted) {
        pending.current = undefined
        setBusy(false)
      }
    })
  }, [planId, projectId, request])

  useEffect(() => {
    if (open) load('runbookRecovery')
  }, [open, load])
  useEffect(() => () => {
    pending.current?.abort()
    pending.current = undefined
  }, [])

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const id = new FormData(event.currentTarget).get('reportId')
    if (typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)) load('exactRecoveryReport', id)
  }

  return <details onToggle={(event) => { setOpen(event.currentTarget.open) }}>
    <summary>{t('collaboration.recovery.heading')}</summary>
    {busy && <p role="status">{t('collaboration.recovery.loading')}</p>}
    {error && <p role="alert">{t('collaboration.recovery.failed')}</p>}
    {data && <p>{t(`collaboration.recovery.state.${data.status}`)}
      {data.status === 'pending' && data.notBefore && <> · <time dateTime={data.notBefore}>{data.notBefore}</time></>}
    </p>}
    <button type="button" className={styles.secondaryButton} disabled={busy}
      onClick={() => { load('runbookRecovery') }}>
      {t('collaboration.recovery.refresh')}
    </button>
    <form onSubmit={lookup}>
      <label className={styles.formField}>{t('collaboration.recovery.pastReportId')}
        <input name="reportId" required maxLength={64} pattern="[0-9a-f]{64}" disabled={busy} />
      </label>
      <button type="submit" className={styles.secondaryButton} disabled={busy}>{t('collaboration.recovery.openReport')}</button>
    </form>
    {canRecord && !viewingExact && (data?.status === 'ready' || data?.status === 'recorded') && <button type="button" className={styles.primaryButton} disabled={busy}
      onClick={() => { load('recordRunbookRecovery') }}>
      {t(data.status === 'ready' ? 'collaboration.recovery.record' : 'collaboration.recovery.recordAgain')}
    </button>}
    {data?.report && <Assessment report={data.report} onOpenDiagnostic={onOpenDiagnostic} t={t} />}
  </details>
}
