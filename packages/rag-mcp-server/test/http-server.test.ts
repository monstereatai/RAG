import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('stateless HTTP MCP serves requests after initialize with each caller bearer', async () => {
  const forwarded: string[] = [];
  const searchBodies: Array<Record<string, unknown>> = [];
  const chatBodies: Array<Record<string, unknown>> = [];
  const handoffForwarded: string[] = [];
  const workspaceId = 'f333e661-7537-46e5-8182-37922deefcc5';
  const rag = createServer((request, response) => {
    const bearer = request.headers.authorization ?? '';
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/api/v1/collaboration/projects/workspace-links?workspaceId=' + workspaceId) {
      const projectId = bearer === 'Bearer token-a' ? 'project-a' : 'project-b';
      response.end(JSON.stringify({ code: 0, data: { items: [{ workspaceId, projectId, projectAvailable: true }], nextCursor: null } }));
      return;
    }
    if (request.url === '/api/v1/auth/profile') {
      if (bearer === 'Bearer missing-tenant') {
        response.end(JSON.stringify({ data: { userId: 'user-without-tenant' } }));
        return;
      }
      if (bearer !== 'Bearer token-a' && bearer !== 'Bearer token-b') {
        response.writeHead(401).end('{}');
        return;
      }
      response.end(JSON.stringify({ data: { userId: bearer.slice(-1), tenantId: 'tenant-1' } }));
      return;
    }
    if (request.url === '/api/v1/workflows/production') {
      response.end(JSON.stringify({
        code: 0,
        data: [{
          threadId: 'thread-1',
          projectId: 'act10',
          status: 'completed',
          updatedAt: '2026-11-21T00:00:00.000Z',
        }],
      }));
      return;
    }
    if (request.url === '/api/v1/workflows/production/thread-1/handoff') {
      handoffForwarded.push(bearer);
      response.end(JSON.stringify({
        code: 0,
        data: {
          markdown: '# Approved handoff',
          schemas: [],
          citations: [],
        },
      }));
      return;
    }
    if (request.url === '/api/v1/rag/search') {
      forwarded.push(bearer);
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        searchBodies.push(JSON.parse(body) as Record<string, unknown>);
        response.end(JSON.stringify({ data: { query: 'test', chunks: [] } }));
      });
      return;
    }
    if (request.url === '/api/v1/chat') {
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        chatBodies.push(JSON.parse(body) as Record<string, unknown>);
        response.end(JSON.stringify({ code: 0, data: { answer: 'project answer' } }));
      });
      return;
    }
    response.writeHead(404).end('{}');
  });
  await new Promise<void>((resolve) => rag.listen(0, '127.0.0.1', resolve));
  const ragAddress = rag.address();
  assert.ok(ragAddress && typeof ragAddress !== 'string');

  const reserved = createServer();
  await new Promise<void>((resolve) => reserved.listen(0, '127.0.0.1', resolve));
  const mcpAddress = reserved.address();
  assert.ok(mcpAddress && typeof mcpAddress !== 'string');
  await new Promise<void>((resolve) => reserved.close(() => resolve()));

  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/http-server.js', import.meta.url))], {
    env: {
      ...process.env,
      RAG_MCP_BASE_URL: `http://127.0.0.1:${ragAddress.port}/api/v1`,
      RAG_MCP_HTTP_HOST: '127.0.0.1',
      RAG_MCP_HTTP_PORT: String(mcpAddress.port),
      RAG_MCP_TOKEN: '',
      RAG_MCP_USERNAME: '',
      RAG_MCP_PASSWORD: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await Promise.race([
      new Promise<void>((resolve) => child.stdout.once('data', () => resolve())),
      new Promise<never>((_, reject) => child.once('exit', (code) => reject(new Error(`MCP exited: ${code}`)))),
    ]);
    const endpoint = `http://127.0.0.1:${mcpAddress.port}/mcp`;
    const unauthorizedRequest = (authorization?: string) => fetch(endpoint, {
      method: 'POST',
      headers: {
        ...(authorization ? { Authorization: authorization } : {}),
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-06-18',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {} }),
    });
    assert.equal((await unauthorizedRequest()).status, 401, 'missing bearer must be rejected');
    assert.equal((await unauthorizedRequest('Bearer invalid-token')).status, 401, 'invalid bearer must be rejected');
    assert.equal((await unauthorizedRequest('Bearer missing-tenant')).status, 401, 'profile without tenant must be rejected');

    const call = async (token: string, id: number, method: string, params: unknown) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2025-06-18',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      });
      const body = await response.text();
      assert.equal(response.status, 200, `${method}: ${body}`);
      return body;
    };
    await call('token-a', 1, 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'acceptance', version: '1' },
    });
    const tools = await call('token-a', 2, 'tools/list', {});
    assert.match(tools, /rag_search/);
    assert.match(tools, /rag_production_workflow_handoff/);
    assert.doesNotMatch(tools, /rag_workflow_run/);
    assert.doesNotMatch(tools, /rag_production_workflow_approve/);
    await call('token-a', 3, 'tools/call', {
      name: 'rag_search',
      arguments: { query: 'a', projectId: 'project-a', knowledgeBaseId: 'kb-a' },
    });
    await call('token-b', 4, 'tools/call', {
      name: 'rag_search',
      arguments: { query: 'b' }, _meta: { 'workbuddy/workspaceId': workspaceId },
    });
    const projectAsk = await call('token-a', 5, 'tools/call', {
      name: 'rag_ask',
      arguments: { query: 'project question' }, _meta: { 'workbuddy/workspaceId': workspaceId },
    });
    const conflict = await call('token-a', 8, 'tools/call', {
      name: 'rag_search', arguments: { query: 'conflict', projectId: 'project-b' },
      _meta: { 'workbuddy/workspaceId': workspaceId },
    });
    assert.match(conflict, /forbidden/);
    const handoffA = await call('token-a', 6, 'tools/call', {
      name: 'rag_production_workflow_handoff',
      arguments: { activityName: 'act10' },
    });
    const handoffB = await call('token-b', 7, 'tools/call', {
      name: 'rag_production_workflow_handoff',
      arguments: { activityName: 'act10' },
    });
    assert.deepEqual(forwarded, ['Bearer token-a', 'Bearer token-b']);
    assert.deepEqual(searchBodies, [
      { query: 'a', limit: 5, projectId: 'project-a', knowledgeBaseId: 'kb-a' },
      { query: 'b', limit: 5, projectId: 'project-b' },
    ]);
    assert.deepEqual(chatBodies, [
      { query: 'project question', mode: 'auto', scope: { projectId: 'project-a' } },
    ]);
    assert.match(projectAsk, /project answer/);
    assert.deepEqual(handoffForwarded, ['Bearer token-a', 'Bearer token-b'], handoffA + handoffB);
    assert.match(handoffA, /Approved handoff/);
    assert.match(handoffB, /Approved handoff/);
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGKILL');
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    }
    rag.closeAllConnections();
    await new Promise<void>((resolve) => rag.close(() => resolve()));
  }
});
