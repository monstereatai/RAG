import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentOpsRemoteService } from '../src/agent-ops-remote.ts'
import { AgentOpsApiClient } from '../src/agent-ops-api-client.ts'
import { Config as AgentOpsConfig } from '../src/index.ts'

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ exp: 4_102_444_800 }))}.signature`

function requestUrl(input: RequestInfo | URL | undefined): string {
  if (input === undefined) throw new Error('Missing request URL')
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

beforeEach(() => {
  vi.stubEnv('DSH_DESKTOP_DEV_MODE', '0')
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
  it('loads owner-scoped global task pages with an opaque cursor query', async () => {
    const { service, fetchImpl, ctx } = bench()
    fetchImpl.mockResolvedValue(Response.json({
      code: 200,
      message: 'ok',
      data: { items: [{ id: 'task-older' }], nextCursor: null, hasMore: false },
    }))
    try {
      const result = await service.tasks(undefined, 'cursor+/=', 'budget review', new AbortController().signal)
      const requestUrl = fetchImpl.mock.calls[0]?.[0]
      const url = new URL(
        typeof requestUrl === 'string'
          ? requestUrl
          : requestUrl instanceof URL
            ? requestUrl.href
            : requestUrl?.url ?? '',
      )

      expect(url.pathname).toBe('/api/admin/agent-ops/tasks')
      expect(url.searchParams.get('cursor')).toBe('cursor+/=')
      expect(url.searchParams.get('q')).toBe('budget review')
      expect(result).toMatchObject({ items: [{ id: 'task-older' }], hasMore: false })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('loads the current employee workflow index with RAG Bearer auth in the Host', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: [{ threadId: 'thread-1', status: 'pending_approval' }],
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      const result = await service.collaborationWorkflowList(controller.signal)
      const request = fetchImpl.mock.calls[0]
      expect((request?.[0] as URL | undefined)?.href).toBe('https://rag.example/api/v1/workflows/production')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
      expect(result).toEqual([{ threadId: 'thread-1', status: 'pending_approval' }])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('loads delegated project approvals with an opaque cursor through the RAG Host client', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: { items: [{ threadId: 'thread-2' }], nextCursor: null },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      const result = await service.collaborationWorkflowApprovals('thread-1', controller.signal)
      const request = fetchImpl.mock.calls[0]
      const url = new URL(requestUrl(request?.[0]))
      expect(url.pathname).toBe('/api/v1/workflows/production/approvals')
      expect(url.searchParams.get('cursor')).toBe('thread-1')
      expect(url.searchParams.get('limit')).toBe('30')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
      expect(result).toEqual({ items: [{ threadId: 'thread-2' }], nextCursor: null })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('searches accessible group and project lists through the RAG Host client', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: { items: [{ id: 'project-1', name: '财务共享项目' }], nextCursor: null },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      const result = await service.collaborationSearchResources('projects', '财务 & 项目', controller.signal)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url?.pathname).toBe('/api/v1/collaboration/projects')
      expect(url?.searchParams.get('q')).toBe('财务 & 项目')
      expect(url?.searchParams.get('limit')).toBe('20')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
      expect(result).toMatchObject({ items: [{ id: 'project-1', name: '财务共享项目' }] })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('searches group messages with the Employee bearer through the RAG Host client', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: [{ id: 'message-1', groupId: 'group-1', groupName: '财务群', excerpt: '报销说明' }],
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      const result = await service.collaborationSearchMessages('报销 & 凭证', controller.signal)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url?.pathname).toBe('/api/v1/collaboration/search/messages')
      expect(url?.searchParams.get('q')).toBe('报销 & 凭证')
      expect(url?.searchParams.get('limit')).toBe('10')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
      expect(result).toEqual([{ id: 'message-1', groupId: 'group-1', groupName: '财务群', excerpt: '报销说明' }])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('searches projects derived by RAG for cross-project knowledge with the Employee bearer', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: {
        items: [{ projectId: 'project-1', projectName: '财务项目', docId: 'doc-1' }],
        nextCursor: 'project-cursor',
        hasMore: true,
        unavailableProjectCount: 0,
      },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      const result = await service.collaborationKnowledgeSearchProjects(
        '采购合同',
        'project-cursor',
        controller.signal,
      )
      const request = fetchImpl.mock.calls[0]
      expect(new URL(requestUrl(request?.[0])).href).toBe('https://rag.example/api/v1/rag/search/projects')
      expect(request?.[1]).toMatchObject({
        method: 'POST',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        body: JSON.stringify({ query: '采购合同', cursor: 'project-cursor' }),
        signal: controller.signal,
        redirect: 'error',
      })
      expect(result).toMatchObject({
        items: [{ projectId: 'project-1', projectName: '财务项目', docId: 'doc-1' }],
        nextCursor: 'project-cursor',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('loads project-scoped workflow artifacts through the employee bearer client', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: { items: [{ id: 'artifact-1', projectId: 'project-1' }], nextCursor: null },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      const result = await service.collaborationArtifactCenter('artifact-cursor', controller.signal)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url?.pathname).toBe('/api/v1/collaboration/projects/artifacts')
      expect(url?.searchParams.get('cursor')).toBe('artifact-cursor')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
      expect(result).toEqual({ items: [{ id: 'artifact-1', projectId: 'project-1' }], nextCursor: null })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('searches actor-scoped artifacts through the existing artifact center endpoint', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: { items: [{ id: 'artifact-1', title: 'Policy' }], nextCursor: null },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      await service.collaborationSearchArtifacts('policy', null, controller.signal)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url?.pathname).toBe('/api/v1/collaboration/projects/artifacts')
      expect(url?.searchParams.get('q')).toBe('policy')
      expect(url?.searchParams.get('limit')).toBe('10')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('searches actor-scoped workflow tasks with the Employee bearer', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      message: 'ok',
      data: { items: [{ id: 'task-1', title: 'Workspace frontend task' }], nextCursor: null },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const controller = new AbortController()
    try {
      await service.collaborationSearchTasks('frontend & task', null, controller.signal)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url?.pathname).toBe('/api/v1/collaboration/search/tasks')
      expect(url?.searchParams.get('q')).toBe('frontend & task')
      expect(url?.searchParams.get('limit')).toBe('10')
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        signal: controller.signal,
        redirect: 'error',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reads and updates group message preferences through the authenticated RAG API', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
      code: 0,
      data: { pinnedMessageIds: ['message-1'], muted: true, unreadCursor: '8', updatedAt: '2026-12-06T00:00:00.000Z' },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    try {
      await service.collaborationMessagePrefs('group/one', new AbortController().signal)
      await service.collaborationPatchMessagePrefs(
        'group/one', { muted: false, unpinMessageId: 'message-1', unreadCursor: '10' }, new AbortController().signal,
      )

      const [read, update] = fetchImpl.mock.calls
      const readUrl = read?.[0] as URL | undefined
      const updateUrl = update?.[0] as URL | undefined
      expect(readUrl?.href).toBe('https://rag.example/api/v1/collaboration/groups/group%2Fone/message-prefs')
      expect(read?.[1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer ' + ACCESS_TOKEN } })
      expect(updateUrl?.href).toBe('https://rag.example/api/v1/collaboration/groups/group%2Fone/message-prefs')
      expect(update?.[1]).toMatchObject({
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        body: JSON.stringify({ muted: false, unpinMessageId: 'message-1', unreadCursor: '10' }),
        redirect: 'error',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('updates a digital employee favorite through the authenticated RAG API', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ code: 0, data: { agentId: 'data/analyst', favorite: true } }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    try {
      await service.collaborationAgentFavorite('data/analyst', true, new AbortController().signal)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url?.href).toBe('https://rag.example/api/v1/collaboration/directory/agents/data%2Fanalyst/favorite')
      expect(request?.[1]).toMatchObject({
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        body: JSON.stringify({ favorite: true }),
        redirect: 'error',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('lists and mutates project Workspace links through the Host-authenticated RAG client', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ code: 0, data: { items: [], nextCursor: null } }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    const workspaceId = '11111111-1111-4111-8111-111111111111'
    try {
      await service.collaborationWorkspaceLinks('cursor/one', 'project/one', new AbortController().signal)
      await service.collaborationLinkWorkspace('project/one', workspaceId, new AbortController().signal)
      await service.collaborationUnlinkWorkspace(workspaceId, new AbortController().signal)

      const [read, create, remove] = fetchImpl.mock.calls
      expect((read?.[0] as URL | undefined)?.href).toBe('https://rag.example/api/v1/collaboration/projects/workspace-links?limit=100&cursor=cursor%2Fone&projectId=project%2Fone')
      expect(read?.[1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer ' + ACCESS_TOKEN } })
      expect((create?.[0] as URL | undefined)?.href).toBe(`https://rag.example/api/v1/collaboration/projects/project%2Fone/workspaces/${workspaceId}`)
      expect(create?.[1]).toMatchObject({
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        body: '{}',
        redirect: 'error',
      })
      expect((remove?.[0] as URL | undefined)?.href).toBe(`https://rag.example/api/v1/collaboration/projects/workspace-links/${workspaceId}`)
      expect(remove?.[1]).toMatchObject({ method: 'DELETE', headers: { Authorization: 'Bearer ' + ACCESS_TOKEN } })
      expect(fetchImpl.mock.calls.map(([url]) => requestUrl(url))).not.toContain('/Users/private')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('searches knowledge with an explicit project scope and loads authorized document metadata through the Host', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: 0, data: { results: [] } }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { items: [], nextCursor: null } }))
      .mockResolvedValueOnce(Response.json({ code: 0, data: { docId: 'doc-1', filename: 'guide.md' } }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    try {
      await service.collaborationKnowledgeSearch('project-1', 'access policy', new AbortController().signal)
      await service.collaborationProjectDocuments('project/one', 'doc-a', new AbortController().signal)
      await service.collaborationDocument('project-1', 'doc-1', null, new AbortController().signal)
      const [searchRequest, documentsRequest, documentRequest] = fetchImpl.mock.calls
      expect((searchRequest?.[0] as URL | undefined)?.href).toBe('https://rag.example/api/v1/rag/search')
      expect(searchRequest?.[1]).toMatchObject({
        method: 'POST',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        body: JSON.stringify({ query: 'access policy', projectId: 'project-1', limit: 8 }),
        redirect: 'error',
      })
      expect((documentsRequest?.[0] as URL | undefined)?.href)
        .toBe('https://rag.example/api/v1/collaboration/projects/project%2Fone/documents?limit=30&cursor=doc-a')
      expect(documentsRequest?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        redirect: 'error',
      })
      expect((documentRequest?.[0] as URL | undefined)?.href).toBe('https://rag.example/api/v1/collaboration/projects/project-1/documents/doc-1/preview')
      expect(documentRequest?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        redirect: 'error',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('passes an opaque knowledge preview cursor through the authenticated Host request', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 0, data: { docId: 'doc-1' } }))
    vi.stubGlobal('fetch', fetchImpl)
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'https://rag.example/api/v1',
    })
    try {
      await service.collaborationDocument('project-1', 'doc-1', 'cursor+/=', new AbortController().signal)
      expect((fetchImpl.mock.calls[0]?.[0] as URL | undefined)?.href)
        .toBe('https://rag.example/api/v1/collaboration/projects/project-1/documents/doc-1/preview?cursor=cursor%2B%2F%3D')
      expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ headers: { Authorization: 'Bearer ' + ACCESS_TOKEN } })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('does not restart development login when logout overtakes credential resolution', async () => {
    const ctx = new Context()
    const started = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    ctx.provide('credentials', {
      resolve: async (ref: string) => {
        if (!ref.startsWith('DEV_')) return undefined
        started.resolve(undefined)
        await release.promise
        return { source: 'file', value: ref }
      },
      unset: async () => {},
    } as never)
    const fetchImpl = vi.fn<typeof fetch>()
    const client = new AgentOpsApiClient(ctx, AgentOpsConfig({
      apiBaseUrl: 'https://rag.example',
      developmentUsernameRef: 'DEV_USER',
      developmentPasswordRef: 'DEV_PASSWORD',
    }), fetchImpl, 'rag', true)
    try {
      const pending = client.session()
      await started.promise
      await client.logout()
      release.resolve(undefined)
      expect(await pending).toEqual({ configured: false })
      expect(await client.session()).toEqual({ configured: false })
      expect(fetchImpl).not.toHaveBeenCalled()
    } finally {
      release.resolve(undefined)
      await ctx.fiber.dispose()
    }
  })

  it.each(['admin', 'rag'] as const)('drops late %s responses even if the transport ignores logout', async (protocol) => {
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: ACCESS_TOKEN }), unset: async () => {} } as never)
    const started = Promise.withResolvers<undefined>()
    const response = Promise.withResolvers<Response>()
    const fetchImpl = vi.fn<typeof fetch>(() => {
      started.resolve(undefined)
      return response.promise
    })
    const client = new AgentOpsApiClient(ctx, AgentOpsConfig({}), fetchImpl, protocol)
    try {
      const pending = expect(client.get('projects')).rejects.toThrow('E_AGENT_OPS_SESSION_CHANGED')
      await started.promise
      await client.logout()
      response.resolve(Response.json({ items: ['previous'] }))
      await pending
      await expect(client.get('projects')).rejects.toThrow('E_AGENT_OPS_SESSION_MISSING')
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('expires a silent stream only after a full idle interval since the last heartbeat', async () => {
    vi.useFakeTimers()
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: ACCESS_TOKEN }) } as never)
    let writer!: ReadableStreamDefaultController<Uint8Array>
    const fetchImpl = vi.fn<typeof fetch>(async (_, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          writer = controller
          init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason) })
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    })
    const client = new AgentOpsApiClient(ctx, AgentOpsConfig({ apiBaseUrl: 'https://rag.example' }), fetchImpl, 'rag')
    const stream = client.streamSse('messages/stream', {}, new AbortController().signal)[Symbol.asyncIterator]()
    try {
      await stream.next()
      await vi.advanceTimersByTimeAsync(12_000)
      writer.enqueue(new TextEncoder().encode('event: heartbeat\ndata: {}\n\n'))
      expect(await stream.next()).toMatchObject({ done: false, value: { type: 'heartbeat' } })
      await vi.advanceTimersByTimeAsync(14_999)
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      await expect(stream.next()).rejects.toThrow('E_AGENT_OPS_SSE_TIMEOUT')
    } finally {
      await stream.return?.()
      await ctx.fiber.dispose()
    }
  })

  it('stops a live HTTP stream on logout before accepting more group events', async () => {
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: ACCESS_TOKEN }), unset: async () => {} } as never)
    const server = createServer((_, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('event: heartbeat\ndata: {}\n\n')
    })
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing HTTP address')
      const client = new AgentOpsApiClient(ctx, AgentOpsConfig({
        apiBaseUrl: `http://127.0.0.1:${address.port}`,
      }), fetch, 'rag')
      const stream = client.streamSse('messages/stream', {}, AbortSignal.timeout(2000))[Symbol.asyncIterator]()
      expect(await stream.next()).toMatchObject({ done: false, value: { type: 'open' } })
      expect(await stream.next()).toMatchObject({ done: false, value: { type: 'heartbeat' } })
      const pending = expect(stream.next()).rejects.toThrow('E_AGENT_OPS_SESSION_CHANGED')
      await client.logout()
      await pending
    } finally {
      server.closeAllConnections()
      server.close()
      await ctx.fiber.dispose()
    }
  })

  it('streams group messages from the Host with Bearer auth kept out of the URL', async () => {
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: messages\r\nid: 11\r\ndata: {"items":['))
        controller.enqueue(encoder.encode('{"id":"m1"}]}\r\n\r\n'))
        controller.close()
      },
    })
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    }))
    const client = new AgentOpsApiClient(ctx, {
      ...AgentOpsConfig({}),
      apiBaseUrl: 'https://rag.example/api/v1',
      accessTokenRef: 'COLLAB_ACCESS',
      refreshTokenRef: 'COLLAB_REFRESH',
    }, fetchImpl, 'rag')
    try {
      const events: Array<{ type: string; data: string; id?: string }> = []
      for await (const event of client.streamSse(
        'collaboration/groups/group%2Fone/messages/stream', { after: '10' }, new AbortController().signal,
      )) events.push(event)
      const request = fetchImpl.mock.calls[0]
      const url = request?.[0] as URL | undefined
      expect(url).toBeInstanceOf(URL)
      if (url === undefined) throw new Error('Expected an SSE request URL')
      expect(url.pathname).toBe('/api/v1/collaboration/groups/group%2Fone/messages/stream')
      expect(url.searchParams.get('after')).toBe('10')
      expect(url.searchParams.has('ticket')).toBe(false)
      expect(url.toString()).not.toContain(ACCESS_TOKEN)
      expect(events).toEqual([
        { type: 'open', data: '' },
        { type: 'messages', id: '11', data: '{"items":[{"id":"m1"}]}' },
      ])
      expect(request?.[1]).toMatchObject({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + ACCESS_TOKEN },
        redirect: 'error',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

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
      const url = new URL(requestUrl(input))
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
      const exchange = fetchImpl.mock.calls.filter(([url]) => new URL(requestUrl(url)).pathname.endsWith('/auth/refresh'))
      expect(exchange).toHaveLength(1)
      expect(requestUrl(exchange[0]?.[0])).not.toContain('?')
      expect(exchange[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ refreshToken: refresh }), redirect: 'error' })
      const reads = fetchImpl.mock.calls.filter(([url]) => requestUrl(url).includes('/collaboration/'))
      expect(reads).toHaveLength(2)
      expect(reads[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer ' + ACCESS_TOKEN })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it.each([401, 429, 503, 'offline'] as const)('handles refresh failures without losing a recoverable session (%s)', async status => {
    const ctx = new Context()
    const credentials = {
      resolve: vi.fn(async (ref: string) => ref === 'ADMIN_REFRESH' ? { value: 'fixture', source: 'memory' as const } : undefined),
      set: vi.fn(), unset: vi.fn(),
    }
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ access_token: ACCESS_TOKEN, refresh_token: 'next' }))
    if (status === 'offline') fetchImpl.mockRejectedValueOnce(new TypeError('offline'))
    else fetchImpl.mockResolvedValueOnce(Response.json({}, { status }))
    const client = new AgentOpsApiClient(ctx, {
      ...AgentOpsConfig({}), accessTokenRef: 'ADMIN_ACCESS', refreshTokenRef: 'ADMIN_REFRESH',
    }, fetchImpl)
    try {
      if (status === 401) {
        expect(await client.session()).toEqual({ configured: false })
        expect(credentials.unset).toHaveBeenCalledTimes(2)
      } else {
        await expect(client.session()).rejects.toThrow('E_AGENT_OPS_SESSION_UNAVAILABLE')
        expect(credentials.unset).not.toHaveBeenCalled()
        expect(await client.session()).toEqual({ configured: true })
        expect(fetchImpl.mock.calls.every(([url]) => requestUrl(url).endsWith('/auth/refresh'))).toBe(true)
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps the session when the Admin permission guard denies a signed-in user', async () => {
    const ctx = new Context()
    const credentials = {
      resolve: vi.fn(async () => ({ value: ACCESS_TOKEN, source: 'memory' as const })),
      set: vi.fn(), unset: vi.fn(),
    }
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(
      { code: 401, message: '您没有访问该接口的权限', data: null }, { status: 401 },
    ))
    const client = new AgentOpsApiClient(ctx, AgentOpsConfig({}), fetchImpl)
    try {
      await expect(client.get('admin/agent-ops/workflows')).rejects.toThrow('E_AGENT_OPS_FORBIDDEN')
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(credentials.unset).not.toHaveBeenCalled()
      expect(await client.session()).toEqual({ configured: true })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refreshes Admin credentials by POST body without placing the token in the URL', async () => {
    let accessToken: string | undefined
    let refreshToken = 'admin-old-refresh'
    const credentials = {
      resolve: vi.fn(async (ref: string) => {
        if (ref === 'ADMIN_REFRESH' && refreshToken) return { value: refreshToken, source: 'memory' as const }
        if (ref === 'ADMIN_ACCESS' && accessToken) return { value: accessToken, source: 'memory' as const }
        return undefined
      }),
      set: vi.fn(async (ref: string, value: string) => {
        if (ref === 'ADMIN_ACCESS') accessToken = value
        if (ref === 'ADMIN_REFRESH') refreshToken = value
      }),
      unset: vi.fn(),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(requestUrl(input))
      if (url.pathname.endsWith('/auth/refresh')) {
        return Response.json({ access_token: ACCESS_TOKEN, refresh_token: 'admin-next-refresh' })
      }
      return Response.json({ items: [] })
    })
    const client = new AgentOpsApiClient(ctx, {
      ...AgentOpsConfig({}),
      apiBaseUrl: 'https://admin.example/api',
      accessTokenRef: 'ADMIN_ACCESS',
      refreshTokenRef: 'ADMIN_REFRESH',
    }, fetchImpl)
    try {
      await client.get('workflows')
      const exchange = fetchImpl.mock.calls.find(([url]) => new URL(requestUrl(url)).pathname.endsWith('/auth/refresh'))
      expect(exchange?.[0]).toBeInstanceOf(URL)
      expect(requestUrl(exchange?.[0])).toBe('https://admin.example/api/auth/refresh')
      expect(exchange?.[1]).toMatchObject({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: 'admin-old-refresh' }),
      })
      expect(accessToken).toBe(ACCESS_TOKEN)
      expect(refreshToken).toBe('admin-next-refresh')
      expect(fetchImpl.mock.calls.every(([url]) => !requestUrl(url).includes('admin-old-refresh'))).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('uses separate local credential references for development Admin and Employee login', async () => {
    vi.stubEnv('DSH_DESKTOP_DEV_MODE', '1')
    const resolved = new Map([
      ['WORKBUDDY_ADMIN_DEV_USERNAME', 'admin-dev'],
      ['WORKBUDDY_ADMIN_DEV_PASSWORD', 'admin-secret'],
      ['WORKBUDDY_RAG_DEV_USERNAME', 'employee-dev'],
      ['WORKBUDDY_RAG_DEV_PASSWORD', 'employee-secret'],
    ])
    const stored = new Map<string, string>()
    const credentials = {
      resolve: vi.fn(async (ref: string) => {
        const value = stored.get(ref) ?? resolved.get(ref)
        return value === undefined ? undefined : { value, source: 'file' as const }
      }),
      set: vi.fn(async (ref: string, value: string) => { stored.set(ref, value) }),
      unset: vi.fn(async (ref: string) => { stored.delete(ref) }),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    ctx.provide('profileContext', { name: 'desktop' } as never)
    const ragAccessToken = `header.${btoa(JSON.stringify({ exp: 4_102_444_800 }))}.rag-signature`
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(requestUrl(input))
      if (url.hostname === 'localhost' && url.port === '3001') {
        return Response.json({ access_token: ACCESS_TOKEN, refresh_token: 'admin-refresh' })
      }
      if (url.pathname.endsWith('/auth/login')) {
        return Response.json({ accessToken: ragAccessToken, refreshToken: 'rag-refresh' })
      }
      throw new Error(`Unexpected development login request: ${init?.method} ${url}`)
    })
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, {
      ...AgentOpsConfig({}),
      collaborationApiBaseUrl: 'http://localhost:3000/api/v1',
    })
    try {
      await expect(Promise.all([service.session(), service.collaborationSession()]))
        .resolves.toEqual([{ configured: true }, { configured: true }])
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect(fetchImpl.mock.calls.map(([url]) => requestUrl(url))).toEqual([
        'http://localhost:3001/api/auth/login',
        'http://localhost:3000/api/v1/auth/login',
      ])
      expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ username: 'admin-dev', password: 'admin-secret' }))
      expect(fetchImpl.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ username: 'employee-dev', password: 'employee-secret' }))
      expect(stored.get('WORKBUDDY_ADMIN_ACCESS_TOKEN')).toBe(ACCESS_TOKEN)
      expect(stored.get('WORKBUDDY_ADMIN_REFRESH_TOKEN')).toBe('admin-refresh')
      expect(stored.get('WORKBUDDY_RAG_ACCESS_TOKEN')).toBe(ragAccessToken)
      expect(stored.get('WORKBUDDY_RAG_REFRESH_TOKEN')).toBe('rag-refresh')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('never runs development login in a packaged Desktop profile', async () => {
    vi.stubEnv('DSH_DESKTOP_DEV_MODE', '0')
    const credentials = {
      resolve: vi.fn(async (ref: string) => ref.endsWith('_DEV_USERNAME') || ref.endsWith('_DEV_PASSWORD')
        ? { value: 'fixture', source: 'memory' as const }
        : undefined),
      set: vi.fn(),
      unset: vi.fn(),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    ctx.provide('profileContext', { name: 'desktop', packageManager: { command: 'pnpm', args: [], env: {} } } as never)
    const fetchImpl = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, AgentOpsConfig({}))
    try {
      await expect(service.session()).resolves.toEqual({ configured: false })
      expect(fetchImpl).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('returns to the manual sign-in state when development credentials are rejected', async () => {
    vi.stubEnv('DSH_DESKTOP_DEV_MODE', '1')
    const credentials = {
      resolve: vi.fn(async (ref: string) => ref.endsWith('_DEV_USERNAME') || ref.endsWith('_DEV_PASSWORD')
        ? { value: 'fixture', source: 'file' as const }
        : undefined),
      set: vi.fn(),
      unset: vi.fn(),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    ctx.provide('profileContext', { name: 'desktop' } as never)
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ message: 'invalid credentials' }, { status: 401 }))
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, AgentOpsConfig({}))
    try {
      await expect(service.session()).resolves.toEqual({ configured: false })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(credentials.unset).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('does not use inherited environment or dotenv credential fallbacks for development login', async () => {
    vi.stubEnv('DSH_DESKTOP_DEV_MODE', '1')
    const credentials = {
      resolve: vi.fn(async (ref: string) => ref.endsWith('_DEV_USERNAME') || ref.endsWith('_DEV_PASSWORD')
        ? { value: 'fixture', source: 'env' as const }
        : undefined),
      set: vi.fn(),
      unset: vi.fn(),
    }
    const ctx = new Context()
    ctx.provide('credentials', credentials as never)
    ctx.provide('profileContext', { name: 'desktop' } as never)
    const fetchImpl = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchImpl)
    const service = new AgentOpsRemoteService(ctx, AgentOpsConfig({}))
    try {
      await expect(service.session()).resolves.toEqual({ configured: false })
      expect(fetchImpl).not.toHaveBeenCalled()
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
    signal.addEventListener('abort', () => { reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted')) }, { once: true })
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
