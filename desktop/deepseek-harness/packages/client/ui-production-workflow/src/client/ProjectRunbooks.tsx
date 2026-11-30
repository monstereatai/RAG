import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { JsonValue } from '../types.ts'
import { ProjectRecoveryReport } from './ProjectRecoveryReport.tsx'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationOperations']
type Translate = PropsLocale<typeof NS>['t']
type Scope = { service: string; environment: string }
type Target = Scope & {
  label: string
  setting: string
  risk: 'medium' | 'high'
  impact: string
}
type Runbook = Target & { id: string; allowedValues: boolean[]; available: boolean }
type Snapshot = { value: boolean; revision: string; status?: string }
type Plan = Target & {
  id: string
  taskId: string
  planHash: string
  before: boolean
  after: boolean
  status: 'waiting_approval' | 'running' | 'applied' | 'rejected' | 'failed' | 'rolled_back' | 'unknown'
  expiresAt: string
  createdAt: string
  requesterId: string
  decision?: { decision?: 'approve' | 'reject'; decidedBy?: string; reason?: string }
  execution?: { code?: string; finishedAt?: string; applied?: Snapshot; rollback?: Snapshot }
}
type Catalogue = { items: Runbook[]; canApprove: boolean }
type Diagnostic = Scope & { runId: string }
type Decision = 'approve' | 'reject'

const outcomeCodes = [
  'target_changed', 'authorization_changed', 'apply_unconfirmed', 'rollback_unconfirmed',
  'rollback_authorization_changed', 'value_not_allowed', 'expired', 'stale', 'denied', 'unknown', 'apply_failed',
  'plan_expired', 'execution_interrupted', 'execution_unconfirmed', 'rollback_revision_unconfirmed',
] as const

async function valueOf<T>(request: ReturnType<Remote>): Promise<T> {
  const response = await request
  if (!response.ok) throw response.error
  return response.value as T
}

function newRequestId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  // RFC 9562 sets the UUID version and variant in bytes 6 and 8.
  const view = new DataView(bytes.buffer)
  view.setUint8(6, (view.getUint8(6) & 0x0f) | 0x40)
  view.setUint8(8, (view.getUint8(8) & 0x3f) | 0x80)
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function bool(value: boolean, t: Translate) {
  return t(value ? 'collaboration.runbook.on' : 'collaboration.runbook.off')
}

function sameScope(a: Scope, b: Scope) {
  return a.service === b.service && a.environment === b.environment
}

function Result({ snapshot, label, t }: { snapshot: Snapshot; label: string; t: Translate }) {
  return <p>{label} · {bool(snapshot.value, t)} · <code>{snapshot.revision}</code>
    {snapshot.status && <> · <code>{snapshot.status}</code></>}
  </p>
}

