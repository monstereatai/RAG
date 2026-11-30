import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { JsonValue } from '../types.ts'
import type { CommerceProjectReference } from './commerce-project-reference.ts'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationEcommerce']
const metrics = ['sales', 'orders', 'products', 'metrics', 'marketing', 'ask'] as const
type Mode = typeof metrics[number]
type Metric = Exclude<Mode, 'ask' | 'metrics' | 'marketing'>
const filters = {
  sales: { status: [], sort: ['recent', 'oldest', 'amount_desc', 'quantity_desc'] },
  orders: { status: ['pending', 'paid', 'fulfilled', 'cancelled', 'refunded'], sort: ['recent', 'oldest', 'amount_desc'] },
  products: { status: ['active', 'draft', 'archived'], sort: ['name', 'quantity_desc'] },
} as const
type Shop = { id: string; name: string; currency: string }
type LinkedGroup = { id: string; name: string }
type Profile = { name: string; canImport: boolean }
type Report = {
  shopId: string; metric: Metric; asOf: string; sourceId: string; currency: string; summary: string; truncated: boolean
  page?: { offset: number; limit: number; nextOffset: number | null }
  totals: { records: number; revenueMinor?: number; units?: number }
  items: { id: string; label: string; amountMinor?: number; quantity?: number; day?: string; status?: string }[]
}

const unavailableMetrics = [
  'advertisingSpendMinor', 'costMinor', 'profitMinor', 'profitMargin', 'traffic', 'conversionRate',
] as const
type MissingReason = 'missing_advertising_spend' | 'missing_cost' | 'missing_cost_and_expenses' | 'missing_profit' | 'missing_traffic'
type Overview = {
  shopId: string
  currency: string
  asOf: string
  sourceId: string
  metricVersion: string
  range: { from: string | null; to: string; requestedTo: string | null; endsAtSnapshot: boolean; outsideSnapshot: boolean }
  totals: { netSalesMinor: number; unitsSold: number; orderCount: number; paidOrderCount: number; averagePaidOrderValueMinor: number | null }
  trend: { day: string; sales: { netSalesMinor: number } | null; orders: { orderCount: number } | null }[]
  missingDays: { from: string; to: string }[]
  unavailable: Record<typeof unavailableMetrics[number], MissingReason>
}

async function valueOf<T>(request: ReturnType<Remote>): Promise<T> {
  const result = await request
  if (!result.ok) throw result.error
  return result.value as T
}

function formatAmount(amount: number, currency: string) {
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency })
  return formatter.format(amount / (10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2)))
}

