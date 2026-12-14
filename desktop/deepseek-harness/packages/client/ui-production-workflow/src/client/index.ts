import { collaborationSearchDefaults } from './collaboration-shortcut.ts'
import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import clsx from 'clsx'
import { IconChecklistOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import agentOpsRemote from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import { CollaborationPanel, type CollaborationPanelInjected } from './CollaborationPanel.tsx'
import { WorkBuddyPage, type WorkBuddyDigitalEmployee, type WorkBuddyInjected, type WorkBuddyRoleFamily } from './WorkBuddyPage.tsx'
import type { WorkBuddyDocumentPreview, WorkBuddyKnowledgeHit, WorkBuddyKnowledgeSearchPage, WorkBuddyProjectDocumentPage, WorkBuddyProjectPage } from './KnowledgeCenter.tsx'
import type { WorkBuddyWorkspaceLinksPage } from './WorkBuddyPage.tsx'
import { WorkBuddyLauncher } from './WorkBuddyLauncher.tsx'
import { TaskCenterContainer } from './TaskCenterContainer.ts'
import type { TaskCenterInjected } from './TaskCenterContainer.ts'
import { en, NS, zh } from './locales.ts'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import styles from './TaskCenterPage.module.css'

export const inject = [
  'remote', 'slots', 'locale', 'layout', 'sessions', 'workspaces', 'uiWorkspace', 'sidebarRight', 'shortcuts',
  'remote.agentPresets', 'remote.skills', 'remote.mcpConnectors',
] as const

const PANEL_ID = 'production-workflow' as MainPanelId
const COLLABORATION_PANEL_ID = 'enterprise-collaboration' as MainPanelId
const WORKBUDDY_PANEL_ID = 'workbuddy' as MainPanelId

function isWorkBuddyRoleFamily(value: string | undefined): value is WorkBuddyRoleFamily {
  return value === 'generic' || value === 'prod_dev' || value === 'ecommerce' || value === 'data' || value === 'ops'
}

function digitalEmployeesFrom(value: JsonValue): WorkBuddyDigitalEmployee[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
  const page = value
  if (!Array.isArray(page.items)) return []
  return page.items.flatMap((item): WorkBuddyDigitalEmployee[] => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return []
    const row = item
    if (row.kind !== 'agent' || typeof row.id !== 'string' || typeof row.label !== 'string'
      || typeof row.jobTitle !== 'string' || typeof row.roleFamily !== 'string'
      || typeof row.capabilitySummary !== 'string') return []
    const family = row.roleFamily
    if (!isWorkBuddyRoleFamily(family)) return []
    return [{
      id: row.id,
      name: row.label,
      jobTitle: row.jobTitle,
      roleFamily: family,
      ...(typeof row.orgUnitId === 'string' ? { orgUnitId: row.orgUnitId } : {}),
      aliases: Array.isArray(row.aliases) ? row.aliases.filter((alias): alias is string => typeof alias === 'string') : [],
      capabilitySummary: row.capabilitySummary,
      favorite: row.favorite === true,
    }]
  })
}

function workBuddyProjectsFrom(value: JsonValue): WorkBuddyProjectPage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('E_WORKBUDDY_INVALID_PROJECT_RESPONSE')
  const rows = Array.isArray(value.items) ? value.items : []
  const items = rows.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return []
    return item.status === 'active' && typeof item.id === 'string' && typeof item.name === 'string'
      ? [{ id: item.id, name: item.name }]
      : []
  })
  return { items, nextCursor: typeof value.nextCursor === 'string' ? value.nextCursor : null }
}

