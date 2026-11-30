import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentOpsRemoteService } from '../src/agent-ops-remote.ts'
import { AgentOpsApiClient } from '../src/agent-ops-api-client.ts'
import { Config as AgentOpsConfig } from '../src/index.ts'

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ exp: 4_102_444_800 }))}.signature`

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('AgentOpsRemoteService request timeouts', () => {
  it('keeps workflow creation alive through its configured timeout', async () => {
    vi.useFakeTimers()
    expect(AgentOpsConfig({})).toMatchObject({ timeoutMs: 15_000, workflowStartTimeoutMs: 70_000 })
    const { service, fetchImpl, ctx } = bench()
    const pending = service.startWorkflow({ projectId: 'project', brief: 'brief', roles: ['frontend'] }, new AbortController().signal)
    const rejected = expect(pending).rejects.toThrow('E_AGENT_OPS_TIMEOUT')
    try {
      const signal = await fetchSignal(fetchImpl)

      await vi.advanceTimersByTimeAsync(69_999)
      expect(signal.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(signal.aborted).toBe(true)
      await rejected
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps the configured default timeout for other requests', async () => {
    vi.useFakeTimers()
    const { service, fetchImpl, ctx } = bench()
    const pending = service.workflows(new AbortController().signal)
    const rejected = expect(pending).rejects.toThrow('E_AGENT_OPS_TIMEOUT')
    try {
      const signal = await fetchSignal(fetchImpl)

      await vi.advanceTimersByTimeAsync(14_999)
      expect(signal.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(signal.aborted).toBe(true)
      await rejected
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

describe('RAG collaboration credentials', () => {
  it('refreshes once with a POST body when native panels request concurrently', async () => {
    let currentAccess: string | undefined
    const refresh = 'synthetic-fixture-refresh'
    const credentials = {
      resolve: vi.fn(async (ref: string) => {
        if (ref === 'COLLAB_REFRESH') return { value: refresh, source: 'memory' as const }
        return currentAccess ? { value: currentAccess, source: 'memory' as const } : undefined
      }),
      set: vi.fn(async (_ref: unknown, value: string) => {
        if (value === ACCESS_TOKEN) currentAccess = value
      }),
      unset: vi.fn(),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input))
      return Response.json({
        code: 200, message: 'ok',
        data: url.pathname.endsWith('/auth/refresh')
          ? { accessToken: ACCESS_TOKEN, refreshToken: refresh }
          : { items: [], nextCursor: null },
      })
    })
    const client = new AgentOpsApiClient(ctx, {
      ...AgentOpsConfig({}),
      apiBaseUrl: 'http://127.0.0.1:3000/api/v1',
      accessTokenRef: 'COLLAB_ACCESS',
      refreshTokenRef: 'COLLAB_REFRESH',
    }, fetchImpl, 'rag')
    try {
      await Promise.all([client.get('collaboration/groups'), client.get('collaboration/projects')])
      const exchange = fetchImpl.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith('/auth/refresh'))
      expect(exchange).toHaveLength(1)
      expect(String(exchange[0]?.[0])).not.toContain('?')
      expect(exchange[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ refreshToken: refresh }), redirect: 'error' })
      const reads = fetchImpl.mock.calls.filter(([url]) => String(url).includes('/collaboration/'))
      expect(reads).toHaveLength(2)
      expect(reads[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer ' + ACCESS_TOKEN })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

function bench() {
  const credentials = { resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })) }
  const fetchImpl = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal
    if (!signal) throw new Error('Expected a request signal')
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  vi.stubGlobal('fetch', fetchImpl)
  const ctx = new Context()
  ctx.provide('credentials', credentials as never)
  return { ctx, service: new AgentOpsRemoteService(ctx, AgentOpsConfig({})), fetchImpl }
}

async function fetchSignal(fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>): Promise<AbortSignal> {
  for (let attempt = 0; attempt < 4 && fetchImpl.mock.calls.length === 0; attempt += 1) await Promise.resolve()
  const signal = fetchImpl.mock.calls[0]?.[1]?.signal
  if (!signal) throw new Error('Expected the request to start')
  return signal
}
