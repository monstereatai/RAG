// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { CollaborationPanel } from '../src/client/CollaborationPanel.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function approvalPanel(role: 'owner' | 'admin' | 'member' = 'owner') {
  let pending = true
  const thread = {
    threadId: 'workflow-1',
    projectId: 'Launch plan',
    collaborationProjectId: 'project-1',
    status: 'pending_approval',
    pendingApprovalRoles: ['frontend'],
  }
  const ok = <T,>(value: T) => ({ ok: true as const, value })
  const props = {
    t: makeTranslate(zh, commonZh) as never,
    remoteSession: vi.fn(async () => ok({ configured: true })),
    remoteLogin: vi.fn(async () => ok(undefined)),
    remoteLogout: vi.fn(async () => ok(undefined)),
    remoteList: vi.fn(async () => ok({ items: [], nextCursor: null })),
    searchResources: vi.fn(async () => ok({ items: [], nextCursor: null })),
    searchMessages: vi.fn(async () => ok([])),
    searchTasks: vi.fn(async () => ok({ items: [], nextCursor: null })),
    searchArtifacts: vi.fn(async () => ok({ items: [], nextCursor: null })),
    fetchProjectWorkspaceLinks: vi.fn(async () => ({ items: [], nextCursor: null })),
    openWorkspace: vi.fn(async () => undefined),
    localWorkspaceList: createSnapshotStore({
      items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
    }),
    searchKnowledge: vi.fn(async () => ({ items: [], nextCursor: null, unavailableProjectCount: 0 })),
    fetchKnowledgeDocument: vi.fn(async () => ({ docId: '', filename: '' })),
    searchSessions: vi.fn(async () => ({ items: [], hasMore: false })),
    openSession: vi.fn(),
    searchFocusRequest: createSnapshotStore(0),
    artifactCenter: vi.fn(async () => ok({ items: [], nextCursor: null })),
    workflowList: vi.fn(async () => ok(pending ? [thread] : [])),
    workflowApprovals: vi.fn(async () => ok({ items: [], nextCursor: null })),
    remoteCreate: vi.fn(async () => ok({})),
    remoteMessage: vi.fn(async () => ok({})),
    projectSources: vi.fn(async () => ok({ items: [], nextCursor: null })),
    projectSource: vi.fn(async () => ok({})),
    messageProject: vi.fn(async () => ok({})),
    projectChoices: vi.fn(async () => ok({ items: [], nextCursor: null })),
    remoteMessages: vi.fn(async () => ok({ items: [], nextCursor: null })),
    messagePrefs: vi.fn(async () => ok({ pinnedMessageIds: [], muted: false, updatedAt: '' })),
    patchMessagePrefs: vi.fn(async () => ok({})),
    remoteMessageStream: vi.fn(() => ({ dispose: vi.fn(), [Symbol.asyncIterator]: async function* () {} })),
    notifications: vi.fn(),
    readNotification: vi.fn(),
    agentResults: vi.fn(),
    remoteAttachment: vi.fn(),
    remoteSend: vi.fn(async () => ok({})),
    profile: vi.fn(async () => ok({ userId: 'user-1' })),
    members: vi.fn(async () => ok([{ id: 'member-1', userId: 'user-1', role, memberType: 'human' }])),
    directory: vi.fn(async () => ok({ items: [], nextCursor: null })),
    setMember: vi.fn(async () => ok({})),
    groupProjects: vi.fn(async () => ok({ items: [], nextCursor: null })),
    groupDefault: vi.fn(async () => ok({ project: null })),
    setGroupDefault: vi.fn(async () => ok({ project: null })),
    readProject: vi.fn(async () => ok({ id: 'project-1', name: 'Launch project', status: 'active', type: 'production' })),
    projectGroups: vi.fn(async () => ok({ items: [], nextCursor: null })),
    linkGroup: vi.fn(async () => ok({})),
    unlinkGroup: vi.fn(async () => ok({})),
    resources: vi.fn(async () => ok({ items: [], nextCursor: null })),
    latestWorkflowRun: vi.fn(async () => ok({ runId: 'run-1', status: 'waiting_approval' })),
    workflowOutputs: vi.fn(async () => ok({ items: [], nextCursor: null })),
    workflowArtifact: vi.fn(async () => ok({})),
    versionProposals: vi.fn(async () => ok({ items: [], nextCursor: null })),
    ecommerce: vi.fn(async () => ok({})),
    analytics: vi.fn(async () => ok({})),
    operations: vi.fn(async () => ok({})),
    followups: vi.fn(async () => ok({ items: [], nextCursor: null })),
    sandbox: vi.fn(async () => ok({})),
    codingTask: vi.fn(async () => ok({})),
    workflowApproval: vi.fn(async () => ok({
      runId: 'run-1', status: 'pending_approval', approvalCheckpoint: 'checkpoint-1', pendingApprovalRoles: ['frontend'],
    })),
    workflowAction: vi.fn(async () => {
      pending = false
      return ok({})
    }),
    startProjectWorkflow: vi.fn(async () => ok({})),
    resourceLocation: vi.fn(async () => ok({})),
    candidates: vi.fn(async () => ok({ items: [], nextCursor: null })),
    setResource: vi.fn(async () => ok({})),
  } as unknown as Parameters<typeof CollaborationPanel>[0]
  return props
}

