/** Client-side lifecycle helper for the authenticated group-message SSE stream. */

import type { RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type { CollaborationMessageStreamFrame } from '../types.ts'

export function sequenceIsAfter(next: string, cursor: string): boolean {
  return next.length > cursor.length || (next.length === cursor.length && next > cursor)
}

export function messagesAfterCursor<Message extends { sequence: string }>(
  items: readonly Message[],
  cursor: string,
): Message[] {
  return items.filter(({ sequence }) => sequenceIsAfter(sequence, cursor))
}

export function followGroupMessages(
  stream: RemoteStreamHandle<CollaborationMessageStreamFrame, never>,
  onPage: (page: unknown) => void,
  onOpen: () => void,
  onDisconnect: (mayReconnect: boolean) => void,
): () => void {
  const lifecycle = { stopped: false }
  const stop = () => {
    if (lifecycle.stopped) return
    lifecycle.stopped = true
    stream.dispose()
  }
  const disconnect = (mayReconnect: boolean) => {
    if (lifecycle.stopped) return
    lifecycle.stopped = true
    stream.dispose()
    onDisconnect(mayReconnect)
  }

  void (async () => {
    try {
      for await (const frame of stream) {
        if (lifecycle.stopped) return
        switch (frame.type) {
          case 'open':
            onOpen()
            break
          case 'messages':
            onPage(frame.page)
            break
          case 'closed':
            disconnect(false)
            return
        }
      }
      disconnect(true)
    } catch {
      disconnect(true)
    }
  })()

  return stop
}
