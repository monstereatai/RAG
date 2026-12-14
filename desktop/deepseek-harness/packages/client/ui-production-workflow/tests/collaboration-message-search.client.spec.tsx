// @vitest-environment jsdom
import { ClientWorkspaceModel } from '../../../api/workspace-controller/src/client/model.ts'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionSearchResultItem } from '@deepseek-ai/dsh-api-session-controller/client'
import { CollaborationPanel, type CollaborationPanelInjected } from '../src/client/CollaborationPanel.tsx'
import { zh } from '../src/client/locales.ts'

vi.mock('../src/client/group-message-stream.ts', () => ({
  followGroupMessages: () => () => undefined,
  messagesAfterCursor: (items: Array<{ sequence: string }>, cursor: string) =>
    items.filter(({ sequence }) => BigInt(sequence) > BigInt(cursor)),
}))

afterEach(cleanup)

const injectedNames = [
  'remoteSession', 'remoteLogin', 'remoteLogout', 'remoteList', 'searchResources', 'searchMessages', 'searchTasks', 'searchArtifacts', 'fetchProjectWorkspaceLinks', 'openWorkspace', 'searchKnowledge', 'fetchKnowledgeDocument', 'searchSessions', 'openSession',
  'workflowList', 'workflowApprovals', 'remoteCreate', 'remoteMessage', 'projectSources', 'projectSource',
  'messageProject', 'projectChoices', 'remoteMessages', 'messagePrefs', 'patchMessagePrefs', 'remoteMessageStream',
  'agentResults', 'remoteAttachment', 'notifications', 'readNotification', 'remoteSend', 'profile', 'members', 'directory', 'setMember', 'groupProjects', 'groupDefault', 'setGroupDefault',
  'readProject', 'projectGroups', 'linkGroup', 'unlinkGroup', 'resources', 'latestWorkflowRun', 'workflowOutputs',
  'artifactCenter', 'workflowArtifact', 'versionProposals', 'ecommerce', 'analytics', 'operations', 'followups',
  'sandbox', 'codingTask', 'workflowApproval', 'workflowAction', 'startProjectWorkflow', 'resourceLocation',
  'candidates', 'setResource',
] as const satisfies readonly (keyof CollaborationPanelInjected)[]
type PanelMocks = Record<(typeof injectedNames)[number], ReturnType<typeof vi.fn>>

function createPanelMocks(): PanelMocks {
  const mocks = Object.fromEntries(injectedNames.map(name => [
    name,
    vi.fn(async () => ({ ok: true, value: [] })),
  ])) as PanelMocks
  mocks.searchKnowledge.mockResolvedValue({ items: [], nextCursor: null, unavailableProjectCount: 0 })
  mocks.fetchKnowledgeDocument.mockResolvedValue({ docId: 'doc-1', filename: 'knowledge.md' })
  mocks.fetchProjectWorkspaceLinks.mockResolvedValue({ items: [], nextCursor: null })
  mocks.searchSessions.mockResolvedValue({ items: [], hasMore: false })
  return mocks
}

function injectedPanel(calls: PanelMocks): CollaborationPanelInjected {
  return {
    ...Object.fromEntries(injectedNames.map(name => [name, calls[name]])),
    searchFocusRequest: createSnapshotStore(0),
    localWorkspaceList: createSnapshotStore({
      items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
    }),
  } as unknown as CollaborationPanelInjected
}

