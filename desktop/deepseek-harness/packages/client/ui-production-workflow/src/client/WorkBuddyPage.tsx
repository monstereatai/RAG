import * as React from 'react'
import type { HostObservable, PropsLocale, PropsRuntime, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { IconAgentPresetOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { NS, type ProductionWorkflowKey } from './locales.ts'
import styles from './WorkBuddyPage.module.css'
import { KnowledgeCenter, type WorkBuddyDocumentPreview, type WorkBuddyKnowledgeHit, type WorkBuddyProject, type WorkBuddyProjectDocumentPage, type WorkBuddyProjectPage } from './KnowledgeCenter.tsx'

export interface WorkBuddyExpert {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly broken?: string
}

export type WorkBuddyRoleFamily = 'generic' | 'prod_dev' | 'ecommerce' | 'data' | 'ops'

export interface WorkBuddyDigitalEmployee {
  readonly id: string
  readonly name: string
  readonly jobTitle: string
  readonly roleFamily: WorkBuddyRoleFamily
  readonly orgUnitId?: string
  readonly aliases: readonly string[]
  readonly capabilitySummary: string
  readonly favorite: boolean
}

export interface WorkBuddySkill {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly path?: string
  readonly modelInvocable: boolean
}

export interface WorkBuddyConnector {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly state: 'disabled' | 'needs-credentials' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'stopped'
  readonly tools: readonly unknown[]
}

export interface WorkBuddyWorkspaceLink {
  readonly workspaceId: string
  readonly projectId: string
  readonly projectName: string | null
  readonly projectAvailable: boolean
  readonly createdAt: string
}

export interface WorkBuddyWorkspaceLinksPage {
  readonly items: readonly WorkBuddyWorkspaceLink[]
  readonly nextCursor: string | null
}

export interface WorkBuddyInjected {
  hooks: { pluginNavigation: HostObservable<boolean> }
  fetchExperts: () => Promise<readonly WorkBuddyExpert[]>
  fetchDigitalEmployees: (query: string, signal: AbortSignal) => Promise<readonly WorkBuddyDigitalEmployee[]>
  setDigitalEmployeeFavorite: (id: string, favorite: boolean, signal: AbortSignal) => Promise<void>
  fetchKnowledgeProjects: (cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyProjectPage>
  fetchProjectDocuments: (projectId: string, cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyProjectDocumentPage>
  fetchWorkspaceLinks: (cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyWorkspaceLinksPage>
  linkWorkspace: (projectId: string, workspaceId: string, signal: AbortSignal) => Promise<void>
  unlinkWorkspace: (workspaceId: string, signal: AbortSignal) => Promise<void>
  searchProjectKnowledge: (projectId: string, query: string, signal: AbortSignal) => Promise<readonly WorkBuddyKnowledgeHit[]>
  fetchKnowledgeDocument: (
    projectId: string,
    docId: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<WorkBuddyDocumentPreview>
  fetchSkills: (sessionId: SessionId, signal: AbortSignal) => Promise<readonly WorkBuddySkill[]>
  fetchConnectors: () => Promise<readonly WorkBuddyConnector[]>
  startExpert: (id: string) => void
  openSkillFile: (sessionId: SessionId, cwd: string | undefined, path: string) => void
  openConnectorSettings: () => void
}

type Tab = 'experts' | 'employees' | 'knowledge' | 'workspaces' | 'skills' | 'connectors'
type RoleFamilyFilter = 'all' | WorkBuddyRoleFamily
type LoadState<T> = { readonly status: 'idle' | 'loading' } | { readonly status: 'ready'; readonly value: readonly T[] } | { readonly status: 'error'; readonly message: string }

const connectorStateKey = {
  disabled: 'workbuddy.connector.state.disabled',
  'needs-credentials': 'workbuddy.connector.state.needs-credentials',
  connecting: 'workbuddy.connector.state.connecting',
  connected: 'workbuddy.connector.state.connected',
  reconnecting: 'workbuddy.connector.state.reconnecting',
  disconnected: 'workbuddy.connector.state.disconnected',
  stopped: 'workbuddy.connector.state.stopped',
} satisfies Record<WorkBuddyConnector['state'], ProductionWorkflowKey>

const roleFamilyKey = {
  generic: 'workbuddy.employees.family.generic',
  prod_dev: 'workbuddy.employees.family.prod_dev',
  ecommerce: 'workbuddy.employees.family.ecommerce',
  data: 'workbuddy.employees.family.data',
  ops: 'workbuddy.employees.family.ops',
} satisfies Record<WorkBuddyRoleFamily, ProductionWorkflowKey>

const ROLE_FAMILIES: readonly WorkBuddyRoleFamily[] = ['generic', 'prod_dev', 'ecommerce', 'data', 'ops']

const EMPTY: LoadState<never> = { status: 'idle' }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function Loading({ label }: { readonly label: string }) {
  return <p className={styles.status} role="status">{label}</p>
}

function Failure({ message, retryLabel, retry }: { readonly message: string; readonly retryLabel: string; readonly retry: () => void }) {
  return (
    <div className={styles.failure} role="alert">
      <span>{message}</span>
      <button type="button" className={styles.textButton} onClick={retry}>{retryLabel}</button>
    </div>
  )
}

function WorkspaceLinksCenter({
  useWorkspaces, t, fetchProjects, fetchLinks, linkWorkspace, unlinkWorkspace,
}: {
  readonly useWorkspaces: WorkBuddyPageProps['useWorkspaces']
  readonly t: WorkBuddyPageProps['t']
  readonly fetchProjects: WorkBuddyInjected['fetchKnowledgeProjects']
  readonly fetchLinks: WorkBuddyInjected['fetchWorkspaceLinks']
  readonly linkWorkspace: WorkBuddyInjected['linkWorkspace']
  readonly unlinkWorkspace: WorkBuddyInjected['unlinkWorkspace']
}) {
  const workspaces = useWorkspaces(snapshot => snapshot.items)
  const [projects, setProjects] = React.useState<LoadState<WorkBuddyProject>>({ status: 'loading' })
  const [projectsCursor, setProjectsCursor] = React.useState<string | null>(null)
  const [projectsRevision, setProjectsRevision] = React.useState(0)
  const [projectsMoreLoading, setProjectsMoreLoading] = React.useState(false)
  const [links, setLinks] = React.useState<LoadState<WorkBuddyWorkspaceLink>>({ status: 'loading' })
  const [linksCursor, setLinksCursor] = React.useState<string | null>(null)
  const [linksRevision, setLinksRevision] = React.useState(0)
  const [linksMoreLoading, setLinksMoreLoading] = React.useState(false)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = React.useState('')
  const [selectedProjectId, setSelectedProjectId] = React.useState('')
  const [busyWorkspaceId, setBusyWorkspaceId] = React.useState<string>()
  const [error, setError] = React.useState<string>()
  const mutationRef = React.useRef<AbortController | null>(null)
  const requestControllersRef = React.useRef(new Set<AbortController>())
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      mutationRef.current?.abort()
      mutationRef.current = null
      for (const controller of requestControllersRef.current) controller.abort()
      requestControllersRef.current.clear()
    }
  }, [])

  React.useEffect(() => {
    const controller = new AbortController()
    setProjects({ status: 'loading' })
    setProjectsCursor(null)
    void fetchProjects(null, controller.signal).then((page) => {
      if (!controller.signal.aborted) {
        setProjects({ status: 'ready', value: page.items })
        setProjectsCursor(page.nextCursor)
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setProjects({ status: 'error', message: errorMessage(reason) })
    })
    return () => { controller.abort() }
  }, [fetchProjects, projectsRevision])

  React.useEffect(() => {
    const controller = new AbortController()
    setLinks({ status: 'loading' })
    setLinksCursor(null)
    void fetchLinks(null, controller.signal).then((page) => {
      if (!controller.signal.aborted) {
        setLinks({ status: 'ready', value: page.items })
        setLinksCursor(page.nextCursor)
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setLinks({ status: 'error', message: errorMessage(reason) })
    })
    return () => {
      controller.abort()
      mutationRef.current?.abort()
    }
  }, [fetchLinks, linksRevision])

  React.useEffect(() => {
    if (workspaces.length === 0) {
      setSelectedWorkspaceId('')
      return
    }
    if (!workspaces.some(workspace => workspace.workspaceId === selectedWorkspaceId)) {
      setSelectedWorkspaceId(workspaces[0]?.workspaceId ?? '')
    }
  }, [selectedWorkspaceId, workspaces])

  const linkForWorkspace = links.status === 'ready'
    ? links.value.find(link => link.workspaceId === selectedWorkspaceId)
    : undefined
  const loadMoreProjects = (): void => {
    if (projects.status !== 'ready' || projectsCursor === null) return
    const controller = new AbortController()
    requestControllersRef.current.add(controller)
    setProjectsMoreLoading(true)
    setError(undefined)
    void fetchProjects(projectsCursor, controller.signal).then((page) => {
      if (controller.signal.aborted || !mountedRef.current) return
      setProjects({ status: 'ready', value: [...projects.value, ...page.items] })
      setProjectsCursor(page.nextCursor)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && mountedRef.current) setError(errorMessage(reason))
    }).finally(() => {
      requestControllersRef.current.delete(controller)
      if (mountedRef.current) setProjectsMoreLoading(false)
    })
  }
  const loadMoreLinks = (): void => {
    if (links.status !== 'ready' || linksCursor === null) return
    const controller = new AbortController()
    requestControllersRef.current.add(controller)
    setLinksMoreLoading(true)
    setError(undefined)
    void fetchLinks(linksCursor, controller.signal).then((page) => {
      if (controller.signal.aborted || !mountedRef.current) return
      const known = new Set(links.value.map(link => link.workspaceId))
      setLinks({ status: 'ready', value: [...links.value, ...page.items.filter(item => !known.has(item.workspaceId))] })
      setLinksCursor(page.nextCursor)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && mountedRef.current) setError(errorMessage(reason))
    }).finally(() => {
      requestControllersRef.current.delete(controller)
      if (mountedRef.current) setLinksMoreLoading(false)
    })
  }
  const mutateLink = (action: 'link' | 'unlink', workspaceId = selectedWorkspaceId): void => {
    if (!workspaceId || busyWorkspaceId !== undefined) return
    const controller = new AbortController()
    mutationRef.current = controller
    setBusyWorkspaceId(workspaceId)
    setError(undefined)
    const request = action === 'link'
      ? selectedProjectId
        ? linkWorkspace(selectedProjectId, workspaceId, controller.signal)
        : Promise.reject(new Error('E_WORKBUDDY_PROJECT_REQUIRED'))
      : unlinkWorkspace(workspaceId, controller.signal)
    void request.then(() => {
      if (controller.signal.aborted || !mountedRef.current) return
      setLinks((current) => {
        if (current.status !== 'ready') return current
        if (action === 'unlink') return { status: 'ready', value: current.value.filter(item => item.workspaceId !== workspaceId) }
        const project = projects.status === 'ready' ? projects.value.find(item => item.id === selectedProjectId) : undefined
        const next: WorkBuddyWorkspaceLink = {
          workspaceId,
          projectId: selectedProjectId,
          projectName: project?.name ?? null,
          projectAvailable: project !== undefined,
          createdAt: new Date().toISOString(),
        }
        return { status: 'ready', value: [...current.value.filter(item => item.workspaceId !== workspaceId), next] }
      })
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && mountedRef.current) setError(errorMessage(reason))
    }).finally(() => {
      if (mutationRef.current === controller) {
        mutationRef.current = null
        setBusyWorkspaceId(undefined)
      }
    })
  }

  return (
    <>
      <div className={styles.sectionHeader}>
        <div><span className={styles.sectionLabel}>{t('workbuddy.tab.workspaces')}</span><h2>{t('workbuddy.workspaceLinks.heading')}</h2></div>
      </div>
      <p className={styles.directoryNote}>{t('workbuddy.workspaceLinks.scopeNote')}</p>
      {workspaces.length === 0 ? <p className={styles.empty}>{t('workbuddy.workspaceLinks.noWorkspaces')}</p> : (
        <div className={styles.grid}>
          <label className={styles.sessionPicker}>
            <span>{t('workbuddy.workspaceLinks.workspace')}</span>
            <select value={selectedWorkspaceId} disabled={busyWorkspaceId !== undefined}
              onChange={(event) => { setSelectedWorkspaceId(event.currentTarget.value) }}>
              {workspaces.map(workspace => <option key={workspace.workspaceId} value={workspace.workspaceId}>{workspace.title}</option>)}
            </select>
          </label>
          {linkForWorkspace ? (
            <article className={styles.cardStatic}>
              <strong>{t('workbuddy.workspaceLinks.linkedProject')}</strong>
              <p>{linkForWorkspace.projectAvailable ? linkForWorkspace.projectName : t('workbuddy.workspaceLinks.projectUnavailable')}</p>
            </article>
          ) : (
            <>
              {projects.status === 'loading' ? <Loading label={t('workbuddy.loading')} /> : null}
              {projects.status === 'error' ? <Failure
                message={t('workbuddy.workspaceLinks.projectsError', { error: projects.message })}
                retryLabel={t('workbuddy.retry')}
                retry={() => { setProjectsRevision(value => value + 1) }} /> : null}
              {projects.status === 'ready' && projects.value.length === 0 ? <p className={styles.empty}>{t('workbuddy.workspaceLinks.noProjects')}</p> : null}
              {projects.status === 'ready' && projects.value.length > 0 ? (
                <label className={styles.sessionPicker}>
                  <span>{t('workbuddy.workspaceLinks.project')}</span>
                  <select value={selectedProjectId} disabled={busyWorkspaceId !== undefined}
                    onChange={(event) => { setSelectedProjectId(event.currentTarget.value) }}>
                    <option value="">{t('workbuddy.knowledge.chooseProject')}</option>
                    {projects.value.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                  </select>
                </label>
              ) : null}
              <button type="button" className={styles.manageButton}
                disabled={!selectedProjectId || busyWorkspaceId !== undefined || links.status !== 'ready'}
                aria-busy={busyWorkspaceId === selectedWorkspaceId || undefined}
                onClick={() => { mutateLink('link') }}>
                {busyWorkspaceId === selectedWorkspaceId ? t('workbuddy.workspaceLinks.saving') : t('workbuddy.workspaceLinks.link')}
              </button>
              {projectsCursor && <button type="button" className={styles.textButton} disabled={projectsMoreLoading}
                aria-busy={projectsMoreLoading || undefined} onClick={loadMoreProjects}>{t('workbuddy.knowledge.moreProjects')}</button>}
            </>
          )}
        </div>
      )}
      {error !== undefined ? <p role="alert">{t('workbuddy.workspaceLinks.mutationError', { error })}</p> : null}
      {links.status === 'loading' ? <Loading label={t('workbuddy.loading')} /> : null}
      {links.status === 'error' ? <Failure message={t('workbuddy.workspaceLinks.linksError', { error: links.message })}
        retryLabel={t('workbuddy.retry')} retry={() => { setLinksRevision(value => value + 1) }} /> : null}
      {links.status === 'ready' && links.value.length > 0 ? (
        <div className={styles.connectorList} aria-label={t('workbuddy.workspaceLinks.list')}>
          {links.value.map((link) => {
            const workspace = workspaces.find(item => item.workspaceId === link.workspaceId)
            return (
              <article key={link.workspaceId} className={styles.connectorCard}>
                <span className={styles.connectorDot} data-state={link.projectAvailable ? 'connected' : 'disconnected'} aria-hidden="true" />
                <div className={styles.connectorInfo}>
                  <strong>{workspace?.title ?? t('workbuddy.workspaceLinks.missingWorkspace')}</strong>
                  <span>{link.projectAvailable ? link.projectName : t('workbuddy.workspaceLinks.projectUnavailable')}</span>
                </div>
                <button type="button" className={styles.textButton} disabled={busyWorkspaceId !== undefined}
                  aria-label={t('workbuddy.workspaceLinks.unlinkNamed', { workspace: workspace?.title ?? link.workspaceId })}
                  aria-busy={busyWorkspaceId === link.workspaceId || undefined}
                  onClick={() => { mutateLink('unlink', link.workspaceId) }}>
                  {busyWorkspaceId === link.workspaceId ? t('workbuddy.workspaceLinks.saving') : t('workbuddy.workspaceLinks.unlink')}
                </button>
              </article>
            )
          })}
        </div>
      ) : null}
      {linksCursor && <button type="button" className={styles.textButton} disabled={linksMoreLoading}
        aria-busy={linksMoreLoading || undefined} onClick={loadMoreLinks}>{t('workbuddy.workspaceLinks.moreLinks')}</button>}
    </>
  )
}

export type WorkBuddyPageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & InjectFace<WorkBuddyInjected>

/** WorkBuddy hub over the existing preset, session Skill catalog, and connector settings. */
export function WorkBuddyPage({
  useSessions,
  useWorkspaces,
  usePluginNavigation,
  t,
  fetchExperts,
  fetchDigitalEmployees,
  setDigitalEmployeeFavorite,
  fetchKnowledgeProjects,
  fetchProjectDocuments,
  searchProjectKnowledge,
  fetchKnowledgeDocument,
  fetchWorkspaceLinks,
  linkWorkspace,
  unlinkWorkspace,
  fetchSkills,
  fetchConnectors,
  startExpert,
  openSkillFile,
  openConnectorSettings,
}: WorkBuddyPageProps) {
  const sessions = useSessions(snapshot => snapshot)
  const canOpenConnectorSettings = usePluginNavigation(present => present)
  const [tab, setTab] = React.useState<Tab>('experts')
  const [experts, setExperts] = React.useState<LoadState<WorkBuddyExpert>>(EMPTY)
  const [digitalEmployees, setDigitalEmployees] = React.useState<LoadState<WorkBuddyDigitalEmployee>>(EMPTY)
  const [skills, setSkills] = React.useState<LoadState<WorkBuddySkill>>(EMPTY)
  const [connectors, setConnectors] = React.useState<LoadState<WorkBuddyConnector>>(EMPTY)
  const [selectedSessionId, setSelectedSessionId] = React.useState<SessionId>()
  const [directoryQuery, setDirectoryQuery] = React.useState('')
  const [directoryRevision, setDirectoryRevision] = React.useState(0)
  const [roleFamily, setRoleFamily] = React.useState<RoleFamilyFilter>('all')
  const [favoritesOnly, setFavoritesOnly] = React.useState(false)
  const [selectedEmployeeId, setSelectedEmployeeId] = React.useState<string>()
  const [favoriteUpdatingId, setFavoriteUpdatingId] = React.useState<string>()
  const [favoriteError, setFavoriteError] = React.useState<string>()
  const favoriteRequestRef = React.useRef<AbortController | null>(null)
  const mountedRef = React.useRef(true)

  const sessionRows = sessions.ids.flatMap((id) => {
    const session = sessions.byId[id]
    return session === undefined || session.origin === 'subagent' ? [] : [session]
  })
  const activeSession = sessionRows.find(session => (session.retainedBy.mainView ?? 0) > 0)
  const selectedSession = sessionRows.find(session => session.id === selectedSessionId) ?? activeSession ?? sessionRows[0]

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      favoriteRequestRef.current?.abort()
    }
  }, [])

  React.useEffect(() => {
    if (tab !== 'employees') favoriteRequestRef.current?.abort()
  }, [tab])

  const updateFavorite = (employee: WorkBuddyDigitalEmployee): void => {
    if (favoriteRequestRef.current !== null) return
    const controller = new AbortController()
    favoriteRequestRef.current = controller
    setFavoriteUpdatingId(employee.id)
    setFavoriteError(undefined)
    void setDigitalEmployeeFavorite(employee.id, !employee.favorite, controller.signal)
      .then(() => {
        if (controller.signal.aborted) return
        setDigitalEmployees(current => current.status !== 'ready' ? current : {
          status: 'ready',
          value: current.value.map(item => item.id === employee.id ? { ...item, favorite: !employee.favorite } : item),
        })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && mountedRef.current) setFavoriteError(errorMessage(error))
      })
      .finally(() => {
        if (mountedRef.current && favoriteRequestRef.current === controller) {
          favoriteRequestRef.current = null
          setFavoriteUpdatingId(undefined)
        }
      })
  }

  React.useEffect(() => {
    let current = true
    setExperts({ status: 'loading' })
    void fetchExperts().then((value) => {
      if (current) setExperts({ status: 'ready', value })
    }).catch((error: unknown) => {
      if (current) setExperts({ status: 'error', message: errorMessage(error) })
    })
    return () => { current = false }
  }, [fetchExperts])

  React.useEffect(() => {
    if (tab !== 'employees') return
    const controller = new AbortController()
    let current = true
    setDigitalEmployees({ status: 'loading' })
    const timer = window.setTimeout(() => {
      void fetchDigitalEmployees(directoryQuery.trim(), controller.signal).then((value) => {
        if (current && !controller.signal.aborted) setDigitalEmployees({ status: 'ready', value })
      }).catch((error: unknown) => {
        if (current && !controller.signal.aborted) setDigitalEmployees({ status: 'error', message: errorMessage(error) })
      })
    }, 180)
    return () => {
      current = false
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [directoryQuery, directoryRevision, fetchDigitalEmployees, tab])

  React.useEffect(() => {
    if (tab !== 'skills' || selectedSession === undefined) return
    const controller = new AbortController()
    setSkills({ status: 'loading' })
    void fetchSkills(selectedSession.id, controller.signal).then((value) => {
      if (!controller.signal.aborted) setSkills({ status: 'ready', value })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setSkills({ status: 'error', message: errorMessage(error) })
    })
    return () => { controller.abort() }
  }, [fetchSkills, selectedSession?.id, tab])

  const [connectorRevision, retryConnectors] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    if (tab !== 'connectors') return
    let current = true
    let timer: number | undefined
    setConnectors({ status: 'loading' })
    async function refresh() {
      try {
        const value = await fetchConnectors()
        if (!current) return
        setConnectors({ status: 'ready', value })
        timer = window.setTimeout(() => { void refresh() }, 3000)
      } catch (error) {
        if (current) setConnectors({ status: 'error', message: errorMessage(error) })
      }
    }
    void refresh()
    return () => { current = false; window.clearTimeout(timer) }
  }, [fetchConnectors, tab, connectorRevision])

  const retryExperts = () => {
    setExperts({ status: 'loading' })
    void fetchExperts().then((value) => { setExperts({ status: 'ready', value }) })
      .catch((error: unknown) => { setExperts({ status: 'error', message: errorMessage(error) }) })
  }
  const retryDirectory = () => { setDirectoryRevision(value => value + 1) }
  const retrySkills = () => {
    if (selectedSession === undefined) return
    setSkills({ status: 'loading' })
    const controller = new AbortController()
    void fetchSkills(selectedSession.id, controller.signal).then((value) => { setSkills({ status: 'ready', value }) })
      .catch((error: unknown) => { setSkills({ status: 'error', message: errorMessage(error) }) })
  }
  const tabs: readonly { id: Tab; label: string }[] = [
    { id: 'experts', label: t('workbuddy.tab.experts') },
    { id: 'employees', label: t('workbuddy.tab.employees') },
    { id: 'knowledge', label: t('workbuddy.tab.knowledge') },
    { id: 'workspaces', label: t('workbuddy.tab.workspaces') },
    { id: 'skills', label: t('workbuddy.tab.skills') },
    { id: 'connectors', label: t('workbuddy.tab.connectors') },
  ]

  const start = (id: string): void => {
    try {
      startExpert(id)
    } catch (error) {
      setExperts({ status: 'error', message: errorMessage(error) })
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brandMark} aria-hidden="true"><IconAgentPresetOutlineRegular size={22} /></div>
        <div>
          <span className={styles.eyebrow}>{t('workbuddy.panel.label').toUpperCase()}</span>
          <h1>{t('workbuddy.title')}</h1>
          <p>{t('workbuddy.description')}</p>
        </div>
      </header>
      <nav className={styles.tabs} aria-label={t('workbuddy.title')}>
        {tabs.map(item => (
          <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined}
            className={tab === item.id ? styles.tabActive : styles.tab} onClick={() => { setTab(item.id) }}>
            {item.label}
          </button>
        ))}
      </nav>
      <section className={styles.content}>
        {tab === 'experts' && (
          <>
            <div className={styles.sectionHeader}>
              <div><span className={styles.sectionLabel}>{t('workbuddy.tab.experts')}</span><h2>{t('roles.heading')}</h2></div>
            </div>
            {experts.status === 'idle' || experts.status === 'loading' ? <Loading label={t('workbuddy.loading')} /> : null}
            {experts.status === 'error' ? <Failure message={t('workbuddy.experts.error', { error: experts.message })} retryLabel={t('workbuddy.retry')} retry={retryExperts} /> : null}
            {experts.status === 'ready' && experts.value.length === 0 ? <p className={styles.empty}>{t('workbuddy.experts.empty')}</p> : null}
            {experts.status === 'ready' && experts.value.length > 0 ? (
              <div className={styles.grid}>
                {experts.value.map(expert => (
                  <button key={expert.id} type="button" className={styles.card}
                    disabled={expert.broken !== undefined}
                    onClick={() => { start(expert.id) }}>
                    <span className={styles.cardGlyph}><IconAgentPresetOutlineRegular size={19} /></span>
                    <span className={styles.cardBody}>
                      <strong>{expert.name ?? expert.id}</strong>
                      <span>{expert.description ?? expert.id}</span>
                      {expert.broken !== undefined ? <small>{t('workbuddy.experts.broken')}</small> : null}
                    </span>
                    <span className={styles.cardAction}>{t('workbuddy.experts.start')}<IconChevronRightOutlineRegular size={14} /></span>
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}
        {tab === 'employees' && (
          <>
            <div className={styles.sectionHeader}>
              <div><span className={styles.sectionLabel}>{t('workbuddy.tab.employees')}</span><h2>{t('workbuddy.employees.heading')}</h2></div>
              <label className={styles.directorySearch}>
                <span>{t('workbuddy.employees.searchLabel')}</span>
                <input type="search" value={directoryQuery} placeholder={t('workbuddy.employees.search')}
                  onChange={(event) => { setDirectoryQuery(event.currentTarget.value) }} />
              </label>
            </div>
            <p className={styles.directoryNote}>{t('workbuddy.employees.executionUnavailable')}</p>
            <div className={styles.directoryFilters} aria-label={t('workbuddy.employees.filters')}>
              <button type="button" aria-pressed={roleFamily === 'all'} className={roleFamily === 'all' ? styles.filterActive : styles.filter}
                onClick={() => { setRoleFamily('all') }}>{t('workbuddy.employees.allFamilies')}</button>
              {ROLE_FAMILIES.map(family => (
                <button key={family} type="button" aria-pressed={roleFamily === family}
                  className={roleFamily === family ? styles.filterActive : styles.filter}
                  onClick={() => { setRoleFamily(family) }}>{t(roleFamilyKey[family])}</button>
              ))}
              <button type="button" aria-pressed={favoritesOnly} className={favoritesOnly ? styles.filterActive : styles.filter}
                onClick={() => { setFavoritesOnly(value => !value) }}>{t('workbuddy.employees.favoritesOnly')}</button>
            </div>
            {digitalEmployees.status === 'idle' || digitalEmployees.status === 'loading' ? <Loading label={t('workbuddy.loading')} /> : null}
            {digitalEmployees.status === 'error' ? <Failure message={t('workbuddy.employees.error', { error: digitalEmployees.message })}
              retryLabel={t('workbuddy.retry')} retry={retryDirectory} /> : null}
            {digitalEmployees.status === 'ready' && digitalEmployees.value.length === 0 ? <p className={styles.empty}>{t('workbuddy.employees.empty')}</p> : null}
            {digitalEmployees.status === 'ready' && digitalEmployees.value.length > 0 && (() => {
              const visible = digitalEmployees.value.filter(employee =>
                (roleFamily === 'all' || employee.roleFamily === roleFamily)
                && (!favoritesOnly || employee.favorite))
              const selected = visible.find(employee => employee.id === selectedEmployeeId)
              return visible.length === 0 ? <p className={styles.empty}>{t('workbuddy.employees.noMatches')}</p> : (
                <>
                  <div className={styles.grid}>
                    {visible.map(employee => (
                      <button key={employee.id} type="button" className={styles.employeeCard}
                        aria-expanded={selectedEmployeeId === employee.id}
                        onClick={() => { setSelectedEmployeeId(current => current === employee.id ? undefined : employee.id) }}>
                        <span className={styles.cardGlyph}><IconAgentPresetOutlineRegular size={19} /></span>
                        <span className={styles.cardBody}>
                          <strong>{employee.name}</strong>
                          <span>{employee.jobTitle}</span>
                        </span>
                        <span className={styles.employeeMeta}>
                          <small>{t(roleFamilyKey[employee.roleFamily])}</small>
                          {employee.favorite ? <small>{t('workbuddy.employees.favorite')}</small> : null}
                        </span>
                      </button>
                    ))}
                  </div>
                  {selected && (
                    <section className={styles.employeeDetail} aria-label={t('workbuddy.employees.detail')}>
                      <div>
                        <span className={styles.sectionLabel}>{t(roleFamilyKey[selected.roleFamily])}</span>
                        <h3>{selected.name}</h3>
                      </div>
                      <p>{selected.capabilitySummary}</p>
                      <dl>
                        <div><dt>{t('workbuddy.employees.jobTitle')}</dt><dd>{selected.jobTitle}</dd></div>
                        {selected.orgUnitId ? <div><dt>{t('workbuddy.employees.orgUnit')}</dt><dd>{selected.orgUnitId}</dd></div> : null}
                        {selected.aliases.length > 0 ? <div><dt>{t('workbuddy.employees.aliases')}</dt><dd>{selected.aliases.join('、')}</dd></div> : null}
                      </dl>
                      <button type="button" className={styles.textButton} disabled={favoriteUpdatingId !== undefined}
                        aria-busy={favoriteUpdatingId === selected.id || undefined}
                        onClick={() => { updateFavorite(selected) }}>
                        {favoriteUpdatingId === selected.id ? t('workbuddy.employees.favoriteSaving')
                          : t(selected.favorite ? 'workbuddy.employees.unfavoriteAction' : 'workbuddy.employees.favoriteAction')}
                      </button>
                      {favoriteError !== undefined ? <p role="alert">{t('workbuddy.employees.favoriteError', { error: favoriteError })}</p> : null}
                    </section>
                  )}
                </>
              )
            })()}
          </>
        )}
        {tab === 'knowledge' && (
          <KnowledgeCenter
            t={t}
            fetchProjects={fetchKnowledgeProjects}
            fetchProjectDocuments={fetchProjectDocuments}
            searchKnowledge={searchProjectKnowledge}
            fetchDocument={fetchKnowledgeDocument}
          />
        )}
        {tab === 'workspaces' && (
          <WorkspaceLinksCenter
            useWorkspaces={useWorkspaces}
            t={t}
            fetchProjects={fetchKnowledgeProjects}
            fetchLinks={fetchWorkspaceLinks}
            linkWorkspace={linkWorkspace}
            unlinkWorkspace={unlinkWorkspace}
          />
        )}
        {tab === 'skills' && (
          <>
            <div className={styles.sectionHeader}>
              <div><span className={styles.sectionLabel}>{t('workbuddy.tab.skills')}</span><h2>{t('workbuddy.tab.skills')}</h2></div>
              {selectedSession !== undefined && (
                <label className={styles.sessionPicker}>
                  <span>{t('workbuddy.skills.chooseSession')}</span>
                  <select value={selectedSession.id} onChange={(event) => { setSelectedSessionId(event.currentTarget.value as SessionId) }}>
                    {sessionRows.map(session => <option key={session.id} value={session.id}>{session.displayTitle}</option>)}
                  </select>
                </label>
              )}
            </div>
            {selectedSession === undefined ? <p className={styles.empty}>{t('workbuddy.skills.noSessions')}</p> : null}
            {selectedSession !== undefined && (skills.status === 'idle' || skills.status === 'loading') ? <Loading label={t('workbuddy.loading')} /> : null}
            {selectedSession !== undefined && skills.status === 'error' ? <Failure message={t('workbuddy.skills.error', { error: skills.message })} retryLabel={t('workbuddy.retry')} retry={retrySkills} /> : null}
            {selectedSession !== undefined && skills.status === 'ready' && skills.value.length === 0 ? <p className={styles.empty}>{t('workbuddy.skills.empty')}</p> : null}
            {selectedSession !== undefined && skills.status === 'ready' && skills.value.length > 0 ? (
              <div className={styles.grid}>
                {skills.value.map(skill => (
                  <article key={skill.name} className={styles.cardStatic}>
                    <span className={styles.skillName}>/{skill.name}</span>
                    <p>{skill.description}</p>
                    {skill.whenToUse ? <small>{skill.whenToUse}</small> : null}
                    <div className={styles.cardFooter}>
                      <span>{skill.modelInvocable ? t('workbuddy.skills.modelInvocable') : t('workbuddy.skills.userOnly')}</span>
                      {skill.path ? (
                        <button
                          type="button"
                          className={styles.textButton}
                          onClick={() => {
                            if (skill.path === undefined) return
                            openSkillFile(selectedSession.id, selectedSession.cwd, skill.path)
                          }}
                        >
                          {t('workbuddy.skills.open')}
                        </button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
          </>
        )}
        {tab === 'connectors' && (
          <>
            <div className={styles.sectionHeader}>
              <div><span className={styles.sectionLabel}>{t('workbuddy.tab.connectors')}</span><h2>{t('workbuddy.tab.connectors')}</h2></div>
              {canOpenConnectorSettings && <button type="button" className={styles.manageButton} onClick={openConnectorSettings}>{t('workbuddy.connectors.manage')}</button>}
            </div>
            {connectors.status === 'idle' || connectors.status === 'loading' ? <Loading label={t('workbuddy.loading')} /> : null}
            {connectors.status === 'error' ? <Failure message={t('workbuddy.connectors.error', { error: connectors.message })} retryLabel={t('workbuddy.retry')} retry={retryConnectors} /> : null}
            {connectors.status === 'ready' && connectors.value.length === 0 ? <p className={styles.empty}>{t('workbuddy.connectors.empty')}</p> : null}
            {connectors.status === 'ready' && connectors.value.length > 0 ? (
              <div className={styles.connectorList}>
                {connectors.value.map(connector => (
                  <article key={connector.id} className={styles.connectorCard}>
                    <span className={styles.connectorDot} data-state={connector.state} aria-hidden="true" />
                    <div className={styles.connectorInfo}>
                      <strong>{connector.name}</strong>
                      <span>{t(connectorStateKey[connector.state])}</span>
                    </div>
                    <span className={styles.toolCount}>{t('workbuddy.connector.tools', { count: String(connector.tools.length) })}</span>
                    <span className={connector.enabled ? styles.enabled : styles.disabled}>
                      {connector.enabled ? t('workbuddy.connector.enabled') : t('workbuddy.connector.disabled')}
                    </span>
                  </article>
                ))}
              </div>
            ) : null}
          </>
        )}
      </section>
    </main>
  )
}