export function ProjectEcommerceReports({ projectId, request, linkedGroups, commerceReference, t }: {
  projectId: string
  request: Remote
  linkedGroups: readonly LinkedGroup[] | undefined
  commerceReference?: CommerceProjectReference | undefined
  t: PropsLocale<typeof NS>['t']
}) {
  const initialMetrics = commerceReference?.kind === 'metrics' ? commerceReference : undefined
  const [pinnedSource, setPinnedSource] = useState(initialMetrics?.sourceId)
  const [profile, setProfile] = useState<Profile>()
  const [shops, setShops] = useState<Shop[]>()
  const [shopId, setShopId] = useState(initialMetrics?.shopId ?? '')
  const [mode, setMode] = useState<Mode>(initialMetrics ? 'metrics' : 'sales')
  const [question, setQuestion] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('')
  const [from, setFrom] = useState(initialMetrics?.from ?? '')
  const [to, setTo] = useState(initialMetrics?.to ?? '')
  const [result, setResult] = useState<{ kind: 'report'; value: Report } | { kind: 'metrics'; value: Overview }>()
  const report = result?.kind === 'report' ? result.value : undefined
  const overview = result?.kind === 'metrics' ? result.value : undefined
  const [source, setSource] = useState('')
  const [revision, setRevision] = useState(0)
  const [imported, setImported] = useState(false)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [showApprovals, setShowApprovals] = useState(false)
  const active = useRef<{ controller: AbortController; kind: 'report' | 'import' }>()
  const importRequest = useRef<{ text: string; id: string }>()

  useEffect(() => {
    const controller = new AbortController()
    setFailure('')
    void Promise.all([
      valueOf<Profile>(request(projectId, 'profile', null, controller.signal)),
      valueOf<{ items: Shop[] }>(request(projectId, 'shops', null, controller.signal)),
    ]).then(([profile, { items }]) => {
      if (controller.signal.aborted) return
      setProfile(profile)
      setShops(items)
      setShopId((selected) => items.some((shop) => shop.id === selected) ? selected : (items[0]?.id ?? ''))
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
    })
    return () => controller.abort()
  }, [projectId, request, revision])

  useEffect(() => () => active.current?.controller.abort(), [])

  useEffect(() => {
    if (!initialMetrics) return
    const controller = new AbortController()
    active.current = { controller, kind: 'report' }
    setBusy(true)
    const { shopId, sourceId, from, to } = initialMetrics
    void valueOf<Overview>(request(projectId, 'metrics', {
      shopId, sourceId, ...(from ? { from } : {}), ...(to ? { to } : {}),
    }, controller.signal)).then((overview) => {
      if (controller.signal.aborted) return
      if (overview.sourceId !== sourceId || overview.shopId !== shopId) throw new Error(t('collaboration.commerce.historyMismatch'))
      setResult({ kind: 'metrics', value: overview })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
    }).finally(() => {
      if (active.current?.controller === controller) {
        active.current = undefined
        if (!controller.signal.aborted) setBusy(false)
      }
    })
    return () => {
      controller.abort()
      if (active.current?.controller === controller) active.current = undefined
    }
  }, [initialMetrics, projectId, request, t])

  function perform(kind: 'report' | 'import', work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = { controller, kind }
    setFailure('')
    setBusy(true)
    void work(controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
    }).finally(() => {
      if (active.current?.controller === controller) {
        active.current = undefined
        if (!controller.signal.aborted) setBusy(false)
      }
    })
  }

  function invalidateReport() {
    if (active.current?.kind === 'report') {
      active.current.controller.abort()
      active.current = undefined
      setBusy(false)
    }
    setResult(undefined)
  }

  const dates = mode === 'products' ? {} : { ...(from ? { from } : {}), ...(to ? { to } : {}) }
  const rowFilters = mode === 'sales' || mode === 'orders' || mode === 'products' ? filters[mode] : undefined

  function reportInput(offset: number, sourceId?: string): JsonValue {
    return {
      shopId, metric: mode, offset, limit: 25, ...dates,
      ...(sourceId ? { sourceId } : {}),
      ...(search.trim() ? { q: search.trim() } : {}),
      ...(status ? { status } : {}),
      ...(sort ? { sort } : {}),
    }
  }

  function changePage(offset: number) {
    if (!report?.sourceId) return
    perform('report', async (signal) => {
      const value = await valueOf<Report>(request(projectId, 'reports', reportInput(offset, report.sourceId), signal))
      if (!signal.aborted) setResult({ kind: 'report', value })
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!shopId || (mode === 'ask' && !question.trim()) || (mode !== 'products' && from && to && from > to)) return
    setResult(undefined)
    setImported(false)
    perform('report', async (signal) => {
      if (mode === 'metrics' || mode === 'marketing') {
        const overview = await valueOf<Overview>(request(projectId, 'metrics', { shopId, ...(pinnedSource ? { sourceId: pinnedSource } : {}), ...dates }, signal))
        if (!signal.aborted) setResult({ kind: 'metrics', value: overview })
      } else {
        const report = await valueOf<Report>(mode === 'ask'
          ? request(projectId, 'ask', { shopId, question: question.trim(), ...dates }, signal)
          : request(projectId, 'reports', reportInput(0), signal))
        if (!signal.aborted) setResult({ kind: 'report', value: report })
      }
    })
  }

  function importSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = source.trim()
    if (!text) return
    setImported(false)
    perform('import', async (signal) => {
      let parsed: unknown
      try { parsed = JSON.parse(text) as unknown } catch { throw new Error(t('collaboration.commerce.invalidJson')) }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(t('collaboration.commerce.invalidJson'))
      const current = importRequest.current
      const requestId = current?.text === text ? current.id : globalThis.crypto.randomUUID()
      importRequest.current = { text, id: requestId }
      await valueOf(request(projectId, 'sources', { ...(parsed as Record<string, JsonValue>), requestId }, signal))
      if (signal.aborted) return
      importRequest.current = undefined
      setSource('')
      setResult(undefined)
      setImported(true)
      setRevision((value) => value + 1)
    })
  }

  const invalidRange = mode !== 'products' && !!from && !!to && from > to
  const selectedShop = shops?.find(({ id }) => id === shopId)
  const shopSource = !pinnedSource && result?.value.shopId === shopId ? result.value.sourceId : undefined
  return <section className={collaborationStyles.roster} aria-label={t('collaboration.commerce.heading')}>
    <h3>{profile?.name ?? t('collaboration.commerce.heading')}</h3>
    {commerceReference?.kind === 'sale' && <SalesReceiptDetail key={commerceReference.approvalId}
      projectId={projectId} approvalId={commerceReference.approvalId} request={request} t={t} />}
    {!shops && !failure && <p role="status">{t('workbuddy.loading')}</p>}
    {failure && <p role="alert">{failure}</p>}
    <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => {
      setResult(undefined)
      setRevision((value) => value + 1)
    }}>
      {t('collaboration.commerce.refresh')}
    </button>
    {shops && !shops.length && <p>{t('collaboration.commerce.emptyShops')}</p>}
    {!!shops?.length && <form onSubmit={submit}>
      <label className={styles.formField}>{t('collaboration.commerce.shop')}
        <select value={shopId} disabled={busy} onChange={(event) => { setShopId(event.currentTarget.value); setPinnedSource(undefined); setResult(undefined) }}>
          {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
        </select>
      </label>
      <label className={styles.formField}>{t('collaboration.commerce.metric')}
        <select value={mode} disabled={busy} onChange={(event) => { setMode(event.currentTarget.value as Mode); setStatus(''); setSort(''); setPinnedSource(undefined); setResult(undefined) }}>
          {metrics.map((metric) => <option key={metric} value={metric}>{t(`collaboration.commerce.${metric}`)}</option>)}
        </select>
      </label>
      {mode === 'ask' && <label className={styles.formField}>{t('collaboration.commerce.question')}
        <input type="text" value={question} maxLength={500} disabled={busy} required
          onChange={(event) => { setQuestion(event.currentTarget.value); setResult(undefined) }} />
      </label>}
      {mode !== 'products' && <>
        <label className={styles.formField}>{t('collaboration.commerce.from')}
          <input type="date" value={from} disabled={busy} onChange={(event) => { setFrom(event.currentTarget.value); setPinnedSource(undefined); setResult(undefined) }} />
        </label>
        <label className={styles.formField}>{t('collaboration.commerce.to')}
          <input type="date" value={to} disabled={busy} onChange={(event) => { setTo(event.currentTarget.value); setPinnedSource(undefined); setResult(undefined) }} />
        </label>
      </>}
      {rowFilters && <details>
        <summary>{t('collaboration.commerce.filters')}</summary>
        <label className={styles.formField}>{t('collaboration.commerce.search')}
          <input type="search" value={search} maxLength={120} disabled={busy}
            onChange={(event) => { setSearch(event.currentTarget.value); setResult(undefined) }} />
        </label>
        {!!rowFilters.status.length && <label className={styles.formField}>{t('collaboration.commerce.statusFilter')}
          <select value={status} disabled={busy}
            onChange={(event) => { setStatus(event.currentTarget.value); setResult(undefined) }}>
            <option value="">{t('collaboration.commerce.allStatuses')}</option>
            {rowFilters.status.map((value) => <option key={value} value={value}>{t(`collaboration.commerce.rowStatus.${value}`)}</option>)}
          </select>
        </label>}
        <label className={styles.formField}>{t('collaboration.commerce.sort')}
          <select value={sort} disabled={busy}
            onChange={(event) => { setSort(event.currentTarget.value); setResult(undefined) }}>
            <option value="">{t('collaboration.commerce.defaultSort')}</option>
            {rowFilters.sort.map((value) => <option key={value} value={value}>{t(`collaboration.commerce.sortBy.${value}`)}</option>)}
          </select>
        </label>
      </details>}
      {invalidRange && <p role="alert">{t('collaboration.commerce.invalidRange')}</p>}
      <button type="submit" className={styles.primaryButton} disabled={busy || !shopId || invalidRange || (mode === 'ask' && !question.trim())}>{t('collaboration.commerce.query')}</button>
    </form>}
    {busy && <p role="status">{t('workbuddy.loading')}</p>}
    {report && <div className={collaborationStyles.roster}>
      <h4>{t(`collaboration.commerce.${report.metric}`)}</h4>
      <p>{report.summary}</p>
      <p>{t('collaboration.commerce.source')} <code>{report.sourceId}</code> · <time dateTime={report.asOf}>{report.asOf}</time></p>
      <ul>
        <li>{t('collaboration.commerce.records')} {report.totals.records}</li>
        {report.totals.revenueMinor !== undefined && <li>{t('collaboration.commerce.revenue')} {formatAmount(report.totals.revenueMinor, report.currency)}</li>}
        {report.totals.units !== undefined && <li>{t('collaboration.commerce.units')} {report.totals.units}</li>}
      </ul>
      {mode !== 'products' && to && to > report.asOf && <p role="status">{t('collaboration.commerce.reportClipped', { requested: to, snapshot: report.asOf })}</p>}
      {!report.items.length && <p>{t('collaboration.commerce.emptyReport')}</p>}
      {!!report.items.length && <ul>
        {report.items.map((item) => <li key={item.id}>
          {item.label}
          {item.day && <> · <time dateTime={item.day}>{item.day}</time></>}
          {item.status && <> · {item.status}</>}
          {item.quantity !== undefined && <> · {t('collaboration.commerce.units')} {item.quantity}</>}
          {item.amountMinor !== undefined && <> · {formatAmount(item.amountMinor, report.currency)}</>}
        </li>)}
      </ul>}
      {rowFilters && report.page && <nav aria-label={t('collaboration.commerce.pagination')}>
        <button type="button" className={styles.secondaryButton} disabled={busy || report.page.offset === 0}
          onClick={() => { if (report.page) changePage(Math.max(0, report.page.offset - report.page.limit)) }}>
          {t('collaboration.commerce.previousPage')}
        </button>
        <span> {t('collaboration.commerce.pageLabel', { page: Math.floor(report.page.offset / report.page.limit) + 1 })} </span>
        <button type="button" className={styles.secondaryButton} disabled={busy || report.page.nextOffset === null}
          onClick={() => { if (report.page?.nextOffset != null) changePage(report.page.nextOffset) }}>
          {t('collaboration.commerce.nextPage')}
        </button>
      </nav>}
      {report.truncated && (!rowFilters || !report.page) && <p>{t('collaboration.commerce.truncated')}</p>}
    </div>}
    {overview && mode === 'marketing' && <section className={collaborationStyles.roster} aria-label={t('collaboration.commerce.marketing')}>
      <h4>{t('collaboration.commerce.marketing')}</h4>
      <p>{t('collaboration.commerce.source')} <code>{overview.sourceId}</code> · {overview.currency} · <time dateTime={overview.asOf}>{overview.asOf}</time></p>
      {overview.range.outsideSnapshot ? <p>{t('collaboration.commerce.metricsOutside')}</p> : <ul>
        <li>{t('collaboration.commerce.advertisingSpendMinor')} · {t(`collaboration.commerce.${overview.unavailable.advertisingSpendMinor}`)}</li>
        <li>{t('collaboration.commerce.conversionRate')} · {t(`collaboration.commerce.${overview.unavailable.conversionRate}`)}</li>
      </ul>}
    </section>}
    {overview && mode === 'metrics' && <>
      <MetricsOverview overview={overview} shopName={shops?.find(({ id }) => id === overview.shopId)?.name ?? overview.shopId}
        historical={!!pinnedSource} t={t} />
      {!!linkedGroups?.length && <MetricsPublish key={JSON.stringify([overview.sourceId, from, to])}
        projectId={projectId} overview={overview} from={from} to={to} groups={linkedGroups} request={request} t={t} />}
    </>}
    {profile && selectedShop && <>
      <button type="button" className={styles.secondaryButton} aria-expanded={showApprovals}
        onClick={() => setShowApprovals(!showApprovals)}>{t('collaboration.sale.heading')}</button>
      {showApprovals && <SalesApprovals key={`${projectId}:${selectedShop.id}`} projectId={projectId}
        shop={selectedShop} sourceId={shopSource} canApprove={profile.canImport} request={request}
        linkedGroups={linkedGroups} onApplied={invalidateReport} t={t} />}
    </>}
    {profile?.canImport && <details className={collaborationStyles.roster}>
      <summary>{t('collaboration.commerce.import')}</summary>
      <form onSubmit={importSource}>
        <label className={styles.formField}>{t('collaboration.commerce.json')}
          <textarea rows={8} value={source} disabled={busy} onChange={(event) => { setSource(event.currentTarget.value); setImported(false) }}
            placeholder={t('collaboration.commerce.jsonExample')} />
        </label>
        <button type="submit" className={styles.secondaryButton} disabled={busy || !source.trim()}>{t('collaboration.commerce.import')}</button>
        {imported && <p role="status">{t('collaboration.commerce.imported')}</p>}
      </form>
    </details>}
  </section>
}

