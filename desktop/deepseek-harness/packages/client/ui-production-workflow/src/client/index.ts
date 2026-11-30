import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import clsx from 'clsx'
import { IconChecklistOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import agentOpsRemote from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import { CollaborationPanel, type CollaborationPanelInjected } from './CollaborationPanel.tsx'
import { TaskCenterPage } from './TaskCenterPage.tsx'
import { TaskCenterLoading, TaskCenterLogin } from './TaskCenterLogin.tsx'
import { WorkBuddyPage, type WorkBuddyInjected } from './WorkBuddyPage.tsx'
import { WorkBuddyLauncher } from './WorkBuddyLauncher.tsx'
import { en, NS, zh } from './locales.ts'
import { isExpectedArtifactListConflict } from './artifact-status.ts'
import { optimisticWorkflowRow, preserveWorkflowRow, upsertWorkflowRow } from './workflow-list.ts'
import type {
  CodingTaskRequest,
  ProductionArtifactTarget,
  StartProductionWorkflowRequest,
} from '../types.ts'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import styles from './TaskCenterPage.module.css'

export const inject = [
  'remote', 'slots', 'locale', 'layout', 'sessions', 'uiWorkspace', 'pluginNavigation', 'sidebarRight',
  'remote.agentPresets', 'remote.skills', 'remote.mcpConnectors',
] as const

const PANEL_ID = 'production-workflow' as MainPanelId
const COLLABORATION_PANEL_ID = 'enterprise-collaboration' as MainPanelId
const WORKBUDDY_PANEL_ID = 'workbuddy' as MainPanelId

type AgentOpsRemote = Context['remote']['ragAgentOps']

interface TaskCenterInjected {
  fetchSession: AgentOpsRemote['session']
  login: AgentOpsRemote['login']
  logout: AgentOpsRemote['logout']
  fetchWorkflows: AgentOpsRemote['workflows']
  startWorkflow: AgentOpsRemote['startWorkflow']
  fetchTasks: AgentOpsRemote['tasks']
  fetchArtifacts: AgentOpsRemote['artifacts']
  generateArtifact: AgentOpsRemote['generateArtifact']
  fetchRuntimeEvents: AgentOpsRemote['runtimeEvents']
  fetchCodingTask: AgentOpsRemote['codingTask']
  submitCodingTask: AgentOpsRemote['submitCodingTask']
  resumeCodingTask: AgentOpsRemote['resumeCodingTask']
  cancelCodingTask: AgentOpsRemote['cancelCodingTask']
  reviewCodingTask: AgentOpsRemote['reviewCodingTask']
}

function messageOf(error: unknown, t: PropsLocale<typeof NS>['t']): string {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
  if (message === 'E_AGENT_OPS_SESSION_EXPIRED') return t('error.session.expired')
  if (message === 'E_AGENT_OPS_SESSION_MISSING') return t('error.session.missing')
  if (message === 'E_AGENT_OPS_TIMEOUT') return t('error.timeout')
  if (message === 'E_AGENT_OPS_INVALID_AUTH_RESPONSE') return t('error.auth.response')
  const httpError = /^E_AGENT_OPS_HTTP_(\d+):(.*)$/s.exec(message)
  return httpError ? t('error.request.http', { status: httpError[1], details: httpError[2] }) : message
}

async function unwrap<T>(request: Promise<{ ok: boolean; value?: T; error?: unknown }>, t: PropsLocale<typeof NS>['t']): Promise<T> {
  const result = await request
  if (!result.ok) throw new Error(messageOf(result.error, t))
  return result.value as T
}

function asRows(value: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  const record = value as Record<string, unknown>
  for (const key of keys) if (Array.isArray(record[key])) return record[key] as unknown[]
  return []
}

function PanelIcon({ size, active }: PropsRuntime<'sidebar.panellist'>) {
  return React.createElement(IconChecklistOutlineRegular, {
    size,
    className: clsx(styles.panelIcon, active && styles.panelIconActive),
  })
}

function TaskCenterContainer({
  t,
  fetchSession,
  login,
  logout,
  fetchWorkflows,
  startWorkflow,
  fetchTasks,
  fetchArtifacts,
  generateArtifact,
  fetchRuntimeEvents,
  fetchCodingTask,
  submitCodingTask,
  resumeCodingTask,
  cancelCodingTask,
  reviewCodingTask,
}: InjectFace<TaskCenterInjected> & PropsLocale<typeof NS>) {
  const [authenticated, setAuthenticated] = React.useState<boolean>()
  const [authBusy, setAuthBusy] = React.useState(false)
  const [authError, setAuthError] = React.useState<string>()
  const [workflows, setWorkflows] = React.useState<unknown[]>([])
  const [tasks, setTasks] = React.useState<unknown[]>([])
  const [artifacts, setArtifacts] = React.useState<unknown[]>([])
  const [events, setEvents] = React.useState<unknown[]>([])
  const [taskDetail, setTaskDetail] = React.useState<unknown>()
  const [selectedThreadId, setSelectedThreadId] = React.useState<string>()
  const [selectedTaskId, setSelectedTaskId] = React.useState<string>()
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string>()

  const refresh = React.useCallback(async (
    threadId = selectedThreadId,
    taskId = selectedTaskId,
    acceptedWorkflow?: Record<string, unknown> & { threadId: string },
  ) => {
    setLoading(true)
    setError(undefined)
    try {
      const workflowRows = asRows(await unwrap(fetchWorkflows(), t), 'workflows', 'items')
      setWorkflows(acceptedWorkflow
        ? preserveWorkflowRow(workflowRows, acceptedWorkflow)
        : workflowRows)
      const firstWorkflow = workflowRows.find(item => item && typeof item === 'object'
        && typeof (item as Record<string, unknown>).threadId === 'string') as Record<string, unknown> | undefined
      const targetThreadId = threadId ?? (typeof firstWorkflow?.threadId === 'string' ? firstWorkflow.threadId : undefined)
      if (!targetThreadId) {
        setSelectedThreadId(undefined)
        setSelectedTaskId(undefined)
        setTasks([])
        setArtifacts([])
        setEvents([])
        setTaskDetail(undefined)
        return
      }
      setSelectedThreadId(targetThreadId)
      const [taskResult, artifactResult, eventResult] = await Promise.allSettled([
        unwrap(fetchTasks(targetThreadId), t),
        unwrap(fetchArtifacts(targetThreadId), t),
        unwrap(fetchRuntimeEvents(targetThreadId, undefined), t),
      ])
      if (taskResult.status === 'rejected') throw taskResult.reason
      const taskRows = asRows(taskResult.value, 'tasks', 'items')
      setTasks(taskRows)
      setArtifacts(artifactResult.status === 'fulfilled' ? asRows(artifactResult.value, 'artifacts', 'items') : [])
      setEvents(eventResult.status === 'fulfilled' ? asRows(eventResult.value, 'events', 'items') : [])
      if (artifactResult.status === 'rejected' && !isExpectedArtifactListConflict(artifactResult.reason)) {
        setError(t('error.artifacts', { error: messageOf(artifactResult.reason, t) }))
      }
      else if (eventResult.status === 'rejected') setError(t('error.events', { error: messageOf(eventResult.reason, t) }))

      const requestedTask = taskId ?? taskRows.find(item => item && typeof item === 'object'
        && typeof ((item as Record<string, unknown>).id ?? (item as Record<string, unknown>).taskId) === 'string') as Record<string, unknown> | undefined
      const resolvedTaskId = typeof requestedTask === 'string' ? requestedTask
        : requestedTask && typeof (requestedTask.id ?? requestedTask.taskId) === 'string'
          ? String(requestedTask.id ?? requestedTask.taskId) : undefined
      setSelectedTaskId(resolvedTaskId)
      const selectedTask = taskRows.find((item) => {
        if (!item || typeof item !== 'object') return false
        const row = item as Record<string, unknown>
        return String(row.id ?? row.taskId) === resolvedTaskId
      }) as Record<string, unknown> | undefined
      setTaskDetail(resolvedTaskId && selectedTask?.taskType === 'coding_task'
        ? await unwrap(fetchCodingTask(targetThreadId, resolvedTaskId), t) : undefined)
    } catch (cause) {
      setError(t('error.refresh', { error: messageOf(cause, t) }))
    } finally {
      setLoading(false)
    }
  }, [fetchWorkflows, fetchTasks, fetchArtifacts, fetchRuntimeEvents, fetchCodingTask, selectedTaskId, selectedThreadId, t])
  const refreshRef = React.useRef(refresh)
  refreshRef.current = refresh

  React.useEffect(() => {
    let active = true
    void unwrap(fetchSession(), t).then((value) => {
      const configured = Boolean(value && typeof value === 'object' && (value as Record<string, unknown>).configured)
      if (!active) return
      setAuthenticated(configured)
      if (configured) void refreshRef.current(undefined, undefined)
    }).catch((cause) => {
      if (!active) return
      setAuthenticated(false)
      setAuthError(messageOf(cause, t))
    })
    return () => { active = false }
  }, [fetchSession, t])

  if (authenticated === undefined) {
    return React.createElement(TaskCenterLoading, { t })
  }

  if (!authenticated) {
    return React.createElement(TaskCenterLogin, {
      busy: authBusy,
      ...(authError === undefined ? {} : { error: authError }),
      t,
      onLogin: async (username: string, password: string) => {
        setAuthBusy(true)
        setAuthError(undefined)
        try {
          await unwrap(login(username, password), t)
          setAuthenticated(true)
          await refreshRef.current(undefined, undefined)
        } catch (cause) {
          setAuthError(messageOf(cause, t))
        } finally {
          setAuthBusy(false)
        }
      },
    })
  }

  return React.createElement(TaskCenterPage, {
    t,
    workflows,
    tasks,
    artifacts,
    events,
    taskDetail,
    loading,
    error: error ?? null,
    selectedThreadId: selectedThreadId ?? null,
    selectedTaskId: selectedTaskId ?? null,
    onSelectWorkflow: (threadId) => { setSelectedTaskId(undefined); void refresh(threadId, undefined) },
    onSelectTask: (taskId) => { void refresh(selectedThreadId, taskId) },
    onRefresh: () => refresh(),
    onStartWorkflow: async (request: StartProductionWorkflowRequest) => {
      const accepted = optimisticWorkflowRow(await unwrap(startWorkflow(request), t), request)
      if (!accepted) throw new Error(t('workflow.error.id'))
      setWorkflows(current => upsertWorkflowRow(current, accepted))
      setSelectedThreadId(accepted.threadId)
      setSelectedTaskId(undefined)
      setTasks([])
      setArtifacts([])
      setEvents([])
      setTaskDetail(undefined)
      await refresh(accepted.threadId, undefined, accepted)
      return accepted.threadId
    },
    onGenerateArtifact: async (threadId: string, target: ProductionArtifactTarget) =>
      unwrap(generateArtifact(threadId, target), t),
    onLogout: async () => {
      await unwrap(logout(), t)
      setAuthenticated(false)
      setWorkflows([])
      setTasks([])
      setArtifacts([])
      setEvents([])
      setTaskDetail(undefined)
    },
    onSubmitCodingTask: async (request: CodingTaskRequest) => { await unwrap(submitCodingTask(request), t) },
    onResumeTask: async (threadId, taskId) => { await unwrap(resumeCodingTask(threadId, taskId), t) },
    onCancelTask: async (threadId, taskId, reason) => { await unwrap(cancelCodingTask(threadId, taskId, reason), t) },
    onReviewTask: async (threadId, taskId, decision, comment, remediationTaskId) => {
      await unwrap(reviewCodingTask({
        threadId,
        taskId,
        decision,
        ...(comment ? { comment } : {}),
        ...(remediationTaskId ? { remediationTaskId } : {}),
      }), t)
    },
  })
}

function registerUi(ctx: Context): void {
  const remote = ctx.remote.ragAgentOps as AgentOpsRemote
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
    remoteCreate: (...args) => remote.collaborationCreate(...args),
    remoteMessage: (...args) => remote.collaborationMessage(...args),
    projectSources: (...args) => remote.collaborationProjectSources(...args),
    projectSource: (...args) => remote.collaborationProjectSource(...args),
    messageProject: (...args) => remote.collaborationMessageProject(...args),
    projectChoices: (...args) => remote.collaborationProjectChoices(...args),
    remoteMessages: (...args) => remote.collaborationMessages(...args),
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
    fetchExperts: async () => {
      const result = await ctx.remote.agentPresets.list()
      if (!result.ok) throw new Error(result.error.message)
      return result.value.presets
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
    openConnectorSettings: () => { ctx.pluginNavigation.openItem('mcp-connectors') },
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
    inject: () => ({ onOpen: () => ctx.layout.selectPanel(WORKBUDDY_PANEL_ID) }),
  }, WorkBuddyLauncher))
}

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'production-workflow: dictionaries')
  const disposeRemote = await ctx.remote.$mount(agentOpsRemote)
  const ui = ctx.inject([
    'remote.ragAgentOps', 'remote.agentPresets', 'remote.skills', 'remote.mcpConnectors',
    'slots', 'layout', 'sessions', 'uiWorkspace', 'pluginNavigation', 'sidebarRight',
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