function workBuddyProjectDocumentsFrom(value: JsonValue): WorkBuddyProjectDocumentPage {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !Array.isArray(value.items)) {
    throw new Error('E_WORKBUDDY_INVALID_PROJECT_DOCUMENTS_RESPONSE')
  }
  const items = value.items.flatMap((item): WorkBuddyProjectDocumentPage['items'][number][] => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)
      || typeof item.docId !== 'string' || typeof item.filename !== 'string'
      || typeof item.createdAt !== 'string' || typeof item.sourceAuthority !== 'string'
      || typeof item.reviewStatus !== 'string' || typeof item.lifecycleStatus !== 'string'
      || typeof item.chunkCount !== 'number') return []
    return [{
      docId: item.docId,
      filename: item.filename,
      createdAt: item.createdAt,
      title: typeof item.title === 'string' ? item.title : null,
      summary: typeof item.summary === 'string' ? item.summary : null,
      docVersion: typeof item.docVersion === 'string' ? item.docVersion : null,
      sourceAuthority: item.sourceAuthority,
      reviewStatus: item.reviewStatus,
      lifecycleStatus: item.lifecycleStatus,
      chunkCount: item.chunkCount,
    }]
  })
  return { items, nextCursor: typeof value.nextCursor === 'string' ? value.nextCursor : null }
}

function workBuddyWorkspaceLinksFrom(value: JsonValue): WorkBuddyWorkspaceLinksPage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('E_WORKBUDDY_INVALID_WORKSPACE_LINK_RESPONSE')
  const rows = Array.isArray(value.items) ? value.items : []
  const items = rows.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)
      || typeof item.workspaceId !== 'string' || typeof item.projectId !== 'string'
      || typeof item.createdAt !== 'string') return []
    return [{
      workspaceId: item.workspaceId,
      projectId: item.projectId,
      projectName: typeof item.projectName === 'string' ? item.projectName : null,
      projectAvailable: item.projectAvailable === true,
      createdAt: item.createdAt,
    }]
  })
  return { items, nextCursor: typeof value.nextCursor === 'string' ? value.nextCursor : null }
}

function workBuddyKnowledgeHitsFrom(value: JsonValue): WorkBuddyKnowledgeHit[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('E_WORKBUDDY_INVALID_KNOWLEDGE_RESPONSE')
  const rows = Array.isArray(value.results) ? value.results : Array.isArray(value.chunks) ? value.chunks : []
  return rows.flatMap((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)
      || typeof item.docId !== 'string' || typeof item.content !== 'string') return []
    const chunkId = typeof item.chunkId === 'string' ? item.chunkId : typeof item.id === 'string' ? item.id : `${item.docId}:${String(index)}`
    const headingPath = typeof item.headingPath === 'string' ? item.headingPath
      : Array.isArray(item.headingPath) ? item.headingPath.filter((part): part is string => typeof part === 'string').join(' › ')
        : undefined
    return [{
      id: typeof item.id === 'string' ? item.id : chunkId,
      docId: item.docId,
      chunkId,
      content: item.content,
      ...(headingPath ? { headingPath } : {}),
      ...(typeof item.score === 'number' ? { score: item.score } : typeof item.totalScore === 'number' ? { score: item.totalScore } : {}),
    }]
  })
}

function workBuddyKnowledgeSearchFrom(value: JsonValue): WorkBuddyKnowledgeSearchPage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || !Array.isArray(value.items)) throw new Error('E_WORKBUDDY_INVALID_KNOWLEDGE_SEARCH_RESPONSE')
  const items = value.items.flatMap((item): WorkBuddyKnowledgeSearchPage['items'][number][] => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)
      || typeof item.projectId !== 'string' || typeof item.projectName !== 'string'
      || typeof item.docId !== 'string' || typeof item.chunkId !== 'string' || typeof item.content !== 'string') return []
    return [{
      id: typeof item.id === 'string' ? item.id : `${item.projectId}:${item.chunkId}`,
      docId: item.docId,
      chunkId: item.chunkId,
      content: item.content,
      projectId: item.projectId,
      projectName: item.projectName,
      ...(typeof item.headingPath === 'string' ? { headingPath: item.headingPath } : {}),
      ...(typeof item.score === 'number' ? { score: item.score } : {}),
      ...(typeof item.truncated === 'boolean' ? { snippetTruncated: item.truncated } : {}),
    }]
  })
  return {
    items,
    nextCursor: typeof value.nextCursor === 'string' ? value.nextCursor : null,
    unavailableProjectCount: typeof value.unavailableProjectCount === 'number' ? value.unavailableProjectCount : 0,
  }
}

