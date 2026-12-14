/** Search traverses Gateway Session lookup and the generated Remote contract. */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import SessionStore from '@deepseek-ai/dsh-session'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import TypertGateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection/src/rpc-host.ts'
import type { BrowserAuth } from '@deepseek-ai/dsh-client-connection/src/browser-auth.ts'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import WorkspaceFiles from '../src/index.ts'
import { openWorkspace, type Harness } from './harness.ts'

let harness: Harness
let rpc: ReturnType<typeof createWebConnectionRpc>

beforeEach(async () => {
  harness = await openWorkspace('dsh-workspace-search-rpc-')
  const ctx = harness.ctx
  await ctx.plugin(SessionStore)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(RemoteAccessService)
  await ctx.plugin(TypertGateway)
  await ctx.plugin((scope) => { new HostConnectionService(scope, [], {} as BrowserAuth) })
  await ctx.plugin(WorkspaceFiles)
  ctx.sessions.create(harness.scope.sessionId, { meta: { cwd: harness.workspace, origin: 'subagent' } })
  const connection = ctx.get('connection') as HostConnectionService
  const handler = connection.createSharedFetchHandler('/api')
  rpc = createWebConnectionRpc(async (path, init) => handler.fetch(new Request(new URL(path, 'http://host'), init), connection.browserPeer))
})

afterEach(async () => {
  await harness.ctx.fiber.dispose()
  await harness.dispose()
})

it('returns recursive workspace-relative matches through the Remote endpoint', async () => {
  await mkdir(join(harness.workspace, 'src'), { recursive: true })
  await writeFile(join(harness.workspace, 'src', 'RAG-guide.md'), 'guide', 'utf8')
  await writeFile(join(harness.workspace, 'README.md'), 'readme', 'utf8')

  await expect(rpc.call('/api', 'workspaceFiles/search', {
    args: { workspaceFileScopeId: harness.scope.sessionId, query: 'RAG' },
  })).resolves.toMatchObject({
    ok: true,
    value: { items: [{ path: 'src/RAG-guide.md', name: 'RAG-guide.md', size: 5 }], truncated: false },
  })
})

it('preserves query validation and unknown Session failures over RPC', async () => {
  await expect(rpc.call('/api', 'workspaceFiles/search', {
    args: { workspaceFileScopeId: harness.scope.sessionId, query: ' ' },
  })).resolves.toMatchObject({ ok: false, error: { code: 'gateway/bad-request' } })
  await expect(rpc.call('/api', 'workspaceFiles/search', {
    args: { workspaceFileScopeId: 'missing', query: 'RAG' },
  })).resolves.toMatchObject({ ok: false, error: { code: 'gateway/lookup-not-found' } })
})