type SalesApproval = {
  id: string
  planHash: string
  status: 'waiting_approval' | 'success' | 'skipped'
  riskLevel: 'medium' | 'high'
  canPublishReceipt?: boolean
  draft: {
    operation: 'create_sales' | 'update_sales'
    shopId: string
    currency: string
    expectedSourceId: string
    sale: { id: string; day: string; quantity: number; amountMinor: number }
  }
  receipt: { sourceId?: string } | null
}

function SalesApprovals({ projectId, shop, sourceId, canApprove, request, linkedGroups, onApplied, t }: {
  projectId: string
  shop: Shop
  sourceId: string | undefined
  canApprove: boolean
  request: Remote
  linkedGroups: readonly LinkedGroup[] | undefined
  onApplied: () => void
  t: PropsLocale<typeof NS>['t']
}) {
  const [items, setItems] = useState<SalesApproval[]>()
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const pending = useRef<AbortController>()
  const draftRequest = useRef<{ key: string; id: string }>()

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    void valueOf<{ items: SalesApproval[] }>(request(projectId, 'salesApprovals', null, controller.signal))
      .then(({ items }) => { if (!controller.signal.aborted) setItems(items) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      })
    return () => controller.abort()
  }, [projectId, request, revision])

  async function post(operation: 'proposeSale' | 'decideSale', input: JsonValue) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const item = await valueOf<SalesApproval>(request(projectId, operation, input, controller.signal))
      if (controller.signal.aborted) return
      setItems((previous) => [item, ...(previous ?? []).filter(({ id }) => id !== item.id)])
      setRevision((current) => current + 1)
      return item
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (pending.current === controller) pending.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const draft = text.trim()
    if (!sourceId || !draft) return
    const key = JSON.stringify([shop.id, sourceId, draft])
    if (draftRequest.current?.key !== key) draftRequest.current = { key, id: globalThis.crypto.randomUUID() }
    void post('proposeSale', { requestId: draftRequest.current.id, shopId: shop.id, currency: shop.currency, expectedSourceId: sourceId, text: draft })
      .then((item) => { if (item) setText('') })
  }

  function decide(item: SalesApproval, decision: 'approve' | 'reject') {
    void post('decideSale', { id: item.id, decision, planHash: item.planHash })
      .then((result) => { if (result?.status === 'success') onApplied() })
  }

  const matching = items?.filter((item) => item.draft.shopId === shop.id)
  return <section className={collaborationStyles.roster} aria-label={t('collaboration.sale.heading')}>
    <h4>{t('collaboration.sale.heading')} · {shop.name}</h4>
    <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => {
      setError('')
      setRevision((current) => current + 1)
    }}>{t('collaboration.sale.refresh')}</button>
    {error && <p role="alert">{error}</p>}
    {sourceId ? <form onSubmit={propose}>
      <label className={styles.formField}>{t('collaboration.sale.draft')}
        <textarea value={text} required maxLength={500} rows={3} disabled={busy}
          placeholder={t('collaboration.sale.example')} onChange={(event) => setText(event.currentTarget.value)} />
      </label>
      <p>{t('collaboration.sale.instructions')}</p>
      <button type="submit" className={styles.secondaryButton} disabled={busy || !text.trim()}>{t('collaboration.sale.submit')}</button>
    </form> : <p>{t('collaboration.sale.needsSource')}</p>}
    {matching ? matching.length ? <ul>{matching.map((item) => {
      const { sale } = item.draft
      return <li key={item.id}>
        <SalesApprovalDetails item={item} t={t} />
        {item.status === 'waiting_approval' && canApprove && <>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => decide(item, 'approve')}>
            {t('collaboration.sale.approve', { id: sale.id })}
          </button>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => decide(item, 'reject')}>
            {t('collaboration.sale.reject', { id: sale.id })}
          </button>
        </>}
        {item.canPublishReceipt && <PublishSalesReceipt projectId={projectId} approvalId={item.id}
          groups={linkedGroups} request={request} t={t} />}
      </li>
    })}</ul> : <p>{t('collaboration.sale.empty')}</p> : !error && <p role="status">{t('workbuddy.loading')}</p>}
  </section>
}

