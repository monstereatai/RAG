// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { TaskCenterContainer } from '../src/client/TaskCenterContainer.ts'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type RemoteResult = { ok: boolean; value?: JsonValue; error?: unknown }

function result(value: unknown): RemoteResult {
  return { ok: true, value: value as JsonValue }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe('TaskCenterContainer workflow refresh', () => {
  it('keeps a late response from the previous workflow out of the selected view', async () => {
    const staleTasks = deferred<RemoteResult>()
    const fetchTasks = vi.fn(async (threadId?: string) => {
      if (!threadId) return result({ tasks: [] })
      if (threadId === 'thread-1') return staleTasks.promise
      return result({ tasks: [{
        id: 'task-2', threadId: 'thread-2', role: 'qa', taskType: 'analysis', status: 'completed', title: 'Current workflow task',
      }] })
    })
    const workflows = [
      { threadId: 'thread-1', projectId: 'First project', status: 'running', selectedRoles: ['qa'], completedRoles: [] },
      { threadId: 'thread-2', projectId: 'Second project', status: 'running', selectedRoles: ['qa'], completedRoles: [] },
    ]
    const t = makeTranslate(zh, commonZh) as Parameters<typeof TaskCenterContainer>[0]['t']
    const props: Parameters<typeof TaskCenterContainer>[0] = {
      t,
      fetchSession: vi.fn(async () => result({ configured: true })),
      login: vi.fn(async () => result({})),
      logout: vi.fn(async () => result({})),
      fetchWorkflows: vi.fn(async () => result({ workflows })),
      startWorkflow: vi.fn(async () => result({})),
      fetchTasks,
      fetchArtifacts: vi.fn(async () => result({ artifacts: [] })),
      generateArtifact: vi.fn(async () => result({})),
      fetchRuntimeEvents: vi.fn(async () => result({ events: [] })),
      fetchCodingTask: vi.fn(async () => result({})),
      submitCodingTask: vi.fn(async () => result({})),
      resumeCodingTask: vi.fn(async () => result({})),
      cancelCodingTask: vi.fn(async () => result({})),
      reviewCodingTask: vi.fn(async () => result({})),
    }

    render(React.createElement(TaskCenterContainer, props))
    fireEvent.click(await screen.findByRole('button', { name: /Second project/ }))
    expect((await screen.findAllByText('Current workflow task')).length).toBeGreaterThan(0)

    await act(async () => {
      staleTasks.resolve(result({ tasks: [{
        id: 'task-1', threadId: 'thread-1', role: 'qa', taskType: 'analysis', status: 'completed', title: 'Stale workflow task',
      }] }))
      await staleTasks.promise
    })

    await waitFor(() => {
      expect(screen.queryByText('Stale workflow task')).toBeNull()
    })
    expect(screen.getAllByText('Current workflow task').length).toBeGreaterThan(0)
  })

  it('searches owner-scoped global tasks and ignores a late result from the previous query', async () => {
    const staleSearch = deferred<RemoteResult>()
    const workflows = [
      { threadId: 'thread-1', projectId: 'First project', status: 'running', selectedRoles: ['qa'], completedRoles: [] },
    ]
    const fetchTasks = vi.fn(async (threadId?: string, _cursor?: string, query?: string) => {
      if (threadId) return result({ tasks: [{
        id: 'workflow-task', threadId, role: 'qa', taskType: 'analysis', status: 'completed', title: 'Workflow task',
      }] })
      if (query === 'older keyword') return staleSearch.promise
      if (query === 'current keyword') return result({ items: [{
        id: 'current-search-task', threadId: 'thread-1', role: 'qa', taskType: 'analysis', status: 'completed', title: 'Current search result',
      }], nextCursor: null, hasMore: false })
      return result({ items: [], nextCursor: null, hasMore: false })
    })
    const t = makeTranslate(zh, commonZh) as Parameters<typeof TaskCenterContainer>[0]['t']
    const props: Parameters<typeof TaskCenterContainer>[0] = {
      t,
      fetchSession: vi.fn(async () => result({ configured: true })),
      login: vi.fn(async () => result({})),
      logout: vi.fn(async () => result({})),
      fetchWorkflows: vi.fn(async () => result({ workflows })),
      startWorkflow: vi.fn(async () => result({})),
      fetchTasks,
      fetchArtifacts: vi.fn(async () => result({ artifacts: [] })),
      generateArtifact: vi.fn(async () => result({})),
      fetchRuntimeEvents: vi.fn(async () => result({ events: [] })),
      fetchCodingTask: vi.fn(async () => result({})),
      submitCodingTask: vi.fn(async () => result({})),
      resumeCodingTask: vi.fn(async () => result({})),
      cancelCodingTask: vi.fn(async () => result({})),
      reviewCodingTask: vi.fn(async () => result({})),
    }

    render(React.createElement(TaskCenterContainer, props))
    fireEvent.click(await screen.findByRole('button', { name: '全部工作流' }))
    const search = await screen.findByRole('searchbox', { name: '搜索全部工作流任务' })

    fireEvent.change(search, { target: { value: 'older keyword' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    await waitFor(() => {
      expect(fetchTasks).toHaveBeenCalledWith(undefined, undefined, 'older keyword')
    })

    fireEvent.change(search, { target: { value: 'current keyword' } })
    const searchButton = screen.getByRole('button', { name: '搜索中…' })
    expect((searchButton as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(searchButton)
    expect(await screen.findByText('Current search result')).toBeTruthy()

    await act(async () => {
      staleSearch.resolve(result({ items: [{
        id: 'stale-search-task', threadId: 'thread-1', role: 'qa', taskType: 'analysis', status: 'completed', title: 'Stale search result',
      }], nextCursor: null, hasMore: false }))
      await staleSearch.promise
    })

    expect(screen.queryByText('Stale search result')).toBeNull()
    expect(screen.getByText('Current search result')).toBeTruthy()
    expect(fetchTasks).toHaveBeenCalledWith(undefined, undefined, 'current keyword')
  })
})
