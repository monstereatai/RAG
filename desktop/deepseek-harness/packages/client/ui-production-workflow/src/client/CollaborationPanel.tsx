import { parseOperationsProjectLink, type OperationsProjectReference } from './operations-project-reference.ts'
import { parseCommerceProjectLink, type CommerceProjectReference } from './commerce-project-reference.ts'
import { ProjectEcommerceReports } from './ProjectEcommerceReports.tsx'
import { ProjectAnalytics } from './ProjectAnalytics.tsx'
import { ProjectOperations } from './ProjectOperations.tsx'
import { ProjectWorkflowFollowups } from './ProjectWorkflowFollowups.tsx'
import { ProjectSandbox } from './ProjectSandbox.tsx'
import { ProjectVersionProposals } from './ProjectVersionProposals.tsx'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import { ProjectCodingTaskDetail, ProjectCodingTaskForm } from './ProjectCodingTask.tsx'
import { saveArtifactDownload } from './artifact-download.ts'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']
export interface CollaborationPanelInjected {
  remoteSession: Remote['collaborationSession']
  remoteLogin: Remote['collaborationLogin']
  remoteLogout: Remote['collaborationLogout']
  remoteList: Remote['collaborationList']
  remoteCreate: Remote['collaborationCreate']
  remoteMessage: Remote['collaborationMessage']
  projectSources: Remote['collaborationProjectSources']
  projectSource: Remote['collaborationProjectSource']
  messageProject: Remote['collaborationMessageProject']
  projectChoices: Remote['collaborationProjectChoices']
  remoteMessages: Remote['collaborationMessages']
  remoteSend: Remote['collaborationSend']
  profile: Remote['collaborationProfile']
  members: Remote['collaborationMembers']
  directory: Remote['collaborationDirectory']
  setMember: Remote['collaborationSetMember']
  groupProjects: Remote['collaborationGroupProjects']
  groupDefault: Remote['collaborationGroupDefault']
  setGroupDefault: Remote['collaborationSetGroupDefault']
  readProject: Remote['collaborationReadProject']
  projectGroups: Remote['collaborationProjectGroups']
  linkGroup: Remote['collaborationLinkGroup']
  unlinkGroup: Remote['collaborationUnlinkGroup']
  resources: Remote['collaborationProjectResources']
  latestWorkflowRun: Remote['collaborationLatestWorkflowRun']
  workflowOutputs: Remote['collaborationWorkflowOutputs']
  workflowArtifact: Remote['collaborationWorkflowArtifact']
  versionProposals: Remote['collaborationVersionProposals']
  ecommerce: Remote['collaborationEcommerce']
  analytics: Remote['collaborationAnalytics']
  operations: Remote['collaborationOperations']
  followups: Remote['collaborationWorkflowFollowups']
  sandbox: Remote['collaborationSandbox']
  codingTask: Remote['collaborationCodingTask']
  workflowApproval: Remote['collaborationWorkflowApproval']
  workflowAction: Remote['collaborationWorkflowAction']
  startProjectWorkflow: Remote['collaborationStartWorkflow']
  resourceLocation: Remote['collaborationResourceLocation']
  candidates: Remote['collaborationResourceCandidates']
  setResource: Remote['collaborationSetResource']
}

type Mention = { userId: string; start: number; end: number }
type Employee = { id: string; username: string }
type Member = { id: string; memberId?: string; userId?: string; role: string; memberType?: string }
type Entry = { id: string; name: string; status: string; type: string }
type Message = { id: string; content: string; senderId: string; sequence: string; replyToMessageId: string | null; projectId: string | null }
type Page<T> = { items: T[]; nextCursor: string | null }

async function resultValue<T>(request: Promise<{ ok: boolean; value?: T; error?: unknown }>): Promise<T> {
  const result = await request
  if (!result.ok) {
    const message = (result.error as { message?: string } | undefined)?.message
    throw new Error(message ?? String(result.error))
  }
  return result.value as T
}