describe('enterprise workflow approval center', () => {
  it('loads pending workflows through employee auth and completes an approval', async () => {
    const props = approvalPanel()
    render(<CollaborationPanel {...props} />)

    fireEvent.click(await screen.findByRole('button', { name: '审批中心' }))
    const workflow = await screen.findByRole('button', { name: /Launch plan/ })
    expect(props.workflowList).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(props.workflowApprovals).toHaveBeenCalledWith(null, expect.any(AbortSignal))
    expect(screen.getByText(/本人发起的工作流，以及你有权审批的项目待办/)).toBeTruthy()

    fireEvent.click(workflow)
    fireEvent.click(await screen.findByRole('button', { name: '查看待审批' }))
    fireEvent.click(await screen.findByRole('button', { name: '批准并继续' }))

    await waitFor(() => {
      expect(props.workflowAction).toHaveBeenCalledWith(
        'workflow-1', 'approved', 'checkpoint-1', '', expect.any(AbortSignal),
      )
    })
    expect(await screen.findByText('暂无待审批工作流')).toBeTruthy()
  })

  it('loads a delegated project approval absent from the employee-owned workflow list', async () => {
    const props = approvalPanel()
    const ownerList = props.workflowList as unknown as { mockResolvedValueOnce: (value: unknown) => void }
    const teamList = props.workflowApprovals as unknown as { mockResolvedValueOnce: (value: unknown) => void }
    ownerList.mockResolvedValueOnce({ ok: true, value: [] })
    teamList.mockResolvedValueOnce({
      ok: true,
      value: {
        items: [{
          threadId: 'workflow-1',
          projectId: 'Launch plan',
          collaborationProjectId: 'project-1',
          status: 'pending_approval',
          pendingApprovalRoles: ['frontend'],
        }],
        nextCursor: null,
      },
    })
    render(<CollaborationPanel {...props} />)

    fireEvent.click(await screen.findByRole('button', { name: '审批中心' }))
    fireEvent.click(await screen.findByRole('button', { name: /Launch plan/ }))
    fireEvent.click(await screen.findByRole('button', { name: '查看待审批' }))

    expect(await screen.findByRole('button', { name: '批准并继续' })).toBeTruthy()
    expect(props.workflowAction).not.toHaveBeenCalled()
  })

  it('hides approval actions from project members without an approval role', async () => {
    const props = approvalPanel('member')
    render(<CollaborationPanel {...props} />)

    fireEvent.click(await screen.findByRole('button', { name: '审批中心' }))
    fireEvent.click(await screen.findByRole('button', { name: /Launch plan/ }))

    expect(await screen.findByText(/审批需要项目所有者或管理员权限/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '批准并继续' })).toBeNull()
    expect(props.workflowAction).not.toHaveBeenCalled()
  })

  it('keeps the inbox recoverable after a workflow list request fails', async () => {
    const props = approvalPanel()
    const loader = props.workflowList as unknown as { mockRejectedValueOnce: (error: Error) => void }
    loader.mockRejectedValueOnce(new Error('workflow list unavailable'))
    render(<CollaborationPanel {...props} />)

    fireEvent.click(await screen.findByRole('button', { name: '审批中心' }))
    expect((await screen.findByRole('alert')).textContent).toContain('workflow list unavailable')
    fireEvent.click(screen.getByRole('button', { name: '刷新待审批' }))
    expect(await screen.findByRole('button', { name: /Launch plan/ })).toBeTruthy()
  })

  it('searches groups and projects through actor-scoped RAG list endpoints', async () => {
    const props = approvalPanel()
    const search = props.searchResources as unknown as {
      mockImplementation: (fn: (section: 'groups' | 'projects', query: string, signal: AbortSignal) => Promise<unknown>) => void
    }
    search.mockImplementation(async (section, query, _signal) => ({ ok: true as const, value: {
      items: section === 'projects' && query === '财务'
        ? [{ id: 'project-2', name: '财务共享项目', type: 'production', status: 'active' }]
        : [],
      nextCursor: null,
    } }))
    render(<CollaborationPanel {...props} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), { target: { value: '财务' } })
    const result = await screen.findByRole('button', { name: '项目空间: 财务共享项目' })
    expect(props.searchResources).toHaveBeenCalledWith('groups', '财务', expect.any(AbortSignal))
    expect(props.searchResources).toHaveBeenCalledWith('projects', '财务', expect.any(AbortSignal))
    fireEvent.click(result)
    expect(await screen.findByRole('heading', { name: '财务共享项目' })).toBeTruthy()
  })

  it('does not search until the query reaches the minimum length', async () => {
    const props = approvalPanel()
    render(<CollaborationPanel {...props} />)
    const input = await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' })
    fireEvent.change(input, { target: { value: '财' } })
    expect(props.searchResources).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '财务' } })
    expect(await screen.findByText('没有找到可访问的会话、工作群、项目、消息、知识、任务或产物')).toBeTruthy()
    expect(props.searchResources).toHaveBeenCalledTimes(2)
  })

  it('shows search errors and retries with a fresh request generation', async () => {
    const props = approvalPanel()
    const sessionResult = {
      sessionId: 'local-session-1', seq: 1, snippet: 'local hit',
    }
    props.searchSessions = vi.fn(async () => ({ items: [sessionResult], hasMore: false })) as never
    const search = props.searchResources as unknown as {
      mockImplementationOnce: (fn: () => Promise<unknown>) => void
    }
    search.mockImplementationOnce(async () => { throw new Error('resource search unavailable') })
    render(<CollaborationPanel {...props} />)
    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), { target: { value: '财务' } })
    expect(await screen.findByText('部分企业搜索源暂不可用，已显示其他可用结果。')).toBeTruthy()
    expect(await screen.findByText('local hit')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试搜索' }))
    await waitFor(() => expect(screen.queryByText('部分企业搜索源暂不可用，已显示其他可用结果。')).toBeNull())
    expect(screen.getByText('local hit')).toBeTruthy()
  })

  it('aborts an outdated search and ignores its late results', async () => {
    const props = approvalPanel()
    const pending: Array<{
      section: 'groups' | 'projects'
      signal: AbortSignal
      promise: Promise<unknown>
      resolve: (value: unknown) => void
    }> = []
    const search = props.searchResources as unknown as {
      mockImplementation: (fn: (
        section: 'groups' | 'projects', query: string, signal: AbortSignal,
      ) => Promise<unknown>) => void
    }
    search.mockImplementation((section, query, signal) => {
      if (query === '旧查询') {
        let resolve!: (value: unknown) => void
        const promise = new Promise<unknown>((complete) => { resolve = complete })
        pending.push({ section, signal, promise, resolve })
        return promise
      }
      return Promise.resolve({ ok: true as const, value: {
        items: section === 'projects' ? [{ id: 'project-new', name: '新查询结果', type: 'production', status: 'active' }] : [],
        nextCursor: null,
      } })
    })
    render(<CollaborationPanel {...props} />)
    const input = await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' })
    fireEvent.change(input, { target: { value: '旧查询' } })
    await waitFor(() => {
      expect(pending).toHaveLength(2)
    })
    fireEvent.change(input, { target: { value: '新查询' } })

    const currentResult = await screen.findByRole('button', { name: '项目空间: 新查询结果' })
    expect(pending.every(({ signal }) => signal.aborted)).toBe(true)
    await act(async () => {
      pending.forEach(({ section, resolve }) => {
        resolve({ ok: true as const, value: {
          items: section === 'projects' ? [{ id: 'project-old', name: '旧查询结果', type: 'production', status: 'active' }] : [],
          nextCursor: null,
        } })
      })
      await Promise.all(pending.map(({ promise }) => promise))
    })

    expect(screen.getByRole('button', { name: '项目空间: 新查询结果' })).toBe(currentResult)
    expect(screen.queryByRole('button', { name: '项目空间: 旧查询结果' })).toBeNull()
  })
})
