// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { GroupEntrySummary, GroupMessages } from '../src/client/CollaborationPanel.tsx'
import { zh } from '../src/client/locales.ts'

vi.mock('../src/client/group-message-stream.ts', () => ({
  followGroupMessages: () => () => undefined,
  messagesAfterCursor: (items: Array<{ sequence: string }>, cursor: string) => items.filter(({ sequence }) => sequence > cursor),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function groupMessageProps(patchFailure?: Error) {
  const t = makeTranslate(zh, commonZh) as Parameters<typeof GroupMessages>[0]['t']
  const state: { pinnedMessageIds: string[]; muted: boolean; unreadCursor?: string; updatedAt: string; available: boolean } = {
    pinnedMessageIds: [] as string[],
    muted: false,
    updatedAt: '2026-12-06T00:00:00.000Z',
    available: true,
  }
  const messagePrefs = vi.fn(async () => ({ ok: true, value: { ...state, pinnedMessageIds: [...state.pinnedMessageIds] } }))
  const patchMessagePrefs = vi.fn(async (_groupId: string, patch: Record<string, unknown>) => {
    if (patchFailure) return { ok: false, error: patchFailure }
    if (typeof patch.pinMessageId === 'string' && !state.pinnedMessageIds.includes(patch.pinMessageId)) {
      state.pinnedMessageIds.push(patch.pinMessageId)
    }
    if (typeof patch.unpinMessageId === 'string') {
      state.pinnedMessageIds = state.pinnedMessageIds.filter(id => id !== patch.unpinMessageId)
    }
    if (typeof patch.muted === 'boolean') state.muted = patch.muted
    if (typeof patch.unreadCursor === 'string') state.unreadCursor = patch.unreadCursor
    if (patch.unreadCursor === null) delete state.unreadCursor
    return { ok: true, value: { ...state, pinnedMessageIds: [...state.pinnedMessageIds] } }
  })
  const props = {
    entry: { id: 'group-1', name: 'Product', status: 'active', type: 'temporary' },
    roster: [],
    projects: [],
    defaultProject: null,
    remoteMessage: vi.fn(async () => ({ ok: true, value: {} })),
    remoteMessages: vi.fn(async () => ({ ok: true, value: { items: [{ id: 'message-1', content: 'Review the launch plan', senderId: 'user-1', sequence: '2', replyToMessageId: null, projectId: null }], nextCursor: null } })),
    messagePrefs,
    patchMessagePrefs,
    remoteMessageStream: vi.fn(() => ({ dispose: vi.fn(), [Symbol.asyncIterator]: async function* () {} })),
    agentResults: vi.fn(),
    remoteAttachment: vi.fn(),
    remoteSend: vi.fn(async () => ({ ok: true, value: {} })),
    directory: vi.fn(async () => ({ ok: true, value: { items: [], nextCursor: null } })),
    messageProject: vi.fn(async () => ({ ok: true, value: {} })),
    projectChoices: vi.fn(async () => ({ ok: true, value: { items: [], nextCursor: null } })),
    onOpenProject: undefined,
    onOpenCommerceLink: vi.fn(),
    onOpenOperationsLink: vi.fn(),
    t,
  } as unknown as Parameters<typeof GroupMessages>[0]
  return { props, messagePrefs, patchMessagePrefs }
}

describe('GroupMessages preferences', () => {
  it('previews untrusted text without executing markup and checks access again after closing', async () => {
    const { props } = groupMessageProps()
    const messages = vi.fn().mockResolvedValue({ ok: true, value: { items: [{
      id: 'message-1', senderId: 'user-1', sequence: '1', content: 'File', attachmentRefs: ['file-id'], projectId: null,
    }] } })
    const text = '<img src=x onerror=alert(1)>'
    const load = vi.fn().mockResolvedValueOnce({ ok: true, value: { filename: 'index.html', base64: btoa(text) } })
      .mockResolvedValueOnce({ ok: false, error: { message: 'expired' } })
    render(<GroupMessages {...props} remoteMessages={messages} remoteAttachment={load} />)
    fireEvent.click(await screen.findByText('预览附件 1'))
    expect((await screen.findByText(text)).tagName).toBe('PRE')
    fireEvent.click(screen.getByText('关闭预览'))
    fireEvent.click(screen.getByText('预览附件 1'))
    expect(await screen.findByText(/expired/)).toBeTruthy()
    expect(screen.queryByText(text)).toBeNull()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it.each(['allowed', 'unlinked', 'revoked', 'version changed'])('rechecks desktop handoff when %s', async (mode) => {
    const { props } = groupMessageProps()
    const messages = vi.fn().mockResolvedValue({ ok: true, value: { items: [{
      id: 'msg', senderId: 'user-1', sequence: '1', projectId: 'p', content: 'Review code', mentions: [{ agentId: 'a' }],
    }] } })
    const agent = { name: 'Dev', agentId: 'a', version: 2, status: 'completed', answer: 'Check tests' }
    const results = vi.fn().mockResolvedValueOnce({ ok: true, value: { items: [agent] } })
      .mockResolvedValue(mode === 'revoked' ? { ok: false, error: { message: 'revoked' } } : {
        ok: true, value: { items: [{ ...agent, version: mode === 'version changed' ? 3 : 2 }] },
      })
    const link = { workspaceId: 'w', projectId: 'p', projectAvailable: true, createdAt: '', projectName: 'Project' }
    const page = { items: [link], nextCursor: null }
    const desktop = {
      localWorkspaces: [{ workspaceId: 'w', title: 'Code' }], localWorkspacesReady: true, openWorkspace: vi.fn().mockResolvedValue(undefined),
      fetchLinks: vi.fn().mockResolvedValueOnce(page).mockResolvedValue(mode === 'unlinked' ? { items: [], nextCursor: null } : page),
    }
    render(<GroupMessages {...props} remoteMessages={messages} viewerId="user-1" agentResults={results} desktop={desktop} />)
    fireEvent.click(await screen.findByText('查看数字员工回复'))
    fireEvent.click(await screen.findByText('在本机继续'))
    const open = await screen.findByText('打开 Code')
    expect(desktop.openWorkspace).not.toHaveBeenCalled()
    fireEvent.click(open)
    if (mode === 'allowed') {
      await waitFor(() => { expect(desktop.openWorkspace).toHaveBeenCalledWith('w', expect.stringMatching(/Review code.*Dev v2.*Check tests/s)) })
    } else {
      await screen.findByRole('alert')
      expect(desktop.openWorkspace).not.toHaveBeenCalled()
    }
  })

  it('shows private replies only to the sender and drops a previous result on access failure', async () => {
    const { props } = groupMessageProps()
    const messages = vi.fn().mockResolvedValue({ ok: true, value: { items: [{
      id: 'message-1', senderId: 'user-1', sequence: '1', content: '@Research', mentions: [{ agentId: 'research' }],
    }] } })
    const results = vi.fn().mockResolvedValueOnce({ ok: true, value: { items: [{
      name: 'Research', agentId: 'research', version: 4, status: 'completed', answer: 'Private report',
    }] } }).mockResolvedValueOnce({ ok: false, error: { message: 'revoked' } })
    const ui = (viewerId: string) =>
      <GroupMessages {...props} remoteMessages={messages} viewerId={viewerId} agentResults={results} />
    const view = render(ui('another-user'))
    expect(await screen.findByText('@Research')).toBeTruthy()
    expect(screen.queryByText('查看数字员工回复')).toBeNull()
    view.rerender(ui('user-1'))
    fireEvent.click(await screen.findByText('查看数字员工回复'))
    expect(await screen.findByText('Private report')).toBeTruthy()
    fireEvent.click(screen.getByText('刷新回复'))
    expect(await screen.findByText('运行未完成')).toBeTruthy()
    expect(screen.queryByText('Private report')).toBeNull()
  })

  it('shows group unread count and mute state in its directory summary', () => {
    const t = makeTranslate(zh, commonZh) as Parameters<typeof GroupMessages>[0]['t']
    render(<GroupEntrySummary entry={{ id: 'group-1', name: 'Product', type: 'temporary', status: 'active', unreadCount: 4, muted: true }} section="groups" t={t} />)

    expect(screen.getByText('Product')).toBeTruthy()
    expect(screen.getByText('已开启免打扰 · 4 条未读消息')).toBeTruthy()
  })

  it('does not display stale unread or mute values when group preferences are unavailable', () => {
    const t = makeTranslate(zh, commonZh) as Parameters<typeof GroupMessages>[0]['t']
    render(<GroupEntrySummary entry={{ id: 'group-1', name: 'Product', type: 'temporary', status: 'active', unreadCount: 4, muted: true, messagePrefsAvailable: false }} section="groups" t={t} />)

    expect(screen.getByText(/群消息偏好暂不可用/)).toBeTruthy()
    expect(screen.queryByText(/4 条未读消息/)).toBeNull()
    expect(screen.queryByText('已开启免打扰')).toBeNull()
  })

  it('loads per-user mute, pin and read cursor state and persists changes through the API', async () => {
    const { props, patchMessagePrefs } = groupMessageProps()
    render(<GroupMessages {...props} />)

    await screen.findByText('Review the launch plan')
    fireEvent.click(await screen.findByRole('button', { name: '开启免打扰' }))
    await waitFor(() => { expect(patchMessagePrefs).toHaveBeenCalledWith('group-1', { muted: true }, expect.any(AbortSignal)) })

    fireEvent.click(await screen.findByRole('button', { name: '为我置顶' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '取消置顶' })).toBeTruthy() })
    expect(patchMessagePrefs).toHaveBeenCalledWith('group-1', { pinMessageId: 'message-1' }, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '取消置顶' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '为我置顶' })).toBeTruthy() })
    expect(patchMessagePrefs).toHaveBeenCalledWith('group-1', { unpinMessageId: 'message-1' }, expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: '全部标记已读' }))
    await waitFor(() => { expect(screen.getByText('已读至序号 2')).toBeTruthy() })
    expect(patchMessagePrefs).toHaveBeenCalledWith('group-1', { unreadCursor: '2' }, expect.any(AbortSignal))
  })

  it('keeps the current preference state and reports API failures', async () => {
    const { props } = groupMessageProps(new Error('preference write failed'))
    render(<GroupMessages {...props} />)

    fireEvent.click(await screen.findByRole('button', { name: '开启免打扰' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开启免打扰' })).toBeTruthy()
  })

  it.each(['single', 'multiple', 'other sender', 'changed version', 'more pages', 'revoked', 'removed'])(
    'only hands a new personal send to a uniquely bound workspace (%s)', async (mode) => {
      const { props } = groupMessageProps()
      props.roster = [{ id: 'row', memberId: 'agent-42', role: 'member', memberType: 'agent' }]
      const link = { projectId: 'p', workspaceId: 'w', projectAvailable: true }
      const desktop = {
        localWorkspacesReady: true, localWorkspaces: [{ workspaceId: 'w', title: 'Repo' }], openWorkspace: vi.fn(),
        fetchLinks: vi.fn().mockResolvedValue({ items: mode === 'multiple' ? [link, link] : [link], nextCursor: mode === 'more pages' ? 'next' : null }),
      }
      let resolvePage: (() => void) | undefined
      if (mode === 'removed') desktop.fetchLinks.mockImplementationOnce(() => new Promise(resolve => {
        resolvePage = () => resolve({ items: [link], nextCursor: null })
      }))
      const send = vi.fn().mockResolvedValue({ ok: true, value: {
        id: 'sent', projectId: 'p', senderId: mode === 'other sender' ? 'another' : 'me', content: 'Task',
        mentions: [{ agentId: 'agent-42', agentVersion: 3 }],
      } })
      const results = vi.fn().mockResolvedValue({ ok: true, value: { items: [{
        name: 'Dev', agentId: 'agent-42', version: mode === 'changed version' ? 4 : 3,
        status: mode === 'revoked' ? 'revoked' : 'completed', answer: 'Review',
      }] } })
      const view = render(<GroupMessages {...props} viewerId="me" desktop={desktop} remoteSend={send} agentResults={results}
        defaultProject={{ id: 'p', name: 'Project', status: 'active', type: 'project' }} />)
      const selector = await screen.findByRole('combobox', { name: '提及成员或数字员工' })
      fireEvent.change(selector, { target: { value: 'agent:agent-42' } })
      fireEvent.click(screen.getByRole('button', { name: '提及成员或数字员工' }))
      fireEvent.click(screen.getByRole('button', { name: '发送' }))
      await waitFor(() => { expect(screen.getByRole('textbox', { name: '群消息' })).toHaveProperty('value', '') })
      expect(send).toHaveBeenCalledTimes(1)
      if (mode === 'removed') {
        await waitFor(() => expect(resolvePage).toBeDefined())
        view.rerender(<GroupMessages {...props} viewerId="me" desktop={{ ...desktop, localWorkspaces: [] }}
          remoteSend={send} agentResults={results} defaultProject={{ id: 'p', name: 'Project', status: 'active', type: 'project' }} />)
        await act(async () => { resolvePage?.() })
      }
      if (mode === 'single') expect(desktop.openWorkspace).toHaveBeenCalledWith('w', expect.stringMatching(/Task.*Review/s))
      else expect(desktop.openWorkspace).not.toHaveBeenCalled()
    },
  )

  it('sends an active group Agent as a structured mention with an immutable label span', async () => {
    const { props } = groupMessageProps()
    props.roster = [{ id: 'member-row-1', memberId: 'agent-42', role: 'member', memberType: 'agent' }]
    props.directory = vi.fn(async () => ({ ok: true, value: {
      items: [{ kind: 'agent', id: 'agent-42', label: 'Research Assistant' }], nextCursor: null,
    } }))
    render(<GroupMessages {...props} />)

    const selector = await screen.findByRole('combobox', { name: '提及成员或数字员工' })
    expect(screen.getByRole('option', { name: '数字员工 · Research Assistant' })).toBeTruthy()
    fireEvent.change(selector, { target: { value: 'agent:agent-42' } })
    fireEvent.click(screen.getByRole('button', { name: '提及成员或数字员工' }))
    const composer = screen.getByRole('textbox', { name: '群消息' }) as HTMLTextAreaElement
    expect(composer).toHaveProperty('value', '@Research Assistant ')
    expect(document.activeElement).toBe(composer)
    expect(composer.selectionStart).toBe(composer.value.length)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(props.remoteSend).toHaveBeenCalledWith(
        'group-1',
        '@Research Assistant ',
        expect.any(String),
        [{ kind: 'agent', agentId: 'agent-42', label: 'Research Assistant', start: 0, end: 19 }],
        null,
        null,
        [],
        expect.any(AbortSignal),
      )
    })
  })

  it('keeps human member mentions on the existing userId envelope', async () => {
    const { props } = groupMessageProps()
    props.roster = [{ id: 'member-row-1', memberId: 'user-17', role: 'member', memberType: 'human' }]
    props.directory = vi.fn(async () => ({ ok: true, value: {
      items: [{ kind: 'human', id: 'user-17', label: 'alice' }], nextCursor: null,
    } }))
    render(<GroupMessages {...props} />)

    fireEvent.change(await screen.findByRole('combobox', { name: '提及成员或数字员工' }), { target: { value: 'human:user-17' } })
    fireEvent.click(screen.getByRole('button', { name: '提及成员或数字员工' }))
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(props.remoteSend).toHaveBeenCalledWith(
        'group-1', '@alice ', expect.any(String), [{ userId: 'user-17', start: 0, end: 6 }], null, null, [],
        expect.any(AbortSignal),
      )
    })
  })

  it('drops a structured mention when the user edits its visible span', async () => {
    const { props } = groupMessageProps()
    props.roster = [{ id: 'member-row-1', memberId: 'agent-42', role: 'member', memberType: 'agent' }]
    render(<GroupMessages {...props} />)

    fireEvent.change(await screen.findByRole('combobox', { name: '提及成员或数字员工' }), { target: { value: 'agent:agent-42' } })
    fireEvent.click(screen.getByRole('button', { name: '提及成员或数字员工' }))
    fireEvent.change(screen.getByRole('textbox', { name: '群消息' }), { target: { value: '@another-agent ' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(props.remoteSend).toHaveBeenCalledWith(
        'group-1', '@another-agent ', expect.any(String), [], null, null, [], expect.any(AbortSignal),
      )
    })
  })

  it('offers a retry when loading preferences fails', async () => {
    const { props, messagePrefs } = groupMessageProps()
    messagePrefs.mockRejectedValueOnce(new Error('preference read failed'))
    render(<GroupMessages {...props} />)

    expect(await screen.findByText(/消息偏好加载失败：Error: preference read failed/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('button', { name: '开启免打扰' })).toBeTruthy()
  })

  it('offers a retry and hides controls when Redis reports unavailable preferences', async () => {
    const { props, messagePrefs } = groupMessageProps()
    messagePrefs.mockResolvedValueOnce({ ok: true, value: {
      pinnedMessageIds: [], muted: false, updatedAt: '2026-12-06T00:00:00.000Z', available: false,
    } })
    render(<GroupMessages {...props} />)

    expect(await screen.findByText(/群消息偏好暂不可用，请稍后重试/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '开启免打扰' })).toBeNull()
    expect(screen.getByRole('button', { name: '为我置顶' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('button', { name: '开启免打扰' })).toBeTruthy()
  })

  it('aborts preference loading when the group view unmounts', async () => {
    let signal: AbortSignal | undefined
    const { props } = groupMessageProps()
    const load = vi.fn((_groupId: string, requestSignal: AbortSignal) => {
      signal = requestSignal
      return new Promise<{ ok: boolean; value: unknown }>(() => undefined)
    })
    render(<GroupMessages {...props} messagePrefs={load as typeof props.messagePrefs} />)
    await waitFor(() => { expect(signal).toBeDefined() })
    cleanup()
    expect(signal?.aborted).toBe(true)
  })
})
