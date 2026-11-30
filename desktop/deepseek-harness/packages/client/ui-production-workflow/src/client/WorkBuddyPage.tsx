import * as React from 'react'
import type { PropsLocale, PropsRuntime, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { IconAgentPresetOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { NS, type ProductionWorkflowKey } from './locales.ts'
import styles from './WorkBuddyPage.module.css'

export interface WorkBuddyExpert {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly broken?: string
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

export interface WorkBuddyInjected {
  fetchExperts: () => Promise<readonly WorkBuddyExpert[]>
  fetchSkills: (sessionId: SessionId, signal: AbortSignal) => Promise<readonly WorkBuddySkill[]>
  fetchConnectors: () => Promise<readonly WorkBuddyConnector[]>
  startExpert: (id: string) => void
  openSkillFile: (sessionId: SessionId, cwd: string | undefined, path: string) => void
  openConnectorSettings: () => void
}

type Tab = 'experts' | 'skills' | 'connectors'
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

export type WorkBuddyPageProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & InjectFace<WorkBuddyInjected>

/** WorkBuddy hub over the existing preset, session Skill catalog, and connector settings. */
export function WorkBuddyPage({
  useSessions, t, fetchExperts, fetchSkills, fetchConnectors, startExpert, openSkillFile, openConnectorSettings,
}: WorkBuddyPageProps) {
  const sessions = useSessions(snapshot => snapshot)
  const [tab, setTab] = React.useState<Tab>('experts')
  const [experts, setExperts] = React.useState<LoadState<WorkBuddyExpert>>(EMPTY)
  const [skills, setSkills] = React.useState<LoadState<WorkBuddySkill>>(EMPTY)
  const [connectors, setConnectors] = React.useState<LoadState<WorkBuddyConnector>>(EMPTY)
  const [selectedSessionId, setSelectedSessionId] = React.useState<SessionId>()

  const sessionRows = sessions.ids.flatMap((id) => {
    const session = sessions.byId[id]
    return session === undefined || session.origin === 'subagent' ? [] : [session]
  })
  const activeSession = sessionRows.find(session => (session.retainedBy.mainView ?? 0) > 0)
  const selectedSession = sessionRows.find(session => session.id === selectedSessionId) ?? activeSession ?? sessionRows[0]

  React.useEffect(() => {
    let current = true
    setExperts({ status: 'loading' })
    void fetchExperts().then((value) => {
      if (current) setExperts({ status: 'ready', value })
    }).catch((error) => {
      if (current) setExperts({ status: 'error', message: errorMessage(error) })
    })
    return () => { current = false }
  }, [fetchExperts])

  React.useEffect(() => {
    if (tab !== 'skills' || selectedSession === undefined) return
    const controller = new AbortController()
    setSkills({ status: 'loading' })
    void fetchSkills(selectedSession.id, controller.signal).then((value) => {
      if (!controller.signal.aborted) setSkills({ status: 'ready', value })
    }).catch((error) => {
      if (!controller.signal.aborted) setSkills({ status: 'error', message: errorMessage(error) })
    })
    return () => { controller.abort() }
  }, [fetchSkills, selectedSession?.id, tab])

  React.useEffect(() => {
    if (tab !== 'connectors') return
    let current = true
    setConnectors({ status: 'loading' })
    void fetchConnectors().then((value) => {
      if (current) setConnectors({ status: 'ready', value })
    }).catch((error) => {
      if (current) setConnectors({ status: 'error', message: errorMessage(error) })
    })
    return () => { current = false }
  }, [fetchConnectors, tab])

  const retryExperts = () => {
    setExperts({ status: 'loading' })
    void fetchExperts().then(value => setExperts({ status: 'ready', value }))
      .catch(error => setExperts({ status: 'error', message: errorMessage(error) }))
  }
  const retrySkills = () => {
    if (selectedSession === undefined) return
    setSkills({ status: 'loading' })
    const controller = new AbortController()
    void fetchSkills(selectedSession.id, controller.signal).then(value => setSkills({ status: 'ready', value }))
      .catch(error => setSkills({ status: 'error', message: errorMessage(error) }))
  }
  const retryConnectors = () => {
    setConnectors({ status: 'loading' })
    void fetchConnectors().then(value => setConnectors({ status: 'ready', value }))
      .catch(error => setConnectors({ status: 'error', message: errorMessage(error) }))
  }

  const tabs: readonly { id: Tab; label: string }[] = [
    { id: 'experts', label: t('workbuddy.tab.experts') },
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
          <span className={styles.eyebrow}>WORKBUDDY</span>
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
                            if (selectedSession === undefined || skill.path === undefined) return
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
              <button type="button" className={styles.manageButton} onClick={openConnectorSettings}>{t('workbuddy.connectors.manage')}</button>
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
