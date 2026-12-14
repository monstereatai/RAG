// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { WorkflowArtifactCenter } from '../src/client/WorkflowArtifactCenter.tsx'
import { zh } from '../src/client/locales.ts'

const { saveArtifactDownload } = vi.hoisted(() => ({ saveArtifactDownload: vi.fn() }))
vi.mock('../src/client/artifact-download.ts', () => ({ saveArtifactDownload }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function artifact(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: `产物 ${id}`,
    status: 'ready',
    kind: 'markdown',
    threadId: 'workflow-1',
    projectId: 'project-1',
    projectName: '客服项目',
    createdAt: '2026-12-01T10:00:00.000Z',
    downloadable: true,
    ...overrides,
  }
}

function props() {
  return {
    list: vi.fn(async (cursor: string | null) => ({
      ok: true,
      value: { items: cursor ? [] : [artifact('artifact-1')], nextCursor: null },
    })),
    load: vi.fn(async (_projectId: string, _threadId: string, _artifactId: string, mode: 'preview' | 'download') => ({
      ok: true,
      value: mode === 'preview'
        ? { title: '客服政策', preview: '# 退款政策', truncated: false }
        : { filename: '客服政策.md', base64: 'IyDlt7LkvZXlj6/kuI3op4g=' },
    })),
    t: makeTranslate(zh, commonZh),
  } as unknown as Parameters<typeof WorkflowArtifactCenter>[0]
}

describe('WorkflowArtifactCenter', () => {
  it('previews and downloads artifacts using their authorized project and workflow scope', async () => {
    const input = props()
    render(<WorkflowArtifactCenter {...input} />)

    expect(await screen.findByText('产物 artifact-1')).toBeTruthy()
    expect(screen.getByText(content => content.includes('客服项目'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /产物 artifact-1/ }))
    expect(await screen.findByText('# 退款政策')).toBeTruthy()
    expect(input.load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-1', 'preview', expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: '下载产物' }))
    await waitFor(() => {
      expect(saveArtifactDownload).toHaveBeenCalledWith({
        filename: '客服政策.md',
        base64: 'IyDlt7LkvZXlj6/kuI3op4g=',
      })
    })
    expect(input.load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-1', 'download', expect.any(AbortSignal))
  })

  it('appends pages and retries a failed page through refresh', async () => {
    const input = props()
    input.list = vi.fn(async (cursor: string | null) => ({
      ok: true,
      value: cursor === null
        ? { items: [artifact('artifact-1')], nextCursor: 'artifact-1' }
        : { items: [artifact('artifact-2')], nextCursor: null },
    })) as never
    const list = input.list as unknown as ReturnType<typeof vi.fn>
    render(<WorkflowArtifactCenter {...input} />)

    expect(await screen.findByText('产物 artifact-1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '加载更多产物' }))
    expect(await screen.findByText('产物 artifact-2')).toBeTruthy()
    expect(input.list).toHaveBeenLastCalledWith('artifact-1', expect.any(AbortSignal))

    list.mockRejectedValueOnce(new Error('artifact list unavailable'))
    fireEvent.click(screen.getByRole('button', { name: '刷新产物' }))
    expect((await screen.findByRole('alert')).textContent).toContain('artifact list unavailable')
  })

  it('does not show download for non-ready or unavailable files and reports preview denial', async () => {
    const input = props()
    input.list = vi.fn(async () => ({
      ok: true,
      value: { items: [artifact('artifact-1', { status: 'generating', downloadable: false })], nextCursor: null },
    })) as never
    input.load = vi.fn(async () => ({ ok: false, error: new Error('preview denied') })) as never
    render(<WorkflowArtifactCenter {...input} />)

    fireEvent.click(await screen.findByRole('button', { name: /产物 artifact-1/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('preview denied')
    expect(screen.queryByRole('button', { name: '下载产物' })).toBeNull()
  })

  it('rejects malformed preview and download response payloads', async () => {
    const input = props()
    input.load = vi.fn(async (_projectId: string, _threadId: string, _artifactId: string, mode: string) => ({
      ok: true,
      value: mode === 'preview'
        ? { preview: 42, truncated: false }
        : { filename: '客服政策.md', base64: 42 },
    })) as never
    render(<WorkflowArtifactCenter {...input} />)

    fireEvent.click(await screen.findByRole('button', { name: /产物 artifact-1/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid artifact preview response')

    fireEvent.click(screen.getByRole('button', { name: '下载产物' }))
    await waitFor(() => {
      expect(screen.getAllByRole('alert').some(alert =>
        alert.textContent?.includes('Invalid artifact download response'),
      )).toBe(true)
    })
  })

  it('compares a ready text artifact with its authorized parent version', async () => {
    const input = props()
    input.list = vi.fn(async () => ({
      ok: true,
      value: { items: [artifact('artifact-v2', { parentArtifactId: 'artifact-v1', version: 2 })], nextCursor: null },
    })) as never
    input.load = vi.fn(async (_projectId: string, _threadId: string, artifactId: string) => ({
      ok: true,
      value: { title: artifactId, preview: `内容 ${artifactId}`, truncated: false },
    })) as never
    render(<WorkflowArtifactCenter {...input} />)

    const compare = await screen.findByRole('button', { name: '比较上一版本' })
    fireEvent.click(compare)

    const region = await screen.findByRole('region', { name: '产物版本对比' })
    expect(region.textContent).toContain('内容 artifact-v1')
    expect(region.textContent).toContain('内容 artifact-v2')
    expect(input.load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-v1', 'preview', expect.any(AbortSignal))
    expect(input.load).toHaveBeenCalledWith('project-1', 'workflow-1', 'artifact-v2', 'preview', expect.any(AbortSignal))

    fireEvent.click(compare)
    expect(screen.queryByRole('region', { name: '产物版本对比' })).toBeNull()
  })

  it('hides version comparison for images and non-ready artifacts', async () => {
    const input = props()
    input.list = vi.fn(async () => ({
      ok: true,
      value: { items: [
        artifact('artifact-image', { kind: 'image', parentArtifactId: 'artifact-old' }),
        artifact('artifact-pending', { status: 'generating', parentArtifactId: 'artifact-old' }),
      ], nextCursor: null },
    })) as never
    render(<WorkflowArtifactCenter {...input} />)

    expect(await screen.findByRole('button', { name: /产物 artifact-image/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '比较上一版本' })).toBeNull()
  })

  it('reports a denied historical preview and cancels its paired request', async () => {
    let currentSignal: AbortSignal | undefined
    const input = props()
    input.list = vi.fn(async () => ({
      ok: true,
      value: { items: [artifact('artifact-v2', { parentArtifactId: 'artifact-v1', version: 2 })], nextCursor: null },
    })) as never
    input.load = vi.fn((_projectId: string, _threadId: string, artifactId: string, _mode: string, signal: AbortSignal) => {
      if (artifactId === 'artifact-v1') return Promise.resolve({ ok: false, error: new Error('historical preview denied') })
      currentSignal = signal
      return new Promise(() => {})
    }) as never
    render(<WorkflowArtifactCenter {...input} />)

    fireEvent.click(await screen.findByRole('button', { name: '比较上一版本' }))

    expect((await screen.findByRole('alert')).textContent).toContain('historical preview denied')
    expect(currentSignal?.aborted).toBe(true)
  })

  it('aborts both authorized preview requests when comparison is unmounted', async () => {
    const signals: AbortSignal[] = []
    const input = props()
    input.list = vi.fn(async () => ({
      ok: true,
      value: { items: [artifact('artifact-v2', { parentArtifactId: 'artifact-v1', version: 2 })], nextCursor: null },
    })) as never
    input.load = vi.fn((_projectId: string, _threadId: string, _artifactId: string, _mode: string, signal: AbortSignal) => {
      signals.push(signal)
      return new Promise(() => {})
    }) as never
    const view = render(<WorkflowArtifactCenter {...input} />)
    fireEvent.click(await screen.findByRole('button', { name: '比较上一版本' }))
    await waitFor(() => {
      expect(signals).toHaveLength(2)
    })

    view.unmount()

    expect(signals.every(signal => signal.aborted)).toBe(true)
  })

  it('aborts an outstanding list request when the center is unmounted', async () => {
    let signal: AbortSignal | undefined
    const input = props()
    input.list = vi.fn((_cursor: string | null, requestSignal: AbortSignal) => {
      signal = requestSignal
      return new Promise(() => {})
    }) as never
    const view = render(<WorkflowArtifactCenter {...input} />)
    await waitFor(() => {
      expect(signal).toBeTruthy()
    })

    view.unmount()

    expect(signal?.aborted).toBe(true)
  })
})