function SalesApprovalDetails({ item, t }: { item: SalesApproval; t: PropsLocale<typeof NS>['t'] }) {
  const { sale, operation, currency, expectedSourceId } = item.draft
  return <>
    <p>{t(`collaboration.sale.${operation}`)} {sale.id} · {t(`collaboration.sale.${item.status}`)} · {t(`collaboration.sale.${item.riskLevel}`)}</p>
    <p><time dateTime={sale.day}>{sale.day}</time> · {formatAmount(sale.amountMinor, currency)} · {t('collaboration.commerce.units')} {sale.quantity}</p>
    <p>{t('collaboration.sale.baseSource')} <code>{expectedSourceId}</code></p>
    {item.receipt?.sourceId && <p>{t('collaboration.sale.receipt')} <code>{item.receipt.sourceId}</code></p>}
  </>
}

function SalesReceiptDetail({ projectId, approvalId, request, t }: {
  projectId: string
  approvalId: string
  request: Remote
  t: PropsLocale<typeof NS>['t']
}) {
  const [item, setItem] = useState<SalesApproval>()
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const controller = new AbortController()
    void valueOf<SalesApproval>(request(projectId, 'saleApproval', approvalId, controller.signal))
      .then((result) => { if (!controller.signal.aborted) setItem(result) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      })
    return () => controller.abort()
  }, [approvalId, projectId, request])

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.sale.receiptDetail')}>
    <h4 ref={heading} tabIndex={-1}>{t('collaboration.sale.receiptDetail')}</h4>
    {error ? <p role="alert">{error}</p> : item ? <>
      <p>{t('collaboration.commerce.shop')} <code>{item.draft.shopId}</code></p>
      <SalesApprovalDetails item={item} t={t} />
    </> : <p role="status">{t('workbuddy.loading')}</p>}
  </section>
}

