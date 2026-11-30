import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { JsonValue } from '../types.ts'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationAnalytics']
type Translate = PropsLocale<typeof NS>['t']
type Source = { id: string; label: string; metrics: { id: string; label: string }[] }
type Group = { id: string; name: string }
type Subscription = {
  id: string
  name: string
  timezone: string
  hour: number
  minute: number
  weekday?: number
  windowDays: number
  sourceId: string
  metricId: string
  freshnessMetricId?: string
  threshold?: { direction: 'above' | 'below'; value: string }
  groupId?: string
  enabled: boolean
  nextRunAt?: string | null
  status: 'scheduled' | 'running' | 'completed' | 'failed' | 'disabled'
  last?: {
    runId?: string; freshness?: 'fresh' | 'stale' | 'unknown'; sourceAsOf?: string; observedAt?: string; alert?: boolean; code?: string
  } | null
}

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
const maxDelay = 720
const timezones = Intl.supportedValuesOf('timeZone')

async function valueOf<T>(call: ReturnType<Remote>): Promise<T> {
  const response = await call
  if (!response.ok) throw response.error
  return response.value as T
}

function twoDigits(value: number) {
  return String(value).padStart(2, '0')
}

function Time({ value, timezone }: { value: string; timezone: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString(undefined, { timeZone: timezone })}</time>
}