export function CollaborationPanel({
  t, remoteSession, remoteLogin, remoteLogout,
  remoteList, remoteCreate, remoteMessage, remoteMessages, remoteSend, ecommerce, analytics, operations, readProject, messageProject, projectChoices, projectSources, projectSource, profile, members, directory, setMember, groupProjects, groupDefault, setGroupDefault, projectGroups, linkGroup, unlinkGroup, resources, latestWorkflowRun, workflowOutputs, workflowArtifact, versionProposals, sandbox, followups, codingTask, workflowApproval, workflowAction, startProjectWorkflow, resourceLocation, candidates, setResource,
}: InjectFace<CollaborationPanelInjected> & PropsLocale<typeof NS>) {
  const [authenticated, setAuthenticated] = useState<boolean>()
  const [userId, setUserId] = useState('')
  const [section, setSection] = useState<'groups' | 'projects'>('groups')
  const [entries, setEntries] = useState<Page<Entry>>()
  const [active, setActive] = useState<Entry>()
  const [projectOrigin, setProjectOrigin] = useState<Entry>()
  const [commerceReference, setCommerceReference] = useState<CommerceProjectReference>()
  const [operationsReference, setOperationsReference] = useState<OperationsProjectReference>()
  const initialLink = useRef(
    parseOperationsProjectLink('/' + globalThis.location.search) ?? parseCommerceProjectLink('/' + globalThis.location.search),
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [revision, setRevision] = useState(0)
  const requestBusy = useRef(false)

  useEffect(() => {
    let alive = true
    void resultValue(remoteSession()).then(({ configured }) => {
      if (alive) setAuthenticated(configured)
    }).catch(() => {
      if (alive) setAuthenticated(false)
    })
    return () => { alive = false }
  }, [remoteSession])

  useEffect(() => {
    if (!authenticated) return
    const controller = new AbortController()
    void resultValue(profile(controller.signal)).then((value) => {
      if (!controller.signal.aborted) setUserId(value.userId)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [authenticated, profile])

  useEffect(() => {
    if (!authenticated) return
    const controller = new AbortController()
    void resultValue(remoteList(section, null, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setEntries(value as Page<Entry>)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [authenticated, section, revision, remoteList])

  useEffect(() => {
    const link = initialLink.current
    if (!authenticated || !link) return
    const controller = new AbortController()
    void resultValue(readProject(link.projectId, controller.signal)).then((project) => {
      if (controller.signal.aborted) return
      initialLink.current = undefined
      setSection('projects')
      setActive(project as Entry)
      if (link.reference.kind === 'run' || link.reference.kind === 'alert' || link.reference.kind === 'task' || link.reference.kind === 'incident') {
        if ((project as Entry).type === 'operations') setOperationsReference(link.reference)
      } else setCommerceReference(link.reference)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        initialLink.current = undefined
        setError(String(failure))
      }
    })
    return () => controller.abort()
  }, [authenticated, readProject])

  function openCommerceLink(projectId: string, reference: CommerceProjectReference) {
    void run(async () => {
      const project = await resultValue(readProject(projectId, new AbortController().signal)) as Entry
      setProjectOrigin(section === 'groups' ? active : undefined)
      switchSection('projects', project)
      setCommerceReference(reference)
    })
  }

  function openOperationsLink(projectId: string, reference: OperationsProjectReference) {
    void run(async () => {
      const project = await resultValue(readProject(projectId, new AbortController().signal)) as Entry
      if (project.type !== 'operations') return
      if (section === 'groups') setProjectOrigin(active)
      switchSection('projects', project)
      setOperationsReference(reference)
    })
  }

  async function run(operation: () => Promise<void>) {
    if (requestBusy.current) return
    requestBusy.current = true
    setError('')
    setBusy(true)
    try { await operation() }
    catch (failure) { setError(String(failure)) }
    finally {
      requestBusy.current = false
      setBusy(false)
    }
  }

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    event.currentTarget.reset()
    void run(async () => {
      await resultValue(remoteLogin(String(fields.get('username') ?? '').trim(), String(fields.get('password') ?? '')))
      setAuthenticated(true)
    })
  }

  function switchSection(next: 'groups' | 'projects', entry?: Entry) {
    if (next === section || busy) return
    setSection(next)
    setActive(entry)
    setCommerceReference(undefined)
    setOperationsReference(undefined)
    setEntries(undefined)
    setCreating(false)
    setError('')
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    void run(async () => {
      const entry = await resultValue(remoteCreate(
        section, String(fields.get('name') ?? '').trim(), String(fields.get('type') ?? ''), new AbortController().signal,
      )) as Entry
      setActive(entry)
      setCreating(false)
      setRevision((value) => value + 1)
    })
  }

  if (authenticated !== true) {
    return <main className={styles.page}>
      <header className={styles.header}><h1>{t('collaboration.title')}</h1></header>
      {authenticated === undefined ? <p role="status">{t('auth.checking')}</p> : <form className={collaborationStyles.signIn} onSubmit={signIn}>
        <h2>{t('collaboration.login')}</h2>
        <label className={styles.formField}>{t('auth.username')}<input name="username" autoComplete="username" required /></label>
        <label className={styles.formField}>{t('auth.password')}<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p role="alert" className={styles.formError}>{error}</p>}
        <button type="submit" disabled={busy} className={styles.primaryButton}>{t(busy ? 'auth.login.busy' : 'auth.login')}</button>
      </form>}
    </main>
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <h1>{t('collaboration.title')}</h1>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => {
        await resultValue(remoteLogout())
        setAuthenticated(false)
        setUserId('')
        setActive(undefined)
        setCommerceReference(undefined)
        setProjectOrigin(undefined)
        setEntries(undefined)
      })}>{t('collaboration.logout')}</button>
    </header>
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    <div className={collaborationStyles.workspace}>
      <aside className={collaborationStyles.sidebar}>
        <div className={collaborationStyles.actions}>
          {(['groups', 'projects'] as const).map((value) => <button
            key={value} type="button" className={styles.secondaryButton} aria-pressed={value === section} disabled={busy}
            onClick={() => {
              if (value === section) return
              setProjectOrigin(undefined)
              switchSection(value)
            }}
          >{t(value === 'groups' ? 'collaboration.groups' : 'collaboration.projects')}</button>)}
        </div>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setCreating((value) => !value)}>
          {t(creating ? 'collaboration.cancel' : 'collaboration.new')}
        </button>
        {creating && <form onSubmit={create}>
          <label className={styles.formField}>{t('collaboration.name')}<input name="name" maxLength={160} required /></label>
          <label className={styles.formField}>{t('collaboration.type')}
            <select name="type" defaultValue={section === 'groups' ? 'temporary' : 'production'}>
              {section === 'groups' ? <>
                <option value="enterprise">{t('collaboration.enterprise')}</option>
                <option value="temporary">{t('collaboration.temporary')}</option>
              </> : <>
                <option value="production">{t('collaboration.production')}</option>
                <option value="ecommerce">{t('collaboration.ecommerce')}</option>
                <option value="analytics">{t('collaboration.analytics')}</option>
                <option value="operations">{t('collaboration.operations')}</option>
              </>}
            </select>
          </label>
          <button type="submit" className={styles.primaryButton} disabled={busy}>{t('collaboration.create')}</button>
        </form>}
        {entries ? entries.items.length ? entries.items.map((entry) => (
          <button key={entry.id} type="button" aria-pressed={active?.id === entry.id} className={styles.projectCard}
            onClick={() => { setActive(entry); setCommerceReference(undefined); setOperationsReference(undefined) }}>{entry.name}{entry.status === 'archived' ? ` · ${t('collaboration.archived')}` : ''}</button>
        )) : <p>{t('collaboration.empty')}</p> : <p role="status">{t('workbuddy.loading')}</p>}
        {entries?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => {
          const page = await resultValue(remoteList(section, entries.nextCursor, new AbortController().signal)) as Page<Entry>
          setEntries({ items: [...entries.items, ...page.items], nextCursor: page.nextCursor })
        })}>{t('collaboration.more')}</button>}
      </aside>
      <section className={collaborationStyles.detail}>
        {active ? <>
          <h2>{active.name}</h2>
          {section === 'projects' && projectOrigin && <button type="button" className={styles.secondaryButton}
            disabled={busy} onClick={() => {
              switchSection('groups', projectOrigin)
              setProjectOrigin(undefined)
            }}>{t('collaboration.backToGroup')}</button>}
          <ResourceDetails key={JSON.stringify([section, active.id, commerceReference])} section={section} entry={active} userId={userId}
            commerceReference={commerceReference} onOpenCommerceLink={openCommerceLink} operationsReference={operationsReference} onOpenOperationsLink={openOperationsLink}
            remoteList={remoteList} remoteMessage={remoteMessage} remoteMessages={remoteMessages} remoteSend={remoteSend} messageProject={messageProject} projectChoices={projectChoices} projectSources={projectSources} projectSource={projectSource} members={members}
            groupProjects={groupProjects} groupDefault={groupDefault} setGroupDefault={setGroupDefault} onOpenProject={(project) => {
              if (busy) return
              setProjectOrigin(active)
              switchSection('projects', project)
            }}
            directory={directory} setMember={setMember} projectGroups={projectGroups} linkGroup={linkGroup}
            unlinkGroup={unlinkGroup} ecommerce={ecommerce} analytics={analytics} operations={operations} resources={resources} latestWorkflowRun={latestWorkflowRun} workflowOutputs={workflowOutputs} workflowArtifact={workflowArtifact} versionProposals={versionProposals} sandbox={sandbox} followups={followups} codingTask={codingTask} workflowApproval={workflowApproval} workflowAction={workflowAction} startProjectWorkflow={startProjectWorkflow} resourceLocation={resourceLocation} candidates={candidates} setResource={setResource} t={t} />
        </> : <p>{t('collaboration.pick')}</p>}
      </section>
    </div>
  </main>
}