function workBuddyDocumentFrom(value: JsonValue): WorkBuddyDocumentPreview {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || typeof value.docId !== 'string' || typeof value.filename !== 'string') {
    throw new Error('E_WORKBUDDY_INVALID_DOCUMENT_RESPONSE')
  }
  const metadata = typeof value.metadata === 'object' && value.metadata !== null && !Array.isArray(value.metadata)
    ? value.metadata : undefined
  const summary = typeof value.summary === 'string' ? value.summary
    : typeof metadata?.summary === 'string' ? metadata.summary : undefined
  const title = typeof metadata?.title === 'string' ? metadata.title : undefined
  const preview = typeof value.preview === 'object' && value.preview !== null && !Array.isArray(value.preview)
    ? value.preview : undefined
  const previewItems = Array.isArray(preview?.items) ? preview.items.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)
      || typeof item.chunkId !== 'string' || typeof item.content !== 'string') return []
    return [{
      chunkId: item.chunkId,
      content: item.content,
      ...(typeof item.headingPath === 'string' ? { headingPath: item.headingPath } : {}),
    }]
  }) : undefined
  const ingestion = typeof value.ingestion === 'object' && value.ingestion !== null && !Array.isArray(value.ingestion)
    && typeof value.ingestion.status === 'string' && typeof value.ingestion.stage === 'string'
    && typeof value.ingestion.progress === 'number' && typeof value.ingestion.updatedAt === 'string'
    ? {
      status: value.ingestion.status,
      stage: value.ingestion.stage,
      progress: value.ingestion.progress,
      updatedAt: value.ingestion.updatedAt,
    } : undefined
  return {
    docId: value.docId,
    filename: value.filename,
    ...(typeof value.createdAt === 'string' ? { createdAt: value.createdAt } : {}),
    ...(typeof value.docVersion === 'string' || value.docVersion === null ? { docVersion: value.docVersion } : {}),
    ...(typeof value.sourceAuthority === 'string' ? { sourceAuthority: value.sourceAuthority } : {}),
    ...(typeof value.reviewStatus === 'string' ? { reviewStatus: value.reviewStatus } : {}),
    ...(typeof value.projectId === 'string' || value.projectId === null ? { projectId: value.projectId } : {}),
    ...(summary ? { summary } : {}),
    ...(title ? { metadata: { title } } : {}),
    ...(previewItems ? { preview: {
      items: previewItems,
      truncated: preview?.truncated === true,
      nextCursor: typeof preview?.nextCursor === 'string' ? preview.nextCursor : null,
    } } : {}),
    ...(ingestion ? { ingestion } : {}),
  }
}

function PanelIcon({ size, active }: PropsRuntime<'sidebar.panellist'>) {
  return React.createElement(IconChecklistOutlineRegular, {
    size,
    className: clsx(styles.panelIcon, active && styles.panelIconActive),
  })
}


