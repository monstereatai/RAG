import { describe, expect, it, vi } from 'vitest'
import type { RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type { CollaborationMessageStreamFrame } from '../src/types.ts'
import { followGroupMessages, messagesAfterCursor } from '../src/client/group-message-stream.ts'

describe('group message stream', () => {
  it('drops duplicate pages by monotonic sequence cursor', () => {
    const items = [
      { id: 'old', sequence: '9' },
      { id: 'next', sequence: '10' },
      { id: 'later', sequence: '11' },
    ]

    expect(messagesAfterCursor(items, '9')).toEqual(items.slice(1))
  })

  it('dispatches Host stream frames and reconnects when the stream ends', async () => {
    const { stream: source, dispose } = createStream([
      { type: 'open' },
      { type: 'messages', page: { items: [{ id: 'm1' }] } },
    ])
    const onPage = vi.fn()
    const onOpen = vi.fn()
    const onDisconnect = vi.fn()

    followGroupMessages(source, onPage, onOpen, onDisconnect)
    await vi.waitFor(() => { expect(onDisconnect).toHaveBeenCalledWith(true) })

    expect(onOpen).toHaveBeenCalledOnce()
    expect(onPage).toHaveBeenCalledWith({ items: [{ id: 'm1' }] })
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('falls back to polling when the server closes the stream', async () => {
    const { stream: source, dispose } = createStream([{ type: 'closed' }])
    const onDisconnect = vi.fn()

    followGroupMessages(source, vi.fn(), vi.fn(), onDisconnect)
    await vi.waitFor(() => { expect(onDisconnect).toHaveBeenCalledWith(false) })
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('reconnects after a carrier failure', async () => {
    const { stream: source } = createStream([], new Error('carrier lost'))
    const onDisconnect = vi.fn()

    followGroupMessages(source, vi.fn(), vi.fn(), onDisconnect)
    await vi.waitFor(() => { expect(onDisconnect).toHaveBeenCalledWith(true) })
  })

  it('disposes a pending stream without publishing a late frame', async () => {
    let resolveNext!: (result: IteratorResult<CollaborationMessageStreamFrame>) => void
    const dispose = vi.fn(() => {})
    const source = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<CollaborationMessageStreamFrame>>((resolve) => { resolveNext = resolve }),
        return: async () => ({ done: true, value: undefined }),
      }),
      dispose,
      end: () => {},
      send: () => {},
    } as unknown as RemoteStreamHandle<CollaborationMessageStreamFrame, never>
    const onOpen = vi.fn()
    const onDisconnect = vi.fn()
    const stop = followGroupMessages(source, vi.fn(), onOpen, onDisconnect)

    stop()
    resolveNext({ done: false, value: { type: 'open' } })
    await Promise.resolve()

    expect(dispose).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()
    expect(onDisconnect).not.toHaveBeenCalled()
  })
})

function createStream(
  frames: readonly CollaborationMessageStreamFrame[],
  failure?: Error,
): { stream: RemoteStreamHandle<CollaborationMessageStreamFrame, never>; dispose: ReturnType<typeof vi.fn> } {
  const dispose = vi.fn(() => {})
  const stream = {
    async *[Symbol.asyncIterator]() {
      if (failure) throw failure
      yield* frames
    },
    dispose,
    end: () => {},
    send: () => {},
  } as unknown as RemoteStreamHandle<CollaborationMessageStreamFrame, never>
  return { stream, dispose }
}
