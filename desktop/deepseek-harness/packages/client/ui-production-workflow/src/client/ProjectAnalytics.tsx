import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { JsonValue } from '../types.ts'
import { saveArtifactDownload } from './artifact-download.ts'
import { ProjectAnalyticsSubscriptions } from './ProjectAnalyticsSubscriptions.tsx'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationAnalytics']
type Translate = PropsLocale<typeof NS>['t']
type Named = { id: string; label: string }
type Source = Named & {
  metrics: (Named & { definition: string; requiresTimeRange?: boolean })[]
  dimensions: Named[]
  manualSql?: boolean
}
type Profile = { sources: Source[]; maxRows: number; canSchedule?: boolean }
type SqlInput = { sourceId: string; sql: string; maxRows: number }
type SqlPreview = { normalizedSql: string; maxRows: number; ticket: string; expiresAt: string }
type Cell = string | number | boolean | null
type Table = {
  status: 'completed'; sql: string; columns: string[]; rows: Cell[][]; rowCount: number; truncated: boolean
  parameters?: Record<string, Cell>
}
type Result = { status: 'completed' | 'partial' | 'failed' | 'clarification_required'; code?: string; reason?: string; options?: Named[]; results?: (Table | { status: 'failed'; code: string })[] }
type ReportChart = { resultIndex: number; kind: 'horizontal_bar'; labelColumn: number; valueColumn: number; maxPoints: number }
type ReportAnalysisSection = {
  kind: 'trend' | 'comparison' | 'contribution'
  resultIndex: number
  status: 'available' | 'insufficient_data'
  reason?: string
  columns?: string[]
  rows?: string[][]
}
type ReportAnalysis = { version: 1; sections: ReportAnalysisSection[] }
type ReportFormat = 'md' | 'csv' | 'xlsx'
type Receipt = {
  projectId: string
  runId?: string
  taskId?: string
  sourceId?: string
  mode?: 'manual_sql'
  semanticScope?: { metricId: string; dimensionIds: string[]; from?: string; to?: string; grain?: string }
  report?: { version: number; charts: ReportChart[]; analysis?: ReportAnalysis } | null
  result: Result
}

const grains = ['day', 'week', 'month', 'quarter', 'year'] as const
const pageSize = 10
const chartLimit = 20
const manualSqlMaxBytes = 16_384
const insufficientReasons = [
  'missing_columns', 'no_rows', 'truncated', 'invalid_values', 'duplicate_labels', 'non_additive', 'incomplete_segments',
] as const

async function valueOf<T>(request: ReturnType<Remote>): Promise<T> {
  const result = await request
  if (!result.ok) throw result.error
  return result.value as T
}

function display(value: Cell) {
  return value === null ? '—' : String(value)
}

