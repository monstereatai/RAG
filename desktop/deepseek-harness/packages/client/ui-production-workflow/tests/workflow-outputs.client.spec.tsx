// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { WorkflowOutputs } from '../src/client/CollaborationPanel.tsx'
import { zh } from '../src/client/locales.ts'

const { saveArtifactDownload } = vi.hoisted(() => ({ saveArtifactDownload: vi.fn() }))
vi.mock('../src/client/artifact-download.ts', () => ({ saveArtifactDownload }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function outputProps() {
  const list = vi.fn(async (_projectId: string, _threadId: string, kind: 'task' | 'artifact') => ({
    ok: true,
    value: {
      items: kind === 'artifact' ? [{
        id: 'artifact-1', title: '客服政策.md', status: 'ready', kind: 'markdown', downloadable: true,
      }] : [],
      nextCursor: null,
    },
  }))
  const load = vi.fn(async (_projectId: string, _threadId: string, _artifactId: string, mode: 'preview' | 'download') => ({
    ok: true,
    value: mode === 'preview'
      ? { preview: '# 退款政策', truncated: false }
      : { filename: '客服政策.md', base64: 'IyDlt7LkvZXlj6/kuI3op4g=' },
  }))
  const props = {
    projectId: 'project-1',
    threadId: 'workflow-1',
    list,
    load,
    requestTask: vi.fn(),
    editable: false,
    t: makeTranslate(zh, commonZh),
  } as unknown as Parameters<typeof WorkflowOutputs>[0]
  return { props, list, load }
}

describe('WorkflowOutputs', () => {
  it('loads project workflow artifacts, previews the selected artifact and downloads through the authorized API', async () => {
    const { props, list, load } = outputProps()
    render(<WorkflowOutputs {...props} />)

    await waitFor(() => { expect(list).toHaveBeenCalledWith('project-1', 'workflow-1', 'task', null, expect.any(AbortSignal)) })
    fireEvent.click(screen.getByRole('button', { name: '产物' }))

    expect(await screen.findByText('客服政策.md')).toBeTruthy()
    expect(list).toHaveBeenLastCalledWith('project-1', 'workflow-1', 'artifact', null, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: '查看文本产物' }))
    expect(await screen.findByText('# 退款政策')).toBeTruthy()
    expect(load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-1', 'preview', expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: '下载产物' }))
    await waitFor(() => { expect(load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-1', 'download', expect.any(AbortSignal)) })
    await waitFor(() => { expect(saveArtifactDownload).toHaveBeenCalledWith({ filename: '客服政策.md', base64: 'IyDlt7LkvZXlj6/kuI3op4g=' }) })
  })

  it('loads and appends the next output page using the returned cursor', async () => {
    const { props } = outputProps()
    const list = vi.fn(async (
      _projectId: string,
      _threadId: string,
      kind: 'task' | 'artifact',
      cursor: string | null,
    ) => ({
      ok: true,
      value: kind !== 'artifact'
        ? { items: [], nextCursor: null }
        : cursor === null
          ? {
            items: [{ id: 'artifact-1', title: '第一份产物.md', status: 'ready', kind: 'markdown' }],
            nextCursor: 'artifact-1',
          }
          : {
            items: [{ id: 'artifact-2', title: '第二份产物.md', status: 'ready', kind: 'markdown' }],
            nextCursor: null,
          },
    }))
    props.list = list as unknown as typeof props.list
    render(<WorkflowOutputs {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '产物' }))
    expect(await screen.findByText('第一份产物.md')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }))

    expect(await screen.findByText('第二份产物.md')).toBeTruthy()
    expect(screen.getByText('第一份产物.md')).toBeTruthy()
    expect(list).toHaveBeenLastCalledWith('project-1', 'workflow-1', 'artifact', 'artifact-1', expect.any(AbortSignal))
  })

  it('compares a version with its authorized parent artifact', async () => {
    const { props } = outputProps()
    props.list = vi.fn(async (_projectId: string, _threadId: string, kind: 'task' | 'artifact') => ({
      ok: true,
      value: {
        items: kind === 'artifact' ? [{
          id: 'artifact-current',
          parentArtifactId: 'artifact-previous',
          title: '客服政策 v2',
          status: 'ready',
          kind: 'markdown',
        }] : [],
        nextCursor: null,
      },
    })) as unknown as typeof props.list
    props.load = vi.fn(async (_projectId: string, _threadId: string, artifactId: string) => ({
      ok: true,
      value: artifactId === 'artifact-previous'
        ? { id: artifactId, title: '客服政策 v1', preview: '# 舊版條款', truncated: false }
        : { id: artifactId, title: '客服政策 v2', preview: '# 新版條款', truncated: false },
    })) as unknown as typeof props.load
    render(<WorkflowOutputs {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '产物' }))
    expect(await screen.findByText('客服政策 v2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '比较上一版本' }))

    expect(await screen.findByText('# 舊版條款')).toBeTruthy()
    expect(screen.getByText('# 新版條款')).toBeTruthy()
    expect(screen.getByRole('region', { name: '产物版本对比' })).toBeTruthy()
    expect(props.load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-previous', 'preview', expect.any(AbortSignal))
    expect(props.load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-current', 'preview', expect.any(AbortSignal))
  })

  it('reports a denied version preview without displaying partial comparison data', async () => {
    const { props } = outputProps()
    props.list = vi.fn(async (_projectId: string, _threadId: string, kind: 'task' | 'artifact') => ({
      ok: true,
      value: {
        items: kind === 'artifact' ? [{
          id: 'artifact-current',
          parentArtifactId: 'artifact-previous',
          title: '客服政策 v2',
          status: 'ready',
          kind: 'markdown',
        }] : [],
        nextCursor: null,
      },
    })) as unknown as typeof props.list
    let siblingPreviewSignal: AbortSignal | undefined
    props.load = vi.fn((_projectId: string, _threadId: string, artifactId: string, _mode: 'preview' | 'download', signal: AbortSignal) => {
      if (artifactId === 'artifact-previous') {
        return Promise.resolve({ ok: false, error: new Error('previous artifact access denied') })
      }
      siblingPreviewSignal = signal
      return new Promise(() => {})
    }) as unknown as typeof props.load
    render(<WorkflowOutputs {...props} />)

    fireEvent.click(screen.getByRole('button', { name: '产物' }))
    expect(await screen.findByText('客服政策 v2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '比较上一版本' }))

    expect((await screen.findByRole('alert')).textContent).toContain('previous artifact access denied')
    expect(screen.queryByText('# 新版条款')).toBeNull()
    expect(siblingPreviewSignal?.aborted).toBe(true)
  })

  it('reports list and preview failures without exposing a download action', async () => {
    const { props, list, load } = outputProps()
    list.mockRejectedValueOnce(new Error('task list unavailable'))
    render(<WorkflowOutputs {...props} />)
    expect((await screen.findByRole('alert')).textContent).toContain('task list unavailable')

    list.mockResolvedValueOnce({
      ok: true,
      value: { items: [{ id: 'artifact-1', title: '客服政策.md', status: 'ready', kind: 'markdown', downloadable: true }], nextCursor: null },
    })
    fireEvent.click(screen.getByRole('button', { name: '产物' }))
    expect(await screen.findByText('客服政策.md')).toBeTruthy()
    load.mockResolvedValueOnce({ ok: false, error: new Error('preview denied') } as never)
    fireEvent.click(screen.getByRole('button', { name: '查看文本产物' }))
    expect((await screen.findByRole('alert')).textContent).toContain('preview denied')
    expect(screen.getByRole('button', { name: '下载产物' })).toBeTruthy()
  })
})
