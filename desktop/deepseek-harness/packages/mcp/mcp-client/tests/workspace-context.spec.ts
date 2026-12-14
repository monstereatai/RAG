import { expect, it } from 'vitest'
import { workspaceMetadata } from '../src/tools.ts'

it('passes only the calling session workspace to built-in local RAG tools', () => {
  const options = { serverName: 'rag-knowledge', endpoint: 'http://127.0.0.1:3104/mcp',
    toolCallTimeoutMs: 5000, registrationFailure: 'contain' as const }
  const records = [{ id: 'w', sessionIds: ['s'], path: '/private' }]
  const ctx = { get: () => ({ list: () => records }) } as never
  const execution = { agent: { id: 's' } } as never
  for (const name of ['rag_context', 'rag_ask', 'rag_search']) {
    expect(workspaceMetadata(ctx, options, name, execution)).toEqual({ _meta: { 'workbuddy/workspaceId': 'w' } })
  }
  expect(workspaceMetadata(ctx, options, 'rag_health', execution)).toEqual({})
  expect(workspaceMetadata(ctx, { ...options, endpoint: 'https://example.org' }, 'rag_search', execution)).toEqual({})
  expect(workspaceMetadata(ctx, options, 'rag_search', { agent: { id: 'other' } } as never)).toEqual({})
  records.push({ id: 'other', sessionIds: ['s'], path: '/other' })
  expect(() => workspaceMetadata(ctx, options, 'rag_search', execution)).toThrow('Ambiguous')
})