export function ProjectAnalyticsSubscriptions({ projectId, sources, groups, request, canSchedule, busy, onOpenReceipt, t }: {
  projectId: string
  sources: Source[]
  groups: readonly Group[]
  request: Remote
  canSchedule: boolean
  busy: boolean
  onOpenReceipt: (runId: string) => void
  t: Translate
}) {
  const [expanded, setExpanded] = useState(false)
  const [items, setItems] = useState<Subscription[]>()
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [sourceId, setSourceId] = useState(sources.length === 1 ? (sources[0]?.id ?? '') : '')
  const [metricId, setMetricId] = useState('')
  const [freshnessMetricId, setFreshnessMetricId] = useState('')
  const [name, setName] = useState('')
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  const [time, setTime] = useState('09:00')
  const [weekday, setWeekday] = useState('')
  const [windowDays, setWindowDays] = useState('7')
  const [maxDelayHours, setMaxDelayHours] = useState('24')
  const [groupId, setGroupId] = useState('')
  const [direction, setDirection] = useState<'above' | 'below' | ''>('')
  const [thresholdValue, setThresholdValue] = useState('')
  const pending = useRef<AbortController>()
  const createRequest = useRef<{ body: string; requestId: string }>()
  const source = sources.find(({ id }) => id === sourceId)
  const thresholdValid = !direction || Boolean(freshnessMetricId && groupId && /^-?\d+(?:\.\d+)?$/.test(thresholdValue.trim()))
  const canCreate = source && metricId && name.trim() && timezone.trim() && time && thresholdValid &&
    (!groupId || groups.some(({ id }) => id === groupId))

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    setLoading(true)
    void valueOf<{ items: Subscription[] }>(request(projectId, 'subscriptions', null, controller.signal))
      .then((page) => { if (!controller.signal.aborted) setItems(page.items) })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [expanded, projectId, request, revision])

  function save(operation: 'createSubscription' | 'setSubscription', input: JsonValue) {
    if (!canSchedule || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setError('')
    setSaving(true)
    void valueOf(request(projectId, operation, input, controller.signal))
      .then(() => {
        if (controller.signal.aborted) return
        if (operation === 'createSubscription') {
          createRequest.current = undefined
          setName('')
        }
        setRevision((value) => value + 1)
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      }).finally(() => {
        if (pending.current === controller) pending.current = undefined
        if (!controller.signal.aborted) setSaving(false)
      })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSchedule || !canCreate) return
    const [hour, minute] = time.split(':').map(Number)
    const delay = Number(maxDelayHours)
    if (hour === undefined || minute === undefined || !Number.isInteger(delay) || delay < 1 || delay > maxDelay) return
    const input = {
      name: name.trim(),
      sourceId,
      metricId,
      ...(freshnessMetricId ? { freshnessMetricId } : {}),
      timezone: timezone.trim(),
      hour,
      minute,
      ...(weekday !== '' ? { weekday: Number(weekday) } : {}),
      windowDays: Number(windowDays),
      maxDelayHours: delay,
      ...(direction ? { threshold: { direction, value: thresholdValue.trim() } } : {}),
      ...(groupId ? { groupId } : {}),
    }
    const body = JSON.stringify(input)
    if (createRequest.current?.body !== body) createRequest.current = { body, requestId: globalThis.crypto.randomUUID() }
    save('createSubscription', { ...input, requestId: createRequest.current.requestId })
  }

  return <details className={collaborationStyles.roster} aria-label={t('collaboration.analytics.subscription.heading')}
    onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{t('collaboration.analytics.subscription.heading')}</summary>
    <button type="button" className={styles.secondaryButton} disabled={saving || loading} onClick={() => {
      setError('')
      setRevision((value) => value + 1)
    }}>{t('collaboration.analytics.subscription.refresh')}</button>
    {(loading || saving) && <p role="status">{t('workbuddy.loading')}</p>}
    {error && <p role="alert">{error}</p>}
    {items && (items.length ? <ul>{items.map((item) => {
      const source = sources.find(({ id }) => id === item.sourceId)
      const day = item.weekday === undefined ? undefined : weekdays[item.weekday]
      const metric = source?.metrics.find(({ id }) => id === item.metricId)
      const freshnessMetric = source?.metrics.find(({ id }) => id === item.freshnessMetricId)
      const group = groups.find(({ id }) => id === item.groupId)
      const lastRun = item.last?.runId
      return <li key={item.id}>
        <h5>{item.name} · {t(`collaboration.analytics.subscription.status.${item.status}`)}</h5>
        <p>{source?.label ?? item.sourceId} · {metric?.label ?? item.metricId} · {t('collaboration.analytics.subscription.windowDays', { days: item.windowDays })}</p>
        <p>{day ? t(`collaboration.analytics.subscription.day.${day}`) : t('collaboration.analytics.subscription.daily')}{' '}
          {twoDigits(item.hour)}:{twoDigits(item.minute)} · {item.timezone}</p>
        {item.nextRunAt && <p>{t('collaboration.analytics.subscription.nextRun')}{' '}<Time value={item.nextRunAt} timezone={item.timezone} /></p>}
        {item.freshnessMetricId && <p>{t('collaboration.analytics.subscription.freshnessMetric')}{' '}{freshnessMetric?.label ?? item.freshnessMetricId}</p>}
        {item.groupId && <p>{t('collaboration.analytics.subscription.group')}{' '}{group?.name ?? item.groupId}</p>}
        {item.threshold && <p>{t(`collaboration.analytics.subscription.${item.threshold.direction}`)}{' '}{item.threshold.value}</p>}
        {item.last?.observedAt && <p>{t('collaboration.analytics.subscription.observedAt')}{' '}<Time value={item.last.observedAt} timezone={item.timezone} /></p>}
        {item.last?.sourceAsOf && <p>{t('collaboration.analytics.subscription.sourceAsOf')}{' '}<time dateTime={item.last.sourceAsOf}>{item.last.sourceAsOf}</time></p>}
        {item.last?.freshness && <p>{t('collaboration.analytics.subscription.freshness')}{' '}
          {t(`collaboration.analytics.subscription.freshness.${item.last.freshness}`)}</p>}
        {typeof item.last?.alert === 'boolean' && <p>{t(item.last.alert ? 'collaboration.analytics.subscription.alerted' : 'collaboration.analytics.subscription.noAlert')}</p>}
        {item.last?.code && <p role="status">{t('collaboration.analytics.failure')}{' '}<code>{item.last.code}</code></p>}
        <div className={collaborationStyles.actions}>
          {canSchedule && <button type="button" className={styles.secondaryButton} disabled={saving || loading}
            onClick={() => save('setSubscription', { id: item.id, enabled: !item.enabled })}>
            {t(item.enabled ? 'collaboration.analytics.subscription.disable' : 'collaboration.analytics.subscription.enable')}
          </button>}
          {lastRun && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => onOpenReceipt(lastRun)}>
            {t('collaboration.analytics.subscription.openLastReceipt')}
          </button>}
        </div>
      </li>
    })}</ul> : <p>{t('collaboration.analytics.subscription.empty')}</p>)}
    {canSchedule && sources.length > 0 && <form onSubmit={submit}>
      <fieldset disabled={saving}>
        <legend>{t('collaboration.analytics.subscription.create')}</legend>
        <label className={styles.formField}>{t('collaboration.name')}
          <input required maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.source')}
          <select required value={sourceId} onChange={(event) => {
            setSourceId(event.currentTarget.value)
            setMetricId('')
            setFreshnessMetricId('')
          }}>
            {sources.length > 1 && <option value="">{t('collaboration.pick')}</option>}
            {sources.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.metric')}
          <select required value={metricId} onChange={(event) => setMetricId(event.currentTarget.value)}>
            <option value="">{t('collaboration.pick')}</option>
            {source?.metrics.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.timezone')}
          <input list="analytics-timezones" required maxLength={80} value={timezone} onChange={(event) => setTimezone(event.currentTarget.value)} />
          <datalist id="analytics-timezones">
            <option value="UTC" />
            {timezones.map((value) => <option key={value} value={value} />)}
          </datalist>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.time')}
          <input type="time" required value={time} onChange={(event) => setTime(event.currentTarget.value)} />
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.frequency')}
          <select value={weekday} onChange={(event) => setWeekday(event.currentTarget.value)}>
            <option value="">{t('collaboration.analytics.subscription.daily')}</option>
            {weekdays.map((day, index) => <option key={day} value={index}>{t(`collaboration.analytics.subscription.day.${day}`)}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.window')}
          <select value={windowDays} onChange={(event) => setWindowDays(event.currentTarget.value)}>
            {[1, 7, 30].map((days) => <option key={days} value={days}>{t('collaboration.analytics.subscription.windowDays', { days })}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.freshnessMetric')}
          <select value={freshnessMetricId} onChange={(event) => setFreshnessMetricId(event.currentTarget.value)}>
            <option value="">{t('collaboration.analytics.subscription.none')}</option>
            {source?.metrics.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.delay')}
          <input type="number" required min={1} max={maxDelay} step={1} value={maxDelayHours} onChange={(event) => setMaxDelayHours(event.currentTarget.value)} />
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.group')}
          <select value={groupId} onChange={(event) => setGroupId(event.currentTarget.value)}>
            <option value="">{t('collaboration.analytics.subscription.none')}</option>
            {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className={styles.formField}>{t('collaboration.analytics.subscription.threshold')}
          <select value={direction} onChange={(event) => {
            const value = event.currentTarget.value
            setDirection(value === 'above' || value === 'below' ? value : '')
          }}>
            <option value="">{t('collaboration.analytics.subscription.none')}</option>
            <option value="above">{t('collaboration.analytics.subscription.above')}</option>
            <option value="below">{t('collaboration.analytics.subscription.below')}</option>
          </select>
        </label>
        {direction && <>
          <label className={styles.formField}>{t('collaboration.analytics.subscription.thresholdValue')}
            <input inputMode="decimal" required value={thresholdValue} onChange={(event) => setThresholdValue(event.currentTarget.value)} />
          </label>
          {(!freshnessMetricId || !groupId) && <p>{t('collaboration.analytics.subscription.thresholdRequirements')}</p>}
        </>}
        <button type="submit" className={styles.primaryButton} disabled={!canCreate}>{t('collaboration.analytics.subscription.create')}</button>
      </fieldset>
    </form>}
  </details>
}