function PublishSalesReceipt({ projectId, approvalId, groups, request, t }: {
  projectId: string
  approvalId: string
  groups: readonly LinkedGroup[] | undefined
  request: Remote
  t: PropsLocale<typeof NS>['t']
}) {
  const [groupId, setGroupId] = useState('')
  const [sentGroup, setSentGroup] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController>()

  useEffect(() => () => pending.current?.abort(), [])

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const group = groups?.find(({ id }) => id === groupId)
    if (!group || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setSentGroup('')
    setError('')
    setBusy(true)
    void valueOf(request(projectId, 'publishSaleReceipt', { id: approvalId, groupId: group.id }, controller.signal))
      .then(() => { if (!controller.signal.aborted) setSentGroup(group.name) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      }).finally(() => {
        if (pending.current === controller) pending.current = undefined
        if (!controller.signal.aborted) setBusy(false)
      })
  }

  return <details>
    <summary>{t('collaboration.sale.shareReceipt')}</summary>
    {!groups ? <p role="status">{t('workbuddy.loading')}</p> : groups.length ? <form onSubmit={publish}>
      <label className={styles.formField}>{t('collaboration.sale.receiptGroup')}
        <select required value={groupId} onChange={(event) => setGroupId(event.currentTarget.value)} disabled={busy}>
          <option value="">{t('collaboration.pick')}</option>
          {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <button type="submit" className={styles.secondaryButton} disabled={busy || !groupId}>{t('collaboration.sale.sendReceipt')}</button>
    </form> : <p>{t('collaboration.sale.noReceiptGroup')}</p>}
    {busy && <p role="status">{t('workbuddy.loading')}</p>}
    {sentGroup && <p role="status">{t('collaboration.sale.receiptSent', { group: sentGroup })}</p>}
    {error && <p role="alert">{error}</p>}
  </details>
}


function MetricsOverview({ overview, shopName, historical, t }: {
  overview: Overview
  shopName: string
  historical: boolean
  t: PropsLocale<typeof NS>['t']
}) {
  const { currency, range, totals } = overview
  const noObservation = t('collaboration.commerce.noObservation')
  const maxSales = Math.max(1, ...overview.trend.map(({ sales }) => Math.abs(sales?.netSalesMinor ?? 0)))
  return <section className={collaborationStyles.roster} aria-label={t('collaboration.commerce.metrics')}>
    <h4>{shopName} · {t('collaboration.commerce.metrics')}</h4>
    {historical && <p role="status">{t('collaboration.commerce.historicalReport')}</p>}

    <p>{t('collaboration.commerce.source')} <code>{overview.sourceId}</code> · {currency}</p>
    <p>{t('collaboration.commerce.snapshotDate')} <time dateTime={overview.asOf}>{overview.asOf}</time> · {t('collaboration.commerce.metricVersion')} <code>{overview.metricVersion}</code></p>
    {range.outsideSnapshot
      ? <p role="status">{t('collaboration.commerce.metricsOutside')}</p>
      : <p>{t('collaboration.commerce.metricsPeriod')} {range.from ?? noObservation} – {range.to}</p>}
    {range.endsAtSnapshot && range.requestedTo && <p>{t('collaboration.commerce.metricsClipped', { date: range.requestedTo })}</p>}
    {!range.outsideSnapshot && <>
      <ul>
        <li>{t('collaboration.commerce.netSales')} {formatAmount(totals.netSalesMinor, currency)}</li>
        <li>{t('collaboration.commerce.salesUnits')} {totals.unitsSold}</li>
        <li>{t('collaboration.commerce.orders')} {totals.orderCount}</li>
        <li>{t('collaboration.commerce.paidOrders')} {totals.paidOrderCount}</li>
        <li>{t('collaboration.commerce.paidOrderAverage')} {totals.averagePaidOrderValueMinor === null
          ? t('collaboration.commerce.noPaidOrders')
          : formatAmount(totals.averagePaidOrderValueMinor, currency)}</li>
      </ul>
      <h5>{t('collaboration.commerce.metricsTrend')}</h5>
      {overview.trend.length ? <ul>{overview.trend.map(({ day, sales, orders }) => <li key={day}>
        <time dateTime={day}>{day}</time> · {t('collaboration.commerce.netSales')} {sales ? formatAmount(sales.netSalesMinor, currency) : noObservation}
        {' · '}{t('collaboration.commerce.orders')} {orders ? orders.orderCount : noObservation}
        {sales && <div className={collaborationStyles.commerceTrendBar} aria-hidden="true">
          <span className={sales.netSalesMinor < 0 ? collaborationStyles.commerceTrendNegative : collaborationStyles.commerceTrendPositive}
            style={{ width: `${Math.abs(sales.netSalesMinor) / maxSales * 50}%` }} />
        </div>}
      </li>)}</ul> : <p>{noObservation}</p>}
      {overview.missingDays.length > 0 && <details>
        <summary>{t('collaboration.commerce.missingDates')}</summary>
        <ul>{overview.missingDays.map(({ from, to }) => <li key={from}>{from === to ? from : `${from} – ${to}`}</li>)}</ul>
      </details>}
    </>}
    <details>
      <summary>{t('collaboration.commerce.unavailableMetrics')}</summary>
      <ul>{unavailableMetrics.map((metric) => <li key={metric}>
        {t(`collaboration.commerce.${metric}`)} · {t(`collaboration.commerce.${overview.unavailable[metric]}`)}
      </li>)}</ul>
    </details>
  </section>
}


function MetricsPublish({ projectId, overview, from, to, groups, request, t }: {
  projectId: string
  overview: Overview
  from: string
  to: string
  groups: readonly LinkedGroup[]
  request: Remote
  t: PropsLocale<typeof NS>['t']
}) {
  const [groupId, setGroupId] = useState('')
  const [published, setPublished] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController>()
  const validGroup = groups.some(({ id }) => id === groupId)

  useEffect(() => () => active.current?.abort(), [])

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (active.current || !validGroup) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    setPublished(false)
    try {
      await valueOf(request(projectId, 'publishMetrics', {
        groupId,
        shopId: overview.shopId,
        sourceId: overview.sourceId,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      }, controller.signal))
      if (!controller.signal.aborted) setPublished(true)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (active.current === controller) active.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <form className={collaborationStyles.roster} aria-label={t('collaboration.commerce.publishReport')} onSubmit={(event) => void publish(event)}>
    <label className={styles.formField}>{t('collaboration.commerce.publishGroup')}
      <select value={validGroup ? groupId : ''} required disabled={busy} onChange={(event) => {
        setGroupId(event.currentTarget.value)
        setPublished(false)
        setError('')
      }}>
        <option value="" disabled>{t('collaboration.pick')}</option>
        {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <button type="submit" className={styles.secondaryButton} disabled={!validGroup || busy || published}>{t('collaboration.commerce.publishReport')}</button>
    {published && <p role="status">{t('collaboration.commerce.reportPublished')}</p>}
    {error && <p role="alert">{error}</p>}
  </form>
}
