import { useEffect, useRef, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkBuddyWorkspaceLink, WorkBuddyWorkspaceLinksPage } from './WorkBuddyPage.tsx'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type LocalWorkspace = { readonly workspaceId: string; readonly title: string }
type LinkState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly items: readonly WorkBuddyWorkspaceLink[]; readonly nextCursor: string | null }

export function ProjectWorkspaceLauncher({
  projectId,
  localWorkspaces,
  localWorkspacesReady,
  fetchLinks,
  openWorkspace,
  t,
}: {
  readonly projectId: string
  readonly localWorkspaces: readonly LocalWorkspace[]
  readonly localWorkspacesReady: boolean
  readonly fetchLinks: (
    projectId: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<WorkBuddyWorkspaceLinksPage>
  readonly openWorkspace: (workspaceId: string) => Promise<void>
  readonly t: PropsLocale<typeof NS>['t']
}) {
  const [state, setState] = useState<LinkState>({ status: 'loading' })
  const [revision, setRevision] = useState(0)
  const [moreLoading, setMoreLoading] = useState(false)
  const [openError, setOpenError] = useState('')
  const [openingWorkspaceId, setOpeningWorkspaceId] = useState<string>()
  const moreRequest = useRef<AbortController | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      moreRequest.current?.abort()
      moreRequest.current = null
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    moreRequest.current?.abort()
    moreRequest.current = null
    setState({ status: 'loading' })
    setMoreLoading(false)
    setOpenError('')
    void fetchLinks(projectId, null, controller.signal).then((page) => {
      if (!controller.signal.aborted && mounted.current) {
        setState({
          status: 'ready',
          items: page.items.filter(link => link.projectId === projectId),
          nextCursor: page.nextCursor,
        })
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted && mounted.current) {
        setState({ status: 'error', message: errorMessage(failure) })
      }
    })
    return () => {
      controller.abort()
      moreRequest.current?.abort()
      moreRequest.current = null
    }
  }, [fetchLinks, projectId, revision])

  const loadMore = () => {
    if (state.status !== 'ready' || !state.nextCursor || moreLoading) return
    const cursor = state.nextCursor
    const controller = new AbortController()
    moreRequest.current?.abort()
    moreRequest.current = controller
    setMoreLoading(true)
    setOpenError('')
    void fetchLinks(projectId, cursor, controller.signal).then((page) => {
      if (controller.signal.aborted || !mounted.current) return
      setState((current) => {
        if (current.status !== 'ready') return current
        const seen = new Set(current.items.map(link => link.workspaceId))
        return {
          status: 'ready',
          items: [
            ...current.items,
            ...page.items.filter(link => link.projectId === projectId && !seen.has(link.workspaceId)),
          ],
          nextCursor: page.nextCursor,
        }
      })
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted && mounted.current) setOpenError(errorMessage(failure))
    }).finally(() => {
      if (moreRequest.current === controller) moreRequest.current = null
      if (mounted.current && !controller.signal.aborted) setMoreLoading(false)
    })
  }

  const open = (workspaceId: string) => {
    if (openingWorkspaceId !== undefined) return
    setOpeningWorkspaceId(workspaceId)
    setOpenError('')
    void openWorkspace(workspaceId).catch((failure: unknown) => {
      if (mounted.current) setOpenError(errorMessage(failure))
    }).finally(() => {
      if (mounted.current) setOpeningWorkspaceId(undefined)
    })
  }

  const availableLinks = state.status === 'ready'
    ? state.items.filter(link => link.projectAvailable)
    : []
  const localById = new Map(localWorkspaces.map(workspace => [workspace.workspaceId, workspace]))
  const localLinks = localWorkspacesReady
    ? availableLinks.flatMap((link) => {
      const workspace = localById.get(link.workspaceId)
      return workspace ? [{ link, workspace }] : []
    })
    : []
  const missingLocalWorkspaceCount = localWorkspacesReady
    ? availableLinks.length - localLinks.length
    : 0

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.projectWorkspaceLinks')}>
    <h3>{t('collaboration.projectWorkspaceLinks')}</h3>
    {state.status === 'loading' && <p role="status">{t('collaboration.projectWorkspaceLoading')}</p>}
    {state.status === 'error' && <div>
      <p role="alert" className={styles.errorBanner}>{t('collaboration.projectWorkspaceError', { error: state.message })}</p>
      <button type="button" className={styles.secondaryButton} onClick={() => { setRevision(value => value + 1) }}>
        {t('collaboration.retrySearch')}
      </button>
    </div>}
    {state.status === 'ready' && availableLinks.length === 0 &&
      <p>{t('collaboration.projectWorkspaceNone')}</p>}
    {state.status === 'ready' && availableLinks.length > 0 && !localWorkspacesReady &&
      <p role="status">{t('collaboration.projectWorkspaceLoadingLocal')}</p>}
    {state.status === 'ready' && missingLocalWorkspaceCount > 0 &&
      <p role="status">{t('collaboration.projectWorkspaceMissingLocal')}</p>}
    {localLinks.map(({ link, workspace }) => <div key={link.workspaceId}>
      <button type="button" className={styles.secondaryButton}
        disabled={openingWorkspaceId !== undefined}
        aria-busy={openingWorkspaceId === link.workspaceId || undefined}
        onClick={() => { open(link.workspaceId) }}>
        {openingWorkspaceId === link.workspaceId
          ? t('collaboration.projectWorkspaceOpening')
          : t('collaboration.projectWorkspaceOpen', { workspace: workspace.title })}
      </button>
    </div>)}
    {openError && <p role="alert" className={styles.errorBanner}>
      {t('collaboration.projectWorkspaceError', { error: openError })}
    </p>}
    {state.status === 'ready' && state.nextCursor && <button type="button"
      className={styles.secondaryButton} disabled={moreLoading} aria-busy={moreLoading || undefined}
      onClick={loadMore}>
      {t(moreLoading ? 'collaboration.projectWorkspaceLoading' : 'collaboration.projectWorkspaceMore')}
    </button>}
  </section>
}

function errorMessage(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}