describe('CollaborationPanel message search', () => {
  it('offers a session retry instead of asking for a password after an outage', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValueOnce({ ok: false, error: { message: 'E_AGENT_OPS_SESSION_UNAVAILABLE' } })
      .mockResolvedValueOnce({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injectedPanel(calls)} t={t} />)
    fireEvent.click(await screen.findByText('重试连接'))
    expect(await screen.findByRole('searchbox')).toBeTruthy()
    expect(calls.remoteLogin).not.toHaveBeenCalled()
  })

  it('subscribes to the real workspace model without losing the method receiver', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: false } })
    const localWorkspaceList = new ClientWorkspaceModel({} as never)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    const view = render(<CollaborationPanel {...injectedPanel(calls)} localWorkspaceList={localWorkspaceList} t={t} />)
    expect(await screen.findByRole('button', { name: t('auth.login') })).toBeTruthy()
    view.unmount()
  })

  it('merges native DSH session hits and opens the exact matching message', async () => {
    const hit: SessionSearchResultItem = {
      sessionId: SessionId('session-42'),
      seq: SessionSeq(17),
      snippet: 'Review the enterprise permission design',
    }
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchSessions.mockResolvedValue({ items: [hit], hasMore: true })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: 'permission design' },
    })
    expect(await screen.findByText('本地会话还有更多匹配项，请缩小搜索范围。')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', {
      name: /本地会话: session-42 · Review the enterprise permission design/,
    }))

    expect(calls.searchSessions).toHaveBeenCalledWith('permission design', expect.any(AbortSignal))
    expect(calls.openSession).toHaveBeenCalledWith(SessionId('session-42'), SessionSeq(17))
  })

  it('focuses search when the global shortcut request is received', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    const injected = injectedPanel(calls)
    render(<CollaborationPanel {...injected} t={makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']} />)

    const search = await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' })
    act(() => { injected.searchFocusRequest.set(1) })

    await waitFor(() => expect(document.activeElement).toBe(search))
  })

  it('keeps enterprise results available when the local DSH index is unavailable', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [{
      id: 'group-1', name: '产品评审群', status: 'active', type: 'enterprise',
    }], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchSessions.mockRejectedValue(new Error('local index unavailable'))

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: '产品评审' },
    })

    expect(await screen.findByText('本地会话搜索暂不可用，仍可使用企业搜索结果。')).toBeTruthy()
    expect(await screen.findByRole('button', { name: '工作群: 产品评审群' })).toBeTruthy()
  })

  it('keeps local session hits available when an enterprise search source fails', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockRejectedValue(new Error('enterprise list unavailable'))
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchSessions.mockResolvedValue({ items: [{
      sessionId: SessionId('local-session-9'), seq: SessionSeq(9), snippet: 'Local-only match',
    }], hasMore: false })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: 'Local-only' },
    })

    expect(await screen.findByText('部分企业搜索源暂不可用，已显示其他可用结果。')).toBeTruthy()
    expect(await screen.findByRole('button', { name: /本地会话: local-session-9 · Local-only match/ })).toBeTruthy()
  })

  it('supports roving arrow-key navigation across global search results', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchSessions.mockResolvedValue({ items: [
      { sessionId: SessionId('session-a'), seq: SessionSeq(1), snippet: 'First result' },
      { sessionId: SessionId('session-b'), seq: SessionSeq(2), snippet: 'Second result' },
    ], hasMore: false })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    const search = await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' })
    fireEvent.change(search, { target: { value: 'result' } })
    const first = await screen.findByRole('button', { name: /本地会话: session-a · First result/ })
    const second = await screen.findByRole('button', { name: /本地会话: session-b · Second result/ })

    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second, { key: 'Home' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(second)
    expect(second.getAttribute('tabindex')).toBe('0')
    fireEvent.keyDown(second, { key: 'End' })
    expect(document.activeElement).toBe(second)
    fireEvent.click(second)
    expect(calls.openSession).toHaveBeenCalledWith(SessionId('session-b'), SessionSeq(2))
  })

  it('searches knowledge across authorized project pages and rechecks access when preview opens', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchKnowledge.mockResolvedValue({ items: [{
      id: 'project-9:chunk-2', projectId: 'project-9', projectName: '运营项目',
      docId: 'doc-9', chunkId: 'chunk-2', content: '工单升级规则', headingPath: '响应流程', score: 0.8,
    }], nextCursor: null, unavailableProjectCount: 0 })
    calls.fetchKnowledgeDocument.mockResolvedValue({
      docId: 'doc-9', filename: 'ops.md', metadata: { title: '工单操作规范' },
      preview: { items: [{ chunkId: 'chunk-2', headingPath: '响应流程', content: '超时后升级给值班负责人。' }], truncated: false, nextCursor: null },
    })

    render(<CollaborationPanel {...injectedPanel(calls)} t={makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']} />)
    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: '工单升级' },
    })

    const result = await screen.findByRole('button', { name: '知识片段: 运营项目 · 响应流程' })
    fireEvent.click(result)
    expect(calls.searchKnowledge).toHaveBeenCalledWith('工单升级', null, expect.any(AbortSignal))
    expect(calls.fetchKnowledgeDocument).toHaveBeenCalledWith('project-9', 'doc-9', null, expect.any(AbortSignal))
    expect(await screen.findByRole('heading', { name: '工单操作规范' })).toBeTruthy()
    expect(await screen.findByText('超时后升级给值班负责人。')).toBeTruthy()
  })

  it('continues into the next authorized project page when the first page has no hits', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchKnowledge
      .mockResolvedValueOnce({ items: [], nextCursor: 'project-8', unavailableProjectCount: 0 })
      .mockResolvedValueOnce({ items: [{
        id: 'project-9:chunk-2', projectId: 'project-9', projectName: '运营项目',
        docId: 'doc-9', chunkId: 'chunk-2', content: '检索命中',
      }], nextCursor: null, unavailableProjectCount: 0 })

    render(<CollaborationPanel {...injectedPanel(calls)} t={makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']} />)
    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: '检索命中' },
    })
    fireEvent.click(await screen.findByRole('button', { name: '继续搜索其他项目' }))

    expect(await screen.findByRole('button', { name: '知识片段: 运营项目 · doc-9' })).toBeTruthy()
    expect(calls.searchKnowledge).toHaveBeenNthCalledWith(2, '检索命中', 'project-8', expect.any(AbortSignal))
  })

  it('cancels stale local search and ignores its late result', async () => {
    const firstHit: SessionSearchResultItem = {
      sessionId: SessionId('stale-session'), seq: SessionSeq(1), snippet: 'stale match',
    }
    const secondHit: SessionSearchResultItem = {
      sessionId: SessionId('current-session'), seq: SessionSeq(2), snippet: 'current match',
    }
    let firstSignal: AbortSignal | undefined
    let resolveFirst: ((page: { items: readonly SessionSearchResultItem[]; hasMore: boolean }) => void) | undefined
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchSessions.mockImplementation((query, signal) => {
      if (query === 'first query') {
        firstSignal = signal
        return new Promise((resolve) => { resolveFirst = resolve })
      }
      return Promise.resolve({ items: [secondHit], hasMore: false })
    })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)
    const search = await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' })
    fireEvent.change(search, { target: { value: 'first query' } })
    await waitFor(() => expect(calls.searchSessions).toHaveBeenCalledTimes(1))
    fireEvent.change(search, { target: { value: 'second query' } })
    await waitFor(() => expect(calls.searchSessions).toHaveBeenCalledTimes(2))
    expect(firstSignal?.aborted).toBe(true)

    expect(await screen.findByRole('button', { name: /本地会话: current-session · current match/ })).toBeTruthy()
    resolveFirst?.({ items: [firstHit], hasMore: false })
    await waitFor(() => expect(screen.queryByRole('button', { name: /stale-session/ })).toBeNull())
    expect(screen.getByRole('button', { name: /本地会话: current-session · current match/ })).toBeTruthy()
  })

  it('searches actor-scoped artifacts and opens the existing authorized artifact preview', async () => {
    const artifact = {
      id: 'artifact-7',
      title: 'Quarterly policy',
      status: 'ready',
      kind: 'markdown',
      threadId: 'workflow-2',
      projectId: 'project-2',
      projectName: 'Finance',
      createdAt: '2026-12-09T12:00:00.000Z',
      downloadable: true,
    }
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [artifact], nextCursor: null } })
    calls.artifactCenter.mockResolvedValue({ ok: true, value: { items: [artifact], nextCursor: null } })
    calls.workflowArtifact.mockResolvedValue({ ok: true, value: { title: artifact.title, preview: 'Policy preview', truncated: false } })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: 'Quarterly policy' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /产物中心: Quarterly policy · Finance/ }))

    await waitFor(() => {
      expect(calls.searchArtifacts).toHaveBeenCalledWith('Quarterly policy', null, expect.any(AbortSignal))
      expect(calls.workflowArtifact).toHaveBeenCalledWith(
        'project-2', 'workflow-2', 'artifact-7', 'preview', expect.any(AbortSignal),
      )
    })
    expect(await screen.findByText('Policy preview')).toBeTruthy()
  })

  it('rechecks a notification before opening the exact group message', async () => {
    const calls = createPanelMocks()
    const group = { id: 'group-2', name: '产品评审群', status: 'active', type: 'enterprise' }
    const item = { id: 'notice-1', messageId: 'message-9', group, readAt: null }
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.groupDefault.mockResolvedValue({ ok: true, value: { project: null } })
    calls.groupProjects.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.notifications.mockResolvedValue({ ok: true, value: { items: [item], nextCursor: null } })
    calls.readNotification.mockResolvedValueOnce({ ok: false, error: { message: '不可访问' } })
      .mockResolvedValueOnce({ ok: true, value: { read: true } })
    calls.remoteMessage.mockResolvedValue({ ok: true, value: {
      id: item.messageId, content: '请查看文档', senderId: 'other', sequence: '9', projectId: null, replyToMessageId: null,
    } })
    calls.remoteMessages.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.messagePrefs.mockResolvedValue({ ok: true, value: { pinnedMessageIds: [], muted: false, available: true } })
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injectedPanel(calls)} t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: '提到我的消息' }))
    const open = await screen.findByRole('button', { name: /产品评审群/ })
    fireEvent.click(open)
    expect(await screen.findByText(/不可访问/)).toBeTruthy()
    expect(calls.remoteMessage).not.toHaveBeenCalled()
    fireEvent.click(open)
    expect(await screen.findByText('请查看文档')).toBeTruthy()
    expect(calls.readNotification).toHaveBeenCalledWith(item.id, expect.any(AbortSignal))
    expect(calls.remoteMessage).toHaveBeenCalledWith(group.id, item.messageId, expect.any(AbortSignal))
  })

  it('opens a search hit only after loading that message through the authorized group message API', async () => {
    const hit = {
      id: 'message-9',
      groupId: 'group-2',
      groupName: '产品评审群',
      groupType: 'enterprise',
      sequence: '9',
      projectId: null,
      createdAt: '2026-12-09T12:00:00.000Z',
      excerpt: '请复核新版工作台权限设计',
    }
    const target = {
      id: hit.id,
      content: '请复核新版工作台权限设计后再发布',
      senderId: 'employee-2',
      sequence: hit.sequence,
      replyToMessageId: null,
      projectId: null,
    }
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [hit] })
    calls.remoteMessage.mockResolvedValue({ ok: true, value: target })
    calls.remoteMessages.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.messagePrefs.mockResolvedValue({ ok: true, value: {
      pinnedMessageIds: [], muted: false, unreadCursor: '0', updatedAt: '2026-12-09T12:00:00.000Z', available: true,
    } })
    calls.members.mockResolvedValue({ ok: true, value: [] })
    calls.groupDefault.mockResolvedValue({ ok: true, value: { project: null } })
    calls.groupProjects.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.remoteMessageStream.mockResolvedValue({
      dispose: vi.fn(),
      [Symbol.asyncIterator]: async function* () {},
    })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: '权限设计' },
    })
    const result = await screen.findByRole('button', { name: /产品评审群 · 群消息 · 请复核新版工作台权限设计/ })
    fireEvent.click(result)

    await waitFor(() => {
      expect(calls.remoteMessage).toHaveBeenCalledWith('group-2', 'message-9', expect.any(AbortSignal))
    })
    const selectedMessage = await screen.findByText(target.content)
    expect(selectedMessage.closest('[data-search-target="true"]')).toBeTruthy()
    await waitFor(() => {
      expect(calls.remoteMessages).toHaveBeenCalledWith('group-2', '9', expect.any(AbortSignal))
    })
  })

  it('does not fall back to a group message list when the target is no longer accessible', async () => {
    const hit = {
      id: 'message-revoked',
      groupId: 'group-2',
      groupName: '产品评审群',
      groupType: 'enterprise',
      sequence: '9',
      projectId: 'project-revoked',
      createdAt: '2026-12-09T12:00:00.000Z',
      excerpt: '受权限控制的消息摘要',
    }
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [hit] })
    calls.remoteMessage.mockResolvedValue({ ok: false, error: new Error('message is no longer accessible') })
    calls.remoteMessages.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.messagePrefs.mockResolvedValue({ ok: true, value: {
      pinnedMessageIds: [], muted: false, updatedAt: '2026-12-09T12:00:00.000Z', available: true,
    } })
    calls.members.mockResolvedValue({ ok: true, value: [] })
    calls.groupDefault.mockResolvedValue({ ok: true, value: { project: null } })
    calls.groupProjects.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.remoteMessageStream.mockResolvedValue({
      dispose: vi.fn(),
      [Symbol.asyncIterator]: async function* () {},
    })

    const injected = injectedPanel(calls)
    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injected} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: '受权限控制' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /产品评审群 · 群消息 · 受权限控制的消息摘要/ }))

    expect((await screen.findByRole('alert')).textContent).toContain('message is no longer accessible')
    expect(calls.remoteMessages).not.toHaveBeenCalled()
    expect(screen.queryByText('暂无群消息')).toBeNull()
  })

  it('opens a scoped workflow task from global search at its project and task detail', async () => {
    const calls = createPanelMocks()
    calls.remoteSession.mockResolvedValue({ ok: true, value: { configured: true } })
    calls.profile.mockResolvedValue({ ok: true, value: { userId: 'employee-1' } })
    calls.remoteList.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchResources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchMessages.mockResolvedValue({ ok: true, value: [] })
    calls.searchArtifacts.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.searchTasks.mockResolvedValue({ ok: true, value: { items: [{
      id: 'task-44', title: 'Workspace frontend task', status: 'completed', taskType: 'coding_task',
      threadId: 'workflow-9', projectId: 'project-4', projectName: '工作台项目',
      projectType: 'production', createdAt: '2026-12-11T10:00:00.000Z',
    }], nextCursor: null } })
    calls.members.mockResolvedValue({ ok: true, value: [] })
    calls.directory.mockResolvedValue({ ok: true, value: [] })
    calls.projectSources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.projectGroups.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.resources.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.latestWorkflowRun.mockResolvedValue({ ok: true, value: { runId: 'run-9', status: 'completed' } })
    calls.workflowOutputs.mockResolvedValue({ ok: true, value: { items: [], nextCursor: null } })
    calls.codingTask.mockResolvedValue({ ok: true, value: { taskId: 'task-44', runId: 'run-9', status: 'completed' } })

    const t = makeTranslate(zh, commonZh) as Parameters<typeof CollaborationPanel>[0]['t']
    render(<CollaborationPanel {...injectedPanel(calls)} t={t} />)

    fireEvent.change(await screen.findByRole('searchbox', { name: '搜索会话、工作群、项目、消息、知识、任务和产物' }), {
      target: { value: 'frontend task' },
    })
    fireEvent.click(await screen.findByRole('button', { name: '工作流任务: Workspace frontend task · 工作台项目' }))

    expect(await screen.findByRole('heading', { name: '工作台项目' })).toBeTruthy()
    expect(await screen.findByText(/任务 task-44 · Run run-9/)).toBeTruthy()
    expect(calls.searchTasks).toHaveBeenCalledWith('frontend task', null, expect.any(AbortSignal))
    expect(calls.latestWorkflowRun).toHaveBeenCalledWith('project-4', 'workflow-9', expect.any(AbortSignal))
    expect(calls.codingTask).toHaveBeenCalledWith('project-4', 'workflow-9', 'detail', 'task-44', null, expect.any(AbortSignal))
  })
})