function ResourceDetails({
  t, section, entry, userId, remoteList, remoteMessage, remoteMessages, remoteSend, messageProject, projectChoices, projectSources, projectSource, groupProjects, groupDefault, setGroupDefault, onOpenProject, ecommerce, analytics, operations, commerceReference, onOpenCommerceLink, operationsReference, onOpenOperationsLink,
  members, directory, setMember, projectGroups, linkGroup, unlinkGroup, resources, latestWorkflowRun, workflowOutputs, workflowArtifact, versionProposals, sandbox, followups, codingTask, workflowApproval, workflowAction, startProjectWorkflow, resourceLocation, candidates, setResource,
}: Pick<CollaborationPanelInjected,
  'remoteList' | 'remoteMessage' | 'remoteMessages' | 'remoteSend' | 'messageProject' | 'projectChoices' | 'projectSources' | 'projectSource' | 'groupProjects' | 'groupDefault' | 'setGroupDefault' | 'members' | 'directory' | 'setMember' | 'projectGroups' | 'linkGroup' |
  'unlinkGroup' | 'ecommerce' | 'analytics' | 'operations' | 'resources' | 'latestWorkflowRun' | 'workflowOutputs' | 'workflowArtifact' | 'versionProposals' | 'sandbox' | 'followups' | 'codingTask' | 'workflowApproval' | 'workflowAction' | 'startProjectWorkflow' | 'resourceLocation' | 'candidates' | 'setResource'> & {
  t: PropsLocale<typeof NS>['t']
  section: 'groups' | 'projects'
  entry: Entry
  userId: string
  onOpenProject: (project: Entry) => void
  commerceReference: CommerceProjectReference | undefined
  operationsReference: OperationsProjectReference | undefined
  onOpenCommerceLink: (projectId: string, reference: CommerceProjectReference) => void
  onOpenOperationsLink: (projectId: string, reference: OperationsProjectReference) => void
}) {
  const [roster, setRoster] = useState<Member[]>([])
  const [projects, setProjects] = useState<Entry[]>([])
  const [defaultProject, setDefaultProject] = useState<Entry | null>()
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<Employee[]>([])
  const [links, setLinks] = useState<Page<{ id: string; resourceId: string }>>()
  const [groupChoices, setGroupChoices] = useState<Entry[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const lock = useRef(false)
  const keyOf = (row: Member) => row.userId ?? row.memberId ?? ''
  const ownRole = roster.find((row) => row.memberType !== 'agent' && keyOf(row) === userId)?.role
  const canManage = entry.status === 'active' && ownRole === 'owner'

  useEffect(() => {
    if (section !== 'groups') return
    const controller = new AbortController()
    void resultValue(groupDefault(entry.id, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setDefaultProject((value as { project: Entry | null }).project)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [entry.id, groupDefault, section])

  useEffect(() => {
    const controller = new AbortController()
    void resultValue(members(section, entry.id, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setRoster(value as Member[])
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [section, entry.id, revision, members])

  useEffect(() => {
    if (section !== 'projects') return
    const controller = new AbortController()
    async function loadGroupChoices() {
      let page = await resultValue(remoteList('groups', null, controller.signal)) as Page<Entry>
      const choices = [...page.items]
      if (entry.type === 'operations') {
        const cursors = new Set<string>()
        while (page.nextCursor && !cursors.has(page.nextCursor)) {
          cursors.add(page.nextCursor)
          page = await resultValue(remoteList('groups', page.nextCursor, controller.signal)) as Page<Entry>
          choices.push(...page.items)
        }
      }
      return choices
    }
    void Promise.all([
      resultValue(projectGroups(entry.id, null, controller.signal)),
      loadGroupChoices(),
    ]).then(([linked, choices]) => {
      if (!controller.signal.aborted) {
        setLinks(linked as Page<{ id: string; resourceId: string }>)
        setGroupChoices(choices)
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [section, entry.id, entry.type, revision, projectGroups, remoteList])

  useEffect(() => {
    if (!canManage) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void resultValue(directory(search.trim(), controller.signal)).then((value) => {
        if (!controller.signal.aborted) setResults((value as Page<Employee>).items)
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(String(failure))
      })
    }, 240)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [canManage, directory, search])

  async function run(operation: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try { await operation() }
    catch (failure) { setError(String(failure)) }
    finally { lock.current = false; setBusy(false) }
  }

  const linked = links?.items ?? []
  const linkedGroups = linked.map(({ resourceId }) => ({
    id: resourceId, name: groupChoices.find(({ id }) => id === resourceId)?.name ?? resourceId,
  }))
  const available = groupChoices.filter((group) => group.status === 'active' && !linked.some((item) => item.resourceId === group.id))
  const canLink = entry.status === 'active' && (ownRole === 'owner' || ownRole === 'admin')
  return <>
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    {section === 'groups' ? <>
      <GroupProjects groupId={entry.id} t={t} load={groupProjects} onOpen={onOpenProject} onLoaded={setProjects}
        defaultProject={defaultProject}
        canManage={entry.status === 'active' && (ownRole === 'owner' || ownRole === 'admin') && defaultProject !== undefined && !busy}
        onSetDefault={(projectId) => void run(async () => {
          const result = await resultValue(setGroupDefault(entry.id, projectId, new AbortController().signal)) as { project: Entry | null }
          setDefaultProject(result.project)
        })} />
      <GroupMessages entry={entry} roster={roster} projects={projects} defaultProject={defaultProject} remoteMessage={remoteMessage}
        remoteMessages={remoteMessages} remoteSend={remoteSend} messageProject={messageProject} projectChoices={projectChoices}
        onOpenProject={canLink ? onOpenProject : undefined} onOpenCommerceLink={onOpenCommerceLink} onOpenOperationsLink={onOpenOperationsLink} t={t} />
    </> :
      <>
      <section>
        <h3>{t('collaboration.linkedGroups')}</h3>
        <ul>{linked.map((item) => <li key={item.id}>
          {groupChoices.find((group) => group.id === item.resourceId)?.name ?? item.resourceId}
          {canLink && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => {
            await resultValue(unlinkGroup(entry.id, item.resourceId, new AbortController().signal))
            setRevision((value) => value + 1)
          })}>{t('collaboration.unlink')}</button>}
        </li>)}</ul>
        {links?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => {
          const page = await resultValue(projectGroups(entry.id, links.nextCursor, new AbortController().signal)) as Page<{ id: string; resourceId: string }>
          setLinks({ items: [...linked, ...page.items], nextCursor: page.nextCursor })
        })}>{t('collaboration.more')}</button>}
        {canLink && available.length > 0 && <form onSubmit={(event) => {
          event.preventDefault()
          const id = String(new FormData(event.currentTarget).get('groupId') ?? '')
          if (!id) return
          void run(async () => {
            await resultValue(linkGroup(entry.id, id, new AbortController().signal))
            setRevision((value) => value + 1)
          })
        }}>
          <label className={styles.formField}>{t('collaboration.groups')}
            <select name="groupId" required defaultValue="">
              <option value="">{t('collaboration.pick')}</option>
              {available.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>
          <button type="submit" className={styles.secondaryButton} disabled={busy}>{t('collaboration.link')}</button>
        </form>}
      </section>
      {entry.type === 'ecommerce' && <ProjectEcommerceReports projectId={entry.id} request={ecommerce} t={t} {...(commerceReference ? { commerceReference } : {})}
        linkedGroups={linkedGroups} />}
      {entry.type === 'analytics' && <ProjectAnalytics projectId={entry.id} active={entry.status === 'active'} request={analytics} groups={linkedGroups} t={t} />}
      {entry.type === 'operations' && <ProjectOperations key={JSON.stringify([entry.id, operationsReference])} projectId={entry.id}
        active={entry.status === 'active'} request={operations} t={t} reference={operationsReference}
        groups={groupChoices.filter(({ id, status }) => status === 'active' && linked.some(({ resourceId }) => resourceId === id))} />}
      <ProjectSourceMessages projectId={entry.id} list={projectSources} load={projectSource} t={t} />
      <ProjectResources projectId={entry.id} onOpenDiagnostic={entry.type === 'operations' ? (kind, id) => {
        onOpenOperationsLink(entry.id, kind === 'task' ? { kind, taskId: id } : { kind, runId: id })
      } : undefined} productionName={entry.type === 'production' ? entry.name : undefined} editable={canLink} t={t} resources={resources} latestWorkflowRun={latestWorkflowRun} workflowOutputs={workflowOutputs} workflowArtifact={workflowArtifact} versionProposals={versionProposals} sandbox={sandbox} followups={followups} codingTask={codingTask} workflowApproval={workflowApproval} workflowAction={workflowAction} startProjectWorkflow={startProjectWorkflow} resourceLocation={resourceLocation} candidates={candidates} setResource={setResource} />
      </>}
    <details className={collaborationStyles.roster}>
      <summary>{t('collaboration.members')} ({roster.length})</summary>
      <ul>{roster.map((item) => <li key={item.id}>{keyOf(item)} · {item.role}
        {canManage && item.role !== 'owner' && item.memberType !== 'agent' && <button
          type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => {
            await resultValue(setMember(section, entry.id, keyOf(item), null, new AbortController().signal))
            setRevision((value) => value + 1)
          })}
        >{t('collaboration.remove')}</button>}
      </li>)}</ul>
      {canManage && <form onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget
        const fields = new FormData(form)
        const id = String(fields.get('userId') ?? '')
        if (!id) return
        const role = fields.get('role') === 'admin' ? 'admin' : 'member'
        void run(async () => {
          await resultValue(setMember(section, entry.id, id, role, new AbortController().signal))
          form.reset()
          setRevision((value) => value + 1)
        })
      }}>
        <label className={styles.formField}>{t('collaboration.searchEmployee')}<input value={search} maxLength={160} onChange={(event) => setSearch(event.currentTarget.value)} /></label>
        <label className={styles.formField}>{t('collaboration.employee')}<select name="userId" required defaultValue="">
          <option value="">{t('collaboration.empty')}</option>
          {results.filter(({ id }) => id !== userId).map(({ id, username }) => <option key={id} value={id}>{username} · {id}</option>)}
        </select></label>
        <label className={styles.formField}>{t('collaboration.role')}<select name="role">
          <option value="member">{t('collaboration.member')}</option>
          <option value="admin">{t('collaboration.admin')}</option>
        </select></label>
        <button type="submit" className={styles.secondaryButton} disabled={busy}>{t('collaboration.saveMember')}</button>
      </form>}
    </details>
  </>
}

function GroupMessages({ entry, roster, projects, defaultProject, remoteMessage, remoteMessages, remoteSend, messageProject, projectChoices, onOpenProject, onOpenCommerceLink, onOpenOperationsLink, t }: {
  entry: Entry
  roster: Member[]
  projects: Entry[]
  defaultProject: Entry | null | undefined
  remoteMessage: Remote['collaborationMessage']
  remoteMessages: Remote['collaborationMessages']
  remoteSend: Remote['collaborationSend']
  messageProject: Remote['collaborationMessageProject']
  projectChoices: Remote['collaborationProjectChoices']
  onOpenProject: ((project: Entry) => void) | undefined
  onOpenCommerceLink: (projectId: string, reference: CommerceProjectReference) => void
  onOpenOperationsLink: (projectId: string, reference: OperationsProjectReference) => void
  t: PropsLocale<typeof NS>['t']
}) {
  const [projectSource, setProjectSource] = useState<Message>()
  const [rows, setRows] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [mentions, setMentions] = useState<Mention[]>([])
  const [reply, setReply] = useState<Message>()
  const [chosenProject, setProjectId] = useState<string>()
  const projectId = chosenProject ?? defaultProject?.id ?? ''
  const [openQuote, setOpenQuote] = useState<string>()
  const composer = useRef<HTMLTextAreaElement>(null)
  const [chosen, setChosen] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const cursor = useRef('0')
  const inFlight = useRef<Promise<void>>()
  const waiting = useRef<{ body: string; key: string }>()
  const refresh = useRef<() => Promise<void>>(() => Promise.resolve())
  const sending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    const read = () => {
      if (inFlight.current) return inFlight.current
      const request = resultValue(remoteMessages(entry.id, cursor.current, controller.signal))
        .then((value) => {
          if (controller.signal.aborted) return
          const page = value as Page<Message>
          setRows((current) => [...current, ...page.items])
          cursor.current = page.items.at(-1)?.sequence ?? cursor.current
        })
        .finally(() => { if (inFlight.current === request) inFlight.current = undefined })
      inFlight.current = request
      return request
    }
    refresh.current = read
    const catchUp = () => {
      if (document.visibilityState !== 'visible') return
      void read().catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(String(failure))
      })
    }
    catchUp()
    const timer = window.setInterval(catchUp, 5_000)
    document.addEventListener('visibilitychange', catchUp)
    return () => {
      controller.abort()
      inFlight.current = undefined
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', catchUp)
    }
  }, [entry.id, remoteMessages])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.trim() || sending.current || awaitingDefault || unavailableProject) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const body = JSON.stringify({ content: draft, mentions, replyToMessageId: reply?.id, projectId })
      const key = waiting.current?.body === body ? waiting.current.key : crypto.randomUUID()
      waiting.current = { body, key }
      await resultValue(remoteSend(entry.id, draft, key, mentions, reply?.id ?? null, projectId || null, new AbortController().signal))
      waiting.current = undefined
      setDraft('')
      setMentions([])
      setReply(undefined)
      await refresh.current()
    } catch (failure) { setError(String(failure)) }
    finally {
      sending.current = false
      setBusy(false)
    }
  }

  const activeProjects = projects.filter((project) => project.status === 'active')
  if (defaultProject && !activeProjects.some((project) => project.id === defaultProject.id)) activeProjects.push(defaultProject)
  const awaitingDefault = defaultProject === undefined && chosenProject === undefined
  const unavailableProject = Boolean(projectId && !activeProjects.some((project) => project.id === projectId))
  const employees = roster.filter((item) => item.memberType === 'human').flatMap(({ memberId }) => memberId ? [memberId] : [])
  function mention() {
    if (!employees.includes(chosen)) return
    const separator = draft.length && !/\s$/.test(draft) ? ' ' : ''
    const token = '@' + chosen
    const start = draft.length + separator.length
    if (start + token.length + 1 > 8_000 || mentions.length === 20) return
    setDraft(draft + separator + token + ' ')
    setMentions([...mentions, { userId: chosen, start, end: start + token.length }])
    setChosen('')
  }

  return <>
    {error && <p className={styles.errorBanner} role="alert">{error}</p>}
    <ol className={collaborationStyles.messages} aria-label={t('collaboration.messages')}>
      {rows.map((message) => {
        const lines = message.content.trimEnd().split('\n')
        const parsed = parseCommerceProjectLink(lines.at(-1) ?? '')
        const link = parsed?.projectId === message.projectId ? parsed : undefined
        const operations = parseOperationsProjectLink(lines.at(-1) ?? '')
        const operationLink = operations?.projectId === message.projectId && (
          operations.reference.kind === 'incident' || (operations.reference.kind === 'alert' && operations.reference.groupId === entry.id)
        ) ? operations : undefined
        return <li key={message.id}>
          <strong>{message.senderId}</strong>
          {message.replyToMessageId && <>
            <button type="button" className={styles.secondaryButton} aria-expanded={openQuote === message.id} onClick={() =>
              setOpenQuote((current) => current === message.id ? undefined : message.id)
            }>{t('collaboration.openQuote')}</button>
            {openQuote === message.id && <QuotedMessage groupId={entry.id} messageId={message.replyToMessageId} load={remoteMessage} t={t} />}
          </>}
          {message.projectId && <small>{projects.find(({ id }) => id === message.projectId)?.name ?? t('collaboration.messageProject')}</small>}
          <p>{link || operationLink ? lines.slice(0, -1).join('\n') : message.content}</p>
          {link && <button type="button" className={styles.secondaryButton} disabled={busy}
            onClick={() => onOpenCommerceLink(link.projectId, link.reference)}>
            {t(link.reference.kind === 'metrics' ? 'collaboration.commerce.openHistoricalReport' : 'collaboration.sale.openReceipt')}
          </button>}
          {operationLink && <button type="button" className={styles.secondaryButton} disabled={busy}
            onClick={() => { onOpenOperationsLink(operationLink.projectId, operationLink.reference) }}>
            {t(operationLink.reference.kind === 'incident' ? 'collaboration.incident.open' : 'collaboration.ops.openSharedAlert')}
          </button>}
          {entry.status === 'active' && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => {
            setReply(message)
            if (message.projectId) setProjectId(message.projectId)
            composer.current?.focus()
          }}>{t('collaboration.reply')}</button>}
          {onOpenProject && <button type="button" className={styles.secondaryButton}
            aria-expanded={projectSource?.id === message.id}
            onClick={() => setProjectSource((current) => current?.id === message.id ? undefined : message)}
          >{t('collaboration.bindMessageProject')}</button>}
        </li>
      })}
      {!rows.length && <li>{t('collaboration.noMessages')}</li>}
    </ol>
    {projectSource && onOpenProject && <MessageProjectForm key={projectSource.id} entry={entry}
      source={projectSource} choices={projectChoices} confirm={messageProject}
      onCancel={() => setProjectSource(undefined)} onOpen={onOpenProject} t={t} />}
    {entry.status === 'active' && <form onSubmit={(event) => void send(event)}>
      {(awaitingDefault || projectId || activeProjects.length > 0) && <label className={styles.formField}>
        {t('collaboration.projectAudience')}
        <select name="projectId" value={awaitingDefault ? "__loading" : projectId} disabled={busy} onChange={(event) => setProjectId(event.currentTarget.value)}>
          {awaitingDefault && <option value="__loading" disabled>{t('workbuddy.loading')}</option>}
          <option value="">{t('collaboration.generalMessage')}</option>
          {unavailableProject && <option value={projectId} disabled>{t('collaboration.projectUnavailable')}</option>}
          {activeProjects.map((project) =>
            <option key={project.id} value={project.id}>{project.name} · {project.id}</option>)}
        </select>
      </label>}
      {reply && <div className={collaborationStyles.quote}>
        <span>{t('collaboration.reply')} {reply.senderId} · {reply.content.slice(0, 120)}</span>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setReply(undefined)}>{t('collaboration.cancelReply')}</button>
      </div>}
      {employees.length > 0 && <div className={collaborationStyles.actions}>
        <select aria-label={t('collaboration.mention')} value={chosen} disabled={busy} onChange={(event) => setChosen(event.currentTarget.value)}>
          <option value="">{t('collaboration.mention')}</option>
          {employees.map((employee) => <option key={employee} value={employee}>{employee}</option>)}
        </select>
        <button type="button" className={styles.secondaryButton} disabled={!chosen || busy || mentions.length === 20} onClick={mention}>{t('collaboration.mention')}</button>
      </div>}
      <label className={styles.formField}>
        {t('collaboration.messages')}
        <textarea ref={composer} value={draft} maxLength={8_000} onChange={(event) => {
          const content = event.currentTarget.value
          setMentions(mentions.filter(({ userId, start, end }) => content.slice(start, end) === '@' + userId))
          setDraft(content)
        }} disabled={busy} />
      </label>
      <button type="submit" className={styles.primaryButton} disabled={!draft.trim() || busy || awaitingDefault || unavailableProject}>{t('collaboration.send')}</button>
    </form>}
  </>
}