function PlanCard({ plan, canApprove, busy, now, decide, recovery, t }: {
  plan: Plan
  canApprove: boolean
  busy: boolean
  now: number
  decide: (plan: Plan, decision: Decision, reason: string) => void
  recovery: ReactNode
  t: Translate
}) {
  const expired = plan.execution?.code === 'plan_expired'
    || (plan.status === 'waiting_approval' && Date.parse(plan.expiresAt) <= now)
  const code = plan.execution?.code
  const knownCode = outcomeCodes.find(value => value === code)

  function review(event: MouseEvent<HTMLButtonElement>, decision: Decision) {
    const form = event.currentTarget.form
    if (!form) return
    const reason = new FormData(form).get('reason')
    decide(plan, decision, typeof reason === 'string' ? reason.trim() : '')
  }

  return <li>
    <p><strong>{plan.label}</strong>{' · '}
      {expired ? t('collaboration.runbook.expired') : t(`collaboration.runbook.status.${plan.status}`)}
    </p>
    <p>{plan.service} · {plan.environment} · <code>{plan.setting}</code> · {t(`collaboration.runbook.risk.${plan.risk}`)}</p>
    <p>{t('collaboration.runbook.before')} {bool(plan.before, t)} · {t('collaboration.runbook.after')} {bool(plan.after, t)}</p>
    <p>{t('collaboration.runbook.impact')} {plan.impact}</p>
    <p>{t('collaboration.runbook.taskId')} <code>{plan.taskId}</code> · {t('collaboration.runbook.planId')} <code>{plan.id}</code></p>
    <p>{t('collaboration.runbook.requester')} <code>{plan.requesterId}</code> · <time dateTime={plan.createdAt}>{plan.createdAt}</time></p>
    {plan.status === 'waiting_approval' && <p>{t('collaboration.runbook.expiresAt')}{' '}
      <time dateTime={plan.expiresAt}>{plan.expiresAt}</time>
    </p>}
    {plan.decision?.decidedBy && <p>{t('collaboration.runbook.reviewer')} <code>{plan.decision.decidedBy}</code></p>}
    {plan.decision?.reason && <p>{t('collaboration.runbook.reason')} {plan.decision.reason}</p>}
    {code && <p>{knownCode ? t(`collaboration.runbook.code.${knownCode}`) : <code>{code}</code>}</p>}
    {plan.execution?.finishedAt && <p>{t('collaboration.runbook.finishedAt')}{' '}
      <time dateTime={plan.execution.finishedAt}>{plan.execution.finishedAt}</time>
    </p>}
    {plan.execution?.applied && <Result snapshot={plan.execution.applied} label={t('collaboration.runbook.applyRecord')} t={t} />}
    {plan.execution?.rollback && <Result snapshot={plan.execution.rollback} label={t('collaboration.runbook.rollbackRecord')} t={t} />}
    {recovery}
    {canApprove && !expired && plan.status === 'waiting_approval' && <form className={collaborationStyles.actions} onSubmit={(event) => { event.preventDefault() }}>
      <label className={styles.formField}>{t('collaboration.runbook.reason')}
        <input name="reason" maxLength={500} disabled={busy} />
      </label>
      <button type="button" className={styles.primaryButton} disabled={busy} onClick={(event) => { review(event, 'approve') }}>
        {t('collaboration.runbook.approve')}
      </button>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={(event) => { review(event, 'reject') }}>
        {t('collaboration.runbook.reject')}
      </button>
    </form>}
  </li>
}

