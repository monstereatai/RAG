import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']['collaborationVersionProposals']
async function result<T>(request: ReturnType<Remote>): Promise<T> {
  const response = await request
  if (!response.ok) throw response.error
  return response.value as T
}

type Artifact = { id: string; title: string; target: string; version: number | null; current: boolean; canEdit: boolean }
type ProposalStatus = 'waiting_approval' | 'success' | 'skipped' | 'failed' | 'expired'
type ProposalSummary = {
  id: string; artifactId: string; headId: string; target: string; status: ProposalStatus; expiresAt: number
  result: { artifactId?: string; reason: string } | null
}
type Proposal = ProposalSummary & { operation: 'schema' | 'code' | 'restore'; diff: { path: string; before?: unknown; after?: unknown }[] }
type Workspace = { artifacts: Artifact[]; proposals: ProposalSummary[]; nextCursor: string | null }

function display(value: unknown) {
  if (value === undefined || value === null) return '—'
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

export function ProjectVersionProposals({ projectId, threadId, requestVersions, editable, t }: { projectId: string; threadId: string; requestVersions: Remote; editable: boolean; t: PropsLocale<typeof NS>['t'] }) {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [selected, setSelected] = useState<Proposal>()
  const [artifactId, setArtifactId] = useState('')
  const [instruction, setInstruction] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController>()
  const request = useRef<{ key: string; id: string }>()
  const artifact = workspace?.artifacts.find((item) => item.id === artifactId)
  const operation = artifact?.current === false ? 'restore' : 'edit'
  const canPropose = operation === 'edit' ? artifact?.canEdit && instruction.trim() : artifact && !artifact.current

  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    void result<Workspace>(requestVersions(projectId, threadId, 'list', null, null, controller.signal))
      .then((value) => { if (!controller.signal.aborted) setWorkspace(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(String(failure)); })
      .finally(() => { if (active.current === controller) { active.current = undefined; setBusy(false); } })
    return () => { active.current?.abort(); active.current = undefined; }
  }, [projectId, threadId, requestVersions])

  async function run(body: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try { await body(controller.signal); }
    catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (active.current === controller) { active.current = undefined; setBusy(false); } }
  }

  function show(proposal: Proposal) {
    setSelected(proposal)
    setReason('')
    setWorkspace((previous) => previous && ({
      ...previous, proposals: [proposal, ...previous.proposals.filter((item) => item.id !== proposal.id)],
    }))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canPropose) return
    const input = { artifactId, operation, ...(operation === 'edit' ? { instruction: instruction.trim() } : {}) }
    const key = JSON.stringify(input)
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    const requestId = request.current.id
    void run(async (signal) => {
      const proposal = await result<Proposal>(requestVersions(projectId, threadId, 'propose', null, { ...input, requestId }, signal))
      if (!signal.aborted) { request.current = undefined; show(proposal); }
    })
  }

  function decide(decision: 'approved' | 'rejected') {
    if (!selected) return
    if (decision === 'rejected' && !reason.trim()) { setError(t('collaboration.versionReasonRequired')); return; }
    void run(async (signal) => {
      const decisionResult = await result<NonNullable<ProposalSummary['result']>>(requestVersions(projectId, threadId, 'decide', selected.id, { decision, reason: reason.trim() }, signal))
      if (signal.aborted) return
      show({ ...selected, status: decision === 'approved' ? 'success' : 'skipped', result: decisionResult })
      const next = await result<Workspace>(requestVersions(projectId, threadId, 'list', null, null, signal))
      if (!signal.aborted) setWorkspace(next)
    })
  }

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.versionPanel')}>
    {editable && <form className={collaborationStyles.roster} onSubmit={submit}>
      <label>{t('collaboration.versionArtifact')} <select value={artifactId} disabled={busy} onChange={(event) => setArtifactId(event.target.value)}>
        <option value="">{t('collaboration.versionSelect')}</option>
        {workspace?.artifacts.map((item) => <option key={item.id} value={item.id}>{[
          item.title,
          item.target,
          item.version === null ? null : t('collaboration.versionNumber', { version: String(item.version) }),
          item.current ? t('collaboration.versionCurrent') : null,
        ].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      {artifact?.current && artifact.canEdit && <label>{t('collaboration.versionInstruction')} <textarea value={instruction} disabled={busy} maxLength={4000} onChange={(event) => setInstruction(event.target.value)} /></label>}
      <button className={styles.secondaryButton} type="submit" disabled={busy || !canPropose}>{operation === 'edit' ? t('collaboration.versionProposeEdit') : t('collaboration.versionProposeRestore')}</button>
    </form>}
    {busy && <p role="status">{t('collaboration.versionBusy')}</p>}
    {error && <p role="alert">{error}</p>}
    {workspace?.proposals.length ? <ul>{workspace.proposals.map((item) => <li key={item.id}>
      <button className={styles.secondaryButton} type="button" disabled={busy} aria-pressed={selected?.id === item.id} onClick={() => void run(async (signal) => {
        const proposal = await result<Proposal>(requestVersions(projectId, threadId, 'detail', item.id, null, signal))
        if (!signal.aborted) show(proposal)
      })}>{item.target} · {t(`collaboration.versionState.${item.status}`)} · {item.id.slice(0, 8)}</button>
    </li>)}</ul> : workspace && <p>{t('collaboration.versionEmpty')}</p>}
    {workspace?.nextCursor && <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => void run(async (signal) => {
      const next = await result<Workspace>(requestVersions(projectId, threadId, 'list', workspace.nextCursor, null, signal))
      if (!signal.aborted) setWorkspace({ ...next, proposals: [...workspace.proposals, ...next.proposals.filter((item) => !workspace.proposals.some((old) => old.id === item.id))] })
    })}>{t('collaboration.versionMore')}</button>}
    {selected && <section aria-label={t('collaboration.versionDiff')}>
      <p role="status">{t(`collaboration.versionState.${selected.status}`)}{selected.result?.artifactId ? ` · ${t('collaboration.versionOutput', { id: selected.result.artifactId })}` : ''}</p>
      {selected.result?.reason && <p>{selected.result.reason}</p>}
      <p>{t('collaboration.versionReferences', { source: selected.artifactId, base: selected.headId })}</p>
      {selected.diff.length ? <ul>{selected.diff.map((change, i) => <li key={i}>
        <strong>{change.path}</strong> · {change.before == null ? t('collaboration.versionAdded') : change.after == null ? t('collaboration.versionDeleted') : t('collaboration.versionModified')}
        <details><summary>{t('collaboration.versionBeforeAfter')}</summary><pre className={collaborationStyles.outputPreview}>{display(change.before)}</pre>
          <pre className={collaborationStyles.outputPreview}>{display(change.after)}</pre></details>
      </li>)}</ul> : <p>{t('collaboration.versionNoDiff')}</p>}
      {editable && selected.status === 'waiting_approval' && <>
        <label>{t('collaboration.versionReason')} <textarea value={reason} disabled={busy} maxLength={2000} onChange={(event) => setReason(event.target.value)} /></label>
        <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => decide('approved')}>{selected.operation === 'restore' ? t('collaboration.versionApproveRestore') : t('collaboration.versionApproveEdit')}</button>
        <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => decide('rejected')}>{t('collaboration.versionReject')}</button>
      </>}
    </section>}
  </section>
}