function registerUi(ctx: Context): void {
  const connectorSettingsAvailable = createSnapshotStore(false)
  const collaborationSearchFocusRequest = createSnapshotStore(0)
  ctx.effect(() => ctx.shortcuts.register({
    id: 'collaboration.search' as ShortcutCommandId,
    label: () => ctx.locale.resolveText({ zh: zh['collaboration.searchShortcut'], en: en['collaboration.searchShortcut'] }),
    aliases: ['enterprise search', 'collaboration search'],
    defaults: collaborationSearchDefaults,
    regions: ['page', 'editable'],
    modals: [],
    resolve: ({ modal }) => modal === null ? {
      status: 'handled',
      run: () => {
        ctx.layout.selectPanel(COLLABORATION_PANEL_ID)
        collaborationSearchFocusRequest.set(collaborationSearchFocusRequest.getSnapshot() + 1)
      },
    } : { status: 'pass' },
  }), 'production-workflow: collaboration search shortcut')
  ctx.inject(['pluginNavigation'], (scope) => {
    scope.effect(() => {
      connectorSettingsAvailable.set(true)
      return () => { connectorSettingsAvailable.set(false) }
    }, 'production-workflow: connector settings navigation')
  })
  const remote = ctx.remote.ragAgentOps
  const taskCenterInjected: TaskCenterInjected = {
    fetchSession: (...args) => remote.session(...args),
    login: (...args) => remote.login(...args),
    logout: (...args) => remote.logout(...args),
    fetchWorkflows: (...args) => remote.workflows(...args),
    startWorkflow: (...args) => remote.startWorkflow(...args),
    fetchTasks: (...args) => remote.tasks(...args),
    fetchArtifacts: (...args) => remote.artifacts(...args),
    generateArtifact: (...args) => remote.generateArtifact(...args),
    fetchRuntimeEvents: (...args) => remote.runtimeEvents(...args),
    fetchCodingTask: (...args) => remote.codingTask(...args),
    submitCodingTask: (...args) => remote.submitCodingTask(...args),
    resumeCodingTask: (...args) => remote.resumeCodingTask(...args),
    cancelCodingTask: (...args) => remote.cancelCodingTask(...args),
    reviewCodingTask: (...args) => remote.reviewCodingTask(...args),
  }
  const collaborationInjected: CollaborationPanelInjected = {
    remoteSession: (...args) => remote.collaborationSession(...args),
    remoteLogin: (...args) => remote.collaborationLogin(...args),
    remoteLogout: (...args) => remote.collaborationLogout(...args),
    remoteList: (...args) => remote.collaborationList(...args),
    searchResources: (...args) => remote.collaborationSearchResources(...args),
    searchMessages: (...args) => remote.collaborationSearchMessages(...args),
    searchTasks: (...args) => remote.collaborationSearchTasks(...args),
    searchSessions: async (query, signal) => {
      const result = await ctx.sessions.search(query, signal)
      if (!result.ok) throw new Error(result.error.message)
      return result.value
    },
    openSession: (sessionId, seq) => { ctx.uiWorkspace.openSession(sessionId, seq) },
    searchFocusRequest: collaborationSearchFocusRequest,
    workflowList: (...args) => remote.collaborationWorkflowList(...args),
    workflowApprovals: (...args) => remote.collaborationWorkflowApprovals(...args),
    remoteCreate: (...args) => remote.collaborationCreate(...args),
    remoteMessage: (...args) => remote.collaborationMessage(...args),
    projectSources: (...args) => remote.collaborationProjectSources(...args),
    projectSource: (...args) => remote.collaborationProjectSource(...args),
    messageProject: (...args) => remote.collaborationMessageProject(...args),
    projectChoices: (...args) => remote.collaborationProjectChoices(...args),
    remoteMessages: (...args) => remote.collaborationMessages(...args),
    messagePrefs: (...args) => remote.collaborationMessagePrefs(...args),
    patchMessagePrefs: (...args) => remote.collaborationPatchMessagePrefs(...args),
    remoteMessageStream: (...args) => remote.collaborationMessageStream(...args),
    agentResults: (...args) => remote.collaborationAgentResults(...args),
    remoteAttachment: (...args) => remote.collaborationAttachment(...args),
    notifications: (...args) => remote.collaborationNotifications(...args),
    readNotification: (...args) => remote.collaborationReadNotification(...args),
    remoteSend: (...args) => remote.collaborationSend(...args),
    profile: (...args) => remote.collaborationProfile(...args),
    members: (...args) => remote.collaborationMembers(...args),
    directory: (...args) => remote.collaborationDirectory(...args),
    setMember: (...args) => remote.collaborationSetMember(...args),
    groupDefault: (...args) => remote.collaborationGroupDefault(...args),
    setGroupDefault: (...args) => remote.collaborationSetGroupDefault(...args),
    groupProjects: (...args) => remote.collaborationGroupProjects(...args),
    readProject: (...args) => remote.collaborationReadProject(...args),
    projectGroups: (...args) => remote.collaborationProjectGroups(...args),
    linkGroup: (...args) => remote.collaborationLinkGroup(...args),
    unlinkGroup: (...args) => remote.collaborationUnlinkGroup(...args),
    resources: (...args) => remote.collaborationProjectResources(...args),
    resourceLocation: (...args) => remote.collaborationResourceLocation(...args),
    startProjectWorkflow: (...args) => remote.collaborationStartWorkflow(...args),
    workflowApproval: (...args) => remote.collaborationWorkflowApproval(...args),
    workflowAction: (...args) => remote.collaborationWorkflowAction(...args),
    workflowOutputs: (...args) => remote.collaborationWorkflowOutputs(...args),
    artifactCenter: (...args) => remote.collaborationArtifactCenter(...args),
    searchArtifacts: (...args) => remote.collaborationSearchArtifacts(...args),
    localWorkspaceList: ctx.workspaces.list,
    fetchProjectWorkspaceLinks: async (projectId, cursor, signal) => {
      const result = await remote.collaborationWorkspaceLinks(cursor, projectId, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyWorkspaceLinksFrom(result.value)
    },
    openWorkspace: async (workspaceId, prompt) => {
      if (prompt !== undefined) {
        ctx.uiWorkspace.startSession(workspaceId as Parameters<typeof ctx.uiWorkspace.openWorkspace>[0], {
          agentPreset: 'standard', prompt, whenDraftExists: 'append',
        })
        return
      }
      await ctx.uiWorkspace.openWorkspace(
        workspaceId as Parameters<typeof ctx.uiWorkspace.openWorkspace>[0],
      )
    },
    searchKnowledge: async (query, cursor, signal) => {
      const result = await remote.collaborationKnowledgeSearchProjects(query, cursor, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyKnowledgeSearchFrom(result.value)
    },
    fetchKnowledgeDocument: async (projectId, docId, cursor, signal) => {
      const result = await remote.collaborationDocument(projectId, docId, cursor, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyDocumentFrom(result.value)
    },
    workflowArtifact: (...args) => remote.collaborationWorkflowArtifact(...args),
    ecommerce: (...args) => remote.collaborationEcommerce(...args),
    analytics: (...args) => remote.collaborationAnalytics(...args),
    operations: (...args) => remote.collaborationOperations(...args),
    followups: (...args) => remote.collaborationWorkflowFollowups(...args),
    sandbox: (...args) => remote.collaborationSandbox(...args),
    versionProposals: (...args) => remote.collaborationVersionProposals(...args),
    codingTask: (...args) => remote.collaborationCodingTask(...args),
    latestWorkflowRun: (...args) => remote.collaborationLatestWorkflowRun(...args),
    candidates: (...args) => remote.collaborationResourceCandidates(...args),
    setResource: (...args) => remote.collaborationSetResource(...args),
  }
  const workBuddyInjected: WorkBuddyInjected = {
    hooks: { pluginNavigation: connectorSettingsAvailable },
    fetchExperts: async () => {
      const result = await ctx.remote.agentPresets.list()
      if (!result.ok) throw new Error(result.error.message)
      return result.value.presets
    },
    fetchDigitalEmployees: async (query, signal) => {
      const result = await remote.collaborationDirectory(query, signal)
      if (!result.ok) throw new Error(result.error.message)
      return digitalEmployeesFrom(result.value)
    },
    setDigitalEmployeeFavorite: async (id, favorite, signal) => {
      const result = await remote.collaborationAgentFavorite(id, favorite, signal)
      if (!result.ok) throw new Error(result.error.message)
    },
    fetchKnowledgeProjects: async (cursor, signal) => {
      const result = await remote.collaborationList('projects', cursor, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyProjectsFrom(result.value)
    },
    fetchProjectDocuments: async (projectId, cursor, signal) => {
      const result = await remote.collaborationProjectDocuments(projectId, cursor, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyProjectDocumentsFrom(result.value)
    },
    fetchWorkspaceLinks: async (cursor, signal) => {
      const result = await remote.collaborationWorkspaceLinks(cursor, null, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyWorkspaceLinksFrom(result.value)
    },
    linkWorkspace: async (projectId, workspaceId, signal) => {
      const result = await remote.collaborationLinkWorkspace(projectId, workspaceId, signal)
      if (!result.ok) throw new Error(result.error.message)
    },
    unlinkWorkspace: async (workspaceId, signal) => {
      const result = await remote.collaborationUnlinkWorkspace(workspaceId, signal)
      if (!result.ok) throw new Error(result.error.message)
    },
    searchProjectKnowledge: async (projectId, query, signal) => {
      const result = await remote.collaborationKnowledgeSearch(projectId, query, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyKnowledgeHitsFrom(result.value)
    },
    fetchKnowledgeDocument: async (projectId, docId, cursor, signal) => {
      const result = await remote.collaborationDocument(projectId, docId, cursor, signal)
      if (!result.ok) throw new Error(result.error.message)
      return workBuddyDocumentFrom(result.value)
    },
    fetchSkills: async (sessionId, signal) => {
      const result = await ctx.remote.skills.list({ sessionId }, signal)
      if (!result.ok) throw new Error(result.error.message)
      return result.value.skills
    },
    fetchConnectors: async () => {
      const result = await ctx.remote.mcpConnectors.list()
      if (!result.ok) throw new Error(result.error.message)
      return result.value
    },
    startExpert: (id) => { ctx.uiWorkspace.startSession(undefined, { agentPreset: id }) },
    openSkillFile: (sessionId, cwd, path) => {
      ctx.sidebarRight.openResource(fileAddressFor(sessionId, cwd, path))
    },
    openConnectorSettings: () => { ctx.get('pluginNavigation')?.openItem('mcp-connectors') },
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: () => taskCenterInjected,
  }, TaskCenterContainer))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: WORKBUDDY_PANEL_ID,
    locale: NS,
    inject: () => workBuddyInjected,
  }, WorkBuddyPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 18,
    label: () => ctx.locale.resolveText({ zh: zh['panel.label'], en: en['panel.label'] }),
  }, PanelIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: COLLABORATION_PANEL_ID,
    locale: NS,
    inject: () => collaborationInjected,
  }, CollaborationPanel))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: COLLABORATION_PANEL_ID,
    order: 19,
    label: () => ctx.locale.resolveText({ zh: zh['collaboration.title'], en: en['collaboration.title'] }),
  }, PanelIcon))
  ctx.slots.inject('sidebar.workspaces.launcher', () => ctx.slots.register({
    name: 'sidebar.workspaces.launcher',
    id: 'workbuddy',
    order: 0,
    locale: NS,
    inject: () => ({ onOpen: () => { ctx.layout.selectPanel(WORKBUDDY_PANEL_ID) } }),
  }, WorkBuddyLauncher))
}

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'production-workflow: dictionaries')
  const disposeRemote = await ctx.remote.$mount(agentOpsRemote)
  const ui = ctx.inject([
    'remote.ragAgentOps', 'remote.agentPresets', 'remote.skills', 'remote.mcpConnectors',
    'slots', 'layout', 'sessions', 'workspaces', 'uiWorkspace', 'sidebarRight', 'shortcuts',
  ], registerUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await disposeRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await disposeRemote()
  }
}