export function ProjectRunbooks({ projectId, active, diagnostic, request, onOpenDiagnostic, t }: {
  projectId: string
  active: boolean
  diagnostic: Diagnostic | undefined
  onOpenDiagnostic: (id: string) => void
  request: Remote
  t: Translate
}) {
  const [open, setOpen] = useState(false)
  const [catalogue, setCatalogue] = useState<Catalogue>()
  const [plans, setPlans] = useState<Plan[]>()
  const [runbookId, setRunbookId] = useState('')
  const [targetValue, setTargetValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [error, setError] = useState<'loadFailed' | 'actionFailed'>()
  const [now, setNow] = useState(Date.now)
  const loadingRequest = useRef<AbortController>()
  const actionRequest = useRef<AbortController>()
  const draftKey = useRef<{ identity: string; requestId: string }>()

  const refresh = useCallback(() => {
    if (loadingRequest.current || actionRequest.current) return
    const controller = new AbortController()
    loadingRequest.current = controller
    setLoading(true)
    setError(undefined)
    const { signal } = controller
    void Promise.all([
      valueOf<Catalogue>(request(projectId, 'runbooks', null, signal)),
      valueOf<{ items: Plan[] }>(request(projectId, 'runbookPlans', null, signal)),
    ]).then(([inventory, records]) => {
      if (!signal.aborted) {
        setCatalogue(inventory)
        setPlans(records.items)
      }
    }).catch(() => {
      if (!signal.aborted) {
        setCatalogue(undefined)
        setPlans(undefined)
        setError('loadFailed')
      }
    }).finally(() => {
      if (!signal.aborted) {
        loadingRequest.current = undefined
        setLoading(false)
      }
    })
  }, [projectId, request])

  useEffect(() => () => {
    loadingRequest.current?.abort()
    actionRequest.current?.abort()
    loadingRequest.current = undefined
    actionRequest.current = undefined
  }, [])
  useEffect(() => {
    if (!open) return
    refresh()
    const tick = setInterval(() => { setNow(Date.now()) }, 15_000)
    return () => { clearInterval(tick) }
  }, [open, refresh])

  const runbook = catalogue?.items.find(({ id }) => id === runbookId)
  const canApprove = active && catalogue?.canApprove === true

  function mutate(operation: 'createRunbookPlan' | 'decideRunbookPlan', input: JsonValue) {
    if (!active || actionRequest.current || loadingRequest.current) return
    const controller = new AbortController()
    actionRequest.current = controller
    setActing(true)
    setError(undefined)
    const { signal } = controller
    void valueOf<Plan>(request(projectId, operation, input, signal)).then((plan) => {
      if (!signal.aborted) {
        setPlans(current => [plan, ...(current ?? []).filter(({ id }) => id !== plan.id)])
        if (operation === 'createRunbookPlan') {
          draftKey.current = undefined
          setTargetValue('')
        }
      }
    }).catch(() => {
      if (!signal.aborted) setError('actionFailed')
    }).finally(() => {
      if (!signal.aborted) {
        actionRequest.current = undefined
        setActing(false)
      }
    })
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!runbook?.available || (targetValue !== 'true' && targetValue !== 'false')) return
    const value = targetValue === 'true'
    if (!runbook.allowedValues.includes(value)) return
    const diagnosticRunId = diagnostic && sameScope(runbook, diagnostic) ? diagnostic.runId : null
    const input = { runbookId: runbook.id, value, ...(diagnosticRunId ? { diagnosticRunId } : {}) }
    const identity = JSON.stringify(input)
    if (draftKey.current?.identity !== identity) draftKey.current = { identity, requestId: newRequestId() }
    mutate('createRunbookPlan', { ...input, requestId: draftKey.current.requestId })
  }

  function decide(plan: Plan, decision: Decision, reason: string) {
    if (!canApprove || plan.status !== 'waiting_approval' || Date.parse(plan.expiresAt) <= Date.now()) return
    mutate('decideRunbookPlan', { id: plan.id, decision, planHash: plan.planHash, ...(reason ? { reason } : {}) })
  }

  return <details onToggle={(event) => { setOpen(event.currentTarget.open) }}>
    <summary>{t('collaboration.runbook.heading')}</summary>
    <p>{t('collaboration.runbook.reviewNotice')}</p>
    <button type="button" className={styles.secondaryButton} onClick={refresh} disabled={loading || acting}>
      {t('collaboration.runbook.refresh')}
    </button>
    {(loading || acting) && <p role="status">{t('collaboration.runbook.loading')}</p>}
    {error && <p role="alert">{t(`collaboration.runbook.${error}`)}</p>}
    {catalogue && <>
      {!catalogue.items.length && <p>{t('collaboration.runbook.noRunbooks')}</p>}
      {catalogue.items.length > 0 && <form onSubmit={create}>
        <label className={styles.formField}>{t('collaboration.runbook.select')}
          <select required value={runbookId} disabled={acting || loading} onChange={(event) => {
            setRunbookId(event.currentTarget.value)
            setTargetValue('')
          }}>
            <option value="">{t('collaboration.pick')}</option>
            {catalogue.items.map(item => <option key={item.id} value={item.id}>
              {item.label} · {item.service} · {item.environment}
            </option>)}
          </select>
        </label>
        {runbook && <>
          <p><code>{runbook.setting}</code> · {t(`collaboration.runbook.risk.${runbook.risk}`)}</p>
          <p>{t('collaboration.runbook.impact')} {runbook.impact}</p>
          {!runbook.available && <p>{t('collaboration.runbook.unavailable')}</p>}
          {active && runbook.available && <>
            {diagnostic && sameScope(runbook, diagnostic) &&
              <p>{t('collaboration.runbook.linkedDiagnostic')} <code>{diagnostic.runId}</code></p>}
            <label className={styles.formField}>{t('collaboration.runbook.after')}
              <select required value={targetValue} disabled={acting || loading} onChange={(event) => {
                setTargetValue(event.currentTarget.value)
              }}>
                <option value="">{t('collaboration.pick')}</option>
                {runbook.allowedValues.map(value => <option key={String(value)} value={String(value)}>{bool(value, t)}</option>)}
              </select>
            </label>
            <button type="submit" className={styles.primaryButton} disabled={acting || loading || !targetValue}>
              {t('collaboration.runbook.create')}
            </button>
          </>}
        </>}
      </form>}
    </>}
    <h6>{t('collaboration.runbook.plans')}</h6>
    {plans?.length === 0 && <p>{t('collaboration.runbook.noPlans')}</p>}
    {plans && plans.length > 0 && <ul>{plans.map(plan =>
      <PlanCard key={plan.id} plan={plan} canApprove={canApprove} busy={acting || loading} now={now} decide={decide} t={t}
        recovery={(['applied', 'failed', 'rolled_back', 'unknown'] as const).some(state => state === plan.status)
          && plan.execution?.code !== 'plan_expired'
          && <ProjectRecoveryReport projectId={projectId} planId={plan.id} canRecord={canApprove} request={request}
            onOpenDiagnostic={onOpenDiagnostic} t={t} />} />,
    )}</ul>}
  </details>
}