function QuotedMessage({ groupId, messageId, load, t }: {
  groupId: string
  messageId: string
  load: Remote['collaborationMessage']
  t: PropsLocale<typeof NS>['t']
}) {
  const [message, setMessage] = useState<Message>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void resultValue(load(groupId, messageId, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setMessage(value as Message)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [groupId, messageId, load])
  if (error) return <p role="alert" className={styles.errorBanner}>{error}</p>
  if (!message) return <p role="status">{t('workbuddy.loading')}</p>
  return <blockquote className={collaborationStyles.quote}><strong>{message.senderId}</strong><p>{message.content}</p></blockquote>
}

const resourceKinds = ['thread', 'task', 'run', 'workflow', 'artifact', 'approval', 'verification', 'data_source'] as const
type ResourceKind = typeof resourceKinds[number]
type LinkedResource = { id: string; resourceType: ResourceKind; resourceId: string }
type Candidate = { id: string; label: string }

function ProjectResources({
  projectId, productionName, onOpenDiagnostic, editable, t, resources, latestWorkflowRun, workflowOutputs, workflowArtifact, versionProposals, sandbox, followups, codingTask, workflowApproval, workflowAction, startProjectWorkflow, resourceLocation, candidates, setResource,
}: Pick<CollaborationPanelInjected, 'resources' | 'latestWorkflowRun' | 'workflowOutputs' | 'workflowArtifact' | 'versionProposals' | 'sandbox' | 'followups' | 'codingTask' | 'workflowApproval' | 'workflowAction' | 'startProjectWorkflow' | 'resourceLocation' | 'candidates' | 'setResource'> & {
  projectId: string
  productionName: string | undefined
  onOpenDiagnostic: ((kind: 'run' | 'task', id: string) => void) | undefined
  editable: boolean
  t: PropsLocale<typeof NS>['t']
}) {
  const [selectedWorkflow, setSelectedWorkflow] = useState<string>()
  const [selectedResource, setSelectedResource] = useState<string>()
  const [kind, setKind] = useState<ResourceKind>('thread')
  const [query, setQuery] = useState('')
  const [available, setAvailable] = useState<Page<Candidate>>()
  const [linked, setLinked] = useState<Page<LinkedResource>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const active = useRef(false)
  const [brief, setBrief] = useState('')
  const [accepted, setAccepted] = useState<string>()
  const [showAcceptedRun, setShowAcceptedRun] = useState(false)
  const workflowRequest = useRef<{ key: string; id: string }>()

  function launchWorkflow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = brief.trim()
    if (!productionName || input.length < 10) return
    const name = Array.from(productionName).slice(0, 128).join('')
    const key = JSON.stringify([projectId, name, input])
    void perform(async () => {
      if (workflowRequest.current?.key !== key) workflowRequest.current = { key, id: crypto.randomUUID() }
      const result = await resultValue(startProjectWorkflow(
        projectId, name, input, workflowRequest.current.id, new AbortController().signal,
      )) as { threadId: string }
      workflowRequest.current = undefined
      setBrief('')
      setAccepted(result.threadId)
      setShowAcceptedRun(true)
      setRevision((value) => value + 1)
    })
  }

  useEffect(() => {
    const controller = new AbortController()
    void resultValue(resources(projectId, null, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setLinked(value as Page<LinkedResource>)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [projectId, resources, revision])

  useEffect(() => {
    if (!editable) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void resultValue(candidates(projectId, kind, query.trim(), null, controller.signal)).then((value) => {
        if (!controller.signal.aborted) setAvailable(value as Page<Candidate>)
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(String(failure))
      })
    }, 240)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [projectId, editable, candidates, kind, query])

  async function perform(work: () => Promise<void>) {
    if (active.current) return
    active.current = true
    setBusy(true)
    setError('')
    try { await work() }
    catch (failure) { setError(String(failure)) }
    finally { active.current = false; setBusy(false) }
  }

  return <section className={collaborationStyles.roster}>
    <h3>{t('collaboration.resources')}</h3>
    {editable && productionName && <form aria-label={t('collaboration.startProjectWorkflow')} onSubmit={launchWorkflow}>
      <label className={styles.formField}>{t('collaboration.workflowBrief')}
        <textarea rows={3} minLength={10} maxLength={50_000} required disabled={busy}
          value={brief} onChange={(event) => setBrief(event.currentTarget.value)} />
      </label>
      <button type="submit" className={styles.primaryButton} disabled={busy || brief.trim().length < 10}>
        {t('collaboration.startProjectWorkflow')}
      </button>
    </form>}
    {accepted && <div>
      <p role="status">{t('collaboration.workflowAccepted')}</p>
      <button type="button" className={styles.secondaryButton} aria-expanded={showAcceptedRun}
        onClick={() => setShowAcceptedRun((value) => !value)}>
        {t(showAcceptedRun ? 'collaboration.collapseRun' : 'collaboration.viewAcceptedRun')}
      </button>
      {showAcceptedRun && <LatestWorkflowRun key={accepted} projectId={projectId} threadId={accepted} load={latestWorkflowRun} outputs={workflowOutputs} artifact={workflowArtifact} versionProposals={versionProposals} sandbox={sandbox} followups={followups} codingTask={codingTask} approvalInfo={workflowApproval} mutate={workflowAction} editable={editable} t={t} />}
    </div>}
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    {!linked ? <p>{t('workbuddy.loading')}</p> : linked.items.length === 0 ? <p>{t('collaboration.empty')}</p> :
      <ul>{linked.items.map((item) => <li key={item.id}>
        {t(`collaboration.resource.${item.resourceType}`)} · {item.resourceId}
        {onOpenDiagnostic && (item.resourceType === 'run' || item.resourceType === 'task') && <button type="button" className={styles.secondaryButton}
          onClick={() => { onOpenDiagnostic(item.resourceType === 'task' ? 'task' : 'run', item.resourceId) }}>{t('collaboration.ops.open')}</button>}
        {item.resourceType === 'workflow' && <>
          <button type="button" className={styles.secondaryButton} aria-expanded={selectedWorkflow === item.id} onClick={() =>
            setSelectedWorkflow((current) => current === item.id ? undefined : item.id)
          }>{t('collaboration.latestRun')}</button>
          {selectedWorkflow === item.id && <LatestWorkflowRun
            projectId={projectId} threadId={item.resourceId} load={latestWorkflowRun} outputs={workflowOutputs} artifact={workflowArtifact} versionProposals={versionProposals} sandbox={sandbox} followups={followups} codingTask={codingTask} approvalInfo={workflowApproval} mutate={workflowAction} editable={editable} t={t} />}
        </>}
        {(['approval', 'verification', 'data_source'] as const).some((type) => type === item.resourceType) && <>
          <button type="button" className={styles.secondaryButton} aria-expanded={selectedResource === item.id} onClick={() =>
            setSelectedResource((current) => current === item.id ? undefined : item.id)
          }>{t('collaboration.resourceLocation')}</button>
          {selectedResource === item.id && <ProjectResourceLocation projectId={projectId} item={item} load={resourceLocation} t={t} />}
        </>}
        {editable && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void perform(async () => {
          await resultValue(setResource(projectId, item.resourceType, item.resourceId, true, new AbortController().signal))
          setRevision((value) => value + 1)
        })}>{t('collaboration.unlink')}</button>}
      </li>)}</ul>}
    {linked?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void perform(async () => {
      const page = await resultValue(resources(projectId, linked.nextCursor, new AbortController().signal)) as Page<LinkedResource>
      setLinked({ items: [...linked.items, ...page.items], nextCursor: page.nextCursor })
    })}>{t('collaboration.more')}</button>}
    {editable && <form onSubmit={(event) => {
      event.preventDefault()
      const form = event.currentTarget
      const id = new FormData(form).get('resourceId')
      if (typeof id !== 'string' || !id) return
      void perform(async () => {
        await resultValue(setResource(projectId, kind, id, false, new AbortController().signal))
        form.reset()
        setRevision((value) => value + 1)
      })
    }}>
      <label className={styles.formField}>{t('collaboration.resourceType')}
        <select value={kind} disabled={busy} onChange={(event) => {
          setAvailable(undefined)
          setKind(event.currentTarget.value as ResourceKind)
        }}>{resourceKinds.map((item) => <option key={item} value={item}>{t(`collaboration.resource.${item}`)}</option>)}</select>
      </label>
      <label className={styles.formField}>{t('collaboration.findResource')}<input value={query} maxLength={160} disabled={busy} onChange={(event) => {
        setAvailable(undefined)
        setQuery(event.currentTarget.value)
      }} /></label>
      <label className={styles.formField}>{t('collaboration.chooseResource')}
        <select name="resourceId" required defaultValue="" disabled={busy || !available?.items.length}>
          <option value="">{t('collaboration.pick')}</option>
          {available?.items.map(({ id, label }) => <option key={id} value={id}>{label || id} · {id}</option>)}
        </select>
      </label>
      {available?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void perform(async () => {
        const page = await resultValue(candidates(projectId, kind, query.trim(), available.nextCursor, new AbortController().signal)) as Page<Candidate>
        setAvailable({ items: [...available.items, ...page.items], nextCursor: page.nextCursor })
      })}>{t('collaboration.moreCandidates')}</button>}
      <button type="submit" className={styles.secondaryButton} disabled={busy || !available?.items.length}>{t('collaboration.link')}</button>
    </form>}
  </section>
}

