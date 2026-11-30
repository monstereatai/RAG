import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationWorkflowFollowups']
async function resultOf<T>(call: ReturnType<Remote>): Promise<T> {
  const reply = await call
  if (!reply.ok) throw reply.error
  return reply.value as T
}

type Role = 'product' | 'design' | 'frontend' | 'backend' | 'qa' | 'operations'
type Disposition = 'review_required' | 'reuse_candidate' | 'unclassified'
type Decision = 'confirm' | 'cancel'
type Followup = {
  id: string; runId: string; version: number; baseRevision: number; brief: string; planHash: string
  changedRoles: Role[]
  status: 'pending' | 'confirmed' | 'cancelled'
  preview: {
    executionBatches?: Role[][]
    roles: { role: Role; affected: boolean; reusable: boolean; reuseArtifactId?: string | null; dependsOn: Role[]; tasks: { id: string; status: string }[] }[]
    artifacts: { id: string; title: string; disposition: Disposition }[]
  }
}
type Page = { items: Followup[]; nextCursor: string | null; selectedRoles: Role[] }

export function ProjectWorkflowFollowups({ projectId, threadId, requestFollowups, editable, t }: {
  projectId: string
  threadId: string
  requestFollowups: Remote
  editable: boolean
  t: PropsLocale<typeof NS>['t']
}) {
  const [page, setPage] = useState<Page>()
  const [selected, setSelected] = useState<string>()
  const [brief, setBrief] = useState('')
  const [changedRoles, setChangedRoles] = useState<Role[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | undefined>(undefined)
  const retry = useRef<{ key: string; requestId: string } | undefined>(undefined)

  useEffect(() => {
    const controller = new AbortController()
    void resultOf<Page>(requestFollowups(projectId, threadId, 'list', null, null, controller.signal))
      .then((result) => { if (!controller.signal.aborted) setPage(result); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); })
    return () => { controller.abort(); pending.current?.abort(); }
  }, [projectId, threadId, requestFollowups])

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

  function load(cursor?: string) {
    void work(async (signal) => {
      const incoming = await resultOf<Page>(requestFollowups(projectId, threadId, 'list', cursor ?? null, null, signal))
      if (signal.aborted) return
      setPage((current) => cursor && current ? {
        ...incoming,
        items: [...current.items, ...incoming.items.filter((item) => !current.items.some((prior) => prior.id === item.id))],
      } : incoming)
    })
  }

  function store(item: Followup) {
    setPage((current) => current && { ...current, items: [item, ...current.items.filter((prior) => prior.id !== item.id)] })
    setSelected(item.id)
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const roles = page?.selectedRoles.filter((role) => changedRoles.includes(role)) ?? []
    if (!brief.trim() || !roles.length) return
    void work(async (signal) => {
      const key = JSON.stringify([brief.trim(), roles])
      if (retry.current?.key !== key) retry.current = { key, requestId: crypto.randomUUID() }
      const proposal = await resultOf<Followup>(requestFollowups(projectId, threadId, 'propose', null, {
        requestId: retry.current.requestId, brief: brief.trim(), changedRoles: roles,
      }, signal))
      if (!signal.aborted) {
        store(proposal)
        retry.current = undefined
        setBrief('')
        setChangedRoles([])
      }
    })
  }

  function decide(item: Followup, decision: Decision) {
    void work(async (signal) => {
      const updated = await resultOf<Followup>(requestFollowups(projectId, threadId, 'decide', item.id, {
        planHash: item.planHash, decision,
      }, signal))
      if (!signal.aborted) store(updated)
    })
  }

  const current = page?.items.find((item) => item.id === selected)
  return <section className={collaborationStyles.roster} aria-label={t('collaboration.followups.panel')}>
    {loading && <p role="status">{t('collaboration.followups.loading')}</p>}
    {error && <p role="alert">{error}</p>}
    <button className={styles.secondaryButton} type="button" disabled={loading || busy} onClick={() => load()}>{t('collaboration.followups.refresh')}</button>
    {editable && page && (page.selectedRoles.length ? <form className={collaborationStyles.roster} onSubmit={propose}>
      <label>{t('collaboration.followups.brief')}<textarea rows={4} maxLength={12_000} required value={brief} disabled={busy}
        onChange={(event) => setBrief(event.currentTarget.value)} /></label>
      <fieldset disabled={busy}>
        <legend>{t('collaboration.followups.roles')}</legend>
        {page.selectedRoles.map((role) => <label key={role}>
          <input type="checkbox" checked={changedRoles.includes(role)} onChange={(event) => {
            const checked = event.currentTarget.checked
            setChangedRoles((previous) => checked ? [...previous, role] : previous.filter((item) => item !== role))
          }} /> {t(`collaboration.followups.${role}`)}
        </label>)}
      </fieldset>
      <button className={styles.secondaryButton} type="submit" disabled={busy || !brief.trim() || !changedRoles.some((role) => page.selectedRoles.includes(role))}>{t('collaboration.followups.generate')}</button>
    </form> : <p>{t('collaboration.followups.waitForRun')}</p>)}
    {page?.items.length ? <ul>{page.items.map((item) => <li key={item.id}>
      <button className={styles.secondaryButton} type="button" aria-pressed={item.id === selected} onClick={() => setSelected(item.id)}>
        {t('collaboration.followups.version')} {item.version} · {t(`collaboration.followups.${item.status}`)}
      </button>
    </li>)}</ul> : page && <p>{t('collaboration.followups.empty')}</p>}
    {page?.nextCursor && <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => load(page.nextCursor!)}>{t('collaboration.followups.more')}</button>}
    {current && <article>
      <p>{t('collaboration.followups.originalRun')} <code>{current.runId}</code> · {t('collaboration.followups.originalRevision')} {current.baseRevision}</p>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{current.brief}</p>
      {!!current.preview.executionBatches?.length && <p>{t('collaboration.followups.batches')} {current.preview.executionBatches.map((batch) => batch.map((role) => t(`collaboration.followups.${role}`)).join(' / ')).join(' → ')}</p>}
      <ul>{current.preview.roles.map((step) => <li key={step.role}>
        <strong>{t(`collaboration.followups.${step.role}`)}</strong> · {current.changedRoles.includes(step.role) ? t('collaboration.followups.direct') : step.affected ? t('collaboration.followups.affected') : step.reusable ? t('collaboration.followups.reusable') : t('collaboration.followups.unchanged')}
        {step.dependsOn.length > 0 && <p>{t('collaboration.followups.dependsOn')} {step.dependsOn.map((role) => t(`collaboration.followups.${role}`)).join(' / ')}</p>}
        {step.reuseArtifactId && <p>{t('collaboration.followups.reuseArtifact')} <code>{step.reuseArtifactId}</code></p>}
        {!!step.tasks.length && <ul>{step.tasks.map((task) => <li key={task.id}><code>{task.id}</code> · {task.status}</li>)}</ul>}
      </li>)}</ul>
      {!!current.preview.artifacts.length && <details><summary>{t('collaboration.followups.artifacts')} ({current.preview.artifacts.length})</summary>
        <ul>{current.preview.artifacts.map((item) => <li key={item.id}>{item.title} · {t(`collaboration.followups.${item.disposition}`)}</li>)}</ul>
      </details>}
      {editable && current.status === 'pending' && <>
        <p>{t('collaboration.followups.confirmationNote')}</p>
        <button className={styles.secondaryButton} type="button" disabled={busy || !page?.selectedRoles.length} onClick={() => decide(current, 'confirm')}>{t('collaboration.followups.confirm')}</button>
        <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => decide(current, 'cancel')}>{t('collaboration.followups.cancel')}</button>
      </>}
    </article>}
  </section>
}
