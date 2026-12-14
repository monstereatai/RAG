import { parseOperationsProjectLink, type OperationsProjectReference } from './operations-project-reference.ts'
import { parseCommerceProjectLink, type CommerceProjectReference } from './commerce-project-reference.ts'
import { ProjectEcommerceReports } from './ProjectEcommerceReports.tsx'
import { ProjectAnalytics } from './ProjectAnalytics.tsx'
import { ProjectOperations } from './ProjectOperations.tsx'
import { ProjectWorkflowFollowups } from './ProjectWorkflowFollowups.tsx'
import { ProjectSandbox } from './ProjectSandbox.tsx'
import { ProjectVersionProposals } from './ProjectVersionProposals.tsx'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { followGroupMessages, messagesAfterCursor } from './group-message-stream.ts'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSearchResultItem } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkBuddyDocumentPreview, WorkBuddyKnowledgeSearchPage } from './KnowledgeCenter.tsx'
import type { WorkBuddyWorkspaceLinksPage } from './WorkBuddyPage.tsx'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { ProjectCodingTaskDetail, ProjectCodingTaskForm } from './ProjectCodingTask.tsx'
import { saveArtifactDownload } from './artifact-download.ts'
import { WorkflowArtifactCenter } from './WorkflowArtifactCenter.tsx'
import { SessionRetry } from './TaskCenterLogin.tsx'
import { ProjectWorkspaceLauncher } from './ProjectWorkspaceLauncher.tsx'
import type { NS } from './locales.ts'
import styles from './TaskCenterPage.module.css'
import collaborationStyles from './CollaborationPanel.module.css'

type Remote = Context['remote']['ragAgentOps']
export interface CollaborationPanelInjected {
  remoteSession: Remote['collaborationSession']
  notifications: Remote['collaborationNotifications']
  readNotification: Remote['collaborationReadNotification']
  remoteLogin: Remote['collaborationLogin']
  remoteLogout: Remote['collaborationLogout']
  remoteList: Remote['collaborationList']
  searchResources: Remote['collaborationSearchResources']
  searchMessages: Remote['collaborationSearchMessages']
  searchTasks: Remote['collaborationSearchTasks']
  searchArtifacts: Remote['collaborationSearchArtifacts']
  localWorkspaceList: Context['workspaces']['list']
  fetchProjectWorkspaceLinks: (
    projectId: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<WorkBuddyWorkspaceLinksPage>
  openWorkspace: (workspaceId: string, prompt?: string) => Promise<void>
  searchKnowledge: (query: string, cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyKnowledgeSearchPage>
  fetchKnowledgeDocument: (projectId: string, docId: string, cursor: string | null, signal: AbortSignal) => Promise<WorkBuddyDocumentPreview>
  searchSessions: (query: string, signal: AbortSignal) => Promise<{
    items: readonly SessionSearchResultItem[]
    hasMore: boolean
  }>
  openSession: (sessionId: SessionSearchResultItem['sessionId'], seq: SessionSearchResultItem['seq']) => void
  searchFocusRequest: SnapshotStore<number>
  workflowList: Remote['collaborationWorkflowList']
  workflowApprovals: Remote['collaborationWorkflowApprovals']
  remoteCreate: Remote['collaborationCreate']
  remoteMessage: Remote['collaborationMessage']
  projectSources: Remote['collaborationProjectSources']
  projectSource: Remote['collaborationProjectSource']
  messageProject: Remote['collaborationMessageProject']
  projectChoices: Remote['collaborationProjectChoices']
  remoteMessages: Remote['collaborationMessages']
  messagePrefs: Remote['collaborationMessagePrefs']
  patchMessagePrefs: Remote['collaborationPatchMessagePrefs']
  remoteMessageStream: Remote['collaborationMessageStream']
  agentResults: Remote['collaborationAgentResults']
  remoteAttachment: Remote['collaborationAttachment']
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
  artifactCenter: Remote['collaborationArtifactCenter']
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

type Mention =
  | { userId: string; start: number; end: number }
  | { kind: 'agent'; agentId: string; label: string; start: number; end: number }
type MentionTarget = { key: string; kind: 'human' | 'agent'; id: string; label: string }
function mentionDirectoryLabelsFrom(value: unknown): ReadonlyMap<string, string> {
  if (!value || typeof value !== 'object' || !Array.isArray((value as Record<string, unknown>).items)) return new Map()
  const labels = new Map<string, string>()
  for (const item of (value as { items: unknown[] }).items) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if ((row.kind !== 'human' && row.kind !== 'agent') || typeof row.id !== 'string'
      || typeof row.label !== 'string') continue
    const label = row.label.trim()
    if (!label || label.length > 64 || /[\r\n]/.test(label)) continue
    labels.set(`${row.kind}:${row.id}`, label)
  }
  return labels
}
type Employee = { id: string; username: string }
type Member = { id: string; memberId?: string; userId?: string; role: string; memberType?: string }
export type Entry = {
  id: string
  name: string
  status: string
  type: string
  unreadCount?: number
  muted?: boolean
  messagePrefsAvailable?: boolean
}
type Message = {
  mentions?: Array<{ agentId?: string; agentVersion?: number }>
  attachmentRefs?: string[]
  id: string
  content: string
  senderId: string
  sequence: string
  replyToMessageId: string | null
  projectId: string | null
}
type MessageSearchHit = {
  id: string
  groupId: string
  groupName: string
  groupType: string
  sequence: string
  projectId: string | null
  createdAt: string
  excerpt: string
}
type ArtifactSearchHit = {
  id: string
  title: string
  status: string
  kind: string
  threadId: string
  projectId: string
  projectName: string
  createdAt: string
  downloadable: boolean
}
type TaskSearchHit = {
  id: string
  title: string
  status: string
  taskType: string
  threadId: string
  projectId: string
  projectName: string
  projectType: 'production' | 'ecommerce' | 'analytics' | 'operations'
  createdAt: string
}
type WorkflowTaskTarget = { projectId: string; threadId: string; taskId: string }
type CollaborationSearchItem =
  | { kind: 'resource'; section: 'groups' | 'projects'; entry: Entry }
  | { kind: 'message'; entry: Entry; hit: MessageSearchHit }
  | { kind: 'artifact'; artifact: ArtifactSearchHit }
  | { kind: 'task'; hit: TaskSearchHit }
  | { kind: 'knowledge'; hit: WorkBuddyKnowledgeSearchPage['items'][number] }
  | { kind: 'session'; hit: SessionSearchResultItem }
type CollaborationSearchSourceResult = { items: CollaborationSearchItem[]; error?: string; nextCursor?: string | null; unavailableProjectCount?: number }
type KnowledgeSearchPreview =
  | { status: 'loading'; hit: WorkBuddyKnowledgeSearchPage['items'][number] }
  | { status: 'error'; hit: WorkBuddyKnowledgeSearchPage['items'][number]; message: string }
  | { status: 'ready'; hit: WorkBuddyKnowledgeSearchPage['items'][number]; document: WorkBuddyDocumentPreview }
type MessagePrefs = {
  pinnedMessageIds: string[]
  muted: boolean
  unreadCursor?: string
  updatedAt: string
  available?: boolean
}
type MessagePrefsPatch = { pinMessageId?: string; unpinMessageId?: string; muted?: boolean; unreadCursor?: string | null }
type Page<T> = { items: T[]; nextCursor: string | null }
type ApprovalWorkflow = {
  threadId: string
  projectId: string
  collaborationProjectId: string
  status: 'pending_approval'
  pendingApprovalRoles?: string[]
  updatedAt?: string
}

function approvalWorkflowsFrom(value: unknown): ApprovalWorkflow[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>).items)
      ? (value as { items: unknown[] }).items
      : []
  return rows.flatMap((row): ApprovalWorkflow[] => {
    if (!row || typeof row !== 'object') return []
    const item = row as Record<string, unknown>
    if (item.status !== 'pending_approval' || typeof item.threadId !== 'string'
      || typeof item.projectId !== 'string' || typeof item.collaborationProjectId !== 'string') return []
    return [{
      threadId: item.threadId,
      projectId: item.projectId,
      collaborationProjectId: item.collaborationProjectId,
      status: 'pending_approval',
      ...(Array.isArray(item.pendingApprovalRoles)
        ? { pendingApprovalRoles: item.pendingApprovalRoles.filter((role): role is string => typeof role === 'string') }
        : {}),
      ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
    }]
  })
}

function approvalPageFrom(value: unknown): { items: ApprovalWorkflow[]; nextCursor: string | null } {
  if (!value || typeof value !== 'object') return { items: [], nextCursor: null }
  const page = value as Record<string, unknown>
  return {
    items: approvalWorkflowsFrom(value),
    nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null,
  }
}

export function messageSearchHitsFrom(value: unknown): MessageSearchHit[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((row): MessageSearchHit[] => {
    if (!row || typeof row !== 'object') return []
    const item = row as Record<string, unknown>
    if (typeof item.id !== 'string' || !item.id || typeof item.groupId !== 'string' || !item.groupId
      || typeof item.groupName !== 'string' || typeof item.groupType !== 'string'
      || typeof item.sequence !== 'string' || !/^\d+$/.test(item.sequence)
      || (item.projectId !== null && typeof item.projectId !== 'string')
      || typeof item.createdAt !== 'string' || typeof item.excerpt !== 'string') return []
    return [{
      id: item.id,
      groupId: item.groupId,
      groupName: item.groupName,
      groupType: item.groupType,
      sequence: item.sequence,
      projectId: item.projectId,
      createdAt: item.createdAt,
      excerpt: item.excerpt,
    }]
  })
}

function taskSearchHitsFrom(value: unknown): TaskSearchHit[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as Record<string, unknown>).items)) return []
  return (value as { items: unknown[] }).items.flatMap((row): TaskSearchHit[] => {
    if (!row || typeof row !== 'object') return []
    const item = row as Record<string, unknown>
    if (typeof item.id !== 'string' || typeof item.title !== 'string' || typeof item.status !== 'string'
      || typeof item.taskType !== 'string' || typeof item.threadId !== 'string' || typeof item.projectId !== 'string'
      || typeof item.projectName !== 'string' || typeof item.createdAt !== 'string'
      || !['production', 'ecommerce', 'analytics', 'operations'].includes(String(item.projectType))) return []
    return [{
      id: item.id,
      title: item.title,
      status: item.status,
      taskType: item.taskType,
      threadId: item.threadId,
      projectId: item.projectId,
      projectName: item.projectName,
      projectType: item.projectType as TaskSearchHit['projectType'],
      createdAt: item.createdAt,
    }]
  })
}

function mergeApprovalWorkflows(...groups: ApprovalWorkflow[][]): ApprovalWorkflow[] {
  const byThread = new Map<string, ApprovalWorkflow>()
  for (const item of groups.flat()) byThread.set(item.threadId, item)
  return [...byThread.values()]
}

function isSequenceAtOrBefore(sequence: string, cursor: string | undefined): boolean {
  return Boolean(cursor && /^\d+$/.test(sequence) && /^\d+$/.test(cursor) && BigInt(sequence) <= BigInt(cursor))
}

export function GroupEntrySummary({ entry, section, t }: {
  entry: Entry
  section: 'groups' | 'projects'
  t: PropsLocale<typeof NS>['t']
}) {
  const unreadCount = entry.unreadCount ?? 0
  const metadata: string[] = []
  if (section === 'groups' && entry.messagePrefsAvailable === false) {
    metadata.push(t('collaboration.messagePrefsUnavailable'))
  } else if (section === 'groups') {
    if (entry.muted) metadata.push(t('collaboration.groupMuted'))
    if (unreadCount > 0) {
      metadata.push(t('collaboration.unreadMessages', { count: String(unreadCount) }))
    }
  }
  return <>
    <span className={styles.projectName}>{entry.name}{entry.status === 'archived' ? ` · ${t('collaboration.archived')}` : ''}</span>
    {metadata.length > 0 && <span className={styles.projectMeta}>{metadata.join(' · ')}</span>}
  </>
}