type WorkflowRun = { runId: string; status: 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled' | 'revision_required' }
type WorkflowApproval = { runId: string; status: string; approvalCheckpoint: string | null; pendingApprovalRoles: string[] }

function LatestWorkflowRun({ projectId, threadId, load, outputs, artifact, versionProposals, sandbox, followups, codingTask, approvalInfo, mutate, editable, t }: {
  projectId: string
  threadId: string
  load: CollaborationPanelInjected['latestWorkflowRun']
  outputs: CollaborationPanelInjected['workflowOutputs']
  artifact: CollaborationPanelInjected['workflowArtifact']
  versionProposals: CollaborationPanelInjected['versionProposals']
  followups: CollaborationPanelInjected['followups']
  sandbox: CollaborationPanelInjected['sandbox']
  codingTask: CollaborationPanelInjected['codingTask']
  approvalInfo: CollaborationPanelInjected['workflowApproval']
  mutate: CollaborationPanelInjected['workflowAction']
  editable: boolean
  t: PropsLocale<typeof NS>['t']
}) {
  const [run, setRun] = useState<WorkflowRun>()
  const [error, setError] = useState('')
  const [approval, setApproval] = useState<WorkflowApproval>()
  const [feedback, setFeedback] = useState('')
  const [cancel, setCancel] = useState<string>()
  const [submitted, setSubmitted] = useState<WorkflowRun & { approvalCheckpoint?: string }>()
  const [revision, setRevision] = useState(0)
  const [showFollowups, setShowFollowups] = useState(false)
  const [showSandbox, setShowSandbox] = useState(false)
  const [showVersions, setShowVersions] = useState(false)
  const [showOutputs, setShowOutputs] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    const deadline = Date.now() + 30_000
    let timer: number | undefined
    const read = async () => {
      try {
        let current = await resultValue(load(projectId, threadId, controller.signal)) as WorkflowRun
        if (controller.signal.aborted) return
        let stage: WorkflowApproval | undefined
        if (editable && current.status === 'waiting_approval') {
          stage = await resultValue(approvalInfo(threadId, controller.signal)).catch(() => undefined) as WorkflowApproval | undefined
          if (controller.signal.aborted) return
          if (stage?.runId === current.runId && stage.status === 'revision_required')
            current = { ...current, status: 'revision_required' }
        }
        setRun(current)
        if (submitted && (current.runId !== submitted.runId || current.status !== submitted.status ||
          (submitted.approvalCheckpoint && stage?.runId === current.runId &&
            stage.approvalCheckpoint !== submitted.approvalCheckpoint))) {
          setSubmitted(undefined)
        } else if (Date.now() < deadline && (submitted || current.status === 'running')) {
          timer = window.setTimeout(() => void read(), 2_000)
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(String(failure))
      }
    }
    void read()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [projectId, threadId, load, approvalInfo, editable, revision, submitted])

  async function transfer(operation: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (failure) {
      setApproval(undefined)
      setCancel(undefined)
      setError(String(failure))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  function act(action: 'approved' | 'rejected' | 'cancel', checkpoint: string) {
    if (!run) return
    void transfer(async () => {
      await resultValue(mutate(threadId, action, checkpoint, feedback.trim(), new AbortController().signal))
      setApproval(undefined)
      setCancel(undefined)
      setSubmitted(action === 'cancel' ? run : { ...run, approvalCheckpoint: checkpoint })
    })
  }

  const checkpoint = approval?.approvalCheckpoint
  const actionable = editable && !submitted && !error &&
    (run?.status === 'running' || run?.status === 'waiting_approval' || run?.status === 'revision_required')
  return <div className={collaborationStyles.roster}>
    <span role="status">{run ? `${t(`collaboration.runStatus.${run.status}`)} · ${run.runId}` : t('workbuddy.loading')}</span>
    {error && <p role="alert">{error}</p>}
    {submitted && <p role="status">{t('collaboration.actionSubmitted')}</p>}
    <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => {
      setError(''); setApproval(undefined); setCancel(undefined); setRevision((value) => value + 1)
    }}>{t('collaboration.refreshRun')}</button>
    {run && !error && <button type="button" className={styles.secondaryButton} aria-expanded={showOutputs}
      onClick={() => setShowOutputs((value) => !value)}>{t('collaboration.workflowOutputs')}</button>}
    {run && !error && <button type="button" className={styles.secondaryButton} aria-expanded={showVersions}
      onClick={() => setShowVersions(!showVersions)}>{t('collaboration.versionPanel')}</button>}
    {run && !error && <button type="button" className={styles.secondaryButton} aria-expanded={showFollowups}
      onClick={() => setShowFollowups(!showFollowups)}>{t('collaboration.followups.panel')}</button>}
    {showFollowups && run && !error && <ProjectWorkflowFollowups key={`${projectId}:${threadId}:${run.runId}`} projectId={projectId}
      threadId={threadId} requestFollowups={followups} editable={editable} t={t} />}
    {run && !error && <button type="button" className={styles.secondaryButton} aria-expanded={showSandbox}
      onClick={() => setShowSandbox(!showSandbox)}>{t('collaboration.sandbox.panel')}</button>}
    {showSandbox && run && !error && <ProjectSandbox key={`${projectId}:${threadId}`} projectId={projectId} threadId={threadId}
      requestSandbox={sandbox} editable={editable} t={t} />}
    {showVersions && run && !error && <ProjectVersionProposals key={`${projectId}:${threadId}`} projectId={projectId} threadId={threadId}
      requestVersions={versionProposals} editable={editable} t={t} />}
    {showOutputs && run && !error && <WorkflowOutputs projectId={projectId} threadId={threadId} list={outputs} load={artifact} requestTask={codingTask} editable={editable} t={t} />}
    {actionable && !approval && !cancel && <>
      {run.status === 'waiting_approval' && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void transfer(async () => {
        const details = await resultValue(approvalInfo(threadId, new AbortController().signal)) as WorkflowApproval
        if (details.runId !== run.runId || !details.approvalCheckpoint)
          throw new Error(t('collaboration.approvalUpdated'))
        setFeedback('')
        setApproval(details)
      })}>{t('collaboration.inspectApproval')}</button>}
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setCancel(run.runId)}>{t('collaboration.cancelWorkflow')}</button>
    </>}
    {actionable && checkpoint && approval && run.runId === approval.runId && run.status === 'waiting_approval' && <div>
      <p>{t('collaboration.pendingRoles')} · {approval.pendingApprovalRoles.join('、')}</p>
      <label className={styles.formField}>{t('collaboration.approvalFeedbackHint')}
        <textarea aria-label={t('collaboration.approvalFeedback')} rows={2} maxLength={4_000} value={feedback}
          disabled={busy} onChange={(event) => setFeedback(event.currentTarget.value)} />
      </label>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => act('approved', checkpoint)}>{t('collaboration.approveWorkflow')}</button>
      <button type="button" className={styles.secondaryButton} disabled={busy || !feedback.trim()} onClick={() => act('rejected', checkpoint)}>{t('collaboration.rejectWorkflow')}</button>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setApproval(undefined)}>{t('collaboration.closeRunAction')}</button>
    </div>}
    {actionable && cancel === run.runId && <div>
      <p>{t('collaboration.cancelWorkflowQuestion')}</p>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => act('cancel', cancel)}>{t('collaboration.confirmWorkflowCancel')}</button>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setCancel(undefined)}>{t('collaboration.closeRunAction')}</button>
    </div>}
  </div>
}

