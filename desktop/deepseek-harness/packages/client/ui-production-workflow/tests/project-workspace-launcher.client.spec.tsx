// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { ProjectWorkspaceLauncher } from '../src/client/ProjectWorkspaceLauncher.tsx'
import type { WorkBuddyWorkspaceLink } from '../src/client/WorkBuddyPage.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh) as Parameters<typeof ProjectWorkspaceLauncher>[0]['t']

function link(workspaceId: string, projectId = 'project-a', projectAvailable = true): WorkBuddyWorkspaceLink {
  return {
    workspaceId,
    projectId,
    projectName: projectId === 'project-a' ? 'Project A' : 'Project B',
    projectAvailable,
    createdAt: '2026-12-11T00:00:00.000Z',
  }
}

describe('ProjectWorkspaceLauncher', () => {
  it('opens only an authorized project link that exists in the local DSH Workspace list', async () => {
    const fetchLinks = vi.fn(async () => ({
      items: [link('workspace-local'), link('workspace-missing'), link('workspace-revoked', 'project-a', false), link('workspace-other', 'project-b')],
      nextCursor: null,
    }))
    const openWorkspace = vi.fn(async () => undefined)
    render(<ProjectWorkspaceLauncher projectId="project-a"
      localWorkspaces={[{ workspaceId: 'workspace-local', title: 'RAG source' }]}
      localWorkspacesReady fetchLinks={fetchLinks} openWorkspace={openWorkspace} t={t} />)

    const openButton = await screen.findByRole('button', { name: '打开 RAG source' })
    expect(screen.getByText('部分关联的 Workspace 不在这台设备上。')).toBeTruthy()
    expect(screen.queryByText('打开 workspace-missing')).toBeNull()
    expect(screen.queryByText('打开 workspace-revoked')).toBeNull()
    expect(screen.queryByText('打开 workspace-other')).toBeNull()
    expect(fetchLinks).toHaveBeenCalledWith('project-a', null, expect.any(AbortSignal))

    fireEvent.click(openButton)
    await waitFor(() => { expect(openWorkspace).toHaveBeenCalledWith('workspace-local') })
  })

  it('loads another page, de-duplicates workspace ids, and opens its local Workspace', async () => {
    const fetchLinks = vi.fn()
      .mockResolvedValueOnce({ items: [link('workspace-one')], nextCursor: 'next-page' })
      .mockResolvedValueOnce({ items: [link('workspace-one'), link('workspace-two')], nextCursor: null })
    const openWorkspace = vi.fn(async () => undefined)
    render(<ProjectWorkspaceLauncher projectId="project-a"
      localWorkspaces={[
        { workspaceId: 'workspace-one', title: 'One' },
        { workspaceId: 'workspace-two', title: 'Two' },
      ]}
      localWorkspacesReady fetchLinks={fetchLinks} openWorkspace={openWorkspace} t={t} />)

    fireEvent.click(await screen.findByRole('button', { name: '加载更多 Workspace' }))
    const secondButton = await screen.findByRole('button', { name: '打开 Two' })
    expect(fetchLinks).toHaveBeenNthCalledWith(2, 'project-a', 'next-page', expect.any(AbortSignal))
    expect(screen.getAllByRole('button', { name: '打开 One' })).toHaveLength(1)
    fireEvent.click(secondButton)
    await waitFor(() => { expect(openWorkspace).toHaveBeenCalledWith('workspace-two') })
  })

  it('ignores a late result from the previous enterprise project', async () => {
    let resolveOld!: (value: { items: WorkBuddyWorkspaceLink[]; nextCursor: null }) => void
    const fetchLinks = vi.fn((projectId: string) => projectId === 'project-a'
      ? new Promise<{ items: WorkBuddyWorkspaceLink[]; nextCursor: null }>((resolve) => { resolveOld = resolve })
      : Promise.resolve({ items: [link('workspace-b', 'project-b')], nextCursor: null }))
    const openWorkspace = vi.fn(async () => undefined)
    const props = {
      projectId: 'project-a',
      localWorkspaces: [{ workspaceId: 'workspace-a', title: 'A' }, { workspaceId: 'workspace-b', title: 'B' }],
      localWorkspacesReady: true,
      fetchLinks,
      openWorkspace,
      t,
    }
    const view = render(<ProjectWorkspaceLauncher {...props} />)
    view.rerender(<ProjectWorkspaceLauncher {...props} projectId="project-b" />)

    expect(await screen.findByRole('button', { name: '打开 B' })).toBeTruthy()
    await act(async () => { resolveOld({ items: [link('workspace-a')], nextCursor: null }) })
    expect(screen.queryByRole('button', { name: '打开 A' })).toBeNull()
    expect(fetchLinks.mock.calls.map(([projectId]) => projectId)).toEqual(['project-a', 'project-b'])
  })

  it('shows request and open failures and allows retry', async () => {
    const fetchLinks = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [link('workspace-local')], nextCursor: null })
    const openWorkspace = vi.fn(async () => { throw new Error('workspace closed') })
    render(<ProjectWorkspaceLauncher projectId="project-a"
      localWorkspaces={[{ workspaceId: 'workspace-local', title: 'Local' }]}
      localWorkspacesReady fetchLinks={fetchLinks} openWorkspace={openWorkspace} t={t} />)

    expect(await screen.findByText('Workspace 操作失败：offline')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试搜索' }))
    fireEvent.click(await screen.findByRole('button', { name: '打开 Local' }))
    expect(await screen.findByText('Workspace 操作失败：workspace closed')).toBeTruthy()
  })

  it('waits for the local DSH Workspace snapshot before reporting links unavailable', async () => {
    const props = {
      projectId: 'project-a',
      localWorkspaces: [{ workspaceId: 'workspace-local', title: 'Local' }],
      localWorkspacesReady: false,
      fetchLinks: vi.fn(async () => ({ items: [link('workspace-local')], nextCursor: null })),
      openWorkspace: vi.fn(async () => undefined),
      t,
    }
    const view = render(<ProjectWorkspaceLauncher {...props} />)

    expect(await screen.findByText('正在读取本机 Workspace 列表…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '打开 Local' })).toBeNull()
    expect(screen.queryByText('部分关联的 Workspace 不在这台设备上。')).toBeNull()

    view.rerender(<ProjectWorkspaceLauncher {...props} localWorkspacesReady />)
    expect(await screen.findByRole('button', { name: '打开 Local' })).toBeTruthy()
  })
})
