import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-production-workflow/remote'
import { TaskCenterPage } from './TaskCenterPage.tsx'
import { SessionRetry, TaskCenterLoading, TaskCenterLogin } from './TaskCenterLogin.tsx'
import { NS } from './locales.ts'
import { isExpectedArtifactListConflict } from './artifact-status.ts'
import { optimisticWorkflowRow, preserveWorkflowRow, upsertWorkflowRow } from './workflow-list.ts'
import { RequestGeneration } from './request-generation.ts'
import type { CodingTaskRequest, ProductionArtifactTarget, StartProductionWorkflowRequest } from '../types.ts'

type AgentOpsRemote = Context['remote']['ragAgentOps']

export interface TaskCenterInjected {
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
  if (message === 'E_AGENT_OPS_SESSION_UNAVAILABLE') return t('error.session.unavailable')
  if (message === 'E_AGENT_OPS_FORBIDDEN') return t('error.session.forbidden')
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

function nextCursorOf(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const cursor = (value as Record<string, unknown>).nextCursor
  return typeof cursor === 'string' && cursor.length > 0 ? cursor : null
}


export function TaskCenterContainer({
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
}: InjectFace<TaskCenterInjected> & PropsLocale<typeof NS>): React.ReactElement {
  const [authenticated, setAuthenticated] = React.useState<boolean>()
  const [sessionAttempt, setSessionAttempt] = React.useState(0)
  const [sessionFailed, setSessionFailed] = React.useState(false)
  const [authBusy, setAuthBusy] = React.useState(false)
  const [authError, setAuthError] = React.useState<string>()
  const [workflows, setWorkflows] = React.useState<unknown[]>([])
  const [tasks, setTasks] = React.useState<unknown[]>([])
  const [globalTasks, setGlobalTasks] = React.useState<unknown[]>([])
  const [globalTaskQuery, setGlobalTaskQuery] = React.useState('')
  const [artifacts, setArtifacts] = React.useState<unknown[]>([])
  const [events, setEvents] = React.useState<unknown[]>([])
  const [taskDetail, setTaskDetail] = React.useState<unknown>()
  const [selectedThreadId, setSelectedThreadId] = React.useState<string>()
  const [selectedTaskId, setSelectedTaskId] = React.useState<string>()
  const [loading, setLoading] = React.useState(false)
  const [loadingMoreTasks, setLoadingMoreTasks] = React.useState(false)
  const [loadingGlobalTasks, setLoadingGlobalTasks] = React.useState(false)
  const [globalTaskNextCursor, setGlobalTaskNextCursor] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string>()
  const refreshGeneration = React.useRef(new RequestGeneration())
  const globalTaskPageGeneration = React.useRef(new RequestGeneration())

  const refresh = React.useCallback(async (
    threadId = selectedThreadId,
    taskId?: string,
    acceptedWorkflow?: Record<string, unknown> & { threadId: string },
  ) => {
    const requestedTaskId = taskId ?? (threadId === selectedThreadId ? selectedTaskId : undefined)
    const request = refreshGeneration.current.begin()
    const globalTaskRequest = globalTaskPageGeneration.current.begin()
    setLoadingMoreTasks(false)
    setLoadingGlobalTasks(false)
    setLoading(true)
    setError(undefined)
    try {
      const workflowRows = asRows(await unwrap(fetchWorkflows(), t), 'workflows', 'items')
      if (!refreshGeneration.current.isCurrent(request)) return
      setWorkflows(acceptedWorkflow
        ? preserveWorkflowRow(workflowRows, acceptedWorkflow)
        : workflowRows)
      const firstWorkflow = workflowRows.find(item => item && typeof item === 'object'
        && typeof (item as Record<string, unknown>).threadId === 'string') as Record<string, unknown> | undefined
      const targetThreadId = threadId ?? (typeof firstWorkflow?.threadId === 'string' ? firstWorkflow.threadId : undefined)
      if (!targetThreadId) {
        if (!refreshGeneration.current.isCurrent(request)) return
        setSelectedThreadId(undefined)
        setSelectedTaskId(undefined)
        setTasks([])
        if (globalTaskPageGeneration.current.isCurrent(globalTaskRequest)) {
          setGlobalTasks([])
          setGlobalTaskNextCursor(null)
        }
        setArtifacts([])
        setEvents([])
        setTaskDetail(undefined)
        return
      }
      setSelectedThreadId(targetThreadId)
      const [globalTaskResult, workflowTaskResult, artifactResult, eventResult] = await Promise.allSettled([
        unwrap(fetchTasks(undefined, undefined, globalTaskQuery || undefined), t),
        unwrap(fetchTasks(targetThreadId, undefined, undefined), t),
        unwrap(fetchArtifacts(targetThreadId), t),
        unwrap(fetchRuntimeEvents(targetThreadId, undefined), t),
      ])
      if (!refreshGeneration.current.isCurrent(request)) return
      if (workflowTaskResult.status === 'rejected') throw workflowTaskResult.reason
      const workflowTaskRows = asRows(workflowTaskResult.value, 'tasks', 'items')
      const taskRowsById = new Map<string, unknown>()
      const globalRequestIsCurrent = globalTaskPageGeneration.current.isCurrent(globalTaskRequest)
      const globalTaskRows = globalRequestIsCurrent && globalTaskResult.status === 'fulfilled'
        ? asRows(globalTaskResult.value, 'tasks', 'items')
        : []
      if (globalRequestIsCurrent) {
        setGlobalTasks(globalTaskRows)
        setGlobalTaskNextCursor(globalTaskResult.status === 'fulfilled'
          ? nextCursorOf(globalTaskResult.value)
          : null)
      }
      for (const item of [...globalTaskRows, ...workflowTaskRows]) {
        if (!item || typeof item !== 'object') continue
        const row = item as Record<string, unknown>
        const id = row.id ?? row.taskId
        if (typeof id === 'string') taskRowsById.set(id, item)
      }
      const taskRows = [...taskRowsById.values()]
      setTasks(taskRows)
      setArtifacts(artifactResult.status === 'fulfilled' ? asRows(artifactResult.value, 'artifacts', 'items') : [])
      setEvents(eventResult.status === 'fulfilled' ? asRows(eventResult.value, 'events', 'items') : [])
      if (globalRequestIsCurrent && globalTaskResult.status === 'rejected') {
        setError(t('error.globalTasks', { error: messageOf(globalTaskResult.reason, t) }))
      }
      if (artifactResult.status === 'rejected' && !isExpectedArtifactListConflict(artifactResult.reason)) {
        setError(t('error.artifacts', { error: messageOf(artifactResult.reason, t) }))
      }
      else if (eventResult.status === 'rejected') setError(t('error.events', { error: messageOf(eventResult.reason, t) }))

      const requestedTask = requestedTaskId ?? taskRows.find(item => item && typeof item === 'object'
        && (item as Record<string, unknown>).threadId === targetThreadId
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
      const detail = resolvedTaskId && selectedTask?.taskType === 'coding_task'
        ? await unwrap(fetchCodingTask(
          typeof selectedTask.threadId === 'string' ? selectedTask.threadId : targetThreadId,
          resolvedTaskId,
        ), t) : undefined
      if (!refreshGeneration.current.isCurrent(request)) return
      setTaskDetail(detail)
    } catch (cause) {
      if (refreshGeneration.current.isCurrent(request)) {
        setError(t('error.refresh', { error: messageOf(cause, t) }))
      }
    } finally {
      if (refreshGeneration.current.isCurrent(request)) setLoading(false)
    }
  }, [
    fetchWorkflows,
    fetchTasks,
    fetchArtifacts,
    fetchRuntimeEvents,
    fetchCodingTask,
    selectedTaskId,
    selectedThreadId,
    globalTaskQuery,
    t,
  ])
  const refreshRef = React.useRef(refresh)
  refreshRef.current = refresh

  const loadMoreGlobalTasks = React.useCallback(async () => {
    const cursor = globalTaskNextCursor
    if (cursor === null || loading || loadingMoreTasks) return
    const request = globalTaskPageGeneration.current.begin()
    setLoadingMoreTasks(true)
    try {
      const value = await unwrap(fetchTasks(undefined, cursor, globalTaskQuery || undefined), t)
      if (!globalTaskPageGeneration.current.isCurrent(request)) return
      const rows = asRows(value, 'tasks', 'items')
      setGlobalTasks((current) => {
        const byId = new Map<string, unknown>()
        for (const item of [...current, ...rows]) {
          if (!item || typeof item !== 'object') continue
          const row = item as Record<string, unknown>
          const id = row.id ?? row.taskId
          if (typeof id === 'string') byId.set(id, item)
        }
        return [...byId.values()]
      })
      setTasks((current) => {
        const byId = new Map<string, unknown>()
        for (const item of [...current, ...rows]) {
          if (!item || typeof item !== 'object') continue
          const row = item as Record<string, unknown>
          const id = row.id ?? row.taskId
          if (typeof id === 'string') byId.set(id, item)
        }
        return [...byId.values()]
      })
      setGlobalTaskNextCursor(nextCursorOf(value))
    } catch (cause) {
      if (globalTaskPageGeneration.current.isCurrent(request)) {
        setError(t('error.globalTasks', { error: messageOf(cause, t) }))
      }
    } finally {
      if (globalTaskPageGeneration.current.isCurrent(request)) setLoadingMoreTasks(false)
    }
  }, [fetchTasks, globalTaskNextCursor, globalTaskQuery, loading, loadingMoreTasks, t])

  const searchGlobalTasks = React.useCallback(async (query: string) => {
    const normalizedQuery = query.trim()
    const request = globalTaskPageGeneration.current.begin()
    setGlobalTaskQuery(normalizedQuery)
    setGlobalTasks([])
    setGlobalTaskNextCursor(null)
    setLoadingMoreTasks(false)
    setLoadingGlobalTasks(true)
    setError(undefined)
    try {
      const value = await unwrap(fetchTasks(undefined, undefined, normalizedQuery || undefined), t)
      if (!globalTaskPageGeneration.current.isCurrent(request)) return
      const rows = asRows(value, 'tasks', 'items')
      setGlobalTasks(rows)
      setGlobalTaskNextCursor(nextCursorOf(value))
      setTasks((current) => {
        const workflowRows = current.filter(item => item && typeof item === 'object'
          && (item as Record<string, unknown>).threadId === selectedThreadId)
        const byId = new Map<string, unknown>()
        for (const item of [...rows, ...workflowRows]) {
          if (!item || typeof item !== 'object') continue
          const row = item as Record<string, unknown>
          const id = row.id ?? row.taskId
          if (typeof id === 'string') byId.set(id, item)
        }
        return [...byId.values()]
      })
    } catch (cause) {
      if (globalTaskPageGeneration.current.isCurrent(request)) {
        setError(t('error.globalTasks', { error: messageOf(cause, t) }))
      }
    } finally {
      if (globalTaskPageGeneration.current.isCurrent(request)) setLoadingGlobalTasks(false)
    }
  }, [fetchTasks, selectedThreadId, t])

  React.useEffect(() => {
    return () => {
      refreshGeneration.current.invalidate()
      globalTaskPageGeneration.current.invalidate()
    }
  }, [])

  React.useEffect(() => {
    let active = true
    void unwrap(fetchSession(), t).then((value) => {
      const configured = value.configured
      if (!active) return
      setAuthenticated(configured)
      if (configured) void refreshRef.current(undefined, undefined)
    }).catch(() => {
      if (active) setSessionFailed(true)
    })
    return () => { active = false }
  }, [fetchSession, t, sessionAttempt])

  if (sessionFailed) return React.createElement(SessionRetry, {
    t,
    retry: () => {
      setSessionFailed(false)
      setSessionAttempt(value => value + 1)
    },
  })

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
    globalTasksHasMore: globalTaskNextCursor !== null,
    globalTasks,
    globalTaskQuery,
    globalTasksLoading: loadingGlobalTasks,
    loadingMoreTasks,
    onSearchGlobalTasks: searchGlobalTasks,
    onLoadMoreTasks: () => { void loadMoreGlobalTasks() },
    onSelectWorkflow: (threadId) => { setSelectedTaskId(undefined); void refresh(threadId, undefined) },
    onSelectTask: (taskId, threadId) => { void refresh(threadId ?? selectedThreadId, taskId) },
    onRefresh: () => refresh(),
    onStartWorkflow: async (request: StartProductionWorkflowRequest) => {
      const accepted = optimisticWorkflowRow(await unwrap(startWorkflow(request), t), request)
      if (!accepted) throw new Error(t('workflow.error.id'))
      setWorkflows(current => upsertWorkflowRow(current, accepted))
      setSelectedThreadId(accepted.threadId)
      setSelectedTaskId(undefined)
      setTasks([])
      setGlobalTasks([])
      setGlobalTaskNextCursor(null)
      setArtifacts([])
      setEvents([])
      setTaskDetail(undefined)
      await refresh(accepted.threadId, undefined, accepted)
      return accepted.threadId
    },
    onGenerateArtifact: async (threadId: string, target: ProductionArtifactTarget) =>
      unwrap(generateArtifact(threadId, target), t),
    onLogout: async () => {
      refreshGeneration.current.invalidate()
      globalTaskPageGeneration.current.invalidate()
      await unwrap(logout(), t)
      setAuthenticated(false)
      setWorkflows([])
      setTasks([])
      setGlobalTasks([])
      setGlobalTaskQuery('')
      setGlobalTaskNextCursor(null)
      setLoadingGlobalTasks(false)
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