function GroupProjects({ groupId, onOpen, load, onLoaded, defaultProject, canManage, onSetDefault, t }: {
  groupId: string
  onOpen: (project: Entry) => void
  onLoaded: (projects: Entry[]) => void
  defaultProject: Entry | null | undefined
  canManage: boolean
  onSetDefault: (projectId: string | null) => void
  load: CollaborationPanelInjected['groupProjects']
  t: PropsLocale<typeof NS>['t']
}) {
  const [page, setPage] = useState<Page<Entry>>()
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (page) onLoaded(page.items)
  }, [page, onLoaded])

  useEffect(() => {
    const controller = new AbortController()
    void resultValue(load(groupId, cursor, controller.signal)).then((result) => {
      if (controller.signal.aborted) return
      const next = result as Page<Entry>
      setPage((previous) => cursor && previous
        ? { items: [...previous.items, ...next.items], nextCursor: next.nextCursor }
        : next)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [groupId, cursor, load])

  return <section className={collaborationStyles.roster}>
    <h3>{t('collaboration.linkedProjects')}</h3>
    {defaultProject && <p>{t('collaboration.defaultProject')} · {defaultProject.name}</p>}
    {canManage && <button type="button" className={styles.secondaryButton}
      onClick={() => onSetDefault(null)}>{t('collaboration.clearProjectDefault')}</button>}
    {page?.items.length ? <ul>{page.items.map((item) => <li key={item.id}>
      <button type="button" className={styles.secondaryButton} onClick={() => onOpen(item)}>
        {item.name}{item.status === 'archived' ? ` · ${t('collaboration.archived')}` : ''}
      </button>
      {canManage && item.status === 'active' && item.id !== defaultProject?.id &&
        <button type="button" className={styles.secondaryButton} onClick={() => onSetDefault(item.id)}>
          {t('collaboration.setProjectDefault')}
        </button>}
    </li>)}</ul> : !loading && !error && <p>{t('collaboration.empty')}</p>}
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    {loading && <p role="status">{t('workbuddy.loading')}</p>}
    {page?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={loading} onClick={() => {
      setLoading(true)
      setError('')
      setCursor(page.nextCursor)
    }}>{t('collaboration.more')}</button>}
  </section>
}

function MessageProjectForm({ entry, source, choices, confirm, onCancel, onOpen, t }: {
  entry: Entry
  source: Message
  choices: Remote['collaborationProjectChoices']
  confirm: Remote['collaborationMessageProject']
  onCancel: () => void
  onOpen: (project: Entry) => void
  t: PropsLocale<typeof NS>['t']
}) {
  const [mode, setMode] = useState(source.projectId ? 'existing' : 'create')
  const [search, setSearch] = useState('')
  const [choicesPage, setChoicesPage] = useState<Page<Entry>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)

  useEffect(() => {
    if (mode !== 'existing' || source.projectId) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => void resultValue(choices(search.trim(), controller.signal)).then((value) => {
      if (!controller.signal.aborted) setChoicesPage(value as Page<Entry>)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    }), 200)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [mode, source.projectId, choices, search])

  const active = choicesPage?.items.filter((project) => project.status === 'active') ?? []
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    const fields = new FormData(event.currentTarget)
    const chosen = String(fields.get('projectId') ?? '')
    const projectId = mode === 'existing' ? source.projectId ?? chosen : null
    if (mode === 'existing' && !source.projectId && !active.some(({ id }) => id === chosen)) return
    lock.current = true
    setError('')
    setBusy(true)
    try {
      const project = await resultValue(confirm(entry.id, source.id, projectId, String(fields.get('name') ?? ''),
        String(fields.get('type') ?? ''), new AbortController().signal)) as Entry
      onOpen(project)
    } catch (failure) {
      setError(String(failure))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <form aria-label={t('collaboration.bindMessageProject')} onSubmit={(event) => void submit(event)}>
    <blockquote className={collaborationStyles.quote}>{source.content.slice(0, 160)}</blockquote>
    {!source.projectId && <label className={styles.formField}>{t('collaboration.projectAction')}
      <select value={mode} disabled={busy} onChange={(event) => {
        setError('')
        setChoicesPage(undefined)
        setMode(event.currentTarget.value)
      }}>
        <option value="create">{t('collaboration.createMessageProject')}</option>
        <option value="existing">{t('collaboration.existingMessageProject')}</option>
      </select>
    </label>}
    {mode === 'create' ? <>
      <label className={styles.formField}>{t('collaboration.name')}<input name="name" required maxLength={160} disabled={busy} /></label>
      <label className={styles.formField}>{t('collaboration.type')}<select name="type" disabled={busy}>
        {(['production', 'ecommerce', 'analytics', 'operations'] as const).map((type) =>
          <option key={type} value={type}>{t(`collaboration.${type}`)}</option>)}
      </select></label>
    </> : !source.projectId && <>
      <label className={styles.formField}>{t('collaboration.searchProject')}<input value={search} maxLength={160} disabled={busy}
        onChange={(event) => { setError(''); setChoicesPage(undefined); setSearch(event.currentTarget.value) }} /></label>
      <label className={styles.formField}>{t('collaboration.existingMessageProject')}
        <select name="projectId" required defaultValue="" disabled={busy || !active.length}>
          <option value="">{t('collaboration.pick')}</option>
          {active.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </label>
    </>}
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    <button type="submit" className={styles.primaryButton} disabled={busy || (mode === 'existing' && !source.projectId && !active.length)}>
      {t('collaboration.confirmMessageProject')}
    </button>
    <button type="button" className={styles.secondaryButton} onClick={onCancel} disabled={busy}>{t('collaboration.cancel')}</button>
  </form>
}

type ProjectSource = { id: string; groupId: string; groupName: string; createdAt: string }

function ProjectSourceMessages({ projectId, list, load, t }: {
  projectId: string
  list: Remote['collaborationProjectSources']
  load: Remote['collaborationProjectSource']
  t: PropsLocale<typeof NS>['t']
}) {
  const [page, setPage] = useState<Page<ProjectSource>>()
  const [cursor, setCursor] = useState<string | null>(null)
  const [open, setOpen] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void resultValue(list(projectId, cursor, controller.signal)).then((value) => {
      if (controller.signal.aborted) return
      const result = value as Page<ProjectSource>
      setPage((previous) => cursor && previous
        ? { items: [...previous.items, ...result.items], nextCursor: result.nextCursor }
        : result)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [projectId, cursor, list])

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.projectSources')}>
    <h3>{t('collaboration.projectSources')}</h3>
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    {loading && <p role="status">{t('workbuddy.loading')}</p>}
    {page?.items.length ? <ul>{page.items.map((source) => <li key={source.id}>
      <span>{source.groupName} · <time dateTime={source.createdAt}>{new Date(source.createdAt).toLocaleString()}</time></span>
      <button type="button" className={styles.secondaryButton} aria-expanded={open === source.id}
        onClick={() => setOpen((current) => current === source.id ? undefined : source.id)}>{t('collaboration.openQuote')}</button>
      {open === source.id && <QuotedMessage groupId={projectId} messageId={source.id} load={load} t={t} />}
    </li>)}</ul> : !loading && !error && <p>{t('collaboration.empty')}</p>}
    {page?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={loading} onClick={() => {
      setError('')
      setLoading(true)
      setCursor(page.nextCursor)
    }}>{t('collaboration.more')}</button>}
  </section>
}

function ProjectResourceLocation({ projectId, item, load, t }: {
  projectId: string
  item: LinkedResource
  load: CollaborationPanelInjected['resourceLocation']
  t: PropsLocale<typeof NS>['t']
}) {
  const [location, setLocation] = useState<{ id: string; runId?: string | null; threadId?: string; provider?: string }>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void resultValue(load(projectId, item.resourceType, item.resourceId, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setLocation(value as NonNullable<typeof location>)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => controller.abort()
  }, [projectId, item.resourceType, item.resourceId, load])
  if (error) return <span role="alert">{error}</span>
  if (!location) return <span role="status">{t('workbuddy.loading')}</span>
  return <span role="status">{[
    location.provider && t('collaboration.resource.data_source'),
    location.threadId && `${t('collaboration.resource.thread')} ID ${location.threadId}`,
    location.runId && `${t('collaboration.resource.run')} ID ${location.runId}`,
    `${t(`collaboration.resource.${item.resourceType}`)} ID ${location.id}`,
  ].filter(Boolean).join(' · ')}</span>
}

type WorkflowOutput = { id: string; title: string; status: string; runId?: string | null; role?: string; kind?: string; downloadable?: boolean }
type OutputPreview = { preview: string; truncated: boolean }

function WorkflowOutputs({ projectId, threadId, list, load, requestTask, editable, t }: {
  projectId: string
  threadId: string
  list: CollaborationPanelInjected['workflowOutputs']
  requestTask: CollaborationPanelInjected['codingTask']
  editable: boolean
  load: CollaborationPanelInjected['workflowArtifact']
  t: PropsLocale<typeof NS>['t']
}) {
  const [kind, setKind] = useState<'task' | 'artifact'>('task')
  const [page, setPage] = useState<Page<WorkflowOutput>>()
  const [cursor, setCursor] = useState<string | null>(null)
  const [selected, setSelected] = useState<string>()
  const [preview, setPreview] = useState<OutputPreview>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [previewError, setPreviewError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const download = useRef<AbortController>()
  const [codingArtifact, setCodingArtifact] = useState<WorkflowOutput>()
  const [selectedTask, setSelectedTask] = useState<string>()
  const [acceptedTask, setAcceptedTask] = useState<string>()
  const [revision, setRevision] = useState(0)

  useEffect(() => () => download.current?.abort(), [projectId, threadId])

  async function saveArtifact(id: string) {
    if (download.current && !download.current.signal.aborted) return
    const controller = new AbortController()
    download.current = controller
    setDownloading(true)
    setError('')
    try {
      const file = await resultValue(load(projectId, threadId, id, 'download', controller.signal)) as { filename: string; base64: string }
      controller.signal.throwIfAborted()
      saveArtifactDownload(file)
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure))
    } finally {
      if (download.current === controller) {
        download.current = undefined
        if (!controller.signal.aborted) setDownloading(false)
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void resultValue(list(projectId, threadId, kind, cursor, controller.signal)).then((value) => {
      if (controller.signal.aborted) return
      const result = value as Page<WorkflowOutput>
      setPage((previous) => cursor && previous
        ? { items: [...previous.items, ...result.items], nextCursor: result.nextCursor }
        : result)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [projectId, threadId, list, kind, cursor, revision])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    void resultValue(load(projectId, threadId, selected, 'preview', controller.signal)).then((value) => {
      if (!controller.signal.aborted) setPreview(value as OutputPreview)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setPreviewError(String(failure))
    })
    return () => controller.abort()
  }, [projectId, threadId, load, selected])

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.workflowOutputs')}>
    {(['task', 'artifact'] as const).map((value) => <button key={value} type="button" className={styles.secondaryButton}
      aria-pressed={kind === value} onClick={() => {
        if (kind === value) return
        setKind(value); setPage(undefined); setCursor(null); setSelected(undefined); setPreview(undefined)
        setError(''); setPreviewError(''); setLoading(true)
        setCodingArtifact(undefined); setSelectedTask(undefined); setAcceptedTask(undefined)
      }}>{t(value === 'task' ? 'collaboration.workflowCodingTasks' : 'collaboration.resource.artifact')}</button>)}
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">{t('workbuddy.loading')}</p>}
    {acceptedTask && <p role="status">{t('collaboration.codingAccepted')}</p>}
    {selectedTask && <ProjectCodingTaskDetail key={selectedTask}
      projectId={projectId} threadId={threadId} taskId={selectedTask} requestTask={requestTask} canResume={editable} t={t}
      onChanged={(task) => setPage((current) => current && ({
        ...current, items: current.items.map((item) => item.id === task.taskId ? { ...item, status: task.status } : item),
      }))}
    />}
    {page?.items.length ? <ul>{page.items.map((item) => <li key={item.id}>
      <strong>{item.title}</strong>
      <span> · {item.status}{item.runId ? ` · ${t('collaboration.resource.run')} ${item.runId}` : ''}</span>
      {kind === 'artifact' && item.status === 'ready' && item.downloadable &&
        <button type="button" className={styles.secondaryButton} disabled={downloading} onClick={() => void saveArtifact(item.id)}>{t('collaboration.downloadOutput')}</button>}
      {kind === 'artifact' && editable && item.status === 'ready' && item.kind === 'code' && item.downloadable &&
        <button type="button" className={styles.secondaryButton} onClick={() => setCodingArtifact(item)}>{t('collaboration.codingFromArtifact')}</button>}
      {kind === 'task' && <button type="button" className={styles.secondaryButton} aria-expanded={selectedTask === item.id}
        onClick={() => setSelectedTask((value) => value === item.id ? undefined : item.id)}>{t('collaboration.codingViewTask')}</button>}
      {kind === 'artifact' && item.status === 'ready' && item.kind !== 'image' &&
        <button type="button" className={styles.secondaryButton} aria-expanded={selected === item.id} onClick={() => {
          setPreview(undefined); setPreviewError(''); setSelected((current) => current === item.id ? undefined : item.id)
        }}>{t('collaboration.previewOutput')}</button>}
      {selected === item.id && (previewError ? <p role="alert">{previewError}</p> : preview ? <>
        <pre className={collaborationStyles.outputPreview}>{preview.preview}</pre>
        {preview.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
      </> : <p role="status">{t('workbuddy.loading')}</p>)}
    </li>)}</ul> : !loading && !error && <p>{t('collaboration.empty')}</p>}
    {codingArtifact && <ProjectCodingTaskForm key={codingArtifact.id}
      projectId={projectId} threadId={threadId} requestTask={requestTask} artifact={codingArtifact} t={t}
      onClose={() => setCodingArtifact(undefined)}
      onAccepted={({ taskId }) => {
        setCodingArtifact(undefined); setSelected(undefined); setPreview(undefined); setPreviewError('')
        setKind('task'); setPage(undefined); setCursor(null); setLoading(true)
        setSelectedTask(taskId); setAcceptedTask(taskId); setRevision((value) => value + 1)
      }}
    />}
    {page?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={loading} onClick={() => {
      setLoading(true); setError(''); setCursor(page.nextCursor)
    }}>{t('collaboration.more')}</button>}
  </section>
}