export function ProjectAnalytics({ projectId, active, request, groups, t }: {
  projectId: string; active: boolean; request: Remote; groups: readonly { id: string; name: string }[]; t: Translate
}) {
  const [profile, setProfile] = useState<Profile>()
  const [sourceId, setSourceId] = useState('')
  const [metricId, setMetricId] = useState('')
  const [dimensions, setDimensions] = useState<string[]>([])
  const [question, setQuestion] = useState('')
  const [grain, setGrain] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [maxRows, setMaxRows] = useState('')
  const [runId, setRunId] = useState('')
  const [receipt, setReceipt] = useState<Receipt>()
  const [profileError, setProfileError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController>()

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    void valueOf<Profile>(request(projectId, 'profile', null, controller.signal))
      .then((result) => { if (!controller.signal.aborted) setProfile(result) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setProfileError(failure instanceof Error ? failure.message : String(failure))
      })
    return () => controller.abort()
  }, [projectId, request])

  const source = profile?.sources.find(({ id }) => id === sourceId) ?? (profile?.sources.length === 1 ? profile.sources[0] : undefined)
  const metric = source?.metrics.find(({ id }) => id === metricId)
  const invalidDates = Boolean(from && to && from > to)
  const manualSources = profile?.sources.filter(({ manualSql }) => manualSql === true) ?? []

  function run(operation: 'query' | 'receipt' | 'sqlExecute', input: JsonValue) {
    if (pending.current) return false
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    setReceipt(undefined)
    void valueOf<Receipt>(request(projectId, operation, input, controller.signal))
      .then((result) => {
        if (controller.signal.aborted) return
        setReceipt(result)
        if (result.runId) setRunId(result.runId)
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      }).finally(() => {
        if (pending.current === controller) pending.current = undefined
        if (!controller.signal.aborted) setBusy(false)
      })
    return true
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!active || !profile?.sources.length || !question.trim() || invalidDates) return
    run('query', {
      question: question.trim(),
      ...(source ? { sourceId: source.id } : {}),
      ...(metric ? { metric: metric.id } : {}),
      ...(dimensions.length ? { dimensions } : {}),
      ...(grain ? { grain } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(maxRows ? { maxRows: Number(maxRows) } : {}),
    })
  }

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.analytics.heading')}>
    <h3>{t('collaboration.analytics.heading')}</h3>
    {profileError && <p role="alert">{profileError}</p>}
    {!profile && !profileError && <p role="status">{t('workbuddy.loading')}</p>}
    {profile && !profile.sources.length && <p>{t('collaboration.analytics.noSources')}</p>}
    {profile && profile.sources.length > 0 && <form onSubmit={submit}>
      <fieldset disabled={!active || busy}>
        <legend>{t('collaboration.analytics.query')}</legend>
        <label className={styles.formField}>{t('collaboration.analytics.question')}
          <textarea rows={3} maxLength={2000} required value={question} onChange={(event) => setQuestion(event.currentTarget.value)} />
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.source')}
          <select value={source?.id ?? ''} onChange={(event) => {
            setSourceId(event.currentTarget.value)
            setMetricId('')
            setDimensions([])
          }}>
            {profile.sources.length > 1 && <option value="">{t('collaboration.analytics.auto')}</option>}
            {profile.sources.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {source && <>
          <label className={styles.formField}>{t('collaboration.analytics.metric')}
            <select value={metricId} onChange={(event) => setMetricId(event.currentTarget.value)}>
              <option value="">{t('collaboration.analytics.auto')}</option>
              {source.metrics.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {metric && <p>{metric.definition}{metric.requiresTimeRange && <> · {t('collaboration.analytics.timeRequired')}</>}</p>}
          {!!source.dimensions.length && <label className={styles.formField}>{t('collaboration.analytics.dimensions')}
            <select multiple value={dimensions} onChange={(event) =>
              setDimensions(Array.from(event.currentTarget.selectedOptions, ({ value }) => value).slice(0, 12))
            }>
              {source.dimensions.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>}
        </>}
        <label className={styles.formField}>{t('collaboration.analytics.grain')}
          <select value={grain} onChange={(event) => setGrain(event.currentTarget.value)}>
            <option value="">{t('collaboration.analytics.auto')}</option>
            {grains.map((value) => <option key={value} value={value}>{t(`collaboration.analytics.grain.${value}`)}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.commerce.from')}
          <input type="date" value={from} onChange={(event) => setFrom(event.currentTarget.value)} />
        </label>
        <label className={styles.formField}>{t('collaboration.commerce.to')}
          <input type="date" value={to} onChange={(event) => setTo(event.currentTarget.value)} />
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.limit')}
          <input type="number" min={1} max={profile.maxRows} step={1} placeholder={String(profile.maxRows)}
            value={maxRows} onChange={(event) => setMaxRows(event.currentTarget.value)} />
        </label>
        {invalidDates && <p role="alert">{t('collaboration.commerce.invalidRange')}</p>}
        <button type="submit" className={styles.primaryButton} disabled={!question.trim() || invalidDates}>
          {t('collaboration.analytics.execute')}
        </button>
      </fieldset>
    </form>}
    {active && profile && manualSources.length > 0 && <ManualSqlEditor
      projectId={projectId} sources={manualSources} limit={profile.maxRows} request={request} busy={busy} t={t}
      onExecute={(input) => run('sqlExecute', input)} />}
    {active && profile && <ProjectAnalyticsSubscriptions projectId={projectId} sources={profile.sources}
      groups={groups} request={request} canSchedule={profile.canSchedule === true} busy={busy}
      onOpenReceipt={(id) => run('receipt', id)} t={t} />}
    <form onSubmit={(event) => {
      event.preventDefault()
      if (runId.trim()) run('receipt', runId.trim())
    }}>
      <label className={styles.formField}>{t('collaboration.analytics.run')}
        <input type="text" maxLength={64} required disabled={busy} value={runId} onChange={(event) => setRunId(event.currentTarget.value)} />
      </label>
      <button type="submit" className={styles.secondaryButton} disabled={busy || !runId.trim()}>{t('collaboration.analytics.openReceipt')}</button>
    </form>
    {busy && <p role="status">{t('workbuddy.loading')}</p>}
    {error && <p role="alert">{error}</p>}
    {receipt && <AnalysisReceipt receipt={receipt} sources={profile?.sources ?? []} request={request} t={t} />}
  </section>
}

function ManualSqlEditor({ projectId, sources, limit, request, busy, t, onExecute }: {
  projectId: string
  sources: Source[]
  limit: number
  request: Remote
  busy: boolean
  t: Translate
  onExecute: (input: SqlInput & { ticket: string }) => boolean
}) {
  const [sourceId, setSourceId] = useState(sources.length === 1 ? (sources[0]?.id ?? '') : '')
  const [sql, setSql] = useState('')
  const [maxRows, setMaxRows] = useState(String(limit))
  const [prepared, setPrepared] = useState<{ input: SqlInput; preview: SqlPreview }>()
  const [, refreshExpiry] = useState(0)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController>()
  const expiresAt = prepared ? Date.parse(prepared.preview.expiresAt) : NaN
  const rowLimit = Number(maxRows)
  const sqlTooLong = new TextEncoder().encode(sql.trim()).byteLength > manualSqlMaxBytes
  const valid = sources.some(({ id }) => id === sourceId) && sql.trim() && !sqlTooLong &&
    Number.isInteger(rowLimit) && rowLimit >= 1 && rowLimit <= limit
  const executable = valid && prepared && expiresAt > Date.now() ? prepared : undefined

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!prepared || !Number.isFinite(expiresAt)) return
    const timer = window.setTimeout(() => refreshExpiry((count) => count + 1), Math.max(0, expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [prepared, expiresAt])

  function invalidate() {
    pending.current?.abort()
    pending.current = undefined
    setPrepared(undefined)
    setChecking(false)
    setError('')
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || busy || pending.current) return
    setPrepared(undefined)
    setError('')
    setChecking(true)
    const controller = new AbortController()
    pending.current = controller
    const input = { sourceId, sql, maxRows: rowLimit }
    void valueOf<SqlPreview>(request(projectId, 'sqlPreview', input, controller.signal))
      .then((result) => { if (!controller.signal.aborted) setPrepared({ input, preview: result }) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      }).finally(() => {
        if (pending.current !== controller) return
        pending.current = undefined
        setChecking(false)
      })
  }

  function execute() {
    if (busy || !executable || expiresAt <= Date.now()) return
    const { input, preview } = executable
    if (onExecute({ ...input, ticket: preview.ticket })) invalidate()
  }

  return <details className={collaborationStyles.roster} aria-label={t('collaboration.analytics.manualSql')}>
    <summary>{t('collaboration.analytics.manualSql')}</summary>
    <form onSubmit={preview}>
      <fieldset disabled={busy}>
        <legend>{t('collaboration.analytics.manualSql')}</legend>
        <label className={styles.formField}>{t('collaboration.analytics.source')}
          <select required value={sourceId} onChange={(event) => {
            setSourceId(event.currentTarget.value)
            invalidate()
          }}>
            {sources.length > 1 && <option value="">{t('collaboration.pick')}</option>}
            {sources.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.sqlInput')}
          <textarea rows={6} spellCheck={false} required maxLength={manualSqlMaxBytes} value={sql} onChange={(event) => {
            setSql(event.currentTarget.value)
            invalidate()
          }} />
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.limit')}
          <input type="number" required min={1} max={limit} step={1} value={maxRows} onChange={(event) => {
            setMaxRows(event.currentTarget.value)
            invalidate()
          }} />
        </label>
        <div className={collaborationStyles.actions}>
          <button type="submit" className={styles.secondaryButton} disabled={!valid || checking}>{t('collaboration.analytics.sqlPreview')}</button>
          <button type="button" className={styles.primaryButton} disabled={!executable || checking}
            onClick={execute}>{t('collaboration.analytics.sqlExecute')}</button>
        </div>
      </fieldset>
    </form>
    {sqlTooLong && <p role="alert">{t('collaboration.analytics.sqlTooLong', { limit: manualSqlMaxBytes })}</p>}
    {checking && <p role="status">{t('workbuddy.loading')}</p>}
    {error && <p role="alert">{error}</p>}
    {prepared && <section aria-label={t('collaboration.analytics.normalizedSql')}>
      <h5>{t('collaboration.analytics.normalizedSql')}</h5>
      <pre className={collaborationStyles.analyticsSql}>{prepared.preview.normalizedSql}</pre>
      <p>{t('collaboration.analytics.sqlPreviewRows', { limit: prepared.preview.maxRows })}</p>
      {executable ? <p>{t('collaboration.analytics.sqlPreviewExpiry')}{' '}
        <time dateTime={prepared.preview.expiresAt}>{new Date(expiresAt).toLocaleString()}</time>
      </p> : <p role="status">{t('collaboration.analytics.sqlPreviewExpired')}</p>}
    </section>}
  </details>
}

function AnalysisReceipt({ receipt, sources, request, t }: { receipt: Receipt; sources: Source[]; request: Remote; t: Translate }) {
  const { result, semanticScope: scope, report } = receipt
  const source = sources.find(({ id }) => id === receipt.sourceId)
  const metric = source?.metrics.find(({ id }) => id === scope?.metricId)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  const pending = useRef<AbortController>()
  useEffect(() => () => pending.current?.abort(), [])

  function download(format: ReportFormat, resultIndex?: number) {
    if (!receipt.runId || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setDownloadError('')
    setDownloading(true)
    const data = { runId: receipt.runId, format, ...(resultIndex === undefined ? {} : { resultIndex }) }
    void valueOf<{ filename: string; base64: string }>(request(receipt.projectId, 'reportDownload', data, controller.signal))
      .then((file) => { if (!controller.signal.aborted) saveArtifactDownload(file) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setDownloadError(failure instanceof Error ? failure.message : String(failure))
      }).finally(() => {
        if (pending.current === controller) pending.current = undefined
        if (!controller.signal.aborted) setDownloading(false)
      })
  }

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.analytics.receipt')}>
    <h4>{t('collaboration.analytics.receipt')}</h4>
    <p role="status">{t(`collaboration.analytics.status.${result.status}`)}</p>
    {receipt.mode === 'manual_sql' && <p>{t('collaboration.analytics.manualSql')}</p>}
    {result.reason && <p>{t('collaboration.analytics.reason')} <code>{result.reason}</code></p>}
    {!!result.options?.length && <ul>{result.options.map(({ id, label }) => <li key={id}>{label}</li>)}</ul>}
    {receipt.runId && <p>{t('collaboration.analytics.run')} <code>{receipt.runId}</code></p>}
    {receipt.taskId && <p>{t('collaboration.analytics.task')} <code>{receipt.taskId}</code></p>}
    {receipt.sourceId && <p>{t('collaboration.analytics.source')} {source?.label ?? receipt.sourceId}</p>}
    {scope && <>
      <p>{t('collaboration.analytics.metric')} {metric?.label ?? scope.metricId}{metric && <> · {metric.definition}</>}</p>
      {!!scope.dimensionIds.length && <p>{t('collaboration.analytics.dimensions')} {scope.dimensionIds
        .map((id) => source?.dimensions.find((item) => item.id === id)?.label ?? id).join(', ')}</p>}
      {(scope.from || scope.to) && <p>{t('collaboration.commerce.from')} {scope.from ?? '—'} · {t('collaboration.commerce.to')} {scope.to ?? '—'}</p>}
      {scope.grain && <p>{t('collaboration.analytics.grain')} {scope.grain}</p>}
    </>}
    {report && receipt.runId && <>
      <p>{t('collaboration.analytics.reportVersion', { version: report.version })}</p>
      <div className={collaborationStyles.actions}>
        <button type="button" className={styles.secondaryButton} disabled={downloading}
          onClick={() => download('md')}>{t('collaboration.analytics.downloadMarkdown')}</button>
        <button type="button" className={styles.secondaryButton} disabled={downloading}
          onClick={() => download('xlsx')}>{t('collaboration.analytics.downloadWorkbook')}</button>
      </div>
    </>}
    {downloading && <p role="status">{t('workbuddy.loading')}</p>}
    {downloadError && <p role="alert">{downloadError}</p>}
    {result.code && <p role="alert">{t('collaboration.analytics.failure')} <code>{result.code}</code></p>}
    {report?.analysis?.version === 1 && report.analysis.sections.length > 0 && <ReportAnalysisReadout analysis={report.analysis} t={t} />}
    {result.results?.map((item, index) => item.status === 'completed'
      ? <ResultTable key={`${receipt.runId}:${index}`} result={item} t={t}
        {...(report && receipt.runId ? {
          chart: report.charts.find(({ resultIndex }) => resultIndex === index),
          onDownload: () => download('csv', index),
          downloading,
        } : {})} />
      : <p key={index} role="alert">{t('collaboration.analytics.failure')} <code>{item.code}</code></p>)}
  </section>
}

function ReportAnalysisReadout({ analysis, t }: { analysis: ReportAnalysis; t: Translate }) {
  return <section className={collaborationStyles.roster} aria-label={t('collaboration.analytics.analysis.heading')}>
    <h5>{t('collaboration.analytics.analysis.heading')}</h5>
    {analysis.sections.map(({ kind, resultIndex, status, reason, columns, rows }) => {
      const knownReason = insufficientReasons.find((value) => value === reason)
      return <section key={`${resultIndex}:${kind}`}>
        <h6>{t(`collaboration.analytics.analysis.${kind}`)} · {t('collaboration.analytics.analysis.result', { number: resultIndex + 1 })}</h6>
        {status === 'available' && columns && rows ? <>
          <div className={collaborationStyles.analyticsTable}>
            <table>
              <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
              <tbody>{rows.map((row, index) => <tr key={index}>
                {row.map((value, cell) => <td key={cell}>{value}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          {kind === 'contribution' && <p>{t('collaboration.analytics.analysis.contributionNote')}</p>}
        </> : <p>{t('collaboration.analytics.analysis.insufficient')}
          {knownReason && <> · {t(`collaboration.analytics.analysis.${knownReason}`)}</>}
        </p>}
      </section>
    })}
  </section>
}

function ResultTable({ result, chart, onDownload, downloading, t }: {
  result: Table; chart?: ReportChart | undefined; onDownload?: () => void; downloading?: boolean; t: Translate
}) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [series, setSeries] = useState(chart ? String(chart.valueColumn) : '')
  const searchText = search.trim().toLocaleLowerCase()
  const rows = result.rows.filter((row) => !searchText || row.some((value) => display(value).toLocaleLowerCase().includes(searchText)))
  const pages = Math.ceil(rows.length / pageSize)
  const numericColumns = result.columns.map((column, index) => ({ column, index }))
    .filter(({ index }) => result.rows.some((row) => typeof row[index] === 'number') &&
      result.rows.every((row) => row[index] === null || typeof row[index] === 'number'))
  const points = series === '' ? [] : rows.flatMap((row, index) => {
    const value = row[Number(series)]
    return typeof value === 'number' ? [{ label: display(row[chart?.labelColumn ?? 0] ?? null), value, index }] : []
  })
  const limit = chart?.maxPoints ?? chartLimit
  const shown = points.slice(0, limit)
  const max = Math.max(1, ...shown.map(({ value }) => Math.abs(value)))
  return <section className={collaborationStyles.roster}>
    <details>
      <summary>{t('collaboration.analytics.sql')}</summary>
      <pre className={collaborationStyles.analyticsSql}>{result.sql}</pre>
      {result.parameters && Object.keys(result.parameters).length > 0 && <>
        <p>{t('collaboration.analytics.sqlParameters')}</p>
        <pre className={collaborationStyles.analyticsSql}>{JSON.stringify(result.parameters, null, 2)}</pre>
      </>}
    </details>
    {onDownload && <button type="button" className={styles.secondaryButton} disabled={downloading}
      onClick={onDownload}>{t('collaboration.analytics.downloadCsv')}</button>}
    <p>{t('collaboration.analytics.rows', { total: result.rowCount, matches: rows.length })}</p>
    {result.truncated && <p role="status">{t('collaboration.analytics.truncated')}</p>}
    <label className={styles.formField}>{t('collaboration.analytics.filter')}
      <input type="search" value={search} onChange={(event) => { setSearch(event.currentTarget.value); setPage(0) }} />
    </label>
    {rows.length ? <div className={collaborationStyles.analyticsTable}>
      <table>
        <thead><tr>{result.columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map((row, index) => <tr key={index}>
          {row.map((value, cell) => <td key={cell}>{display(value)}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <p>{t('collaboration.analytics.empty')}</p>}
    {pages > 1 && <div className={collaborationStyles.actions}>
      <button type="button" className={styles.secondaryButton} disabled={!page} onClick={() => setPage(page - 1)}>{t('collaboration.commerce.previousPage')}</button>
      <span>{t('collaboration.analytics.page', { current: page + 1, total: pages })}</span>
      <button type="button" className={styles.secondaryButton} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t('collaboration.commerce.nextPage')}</button>
    </div>}
    {!!numericColumns.length && <details>
      <summary>{t('collaboration.analytics.chart')}</summary>
      <label className={styles.formField}>{t('collaboration.analytics.series')}
        <select value={series} onChange={(event) => setSeries(event.currentTarget.value)}>
          <option value="">{t('collaboration.pick')}</option>
          {numericColumns.map(({ column, index }) => <option key={column} value={index}>{column}</option>)}
        </select>
      </label>
      {series !== '' && (shown.length ? <>
        {shown.length < points.length && <p>{t('collaboration.analytics.chartLimit', { limit })}</p>}
        <ul className={collaborationStyles.analyticsChart}>
          {shown.map(({ label, value, index }) => <li key={index}>
            <span>{label}</span><meter min={-max} max={max} value={value} aria-label={label} /> <strong>{value}</strong>
          </li>)}
        </ul>
      </> : <p>{t('collaboration.analytics.empty')}</p>)}
    </details>}
  </section>
}
