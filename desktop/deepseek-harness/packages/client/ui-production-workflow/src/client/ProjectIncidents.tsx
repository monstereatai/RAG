import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationOperations']
type Translate = PropsLocale<typeof NS>['t']
type Episode = {
  id: string
  alertName: string
  severity: 'critical' | 'warning' | 'info'
  status: 'firing' | 'resolved'
  startsAt: string
  endsAt?: string
}
type Incident = {
  id: string
  service: string
  environment: string
  state: {
    status: 'firing' | 'resolved' | 'unknown'
    activeCount: number
    latestUpdatedAt: string
    episodes: Episode[]
    overflow: boolean
    truncated: boolean
    generation: number
  }
  recapCandidate: boolean
  takeover?: { generation: number; userId: string; at: string }
  investigationStatus?: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  diagnosisRunId?: string
}
type IncidentList = { canTakeOver: boolean; items: Incident[] }

function localTime(value: string) {
  return new Date(value).toLocaleString()
}

export function ProjectIncidents({ projectId, active, request, targetId, onOpenDiagnostic, t }: {
  projectId: string
  active: boolean
  request: Remote
  targetId: string | undefined
  onOpenDiagnostic: (id: string) => void
  t: Translate
}) {
  const [open, setOpen] = useState(Boolean(targetId))
  const [list, setList] = useState<IncidentList>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef<AbortController>()
  const target = useRef<HTMLElement>(null)
  const load = useCallback(async (takeoverId?: string) => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setFailed(false)
    try {
      if (takeoverId) {
        const updated = await request(projectId, 'takeOverIncident', takeoverId, controller.signal)
        if (!updated.ok) throw updated.error
      }
      const response = await request(projectId, 'incidents', null, controller.signal)
      if (!response.ok) throw response.error
      if (!controller.signal.aborted) setList(response.value as IncidentList)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (pending.current === controller) {
        pending.current = undefined
        setBusy(false)
      }
    }
  }, [projectId, request])
  useEffect(() => () => {
    pending.current?.abort()
    pending.current = undefined
  }, [])
  useEffect(() => {
    if (open) void load()
  }, [load, open])
  useEffect(() => {
    if (targetId && target.current) target.current.focus()
  }, [list, targetId])

  return <details open={open} onToggle={(event) => { setOpen(event.currentTarget.open) }}>
    <summary>{t('collaboration.incident.title')}</summary>
    <button type="button" className={styles.secondaryButton} disabled={busy}
      onClick={() => { void load() }}>{t('collaboration.incident.refresh')}</button>
    {busy && <p role="status">{t('collaboration.incident.loading')}</p>}
    {failed && <p role="alert">{t('collaboration.incident.requestFailed')}</p>}
    {list && targetId && !list.items.some(({ id }) => id === targetId) &&
      <p role="status">{t('collaboration.incident.notFound')}</p>}
    {list && list.items.length === 0 && <p>{t('collaboration.incident.empty')}</p>}
    {!!list?.items.length && <ol>{list.items.map((incident) => {
      const { state, takeover } = incident
      const taken = takeover?.generation === state.generation
      return <li key={incident.id}>
        <section ref={targetId === incident.id ? target : undefined} tabIndex={targetId === incident.id ? -1 : undefined}
          aria-label={incident.service + ' · ' + incident.environment}>
          <h5>{incident.service} · {incident.environment}</h5>
          <p>{t(`collaboration.incident.state.${state.status}`)} · {t('collaboration.incident.activeCount')} {state.activeCount}</p>
          <p><time dateTime={state.latestUpdatedAt}>{localTime(state.latestUpdatedAt)}</time></p>
          {(state.overflow || state.truncated) && <p>{t('collaboration.incident.incomplete')}</p>}
          {incident.investigationStatus && <p>{t('collaboration.incident.investigation')} · {t(`collaboration.incident.investigation.${incident.investigationStatus}`)}</p>}
          {taken && <p>{t('collaboration.incident.takenBy')} {takeover.userId} · {localTime(takeover.at)}</p>}
          {incident.recapCandidate && <p>{t('collaboration.incident.recapCandidate')}</p>}
          {incident.diagnosisRunId && <button type="button" className={styles.secondaryButton} disabled={busy}
            onClick={() => { if (incident.diagnosisRunId) onOpenDiagnostic(incident.diagnosisRunId) }}>{t('collaboration.ops.open')}</button>}
          {active && list.canTakeOver && !taken && state.generation > 0 && state.status !== 'resolved' &&
            <button type="button" className={styles.secondaryButton} disabled={busy}
              onClick={() => { void load(incident.id) }}>{t('collaboration.incident.takeOver')}</button>}
          {state.episodes.length > 0 && <details>
            <summary>{t('collaboration.incident.episodes')}</summary>
            <ul>{state.episodes.map(alert => <li key={alert.id}>
              <strong>{alert.alertName}</strong> · {t(`collaboration.incident.severity.${alert.severity}`)} · {t(`collaboration.incident.state.${alert.status}`)}
              <p><time dateTime={alert.startsAt}>{localTime(alert.startsAt)}</time>
                {alert.endsAt && <> → <time dateTime={alert.endsAt}>{localTime(alert.endsAt)}</time></>}</p>
            </li>)}</ul>
          </details>}
        </section>
      </li>
    })}</ol>}
  </details>
}
