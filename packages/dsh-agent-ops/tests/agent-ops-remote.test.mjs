import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentOpsRemoteService } from '../lib/types/agent-ops-remote.js';

test('artifact generation uses the Admin API route, targets body, and long timeout', async () => {
  const calls = [];
  const service = Object.create(AgentOpsRemoteService.prototype);
  service.client = {
    post: (...args) => {
      calls.push(args);
      return Promise.resolve({ items: [] });
    },
  };
  const signal = new AbortController().signal;

  await service.generateArtifacts('thread/with spaces', ['react-page'], signal);

  assert.deepEqual(calls, [[
    'agent-ops/workflows/thread%2Fwith%20spaces/artifacts/generate',
    { targets: ['react-page'] },
    signal,
    180_000,
  ]]);
});