function groupEntryAriaLabel(entry: Entry, t: PropsLocale<typeof NS>['t']): string {
  if (entry.messagePrefsAvailable === false) {
    return [entry.name, t('collaboration.messagePrefsUnavailable')].join(', ')
  }
  return [
    entry.name,
    entry.unreadCount
      ? t('collaboration.unreadMessages', { count: String(entry.unreadCount) })
      : '',
    entry.muted ? t('collaboration.groupMuted') : '',
  ].filter(Boolean).join(', ')
}

async function resultValue<T>(request: Promise<{ ok: boolean; value?: T; error?: unknown }>): Promise<T> {
  const result = await request
  if (!result.ok) {
    const message = (result.error as { message?: string } | undefined)?.message
    throw new Error(message ?? String(result.error))
  }
  return result.value as T
}

async function settleSearchSource(request: Promise<CollaborationSearchItem[]>): Promise<CollaborationSearchSourceResult> {
  try {
    return { items: await request }
  } catch (failure: unknown) {
    return { items: [], error: String(failure) }
  }
}

export function CollaborationPanel({
  t, notifications, readNotification, remoteSession, remoteLogin, remoteLogout, workflowList, workflowApprovals, artifactCenter,
  searchResources, searchMessages, searchTasks, searchArtifacts, fetchProjectWorkspaceLinks,
  localWorkspaceList, openWorkspace, searchKnowledge, fetchKnowledgeDocument,
  searchSessions, openSession, searchFocusRequest,
  remoteList, remoteCreate, remoteMessage, remoteMessages, messagePrefs, patchMessagePrefs, remoteMessageStream,
  agentResults, remoteAttachment, remoteSend,
  ecommerce, analytics, operations, readProject, messageProject, projectChoices, projectSources, projectSource, profile,
  members, directory, setMember, groupProjects, groupDefault, setGroupDefault, projectGroups, linkGroup, unlinkGroup,
  resources, latestWorkflowRun, workflowOutputs, workflowArtifact, versionProposals, sandbox, followups, codingTask,
  workflowApproval, workflowAction, startProjectWorkflow, resourceLocation, candidates, setResource,
}: InjectFace<CollaborationPanelInjected> & PropsLocale<typeof NS>) {
  const focusRequest = useSyncExternalStore(
    searchFocusRequest.subscribe,
    searchFocusRequest.getSnapshot,
    searchFocusRequest.getSnapshot,
  )
  const subscribeWorkspaces = useCallback(
    (listener: () => void) => localWorkspaceList.subscribe(listener),
    [localWorkspaceList],
  )
  const readWorkspaces = useCallback(() => localWorkspaceList.getSnapshot(), [localWorkspaceList])
  const localWorkspaceSnapshot = useSyncExternalStore(subscribeWorkspaces, readWorkspaces, readWorkspaces)
  const [authenticated, setAuthenticated] = useState<boolean>()
  const [sessionFailed, setSessionFailed] = useState(false)
  const [sessionAttempt, setSessionAttempt] = useState(0)
  const [userId, setUserId] = useState('')
  const [section, setSection] = useState<'groups' | 'projects'>('groups')
  const [approvalCenter, setApprovalCenter] = useState(false)
  const [showArtifactCenter, setShowArtifactCenter] = useState(false)
  const [approvalWorkflows, setApprovalWorkflows] = useState<ApprovalWorkflow[]>([])
  const [approvalLoading, setApprovalLoading] = useState(false)
  const [approvalError, setApprovalError] = useState('')
  const [selectedApproval, setSelectedApproval] = useState<ApprovalWorkflow>()
  const [approvalRevision, setApprovalRevision] = useState(0)
  const [approvalPageCursor, setApprovalPageCursor] = useState<string | null>(null)
  const [approvalNextCursor, setApprovalNextCursor] = useState<string | null>(null)
  const [resourceSearch, setResourceSearch] = useState('')
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const searchResultRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [searchResultFocusIndex, setSearchResultFocusIndex] = useState(0)
  const [resourceSearchRevision, setResourceSearchRevision] = useState(0)
  const [artifactCenterSearch, setArtifactCenterSearch] = useState<string>()
  const [artifactCenterTarget, setArtifactCenterTarget] = useState<string>()
  const [messageSearchTarget, setMessageSearchTarget] = useState<{ groupId: string; messageId: string }>()
  const [workflowTaskTarget, setWorkflowTaskTarget] = useState<WorkflowTaskTarget>()
  const [knowledgePreview, setKnowledgePreview] = useState<KnowledgeSearchPreview>()
  const knowledgePreviewRequest = useRef<AbortController | null>(null)
  const knowledgeSearchMoreRequest = useRef<AbortController | null>(null)
  const [resourceSearchState, setResourceSearchState] = useState<
    | { status: 'loading' }
    | {
      status: 'ready'
      items: CollaborationSearchItem[]
      enterpriseSearchUnavailable: boolean
      sessionSearchUnavailable: boolean
      sessionSearchHasMore: boolean
      knowledgeSearchUnavailable: boolean
      taskSearchUnavailable: boolean
      knowledgeCursor: string | null
      knowledgeHasMore: boolean
      knowledgeUnavailableProjectCount: number
      knowledgeMoreLoading: boolean
      knowledgeMoreError: string | null
    }
    | { status: 'error'; message: string }
  >()
  const [entries, setEntries] = useState<Page<Entry>>()
  const [active, setActive] = useState<Entry>()
  const [projectOrigin, setProjectOrigin] = useState<Entry>()
  const [commerceReference, setCommerceReference] = useState<CommerceProjectReference>()
  const [operationsReference, setOperationsReference] = useState<OperationsProjectReference>()
  const initialLink = useRef(
    parseOperationsProjectLink('/' + globalThis.location.search) ?? parseCommerceProjectLink('/' + globalThis.location.search),
  )

  function focusSearchResult(index: number) {
    const items = resourceSearchState?.status === 'ready' ? resourceSearchState.items : []
    if (items.length === 0) return
    const nextIndex = (index + items.length) % items.length
    setSearchResultFocusIndex(nextIndex)
    searchResultRefs.current[nextIndex]?.focus()
  }

  function onSearchInputKeyDown(event: { key: string; preventDefault(): void }) {
    if (event.key === 'ArrowDown' && resourceSearchState?.status === 'ready') {
      event.preventDefault()
      focusSearchResult(0)
    }
  }

  function onSearchResultKeyDown(event: { key: string; preventDefault(): void }, index: number) {
    const count = resourceSearchState?.status === 'ready' ? resourceSearchState.items.length : 0
    if (count === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusSearchResult(index + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusSearchResult(index - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusSearchResult(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusSearchResult(count - 1)
    }
  }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [revision, setRevision] = useState(0)
  const requestBusy = useRef(false)

  useEffect(() => {
    if (focusRequest === 0) return
    setApprovalCenter(false)
    setShowArtifactCenter(false)
    setCreating(false)
    const frame = window.requestAnimationFrame(() => { searchInputRef.current?.focus() })
    return () => { window.cancelAnimationFrame(frame) }
  }, [focusRequest])

  useEffect(() => () => {
    knowledgePreviewRequest.current?.abort()
    knowledgeSearchMoreRequest.current?.abort()
  }, [])

  useEffect(() => {
    let alive = true
    void resultValue(remoteSession()).then(({ configured }) => {
      if (alive) setAuthenticated(configured)
    }).catch(() => {
      if (alive) setSessionFailed(true)
    })
    return () => { alive = false }
  }, [remoteSession, sessionAttempt])

  useEffect(() => {
    if (!authenticated) return
    const controller = new AbortController()
    void resultValue(profile(controller.signal)).then((value) => {
      if (!controller.signal.aborted) setUserId(value.userId)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => { controller.abort() }
  }, [authenticated, profile])

  useEffect(() => {
    if (!authenticated || approvalCenter || showArtifactCenter || resourceSearch.trim().length >= 2) return
    const controller = new AbortController()
    void resultValue(remoteList(section, null, controller.signal)).then((value) => {
      if (!controller.signal.aborted) setEntries(value as Page<Entry>)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    })
    return () => { controller.abort() }
  }, [authenticated, approvalCenter, showArtifactCenter, section, revision, remoteList, resourceSearch])

  useEffect(() => {
    if (!authenticated || !approvalCenter) return
    const controller = new AbortController()
    setApprovalLoading(true)
    setApprovalError('')
    setApprovalNextCursor(null)
    const ownApprovals = approvalPageCursor === null
      ? resultValue(workflowList(controller.signal)).catch((failure: unknown) => {
        if (!controller.signal.aborted) setApprovalError(String(failure))
        return []
      })
      : Promise.resolve<unknown>([])
    void Promise.all([
      ownApprovals,
      resultValue(workflowApprovals(approvalPageCursor, controller.signal)).catch((failure: unknown) => {
        if (!controller.signal.aborted) setApprovalError(String(failure))
        return { items: [], nextCursor: null }
      }),
    ]).then(([ownValue, teamValue]) => {
      if (controller.signal.aborted) return
      const page = approvalPageFrom(teamValue)
      setApprovalWorkflows((current) => mergeApprovalWorkflows(
        approvalPageCursor === null ? approvalWorkflowsFrom(ownValue) : current,
        page.items,
      ))
      setApprovalNextCursor(page.nextCursor)
    }).finally(() => {
      if (!controller.signal.aborted) setApprovalLoading(false)
    })
    return () => { controller.abort() }
  }, [authenticated, approvalCenter, approvalPageCursor, approvalRevision, workflowApprovals, workflowList])

  useEffect(() => {
    const query = resourceSearch.trim()
    if (!authenticated || approvalCenter || showArtifactCenter || query.length < 2) {
      setResourceSearchState(undefined)
      return
    }
    const controller = new AbortController()
    setResourceSearchState({ status: 'loading' })
    const localSessions: Promise<CollaborationSearchSourceResult & { hasMore: boolean }> = searchSessions(query, controller.signal).then((page) => ({
      items: page.items.map((hit): CollaborationSearchItem => ({ kind: 'session', hit })),
      hasMore: page.hasMore,
    })).catch((failure: unknown) => ({ items: [] as CollaborationSearchItem[], error: String(failure), hasMore: false }))
    const resourceSearches = (['groups', 'projects'] as const).map(kind => settleSearchSource(
      resultValue(searchResources(kind, query, controller.signal)).then((value) => {
        const page = value as Page<Entry>
        return page.items.map(entry => ({ kind: 'resource' as const, section: kind, entry }))
      }),
    ))
    const messageSearch = settleSearchSource(
      resultValue(searchMessages(query, controller.signal)).then(value =>
        messageSearchHitsFrom(value).map(hit => ({
          kind: 'message' as const,
          hit,
          entry: { id: hit.groupId, name: hit.groupName, type: hit.groupType, status: 'active' },
        })),
      ),
    )
    const artifactSearch = settleSearchSource(
      resultValue(searchArtifacts(query, null, controller.signal)).then(value => {
        const rows = value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)
          ? (value as { items: unknown[] }).items
          : []
        return rows.flatMap((row): CollaborationSearchItem[] => {
          if (!row || typeof row !== 'object') return []
          const item = row as Record<string, unknown>
          if (typeof item.id !== 'string' || typeof item.title !== 'string'
            || typeof item.status !== 'string' || typeof item.kind !== 'string'
            || typeof item.threadId !== 'string' || typeof item.projectId !== 'string'
            || typeof item.projectName !== 'string') return []
          return [{
            kind: 'artifact',
            artifact: {
              id: item.id,
              title: item.title,
              status: item.status,
              kind: item.kind,
              threadId: item.threadId,
              projectId: item.projectId,
              projectName: item.projectName,
              createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
              downloadable: item.downloadable === true,
            },
          }]
        })
      }),
    )
    const taskSearch = settleSearchSource(
      resultValue(searchTasks(query, null, controller.signal)).then(value =>
        taskSearchHitsFrom(value).map((hit): CollaborationSearchItem => ({ kind: 'task', hit })),
      ),
    )
    const knowledgeSearch: Promise<CollaborationSearchSourceResult> = searchKnowledge(query, null, controller.signal).then(page => ({
      items: page.items.map((hit): CollaborationSearchItem => ({ kind: 'knowledge', hit })),
      nextCursor: page.nextCursor,
      unavailableProjectCount: page.unavailableProjectCount,
    })).catch((failure: unknown) => ({
      items: [] as CollaborationSearchItem[],
      error: String(failure),
      nextCursor: null,
      unavailableProjectCount: 0,
    }))
    const enterpriseSearches: Promise<CollaborationSearchSourceResult[]> = Promise.all([
      ...resourceSearches,
      messageSearch,
      artifactSearch,
      knowledgeSearch,
      taskSearch,
    ])
    void Promise.all([enterpriseSearches, localSessions]).then(([enterpriseSources, sessionPage]) => {
      if (controller.signal.aborted) return
      const enterpriseErrors = enterpriseSources.flatMap(source => source.error ? [source.error] : [])
      if (enterpriseErrors.length === enterpriseSources.length && sessionPage.error) {
        setResourceSearchState({ status: 'error', message: enterpriseErrors[0] ?? sessionPage.error })
        return
      }
      const enterpriseItems = enterpriseSources.flatMap(source => source.items)
      const knowledgeSource = enterpriseSources[4]
      setResourceSearchState({
        status: 'ready',
        items: [...sessionPage.items, ...enterpriseItems],
        enterpriseSearchUnavailable: enterpriseErrors.length > 0,
        sessionSearchUnavailable: Boolean(sessionPage.error),
        sessionSearchHasMore: sessionPage.hasMore,
        knowledgeSearchUnavailable: Boolean(knowledgeSource?.error) || (knowledgeSource?.unavailableProjectCount ?? 0) > 0,
        taskSearchUnavailable: Boolean(enterpriseSources[5]?.error),
        knowledgeCursor: knowledgeSource?.nextCursor ?? null,
        knowledgeHasMore: knowledgeSource?.nextCursor != null,
        knowledgeUnavailableProjectCount: knowledgeSource?.unavailableProjectCount ?? 0,
        knowledgeMoreLoading: false,
        knowledgeMoreError: null,
      })
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setResourceSearchState({ status: 'error', message: String(failure) })
    })
    return () => {
      controller.abort()
      knowledgeSearchMoreRequest.current?.abort()
    }
  }, [
    authenticated, approvalCenter, showArtifactCenter, resourceSearch, resourceSearchRevision,
    searchResources, searchMessages, searchTasks, searchArtifacts, searchKnowledge, searchSessions,
  ])

  useEffect(() => {
    const link = initialLink.current
    if (!authenticated || !link) return
    const controller = new AbortController()
    void resultValue(readProject(link.projectId, controller.signal)).then((project) => {
      if (controller.signal.aborted) return
      initialLink.current = undefined
      setSection('projects')
      setApprovalCenter(false)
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
    const username = fields.get('username')
    const password = fields.get('password')
    void run(async () => {
      await resultValue(remoteLogin(
        typeof username === 'string' ? username.trim() : '',
        typeof password === 'string' ? password : '',
      ))
      setAuthenticated(true)
    })
  }

  function switchSection(next: 'groups' | 'projects', entry?: Entry) {
    if ((!entry && next === section && !approvalCenter && !showArtifactCenter && !resourceSearch.trim()) || busy) return
    setSection(next)
    setApprovalCenter(false)
    setShowArtifactCenter(false)
    setSelectedApproval(undefined)
    setActive(entry)
    setCommerceReference(undefined)
    setOperationsReference(undefined)
    setMessageSearchTarget(undefined)
    setWorkflowTaskTarget(undefined)
    setEntries(undefined)
    setResourceSearch('')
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

  function loadMoreKnowledge() {
    const current = resourceSearchState
    const query = resourceSearch.trim()
    if (current?.status !== 'ready' || !current.knowledgeCursor || current.knowledgeMoreLoading || query.length < 2) return
    knowledgeSearchMoreRequest.current?.abort()
    const controller = new AbortController()
    knowledgeSearchMoreRequest.current = controller
    const cursor = current.knowledgeCursor
    setResourceSearchState(value => value?.status === 'ready'
      ? { ...value, knowledgeMoreLoading: true, knowledgeMoreError: null }
      : value)
    void searchKnowledge(query, cursor, controller.signal).then(page => {
      if (controller.signal.aborted) return
      setResourceSearchState(value => {
        if (value?.status !== 'ready') return value
        const seen = new Set(value.items.flatMap(item => item.kind === 'knowledge'
          ? [`${item.hit.projectId}:${item.hit.docId}:${item.hit.chunkId}`]
          : []))
        const additions = page.items
          .filter(hit => !seen.has(`${hit.projectId}:${hit.docId}:${hit.chunkId}`))
          .map((hit): CollaborationSearchItem => ({ kind: 'knowledge', hit }))
        return {
          ...value,
          items: [...value.items, ...additions],
          knowledgeCursor: page.nextCursor,
          knowledgeHasMore: page.nextCursor !== null,
          knowledgeSearchUnavailable: value.knowledgeSearchUnavailable || page.unavailableProjectCount > 0,
          knowledgeUnavailableProjectCount: value.knowledgeUnavailableProjectCount + page.unavailableProjectCount,
          knowledgeMoreLoading: false,
          knowledgeMoreError: null,
        }
      })
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return
      setResourceSearchState(value => value?.status === 'ready'
        ? { ...value, knowledgeMoreLoading: false, knowledgeMoreError: String(failure) }
        : value)
    }).finally(() => {
      if (knowledgeSearchMoreRequest.current === controller) knowledgeSearchMoreRequest.current = null
    })
  }

  function openKnowledgePreview(hit: WorkBuddyKnowledgeSearchPage['items'][number]) {
    knowledgePreviewRequest.current?.abort()
    const controller = new AbortController()
    knowledgePreviewRequest.current = controller
    setKnowledgePreview({ status: 'loading', hit })
    void fetchKnowledgeDocument(hit.projectId, hit.docId, null, controller.signal).then(document => {
      if (!controller.signal.aborted) setKnowledgePreview({ status: 'ready', hit, document })
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setKnowledgePreview({ status: 'error', hit, message: String(failure) })
    }).finally(() => {
      if (knowledgePreviewRequest.current === controller) knowledgePreviewRequest.current = null
    })
  }

  function closeKnowledgePreview() {
    knowledgePreviewRequest.current?.abort()
    knowledgePreviewRequest.current = null
    setKnowledgePreview(undefined)
  }

  const resourceSearchHasFailure = resourceSearchState?.status === 'ready'
    && (resourceSearchState.enterpriseSearchUnavailable
      || resourceSearchState.sessionSearchUnavailable
      || resourceSearchState.knowledgeMoreError
      || resourceSearchState.taskSearchUnavailable)
  const emptyResourceSearchHasFailure = resourceSearchState?.status === 'ready'
    && (resourceSearchHasFailure || resourceSearchState.knowledgeSearchUnavailable)

  if (sessionFailed) return <SessionRetry t={t} retry={() => {
    setSessionFailed(false)
    setSessionAttempt(value => value + 1)
  }} />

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
        setApprovalWorkflows([])
        setSelectedApproval(undefined)
        setApprovalCenter(false)
        setShowArtifactCenter(false)
      })}>{t('collaboration.logout')}</button>
    </header>
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    <div className={collaborationStyles.workspace}>
      <aside className={collaborationStyles.sidebar}>
        <div className={collaborationStyles.actions}>
          {(['groups', 'projects'] as const).map((value) => <button
            key={value} type="button" className={styles.secondaryButton} aria-pressed={value === section && !approvalCenter && !showArtifactCenter} disabled={busy}
            onClick={() => {
              if (value === section && !approvalCenter && !showArtifactCenter) return
              setProjectOrigin(undefined)
              switchSection(value)
            }}
          >{t(value === 'groups' ? 'collaboration.groups' : 'collaboration.projects')}</button>)}
          <button type="button" className={styles.secondaryButton} aria-pressed={approvalCenter} disabled={busy}
            onClick={() => {
              setApprovalPageCursor(null)
              setApprovalCenter(true)
              setShowArtifactCenter(false)
              setCreating(false)
              setActive(undefined)
              setProjectOrigin(undefined)
              setSelectedApproval(undefined)
              setEntries(undefined)
              setError('')
              setApprovalError('')
            }}>{t('collaboration.approvalCenter')}</button>
          <button type="button" className={styles.secondaryButton} aria-pressed={showArtifactCenter} disabled={busy}
            onClick={() => {
              setShowArtifactCenter(true)
              setArtifactCenterSearch(undefined)
              setArtifactCenterTarget(undefined)
              setApprovalCenter(false)
              setCreating(false)
              setActive(undefined)
              setProjectOrigin(undefined)
              setSelectedApproval(undefined)
              setEntries(undefined)
              setError('')
              setApprovalError('')
            }}>{t('collaboration.artifactCenter')}</button>
        </div>
        <MentionInbox t={t} notifications={notifications} readNotification={readNotification} disabled={busy}
          onOpen={(group, messageId) => {
            setProjectOrigin(undefined)
            switchSection('groups', group)
            setMessageSearchTarget({ groupId: group.id, messageId })
          }} />
        {!approvalCenter && !showArtifactCenter && <label className={styles.formField}>
          {t('collaboration.searchResources')}
          <input ref={searchInputRef} type="search" value={resourceSearch} maxLength={160} placeholder={t('collaboration.searchResourcesHint')}
            onKeyDown={onSearchInputKeyDown}
            onChange={(event) => {
              knowledgePreviewRequest.current?.abort()
              knowledgeSearchMoreRequest.current?.abort()
              setSearchResultFocusIndex(0)
              searchResultRefs.current = []
              setKnowledgePreview(undefined)
              setResourceSearch(event.currentTarget.value)
            }} />
        </label>}
        {!approvalCenter && !showArtifactCenter && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => { setCreating(value => !value) }}>
          {t(creating ? 'collaboration.cancel' : 'collaboration.new')}
        </button>}
        {!approvalCenter && !showArtifactCenter && creating && <form onSubmit={create}>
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
        {showArtifactCenter ? <p>{t('collaboration.artifactCenterScope')}</p> : approvalCenter ? <>
          <button type="button" className={styles.secondaryButton} disabled={approvalLoading}
            onClick={() => {
              setApprovalPageCursor(null)
              setApprovalRevision((value) => value + 1)
            }}>{t('collaboration.approvalRefresh')}</button>
          <p>{t('collaboration.approvalScope')}</p>
          {approvalError && <p role="alert" className={styles.errorBanner}>{approvalError}</p>}
          {approvalLoading ? <p role="status">{t('workbuddy.loading')}</p>
            : approvalWorkflows.length ? approvalWorkflows.map(item => <button key={item.threadId} type="button"
              aria-pressed={selectedApproval?.threadId === item.threadId} className={styles.projectCard}
              onClick={() => { setSelectedApproval(item) }}>
              <span className={styles.projectInfo}>
                <span className={styles.projectName}>{item.projectId}</span>
                <span className={styles.projectMeta}>{t('collaboration.pendingRoles')} · {(item.pendingApprovalRoles ?? []).join('、') || item.threadId}</span>
              </span>
            </button>) : !approvalError && <p>{t('collaboration.approvalEmpty')}</p>}
          {!approvalLoading && approvalNextCursor && <button type="button" className={styles.secondaryButton}
            onClick={() => { setApprovalPageCursor(approvalNextCursor) }}>{t('collaboration.more')}</button>}
        </> : resourceSearch.trim().length >= 2 ? resourceSearchState?.status === 'loading'
          ? <p role="status">{t('collaboration.searchingResources')}</p>
          : resourceSearchState?.status === 'error'
            ? <div><p role="alert" className={styles.errorBanner}>{t('collaboration.searchResourcesError', { error: resourceSearchState.message })}</p>
              <button type="button" className={styles.secondaryButton} onClick={() => { setResourceSearchRevision(value => value + 1) }}>{t('collaboration.retrySearch')}</button></div>
          : resourceSearchState?.items.length
              ? <>
                {resourceSearchState.enterpriseSearchUnavailable && <p role="status">{t('collaboration.enterpriseSearchUnavailable')}</p>}
                {resourceSearchState.sessionSearchUnavailable && <p role="status">{t('collaboration.sessionSearchUnavailable')}</p>}
                {resourceSearchState.sessionSearchHasMore && <p role="status">{t('collaboration.sessionSearchHasMore')}</p>}
                {resourceSearchState.knowledgeSearchUnavailable && <p role="status">{t(resourceSearchState.knowledgeUnavailableProjectCount > 0
                  ? 'collaboration.knowledgeSearchSkippedProjects'
                  : 'collaboration.knowledgeSearchUnavailable', {
                  count: String(resourceSearchState.knowledgeUnavailableProjectCount),
                })}</p>}
                {resourceSearchState.taskSearchUnavailable && <p role="status">{t('collaboration.taskSearchUnavailable')}</p>}
                {resourceSearchState.knowledgeMoreError && <p role="alert" className={styles.errorBanner}>{t('collaboration.searchKnowledgeMoreError', {
                  error: resourceSearchState.knowledgeMoreError,
                })}</p>}
                {resourceSearchHasFailure &&
                  <button type="button" className={styles.secondaryButton} onClick={() => { setResourceSearchRevision(value => value + 1) }}>{t('collaboration.retrySearch')}</button>}
                <p>{t('collaboration.searchKeyboardHint')}</p>
                <div role="group" aria-label={t('collaboration.searchResultGroup')}>
                {resourceSearchState.items.map((item, index) => {
                const resultSection = item.kind === 'message' ? 'groups' : item.kind === 'resource' ? item.section : undefined
                const itemKey = item.kind === 'message' ? `message:${item.hit.id}`
                  : item.kind === 'artifact' ? `artifact:${item.artifact.id}`
                    : item.kind === 'task' ? `task:${item.hit.id}`
                    : item.kind === 'session' ? `session:${item.hit.sessionId}:${item.hit.seq}`
                      : item.kind === 'knowledge' ? `knowledge:${item.hit.projectId}:${item.hit.docId}:${item.hit.chunkId}`
                        : `resource:${item.section}:${item.entry.id}`
                return (
                  <button key={itemKey} type="button"
                    ref={(node) => { searchResultRefs.current[index] = node }}
                    tabIndex={index === Math.min(searchResultFocusIndex, resourceSearchState.items.length - 1) ? 0 : -1}
                    className={styles.projectCard}
                    onKeyDown={(event) => { onSearchResultKeyDown(event, index) }}
                    aria-label={item.kind === 'message'
                      ? `${item.entry.name} · ${t('collaboration.messages')} · ${item.hit.excerpt}`
                      : item.kind === 'artifact'
                        ? `${t('collaboration.artifactCenter')}: ${item.artifact.title} · ${item.artifact.projectName}`
                        : item.kind === 'task'
                          ? `${t('collaboration.taskSearchResult')}: ${item.hit.title} · ${item.hit.projectName}`
                        : item.kind === 'session'
                          ? `${t('collaboration.sessionSearchResult')}: ${item.hit.sessionId} · ${item.hit.snippet}`
                          : item.kind === 'knowledge'
                            ? `${t('collaboration.knowledgeSearchResult')}: ${item.hit.projectName} · ${item.hit.headingPath ?? item.hit.docId}`
                            : `${t(item.section === 'groups' ? 'collaboration.groups' : 'collaboration.projects')}: ${item.entry.name}`}
                    onClick={() => {
                      if (busy) return
                      if (item.kind === 'session') {
                        closeKnowledgePreview()
                        openSession(item.hit.sessionId, item.hit.seq)
                        return
                      }
                      if (item.kind === 'knowledge') {
                        openKnowledgePreview(item.hit)
                        return
                      }
                      if (item.kind === 'task') {
                        closeKnowledgePreview()
                        switchSection('projects', {
                          id: item.hit.projectId,
                          name: item.hit.projectName,
                          status: 'active',
                          type: item.hit.projectType,
                        })
                        setWorkflowTaskTarget({
                          projectId: item.hit.projectId,
                          threadId: item.hit.threadId,
                          taskId: item.hit.id,
                        })
                        return
                      }
                      if (item.kind === 'artifact') {
                        closeKnowledgePreview()
                        setArtifactCenterSearch(resourceSearch.trim())
                        setArtifactCenterTarget(item.artifact.id)
                        setShowArtifactCenter(true)
                        setApprovalCenter(false)
                        setActive(undefined)
                        setSelectedApproval(undefined)
                        setEntries(undefined)
                        return
                      }
                      closeKnowledgePreview()
                      if (item.kind === 'message') switchSection('groups', item.entry)
                      else switchSection(item.section, item.entry)
                      if (item.kind === 'message') setMessageSearchTarget({ groupId: item.hit.groupId, messageId: item.hit.id })
                    }}>
                    <span className={styles.projectInfo}>
                      {item.kind === 'session'
                        ? <>
                          <span className={styles.projectName}>{item.hit.snippet}</span>
                          <span className={styles.projectMeta}>{t('collaboration.sessionSearchResult')} · {item.hit.sessionId}</span>
                        </>
                        : item.kind === 'knowledge'
                        ? <>
                          <span className={styles.projectName}>{item.hit.content}{item.hit.snippetTruncated ? '…' : ''}</span>
                          <span className={styles.projectMeta}>{t('collaboration.knowledgeSearchResult')} · {item.hit.projectName} · {item.hit.headingPath ?? item.hit.docId}</span>
                        </>
                        : item.kind === 'artifact'
                        ? <>
                          <span className={styles.projectName}>{item.artifact.title}</span>
                          <span className={styles.projectMeta}>{t('collaboration.artifactCenter')} · {item.artifact.projectName} · {item.artifact.status}</span>
                        </>
                        : item.kind === 'task'
                        ? <>
                          <span className={styles.projectName}>{item.hit.title}</span>
                          <span className={styles.projectMeta}>{t('collaboration.taskSearchResult')} · {item.hit.projectName} · {item.hit.status}</span>
                        </>
                        : item.kind === 'message'
                        ? <>
                          <span className={styles.projectName}>{item.entry.name}</span>
                          <span className={styles.projectMeta}>{t('collaboration.messages')} · {item.hit.excerpt}</span>
                        </>
                        : <GroupEntrySummary entry={item.entry} section={item.section} t={t} />}
                    </span>
                    {resultSection && <span className={styles.projectMeta}>{t(resultSection === 'groups' ? 'collaboration.groups' : 'collaboration.projects')}</span>}
                  </button>
                )
              })}
                </div>
                {resourceSearchState.knowledgeHasMore && <button type="button" className={styles.secondaryButton}
                  disabled={resourceSearchState.knowledgeMoreLoading} aria-busy={resourceSearchState.knowledgeMoreLoading || undefined}
                  onClick={loadMoreKnowledge}>{t(resourceSearchState.knowledgeMoreLoading
                    ? 'collaboration.searchKnowledgeMoreLoading'
                    : 'collaboration.searchKnowledgeMoreProjects')}</button>}
              </>
              : resourceSearchState?.status === 'ready' ? <>
                {resourceSearchState.enterpriseSearchUnavailable && <p role="status">{t('collaboration.enterpriseSearchUnavailable')}</p>}
                {resourceSearchState.sessionSearchUnavailable && <p role="status">{t('collaboration.sessionSearchUnavailable')}</p>}
                {resourceSearchState.knowledgeSearchUnavailable && <p role="status">{t(resourceSearchState.knowledgeUnavailableProjectCount > 0
                  ? 'collaboration.knowledgeSearchSkippedProjects'
                  : 'collaboration.knowledgeSearchUnavailable', {
                  count: String(resourceSearchState.knowledgeUnavailableProjectCount),
                })}</p>}
                {resourceSearchState.taskSearchUnavailable && <p role="status">{t('collaboration.taskSearchUnavailable')}</p>}
                {resourceSearchState.knowledgeMoreError && <p role="alert" className={styles.errorBanner}>{t('collaboration.searchKnowledgeMoreError', {
                  error: resourceSearchState.knowledgeMoreError,
                })}</p>}
                <p>{t('collaboration.searchResourcesEmpty')}</p>
                {emptyResourceSearchHasFailure &&
                  <button type="button" className={styles.secondaryButton} onClick={() => { setResourceSearchRevision(value => value + 1) }}>{t('collaboration.retrySearch')}</button>}
                {resourceSearchState.knowledgeHasMore && <button type="button" className={styles.secondaryButton}
                  disabled={resourceSearchState.knowledgeMoreLoading} aria-busy={resourceSearchState.knowledgeMoreLoading || undefined}
                  onClick={loadMoreKnowledge}>{t(resourceSearchState.knowledgeMoreLoading
                    ? 'collaboration.searchKnowledgeMoreLoading'
                    : 'collaboration.searchKnowledgeMoreProjects')}</button>}
              </> : <p role="status">{t('collaboration.searchResourcesHint')}</p>
          : entries ? entries.items.length ? entries.items.map(entry => (
            <button key={entry.id} type="button" aria-pressed={active?.id === entry.id} className={styles.projectCard}
              aria-label={section === 'groups' ? groupEntryAriaLabel(entry, t) : entry.name}
              onClick={() => {
                setActive(entry)
                setMessageSearchTarget(undefined)
                setCommerceReference(undefined)
                setOperationsReference(undefined)
              }}>
              <span className={styles.projectInfo}>
                <GroupEntrySummary entry={entry} section={section} t={t} />
              </span>
              {section === 'groups' && entry.messagePrefsAvailable !== false && (entry.unreadCount ?? 0) > 0 && <span className={styles.count}>{entry.unreadCount}</span>}
            </button>
          )) : <p>{t('collaboration.empty')}</p> : <p role="status">{t('workbuddy.loading')}</p>}
        {!approvalCenter && !showArtifactCenter && entries?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => {
          const page = await resultValue(remoteList(section, entries.nextCursor, new AbortController().signal)) as Page<Entry>
          setEntries({ items: [...entries.items, ...page.items], nextCursor: page.nextCursor })
        })}>{t('collaboration.more')}</button>}
      </aside>
      <section className={collaborationStyles.detail}>
        {knowledgePreview ? <section aria-label={t('collaboration.knowledgePreview')}>
          <header className={styles.sectionHeader}>
            <div>
              <span className={styles.sectionLabel}>{knowledgePreview.hit.projectName}</span>
              <h2>{knowledgePreview.status === 'ready'
                ? knowledgePreview.document.metadata?.title ?? knowledgePreview.document.filename
                : knowledgePreview.hit.headingPath ?? knowledgePreview.hit.docId}</h2>
            </div>
            <button type="button" className={styles.secondaryButton} onClick={closeKnowledgePreview}>
              {t('collaboration.closeKnowledgePreview')}
            </button>
          </header>
          {knowledgePreview.status === 'loading' ? <p role="status">{t('collaboration.knowledgePreviewLoading')}</p>
            : knowledgePreview.status === 'error' ? <div>
              <p role="alert" className={styles.errorBanner}>{t('collaboration.knowledgePreviewError')}</p>
              <button type="button" className={styles.secondaryButton} onClick={() => { openKnowledgePreview(knowledgePreview.hit) }}>
                {t('collaboration.retrySearch')}
              </button>
            </div> : <>
              <p className={styles.projectMeta}>{knowledgePreview.document.filename} · {knowledgePreview.hit.projectName}</p>
              {knowledgePreview.document.summary && <p>{knowledgePreview.document.summary}</p>}
              {knowledgePreview.document.preview?.items.map(item => <article key={item.chunkId} className={styles.cardStatic}>
                {item.headingPath && <h3>{item.headingPath}</h3>}
                <p>{item.content}</p>
              </article>)}
              {knowledgePreview.document.preview?.truncated && <p role="status">{t('collaboration.knowledgePreviewTruncated')}</p>}
            </>}
        </section> : showArtifactCenter
          ? <WorkflowArtifactCenter
            list={artifactCenter}
            search={searchArtifacts}
            load={workflowArtifact}
            t={t}
            query={artifactCenterSearch}
            initialArtifactId={artifactCenterTarget}
          />
          : approvalCenter
            ? selectedApproval
              ? <ApprovalWorkflowDetail
                key={selectedApproval.threadId}
                item={selectedApproval}
                userId={userId}
                members={members}
                readProject={readProject}
                latestWorkflowRun={latestWorkflowRun}
                workflowOutputs={workflowOutputs}
                workflowArtifact={workflowArtifact}
                versionProposals={versionProposals}
                sandbox={sandbox}
                followups={followups}
                codingTask={codingTask}
                workflowApproval={workflowApproval}
                workflowAction={workflowAction}
                t={t}
                onActionSuccess={() => {
                  setSelectedApproval(undefined)
                  setApprovalRevision((value) => value + 1)
                }}
              />
              : <p>{t('collaboration.approvalPick')}</p>
            : active ? <>
          <h2>{active.name}</h2>
          {section === 'projects' && projectOrigin && <button type="button" className={styles.secondaryButton}
            disabled={busy} onClick={() => {
              switchSection('groups', projectOrigin)
              setProjectOrigin(undefined)
            }}>{t('collaboration.backToGroup')}</button>}
          <ResourceDetails
            key={JSON.stringify([section, active.id, commerceReference])}
            section={section}
            entry={active}
            userId={userId}
            initialMessageId={messageSearchTarget?.groupId === active.id ? messageSearchTarget.messageId : undefined}
            workflowTaskTarget={workflowTaskTarget}
            commerceReference={commerceReference}
            onOpenCommerceLink={openCommerceLink}
            operationsReference={operationsReference}
            onOpenOperationsLink={openOperationsLink}
            remoteList={remoteList}
            remoteMessage={remoteMessage}
            remoteMessages={remoteMessages}
            messagePrefs={messagePrefs}
            patchMessagePrefs={patchMessagePrefs}
            remoteMessageStream={remoteMessageStream}
            agentResults={agentResults} remoteAttachment={remoteAttachment} remoteSend={remoteSend}
            messageProject={messageProject}
            projectChoices={projectChoices}
            projectSources={projectSources}
            projectSource={projectSource}
            members={members}
            groupProjects={groupProjects}
            groupDefault={groupDefault}
            setGroupDefault={setGroupDefault}
            onOpenProject={(project) => {
              if (busy) return
              setProjectOrigin(active)
              switchSection('projects', project)
            }}
            directory={directory}
            setMember={setMember}
            projectGroups={projectGroups}
            linkGroup={linkGroup}
            unlinkGroup={unlinkGroup}
            ecommerce={ecommerce}
            analytics={analytics}
            operations={operations}
            resources={resources}
            latestWorkflowRun={latestWorkflowRun}
            workflowOutputs={workflowOutputs}
            workflowArtifact={workflowArtifact}
            versionProposals={versionProposals}
            sandbox={sandbox}
            followups={followups}
            codingTask={codingTask}
            workflowApproval={workflowApproval}
            workflowAction={workflowAction}
            startProjectWorkflow={startProjectWorkflow}
            resourceLocation={resourceLocation}
            candidates={candidates}
            setResource={setResource}
            fetchProjectWorkspaceLinks={fetchProjectWorkspaceLinks}
            openWorkspace={openWorkspace}
            localWorkspaces={localWorkspaceSnapshot.items}
            localWorkspacesReady={localWorkspaceSnapshot.phase === 'ready'}
            t={t}
          />
        </> : <p>{t('collaboration.pick')}</p>}
      </section>
    </div>
  </main>
}

function ApprovalWorkflowDetail({ item, userId, members, readProject, latestWorkflowRun, workflowOutputs,
  workflowArtifact, versionProposals, sandbox, followups, codingTask, workflowApproval, workflowAction, t, onActionSuccess,
}: {
  item: ApprovalWorkflow
  userId: string
  members: CollaborationPanelInjected['members']
  readProject: CollaborationPanelInjected['readProject']
  latestWorkflowRun: CollaborationPanelInjected['latestWorkflowRun']
  workflowOutputs: CollaborationPanelInjected['workflowOutputs']
  workflowArtifact: CollaborationPanelInjected['workflowArtifact']
  versionProposals: CollaborationPanelInjected['versionProposals']
  sandbox: CollaborationPanelInjected['sandbox']
  followups: CollaborationPanelInjected['followups']
  codingTask: CollaborationPanelInjected['codingTask']
  workflowApproval: CollaborationPanelInjected['workflowApproval']
  workflowAction: CollaborationPanelInjected['workflowAction']
  t: PropsLocale<typeof NS>['t']
  onActionSuccess: () => void
}) {
  const [loading, setLoading] = useState(true)
  const [editable, setEditable] = useState(false)
  const [projectName, setProjectName] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void Promise.all([
      resultValue(readProject(item.collaborationProjectId, controller.signal)),
      resultValue(members('projects', item.collaborationProjectId, controller.signal)),
    ]).then(([project, value]) => {
      if (controller.signal.aborted) return
      if ((project as Entry).status !== 'active') {
        setEditable(false)
        setError(t('collaboration.approvalProjectUnavailable'))
        return
      }
      setProjectName((project as Entry).name)
      const ownRole = (value as Member[]).find((member) => member.memberType !== 'agent'
        && (member.userId ?? member.memberId) === userId)?.role
      setEditable(ownRole === 'owner' || ownRole === 'admin')
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(String(failure))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [item.collaborationProjectId, members, readProject, t, userId])

  return <>
    <h2>{item.projectId}</h2>
    {projectName && <p className={styles.projectMeta}>{t('collaboration.projects')} · {projectName}</p>}
    {loading && <p role="status">{t('workbuddy.loading')}</p>}
    {error && <p role="alert" className={styles.errorBanner}>{error}</p>}
    {!loading && !error && !editable && <p role="status">{t('collaboration.approvalReadOnly')}</p>}
    {!loading && !error && <LatestWorkflowRun key={item.threadId} projectId={item.collaborationProjectId}
      threadId={item.threadId} load={latestWorkflowRun} outputs={workflowOutputs} artifact={workflowArtifact}
      versionProposals={versionProposals} sandbox={sandbox} followups={followups} codingTask={codingTask}
      approvalInfo={workflowApproval} mutate={workflowAction} editable={editable} t={t}
      onActionSuccess={onActionSuccess} />}
  </>
}

function ResourceDetails({
  t, section, entry, userId, remoteList, remoteMessage, remoteMessages, messagePrefs, patchMessagePrefs, remoteMessageStream, agentResults, remoteAttachment, remoteSend, messageProject, projectChoices, projectSources, projectSource, groupProjects, groupDefault, setGroupDefault, onOpenProject, ecommerce, analytics, operations, commerceReference, onOpenCommerceLink, operationsReference, onOpenOperationsLink, initialMessageId, workflowTaskTarget,
  members, directory, setMember, projectGroups, linkGroup, unlinkGroup, resources, latestWorkflowRun, workflowOutputs, workflowArtifact, versionProposals, sandbox, followups, codingTask, workflowApproval, workflowAction, startProjectWorkflow, resourceLocation, candidates, setResource, fetchProjectWorkspaceLinks, openWorkspace, localWorkspaces, localWorkspacesReady,
}: Pick<CollaborationPanelInjected,
  'remoteList' | 'remoteMessage' | 'remoteMessages' | 'messagePrefs' | 'patchMessagePrefs' | 'remoteMessageStream' | 'agentResults' | 'remoteAttachment' | 'remoteSend' | 'messageProject' | 'projectChoices' | 'projectSources' | 'projectSource' | 'groupProjects' | 'groupDefault' | 'setGroupDefault' | 'members' | 'directory' | 'setMember' | 'projectGroups' | 'linkGroup' |
  'unlinkGroup' | 'ecommerce' | 'analytics' | 'operations' | 'resources' | 'latestWorkflowRun' | 'workflowOutputs' | 'workflowArtifact' | 'versionProposals' | 'sandbox' | 'followups' | 'codingTask' | 'workflowApproval' | 'workflowAction' | 'startProjectWorkflow' | 'resourceLocation' | 'candidates' | 'setResource' | 'fetchProjectWorkspaceLinks' | 'openWorkspace'> & {
  t: PropsLocale<typeof NS>['t']
  section: 'groups' | 'projects'
  entry: Entry
  userId: string
  initialMessageId: string | undefined
  workflowTaskTarget: WorkflowTaskTarget | undefined
  onOpenProject: (project: Entry) => void
  commerceReference: CommerceProjectReference | undefined
  operationsReference: OperationsProjectReference | undefined
  onOpenCommerceLink: (projectId: string, reference: CommerceProjectReference) => void
  onOpenOperationsLink: (projectId: string, reference: OperationsProjectReference) => void
  localWorkspaces: readonly { readonly workspaceId: string; readonly title: string }[]
  localWorkspacesReady: boolean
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
      <GroupMessages
        desktop={{ localWorkspaces, localWorkspacesReady, fetchLinks: fetchProjectWorkspaceLinks, openWorkspace }}
        viewerId={userId}
        entry={entry}
        roster={roster}
        projects={projects}
        defaultProject={defaultProject}
        {...(initialMessageId ? { initialMessageId } : {})}
        remoteMessage={remoteMessage}
        remoteMessages={remoteMessages}
        messagePrefs={messagePrefs}
        patchMessagePrefs={patchMessagePrefs}
        remoteMessageStream={remoteMessageStream}
        agentResults={agentResults} remoteAttachment={remoteAttachment} remoteSend={remoteSend}
        directory={directory}
        messageProject={messageProject}
        projectChoices={projectChoices}
        onOpenProject={canLink ? onOpenProject : undefined}
        onOpenCommerceLink={onOpenCommerceLink}
        onOpenOperationsLink={onOpenOperationsLink}
        t={t}
      />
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
      <ProjectWorkspaceLauncher projectId={entry.id} localWorkspaces={localWorkspaces}
        localWorkspacesReady={localWorkspacesReady}
        fetchLinks={fetchProjectWorkspaceLinks} openWorkspace={openWorkspace} t={t} />
      <ProjectResources projectId={entry.id} workflowTaskTarget={workflowTaskTarget} onOpenDiagnostic={entry.type === 'operations' ? (kind, id) => {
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

type FilePreview = { filename: string; image?: string; text?: string; truncated?: boolean }

function previewFile(filename: string, base64: string): FilePreview {
  // Only raster signatures are eligible for inline images. Never embed HTML or SVG.
  const mime = base64.startsWith('iVBORw0KGgo') ? 'image/png' : base64.startsWith('/9j/') ? 'image/jpeg' : undefined
  if (mime) return { filename, image: `data:${mime};base64,${base64}` }
  if (!/\.(txt|md|csv|log|json|ya?ml|ts|tsx|js|css|html)$/i.test(filename)) return { filename }
  const prefix = base64.slice(0, 65536)
  const bytes = Uint8Array.from(atob(prefix), character => character.charCodeAt(0))
  return { filename, text: new TextDecoder().decode(bytes), truncated: prefix.length !== base64.length }
}

function GroupFile({ groupId, id, index, load, t }: {
  groupId: string
  id: string
  index: number
  load: Remote['collaborationAttachment']
  t: PropsLocale<typeof NS>['t']
}) {
  const [preview, setPreview] = useState<FilePreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])
  async function open(download: boolean) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setError('')
    setBusy(true)
    setPreview(undefined)
    try {
      const file = await resultValue(load(groupId, 'download', id, null, null, controller.signal)) as { filename: string; base64: string }
      if (controller.signal.aborted) return
      if (download) saveArtifactDownload(file)
      else setPreview(previewFile(file.filename, file.base64))
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <>
    <div className={collaborationStyles.actions}>
      <button type="button" className={styles.secondaryButton} disabled={busy} aria-expanded={Boolean(preview)}
        onClick={() => { if (preview) setPreview(undefined); else void open(false) }}>
        {preview ? t('collaboration.closeAttachment') : t('collaboration.viewAttachment', { n: String(index + 1) })}
      </button>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void open(true)}>
        {t('collaboration.downloadAttachment', { n: String(index + 1) })}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    {preview && <div className={collaborationStyles.filePreview}>
      <strong>{preview.filename}</strong>
      {preview.image ? <img src={preview.image} alt={preview.filename} /> : preview.text !== undefined
        ? <pre>{preview.text}</pre> : <p>{t('collaboration.noAttachmentPreview')}</p>}
      {preview.truncated && <small>{t('collaboration.partialAttachment')}</small>}
    </div>}
  </>
}

type AgentReply = { agentId: string; name: string; version: number; status: string; answer: string | null }

function AgentReplies({ groupId, message, load, desktop, onManual, t }: {
  onManual: () => void
  groupId: string
  message: Message
  desktop: DesktopAgentContext | undefined
  load: Remote['collaborationAgentResults']
  t: PropsLocale<typeof NS>['t']
}) {
  const [selected, setSelected] = useState<string>()
  const projectId = message.projectId
  const [items, setItems] = useState<AgentReply[]>()
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])
  async function refresh() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setFailed(false)
    setSelected(undefined)
    setItems(undefined)
    try {
      const response = await resultValue(load(groupId, message.id, controller.signal)) as unknown as { items: AgentReply[] }
      if (!controller.signal.aborted) setItems(response.items)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  async function resume(item: AgentReply, workspaceId: string) {
    if (!projectId || !desktop) return
    onManual()
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    const seen = new Set<string>()
    let cursor: string | null = null
    for (;;) {
      const page = await desktop.fetchLinks(projectId, cursor, signal)
      if (signal.aborted) return
      if (page.items.some(link => link.workspaceId === workspaceId && link.projectId === projectId && link.projectAvailable)) break
      if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error(t('collaboration.localAccessChanged'))
      cursor = page.nextCursor
      seen.add(cursor)
    }
    const result = await resultValue(load(groupId, message.id, signal)) as unknown as { items: AgentReply[] }
    if (signal.aborted) return
    const fresh = result.items.find(row => row.agentId === item.agentId && row.version === item.version)
    if (!fresh || fresh.status !== 'completed' || !fresh.answer) throw new Error(t('collaboration.localAccessChanged'))
    const prompt = t('collaboration.localPrompt', {
      name: fresh.name, version: String(fresh.version), project: projectId, task: message.content, answer: fresh.answer,
    })
    await desktop.openWorkspace(workspaceId, prompt)
  }
  return <div>
    <button type="button" className={styles.secondaryButton} disabled={loading} onClick={() => void refresh()}>
      {t(items ? 'collaboration.refreshAgent' : 'collaboration.agentResults')}
    </button>
    {failed && <p role="alert">{t('collaboration.agentFailed')}</p>}
    {items?.map(item => <blockquote key={item.agentId} className={collaborationStyles.quote}>
      <strong>{item.name} · v{item.version}</strong> · {t('collaboration.privateReply')}
      <p>{item.status === 'completed' ? item.answer : t(item.status === 'pending' || item.status === 'running' ? 'collaboration.agentPending' : 'collaboration.agentFailed')}</p>
      {desktop && projectId && item.status === 'completed' && item.answer && <>
        <button type="button" className={styles.secondaryButton} aria-expanded={selected === item.agentId}
          onClick={() => {
            request.current?.abort()
            setSelected(selected === item.agentId ? undefined : item.agentId)
          }}>{t('collaboration.continueLocal')}</button>
        {selected === item.agentId && <>
          <p>{t('collaboration.localHint')}</p>
          <ProjectWorkspaceLauncher {...desktop} projectId={projectId} t={t}
            openWorkspace={workspaceId => resume(item, workspaceId)} />
        </>}
      </>}
    </blockquote>)}
  </div>
}

type InboxItem = { id: string; messageId: string; group: Entry; readAt: string | null }

function MentionInbox({ t, notifications, readNotification, onOpen, disabled }: Pick<CollaborationPanelInjected, 'notifications' | 'readNotification'> & {
  t: PropsLocale<typeof NS>['t']
  onOpen: (group: Entry, messageId: string) => void
  disabled: boolean
}) {
  const [page, setPage] = useState<Page<InboxItem>>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const current = useRef<AbortController>()
  useEffect(() => () => current.current?.abort(), [])
  async function load(cursor: string | null, item?: InboxItem) {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setLoading(true)
    setError('')
    try {
      if (item) {
        await resultValue(readNotification(item.id, controller.signal))
        if (controller.signal.aborted) return
        setPage(undefined)
        onOpen(item.group, item.messageId)
      } else {
        const value = await resultValue(notifications(cursor, controller.signal)) as unknown as Page<InboxItem>
        if (!controller.signal.aborted) setPage(value)
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  return <div className={collaborationStyles.actions}>
    <button type="button" className={styles.secondaryButton} aria-expanded={Boolean(page)} disabled={disabled || loading}
      onClick={() => { if (page) { setPage(undefined); setError('') } else void load(null) }}>{t('collaboration.inbox')}</button>
    {error && <span role="alert">{error}</span>}
    {page?.items.map(item => <button key={item.id} type="button" className={styles.secondaryButton}
      disabled={disabled || loading} onClick={() => void load(null, item)}>
      {!item.readAt && <strong>{t('collaboration.unreadLabel')} · </strong>}{item.group.name}
    </button>)}
    {page && !page.items.length && !page.nextCursor && <span>{t('collaboration.noNotifications')}</span>}
    {page?.nextCursor && <button type="button" className={styles.secondaryButton} disabled={disabled || loading}
      onClick={() => void load(page.nextCursor)}>{t('collaboration.more')}</button>}
  </div>
}

async function checksum(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

type DesktopAgentContext = Pick<CollaborationPanelInjected, 'openWorkspace'> & {
  localWorkspaces: readonly { readonly workspaceId: string; readonly title: string }[]
  localWorkspacesReady: boolean
  fetchLinks: CollaborationPanelInjected['fetchProjectWorkspaceLinks']
}

export interface GroupMessagesProps {
  desktop?: DesktopAgentContext
  viewerId?: string
  entry: Entry
  initialMessageId?: string
  roster: Member[]
  projects: Entry[]
  defaultProject: Entry | null | undefined
  remoteMessage: Remote['collaborationMessage']
  remoteMessages: Remote['collaborationMessages']
  messagePrefs: Remote['collaborationMessagePrefs']
  patchMessagePrefs: Remote['collaborationPatchMessagePrefs']
  remoteMessageStream: Remote['collaborationMessageStream']
  agentResults: Remote['collaborationAgentResults']
  remoteAttachment: Remote['collaborationAttachment']
  remoteSend: Remote['collaborationSend']
  directory: Remote['collaborationDirectory']
  messageProject: Remote['collaborationMessageProject']
  projectChoices: Remote['collaborationProjectChoices']
  onOpenProject: ((project: Entry) => void) | undefined
  onOpenCommerceLink: (projectId: string, reference: CommerceProjectReference) => void
  onOpenOperationsLink: (projectId: string, reference: OperationsProjectReference) => void
  t: PropsLocale<typeof NS>['t']
}

export function GroupMessages({
  desktop, viewerId, entry, initialMessageId, roster, projects, defaultProject, remoteMessage, remoteMessages, messagePrefs,
  patchMessagePrefs, remoteMessageStream, agentResults, remoteAttachment, remoteSend, directory, messageProject, projectChoices,
  onOpenProject, onOpenCommerceLink, onOpenOperationsLink, t,
}: GroupMessagesProps) {
  const [projectSource, setProjectSource] = useState<Message>()
  const [rows, setRows] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [mentions, setMentions] = useState<Mention[]>([])
  const [directoryLabels, setDirectoryLabels] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [prefs, setPrefs] = useState<MessagePrefs>()
  const [prefsError, setPrefsError] = useState('')
  const [prefsBusy, setPrefsBusy] = useState(false)
  const [prefsRetry, setPrefsRetry] = useState(0)
  const [reply, setReply] = useState<Message>()
  const [chosenProject, setProjectId] = useState<string>()
  const projectId = chosenProject ?? defaultProject?.id ?? ''
  const [openQuote, setOpenQuote] = useState<string>()
  const composer = useRef<HTMLTextAreaElement>(null)
  const focusComposerAfterMention = useRef(false)
  const [chosen, setChosen] = useState('')
  const [error, setError] = useState('')
  const [messageTargetStatus, setMessageTargetStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [loadedTargetMessageId, setLoadedTargetMessageId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const cursor = useRef('0')
  const targetMessageRef = useRef<HTMLLIElement>(null)
  const inFlight = useRef<Promise<void>>()
  const waiting = useRef<{ body: string; key: string }>()
  const refresh = useRef<() => Promise<void>>(() => Promise.resolve())
  const sending = useRef(false)
  const prefsBusyRef = useRef(false)
  const prefsWrite = useRef<AbortController>()

  useEffect(() => {
    const controller = new AbortController()
    setPrefs(undefined)
    setPrefsError('')
    void resultValue(messagePrefs(entry.id, controller.signal)).then((value) => {
      if (!controller.signal.aborted) {
        const loaded = value as MessagePrefs
        if (loaded.available === false) {
          setPrefsError(t('collaboration.messagePrefsUnavailable'))
          return
        }
        setPrefs(loaded)
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setPrefsError(String(failure))
    })
    return () => { controller.abort() }
  }, [entry.id, messagePrefs, prefsRetry, t])

  useEffect(() => () => prefsWrite.current?.abort(), [])

  useEffect(() => {
    const controller = new AbortController()
    setDirectoryLabels(new Map())
    void resultValue(directory('', controller.signal)).then((value) => {
      if (!controller.signal.aborted) setDirectoryLabels(mentionDirectoryLabelsFrom(value))
    }).catch(() => {
      if (!controller.signal.aborted) setDirectoryLabels(new Map())
    })
    return () => { controller.abort() }
  }, [directory, entry.id])

  useEffect(() => {
    if (!focusComposerAfterMention.current) return
    focusComposerAfterMention.current = false
    const element = composer.current
    if (!element) return
    element.focus()
    element.setSelectionRange(draft.length, draft.length)
  }, [draft])

  async function updatePrefs(patch: MessagePrefsPatch) {
    if (prefsBusyRef.current) return
    prefsBusyRef.current = true
    const controller = new AbortController()
    prefsWrite.current = controller
    setPrefsBusy(true)
    setError('')
    try {
      const value = await resultValue(patchMessagePrefs(entry.id, patch, controller.signal))
      if (!controller.signal.aborted) setPrefs(value as MessagePrefs)
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure))
    } finally {
      if (prefsWrite.current === controller) {
        prefsWrite.current = undefined
        prefsBusyRef.current = false
        setPrefsBusy(false)
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    cursor.current = '0'
    setRows([])
    setError('')
    setMessageTargetStatus(initialMessageId ? 'loading' : 'idle')
    setLoadedTargetMessageId(undefined)
    let connected = false
    let initialized = !initialMessageId
    let stopStream: (() => void) | undefined
    let reconnect: number | undefined
    const read = () => {
      if (inFlight.current) return inFlight.current
      const request = resultValue(remoteMessages(entry.id, cursor.current, controller.signal))
        .then((value) => {
          if (controller.signal.aborted) return
          const page = value as Page<Message>
          const unseen = messagesAfterCursor(page.items, cursor.current)
          const last = unseen.at(-1)
          if (!last) return
          setRows((current) => [...current, ...unseen])
          cursor.current = last.sequence
        })
        .finally(() => { if (inFlight.current === request) inFlight.current = undefined })
      inFlight.current = request
      return request
    }
    refresh.current = read
    const connect = () => {
      if (!initialized || controller.signal.aborted || stopStream || reconnect !== undefined
        || document.visibilityState !== 'visible' || !navigator.onLine) return
      stopStream = followGroupMessages(
        remoteMessageStream(entry.id, cursor.current, controller.signal),
        (page) => {
          const value = page as Page<Message>
          const unseen = messagesAfterCursor(value.items, cursor.current)
          const last = unseen.at(-1)
          if (!last) return
          setRows((current) => [...current, ...unseen])
          cursor.current = last.sequence
        },
        () => { connected = true },
        (mayReconnect) => {
          connected = false
          stopStream = undefined
          if (mayReconnect && !controller.signal.aborted) {
            reconnect = window.setTimeout(() => {
              reconnect = undefined
              connect()
            }, 4_000)
          }
        },
      )
    }
    const catchUp = () => {
      if (!initialized || document.visibilityState !== 'visible' || !navigator.onLine || connected) return
      void read().catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(String(failure))
      })
    }
    if (initialMessageId) {
      void resultValue(remoteMessage(entry.id, initialMessageId, controller.signal)).then((value) => {
        if (controller.signal.aborted) return
        const message = value as Message
        if (!message || message.id !== initialMessageId || typeof message.content !== 'string'
          || typeof message.senderId !== 'string' || typeof message.sequence !== 'string' || !/^\d+$/.test(message.sequence)
          || (message.replyToMessageId !== null && typeof message.replyToMessageId !== 'string')
          || (message.projectId !== null && typeof message.projectId !== 'string')) {
          throw new Error(t('collaboration.messageSearchTargetInvalid'))
        }
        cursor.current = message.sequence
        setRows([message])
        setLoadedTargetMessageId(message.id)
        setMessageTargetStatus('ready')
        initialized = true
        catchUp()
        connect()
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setMessageTargetStatus('error')
          setError(String(failure))
        }
      })
    } else {
      catchUp()
      connect()
    }
    const timer = window.setInterval(catchUp, 5_000)
    const updateConnection = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        catchUp()
        connect()
      } else {
        connected = false
        stopStream?.()
        stopStream = undefined
        window.clearTimeout(reconnect)
        reconnect = undefined
      }
    }
    document.addEventListener('visibilitychange', updateConnection)
    window.addEventListener('online', updateConnection)
    window.addEventListener('offline', updateConnection)
    return () => {
      controller.abort()
      inFlight.current = undefined
      stopStream?.()
      window.clearTimeout(reconnect)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', updateConnection)
      window.removeEventListener('online', updateConnection)
      window.removeEventListener('offline', updateConnection)
    }
  }, [entry.id, initialMessageId, remoteMessage, remoteMessages, remoteMessageStream, t])

  useEffect(() => {
    const target = targetMessageRef.current
    if (messageTargetStatus === 'ready' && target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center' })
    }
  }, [messageTargetStatus, initialMessageId])

  const filePicker = useRef<HTMLInputElement>(null)
  const upload = useRef<AbortController>()
  const [attachment, setAttachment] = useState<{ file: File; id?: string; ready: boolean; progress: number }>()
  const [uploading, setUploading] = useState(false)
  useEffect(() => {
    setAttachment(undefined)
    setUploading(false)
    return () => upload.current?.abort()
  }, [entry.id])

  async function transfer(file: File, session?: string) {
    if (!file.size || file.size > 20 * 1024 * 1024) { setError(t('collaboration.attachmentSize')); return }
    upload.current?.abort()
    const controller = new AbortController()
    upload.current = controller
    const { signal } = controller
    setError('')
    setUploading(true)
    setAttachment({ file, ...(session ? { id: session } : {}), ready: false, progress: 0 })
    try {
      const meta = session ? null : { filename: file.name, byteSize: file.size, sha256: await checksum(await file.arrayBuffer()) }
      signal.throwIfAborted()
      const value = await resultValue(remoteAttachment(entry.id, session ? 'status' : 'start', session ?? null, null, meta, signal))
      const { id, chunkSize, parts } = value as { id: string; chunkSize: number; parts?: Record<string, string> }
      if (!id || !Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 48 * 1024) throw new Error(t('collaboration.uploadFailed'))
      signal.throwIfAborted()
      setAttachment({ file, id, ready: false, progress: 0 })
      const total = Math.ceil(file.size / chunkSize)
      for (let index = 0; index < total; index++) {
        const bytes = await file.slice(index * chunkSize, (index + 1) * chunkSize).arrayBuffer()
        const sha256 = await checksum(bytes)
        signal.throwIfAborted()
        if (parts?.[String(index)] !== sha256) {
          const data = btoa(String.fromCharCode(...new Uint8Array(bytes)))
          await resultValue(remoteAttachment(entry.id, 'part', id, index, { sha256, data }, signal))
        }
        signal.throwIfAborted()
        setAttachment({ file, id, ready: false, progress: Math.floor(100 * (index + 1) / total) })
      }
      const result = await resultValue(remoteAttachment(entry.id, 'complete', id, null, null, signal)) as { attachmentId: string }
      signal.throwIfAborted()
      if (result.attachmentId !== id) throw new Error(t('collaboration.uploadFailed'))
      setAttachment({ file, id, ready: true, progress: 100 })
    } catch (failure) {
      if (!signal.aborted) setError(String(failure))
    } finally {
      if (!signal.aborted) setUploading(false)
    }
  }

  // Only a live send acknowledgement can start a handoff. Replayed history never does.
  const handoff = useRef<AbortController>()
  const pendingMessage = useRef<string>()
  const currentDesktop = useRef(desktop)
  useEffect(() => { currentDesktop.current = desktop }, [desktop])
  useEffect(() => () => handoff.current?.abort(), [entry.id, viewerId, projectId])

  async function continueOnDesktop(message: Message, signal: AbortSignal) {
    const mention = message?.mentions?.[0]
    if (!desktop?.localWorkspacesReady || !viewerId || message?.senderId !== viewerId || !message.id
      || !projectId || message.projectId !== projectId || message.mentions?.length !== 1
      || !mention?.agentId || !Number.isSafeInteger(mention.agentVersion)) return
    for (let attempt = 0; attempt < 30 && !signal.aborted; attempt++) {
      const response = await resultValue(agentResults(entry.id, message.id, signal)) as unknown as { items: AgentReply[] }
      const result = response.items[0]
      if (signal.aborted || response.items.length !== 1 || !result
        || result.agentId !== mention.agentId || result.version !== mention.agentVersion) return
      if (result.status === 'completed' && result.answer) {
        const page = await desktop.fetchLinks(projectId, null, signal)
        const link = page.items[0]
        const active = currentDesktop.current
        if (!active?.localWorkspacesReady || signal.aborted || page.nextCursor || page.items.length !== 1 || !link?.projectAvailable
          || link.projectId !== projectId || !active.localWorkspaces.some(w => w.workspaceId === link.workspaceId)) return
        await active.openWorkspace(link.workspaceId, t('collaboration.localPrompt', {
          name: result.name, version: String(result.version), project: projectId, task: message.content, answer: result.answer,
        }))
        return
      }
      if (result.status !== 'pending' && result.status !== 'running') return
      await new Promise<void>(resolve => setTimeout(resolve, 2000))
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if ((attachment && !attachment.ready) || !draft.trim() || sending.current || awaitingDefault || unavailableProject || targetPending || messageTargetStatus === 'loading' || messageTargetStatus === 'error') return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const refs = attachment?.ready && attachment.id ? [attachment.id] : []
      const body = JSON.stringify({ content: draft, attachmentRefs: refs, mentions, replyToMessageId: reply?.id, projectId })
      const key = waiting.current?.body === body ? waiting.current.key : crypto.randomUUID()
      waiting.current = { body, key }
      handoff.current?.abort()
      const controller = new AbortController()
      pendingMessage.current = undefined
      handoff.current = controller
      const sent = await resultValue(remoteSend(
        entry.id, draft, key, mentions, reply?.id ?? null, projectId || null, refs, new AbortController().signal,
      )) as unknown as Message
      if (mentions.length === 1 && mentions[0] && 'agentId' in mentions[0]
        && sent?.mentions?.[0]?.agentId === mentions[0].agentId && !controller.signal.aborted) {
        pendingMessage.current = sent.id
        void continueOnDesktop(sent, controller.signal).catch(() => {
          if (!controller.signal.aborted) setError(t('collaboration.localAccessChanged'))
        })
      }
      waiting.current = undefined
      setDraft('')
      setAttachment(undefined)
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
  const targetPending = Boolean(initialMessageId && loadedTargetMessageId !== initialMessageId)
  const mentionTargets = roster.flatMap((member): MentionTarget[] => {
    const id = member.memberId ?? member.userId
    if (!id || (member.memberType !== 'human' && member.memberType !== 'agent')) return []
    return [{
      key: `${member.memberType}:${id}`,
      kind: member.memberType,
      id,
      label: directoryLabels.get(`${member.memberType}:${id}`) ?? id,
    }]
  })
  function mention() {
    const target = mentionTargets.find(({ key }) => key === chosen)
    if (!target) return
    const separator = draft.length && !/\s$/.test(draft) ? ' ' : ''
    const token = '@' + target.label
    const start = draft.length + separator.length
    if (start + token.length + 1 > 8_000 || mentions.length === 20) return
    focusComposerAfterMention.current = true
    setDraft(draft + separator + token + ' ')
    const span = { start, end: start + token.length }
    setMentions([...mentions, target.kind === 'agent'
      ? { kind: 'agent', agentId: target.id, label: target.label, ...span }
      : { userId: target.id, ...span }])
    setChosen('')
  }

  const latestSequence = rows.at(-1)?.sequence

  return <>
    {error && <p className={styles.errorBanner} role="alert">{error}</p>}
    {prefsError ? <p role="alert" className={styles.errorBanner}>
      {t('collaboration.messagePrefsError', { error: prefsError })}
      <button type="button" className={styles.secondaryButton} onClick={() => { setPrefsRetry(value => value + 1) }}>{t('workbuddy.retry')}</button>
    </p> : prefs === undefined ? <p role="status">{t('collaboration.messagePrefsLoading')}</p> : <div className={collaborationStyles.actions} aria-label={t('collaboration.messagePrefs')}>
      <button type="button" className={styles.secondaryButton} aria-pressed={prefs.muted}
        disabled={prefsBusy} onClick={() => void updatePrefs({ muted: !prefs.muted })}>
        {t(prefs.muted ? 'collaboration.unmuteGroup' : 'collaboration.muteGroup')}
      </button>
      {prefs.pinnedMessageIds.length > 0 && <span>{t('collaboration.pinnedMessages', { count: String(prefs.pinnedMessageIds.length) })}</span>}
      <span>{t('collaboration.readThrough', { sequence: prefs.unreadCursor ?? '0' })}</span>
      {latestSequence && !isSequenceAtOrBefore(latestSequence, prefs.unreadCursor) && <button type="button" className={styles.secondaryButton}
        disabled={prefsBusy} onClick={() => void updatePrefs({ unreadCursor: latestSequence })}>
        {t('collaboration.markAllRead')}
      </button>}
    </div>}
    <ol className={collaborationStyles.messages} aria-label={t('collaboration.messages')}>
      {rows.map((message) => {
        const lines = message.content.trimEnd().split('\n')
        const pinned = prefs?.pinnedMessageIds.includes(message.id) ?? false
        const read = isSequenceAtOrBefore(message.sequence, prefs?.unreadCursor)
        const parsed = parseCommerceProjectLink(lines.at(-1) ?? '')
        const link = parsed?.projectId === message.projectId ? parsed : undefined
        const operations = parseOperationsProjectLink(lines.at(-1) ?? '')
        const operationLink = operations && operations.projectId === message.projectId && (
          operations.reference.kind === 'incident' || (operations.reference.kind === 'alert' && operations.reference.groupId === entry.id)
        ) ? operations : undefined
        return <li key={message.id} data-search-target={message.id === initialMessageId ? 'true' : undefined}
          aria-current={message.id === initialMessageId ? 'location' : undefined}
          ref={message.id === initialMessageId ? targetMessageRef : undefined}
          className={message.id === initialMessageId ? collaborationStyles.searchTarget : undefined}>
          <strong>{message.senderId}</strong>
          {message.replyToMessageId && <>
            <button type="button" className={styles.secondaryButton} aria-expanded={openQuote === message.id} onClick={() =>
              setOpenQuote((current) => current === message.id ? undefined : message.id)
            }>{t('collaboration.openQuote')}</button>
            {openQuote === message.id && <QuotedMessage groupId={entry.id} messageId={message.replyToMessageId} load={remoteMessage} t={t} />}
          </>}
          {message.projectId && <small>{projects.find(({ id }) => id === message.projectId)?.name ?? t('collaboration.messageProject')}</small>}
          <p>{link || operationLink ? lines.slice(0, -1).join('\n') : message.content}</p>
          {viewerId === message.senderId && message.mentions?.some(item => item.agentId) &&
            <AgentReplies groupId={entry.id} message={message} load={agentResults} desktop={desktop} t={t}
              onManual={() => { if (pendingMessage.current === message.id) handoff.current?.abort() }} />}
          {message.attachmentRefs?.map((id, index) =>
            <GroupFile key={id} id={id} index={index} groupId={entry.id} load={remoteAttachment} t={t} />)}
          <div className={collaborationStyles.messageActions}>
            <button type="button" className={styles.secondaryButton} aria-pressed={pinned}
              disabled={!prefs || prefsBusy} onClick={() => void updatePrefs(pinned
                ? { unpinMessageId: message.id }
                : { pinMessageId: message.id })}>
              {t(pinned ? 'collaboration.unpinMessage' : 'collaboration.pinMessage')}
            </button>
            {!read && <button type="button" className={styles.secondaryButton}
              disabled={!prefs || prefsBusy} onClick={() => void updatePrefs({ unreadCursor: message.sequence })}>
              {t('collaboration.markRead')}
            </button>}
            {read && <small>{t('collaboration.read')}</small>}
          </div>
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
      {!rows.length && messageTargetStatus === 'loading' && <li role="status">{t('workbuddy.loading')}</li>}
      {!rows.length && !initialMessageId && <li>{t('collaboration.noMessages')}</li>}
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
      {mentionTargets.length > 0 && <div className={collaborationStyles.actions}>
        <select aria-label={t('collaboration.mention')} value={chosen} disabled={busy} onChange={(event) => { setChosen(event.currentTarget.value) }}>
          <option value="">{t('collaboration.mention')}</option>
          {mentionTargets.map(target => <option key={target.key} value={target.key}>
            {t(target.kind === 'agent' ? 'collaboration.mentionAgent' : 'collaboration.mentionEmployee', { id: target.label })}
          </option>)}
        </select>
        <button type="button" className={styles.secondaryButton} disabled={!chosen || busy || mentions.length === 20} onClick={mention}>{t('collaboration.mention')}</button>
      </div>}
      <label className={styles.formField}>
        {t('collaboration.messages')}
        <textarea ref={composer} value={draft} maxLength={8_000} onChange={(event) => {
          const content = event.currentTarget.value
          setMentions(mentions.filter(item => content.slice(item.start, item.end) === '@' + ('agentId' in item ? item.label : item.userId)))
          setDraft(content)
        }} disabled={busy} />
      </label>
      <div className={collaborationStyles.actions}>
        {!attachment ? <>
          <button type="button" className={styles.secondaryButton} disabled={busy}
            onClick={() => { filePicker.current?.click() }}>{t('collaboration.attach')}</button>
          <input ref={filePicker} type="file" hidden disabled={busy} onChange={(event) => {
            const selected = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (selected) void transfer(selected)
          }} />
        </> : <>
          <span className={collaborationStyles.uploadName}>{attachment.file.name} · {attachment.progress}%</span>
          {!uploading && !attachment.ready && <button type="button" className={styles.secondaryButton}
            onClick={() => void transfer(attachment.file, attachment.id)}>{t('collaboration.resumeUpload')}</button>}
          <button type="button" disabled={busy} className={styles.secondaryButton} onClick={() => {
            upload.current?.abort()
            setAttachment(undefined)
            setUploading(false)
            setError('')
          }}>{t('collaboration.removeFile')}</button>
        </>}
      </div>
      <button type="submit" className={styles.primaryButton} disabled={Boolean(attachment && !attachment.ready) || !draft.trim() || busy || awaitingDefault || unavailableProject || targetPending || messageTargetStatus === 'loading' || messageTargetStatus === 'error'}>{t('collaboration.send')}</button>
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
  projectId, productionName, workflowTaskTarget, onOpenDiagnostic, editable, t, resources, latestWorkflowRun, workflowOutputs, workflowArtifact, versionProposals, sandbox, followups, codingTask, workflowApproval, workflowAction, startProjectWorkflow, resourceLocation, candidates, setResource,
}: Pick<CollaborationPanelInjected, 'resources' | 'latestWorkflowRun' | 'workflowOutputs' | 'workflowArtifact' | 'versionProposals' | 'sandbox' | 'followups' | 'codingTask' | 'workflowApproval' | 'workflowAction' | 'startProjectWorkflow' | 'resourceLocation' | 'candidates' | 'setResource'> & {
  projectId: string
  productionName: string | undefined
  workflowTaskTarget: WorkflowTaskTarget | undefined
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
    {workflowTaskTarget?.projectId === projectId && <LatestWorkflowRun
      key={`${projectId}:${workflowTaskTarget.threadId}:${workflowTaskTarget.taskId}`}
      projectId={projectId}
      threadId={workflowTaskTarget.threadId}
      initialTaskId={workflowTaskTarget.taskId}
      load={latestWorkflowRun}
      outputs={workflowOutputs}
      artifact={workflowArtifact}
      versionProposals={versionProposals}
      sandbox={sandbox}
      followups={followups}
      codingTask={codingTask}
      approvalInfo={workflowApproval}
      mutate={workflowAction}
      editable={editable}
      t={t}
    />}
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

function LatestWorkflowRun({ projectId, threadId, initialTaskId, load, outputs, artifact, versionProposals, sandbox, followups, codingTask, approvalInfo, mutate, editable, t, onActionSuccess }: {
  projectId: string
  threadId: string
  initialTaskId?: string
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
  onActionSuccess?: () => void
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
  const [showOutputs, setShowOutputs] = useState(Boolean(initialTaskId))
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
      onActionSuccess?.()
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
    {showOutputs && run && !error && <WorkflowOutputs projectId={projectId} threadId={threadId} list={outputs} load={artifact} requestTask={codingTask} editable={editable} t={t}
      {...(initialTaskId ? { initialTaskId } : {})} />}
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

type WorkflowOutput = {
  id: string
  title: string
  status: string
  runId?: string | null
  role?: string
  kind?: string
  downloadable?: boolean
  parentArtifactId?: string
  version?: number
}
type OutputPreview = { id?: string; title?: string; preview: string; truncated: boolean }

export function WorkflowOutputs({ projectId, threadId, list, load, requestTask, editable, t, initialTaskId }: {
  projectId: string
  threadId: string
  list: CollaborationPanelInjected['workflowOutputs']
  requestTask: CollaborationPanelInjected['codingTask']
  editable: boolean
  load: CollaborationPanelInjected['workflowArtifact']
  t: PropsLocale<typeof NS>['t']
  initialTaskId?: string
}) {
  const [kind, setKind] = useState<'task' | 'artifact'>('task')
  const [page, setPage] = useState<Page<WorkflowOutput>>()
  const [cursor, setCursor] = useState<string | null>(null)
  const [selected, setSelected] = useState<string>()
  const [preview, setPreview] = useState<OutputPreview>()
  const [comparison, setComparison] = useState<{ parentId: string; artifactId: string }>()
  const [comparisonPreview, setComparisonPreview] = useState<{ previous: OutputPreview; current: OutputPreview }>()
  const [comparisonError, setComparisonError] = useState('')
  const [comparisonLoading, setComparisonLoading] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [previewError, setPreviewError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const download = useRef<AbortController>()
  const [codingArtifact, setCodingArtifact] = useState<WorkflowOutput>()
  const [selectedTask, setSelectedTask] = useState<string | undefined>(initialTaskId)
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

  useEffect(() => {
    if (!comparison) return
    const controller = new AbortController()
    setComparisonPreview(undefined)
    setComparisonError('')
    setComparisonLoading(true)
    void Promise.all([
      resultValue(load(projectId, threadId, comparison.parentId, 'preview', controller.signal)),
      resultValue(load(projectId, threadId, comparison.artifactId, 'preview', controller.signal)),
    ]).then(([previous, current]) => {
      if (controller.signal.aborted) return
      setComparisonPreview({
        previous: previous as OutputPreview,
        current: current as OutputPreview,
      })
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        controller.abort()
        setComparisonError(String(failure))
        setComparisonLoading(false)
      }
    }).finally(() => {
      if (!controller.signal.aborted) setComparisonLoading(false)
    })
    return () => controller.abort()
  }, [projectId, threadId, load, comparison])

  return <section className={collaborationStyles.roster} aria-label={t('collaboration.workflowOutputs')}>
    {(['task', 'artifact'] as const).map((value) => <button key={value} type="button" className={styles.secondaryButton}
      aria-pressed={kind === value} onClick={() => {
        if (kind === value) return
        setKind(value); setPage(undefined); setCursor(null); setSelected(undefined); setPreview(undefined)
        setComparison(undefined); setComparisonPreview(undefined); setComparisonError('')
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
          setComparison(undefined); setComparisonPreview(undefined); setComparisonError('')
          setPreview(undefined); setPreviewError(''); setSelected((current) => current === item.id ? undefined : item.id)
        }}>{t('collaboration.previewOutput')}</button>}
      {kind === 'artifact' && item.status === 'ready' && item.kind !== 'image' && item.parentArtifactId &&
        <button type="button" className={styles.secondaryButton}
          aria-expanded={comparison?.artifactId === item.id}
          onClick={() => {
            const parentId = item.parentArtifactId
            if (!parentId) return
            setSelected(undefined); setPreview(undefined); setPreviewError('')
            setComparisonPreview(undefined); setComparisonError('')
            setComparison(current => current?.artifactId === item.id
              ? undefined
              : { parentId, artifactId: item.id })
          }}>{t('collaboration.comparePreviousVersion')}</button>}
      {selected === item.id && (previewError ? <p role="alert">{previewError}</p> : preview ? <>
        <pre className={collaborationStyles.outputPreview}>{preview.preview}</pre>
        {preview.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
      </> : <p role="status">{t('workbuddy.loading')}</p>)}
      {comparison?.artifactId === item.id && (comparisonError ? <p role="alert">{comparisonError}</p>
        : comparisonLoading ? <p role="status">{t('workbuddy.loading')}</p>
          : comparisonPreview && <div className={collaborationStyles.versionCompare} role="region" aria-label={t('collaboration.versionComparison')}>
            <section className={collaborationStyles.versionComparePanel}>
              <h4>{t('collaboration.previousVersion')}{comparisonPreview.previous.title ? ` · ${comparisonPreview.previous.title}` : ''}</h4>
              <pre className={collaborationStyles.outputPreview}>{comparisonPreview.previous.preview}</pre>
              {comparisonPreview.previous.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
            </section>
            <section className={collaborationStyles.versionComparePanel}>
              <h4>{t('collaboration.currentVersion')}{comparisonPreview.current.title ? ` · ${comparisonPreview.current.title}` : ''}</h4>
              <pre className={collaborationStyles.outputPreview}>{comparisonPreview.current.preview}</pre>
              {comparisonPreview.current.truncated && <p>{t('collaboration.outputPreviewLimit')}</p>}
            </section>
          </div>)}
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
