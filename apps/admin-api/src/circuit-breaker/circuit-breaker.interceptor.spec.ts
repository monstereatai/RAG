import { resolveRequestTimeoutMs } from './circuit-breaker.interceptor';

describe('resolveRequestTimeoutMs', () => {
  it('allows document operations aggregation to finish its upstream reads', () => {
    expect(
      resolveRequestTimeoutMs(
        '/admin/documents/operations',
        { method: 'GET' },
      ),
    ).toBe(110_000);
  });

  it('allows production workflow creation to finish its long RAG request', () => {
    expect(
      resolveRequestTimeoutMs('/admin/agent-ops/workflows', {
        method: 'POST',
        path: '/api/admin/agent-ops/workflows',
      }),
    ).toBe(65_000);
  });

  it('allows production workflow, task, and event reads to finish their RAG requests', () => {
    const paths = [
      '/api/admin/agent-ops/workflows',
      '/api/admin/agent-ops/workflows/thread-1',
      '/api/admin/agent-ops/workflows/thread-1/artifacts',
      '/api/admin/agent-ops/workflows/thread-1/coding-context',
      '/api/admin/agent-ops/workflows/thread-1/delivery',
      '/api/admin/agent-ops/tasks',
      '/api/admin/agent-ops/runtime-events',
      '/api/admin/agent-ops/runtime-events/metrics',
    ];

    for (const path of paths) {
      expect(resolveRequestTimeoutMs(path, { method: 'GET', path })).toBe(15_000);
    }
  });

  it('gives delivery writes the production workflow write budget instead of the default timeout', () => {
    const paths = [
      '/api/admin/agent-ops/workflows/thread-1/delivery/spec',
      '/api/admin/agent-ops/workflows/thread-1/delivery/spec/approve',
      '/api/admin/agent-ops/workflows/thread-1/delivery/coding/start',
      '/api/admin/agent-ops/workflows/thread-1/delivery/coding/cancel',
      '/api/admin/agent-ops/workflows/thread-1/delivery/review',
      '/api/admin/agent-ops/workflows/thread-1/delivery/rework',
    ];

    for (const path of paths) {
      expect(resolveRequestTimeoutMs(path, { method: 'POST', path })).toBe(65_000);
    }
  });

  it('does not apply the delivery write budget to unrelated workflow POSTs', () => {
    expect(
      resolveRequestTimeoutMs(
        '/api/admin/agent-ops/workflows/thread-1/delivery',
        { method: 'POST', path: '/api/admin/agent-ops/workflows/thread-1/delivery' },
      ),
    ).toBe(5_000);
    expect(
      resolveRequestTimeoutMs(
        '/api/admin/agent-ops/workflows/thread-1/delivery-note',
        { method: 'POST', path: '/api/admin/agent-ops/workflows/thread-1/delivery-note' },
      ),
    ).toBe(5_000);
  });

  it('keeps the Admin timeout above upstream budgets for artifact and coding-task reads', () => {
    const paths = [
      '/api/admin/agent-ops/workflows/thread-1/artifacts/artifact-1/preview',
      '/api/admin/agent-ops/workflows/thread-1/artifacts/artifact-1/source',
      '/api/admin/agent-ops/workflows/thread-1/artifacts/artifact-1/download',
      '/api/admin/agent-ops/workflows/thread-1/workspace/coding-tasks/task-1',
      '/api/admin/agent-ops/workflows/thread-1/workspace/coding-tasks/task-1/report/download',
      '/api/admin/agent-ops/workflows/thread-1/workspace/coding-tasks/task-1/logs/download',
    ];

    for (const path of paths) {
      expect(resolveRequestTimeoutMs(path, { method: 'GET', path })).toBe(35_000);
    }
  });

  it('keeps the Admin timeout above the workspace coding-task resume budget', () => {
    expect(
      resolveRequestTimeoutMs(
        '/workflows/:threadId/workspace/coding-tasks/:taskId/resume',
        {
          method: 'POST',
          path: '/api/admin/agent-ops/workflows/thread-1/workspace/coding-tasks/task-1/resume',
        },
      ),
    ).toBe(15_000);
  });

  it('keeps unrelated Agent Ops reads on the default timeout', () => {
    expect(
      resolveRequestTimeoutMs('/api/admin/agent-ops/bad-cases', {
        method: 'GET',
        path: '/api/admin/agent-ops/bad-cases',
      }),
    ).toBe(5_000);
  });

  it('gives ticketed previews the coordinated preview timeout', () => {
    expect(
      resolveRequestTimeoutMs(
        '/workflows/:threadId/workspace/preview/:ticket/*',
        { method: 'GET' },
      ),
    ).toBe(90_000);
  });

  it('keeps long workspace operations on their own timeout budgets', () => {
    expect(
      resolveRequestTimeoutMs('/workflows/:threadId/workspace/agent', { method: 'POST' }),
    ).toBe(530_000);
    expect(
      resolveRequestTimeoutMs('/workflows/:threadId/workspace/command', { method: 'POST' }),
    ).toBe(270_000);
    expect(
      resolveRequestTimeoutMs('/workflows/:threadId/workspace/start', { method: 'POST' }),
    ).toBe(180_000);
    expect(
      resolveRequestTimeoutMs('/workflows/:threadId/workspace/export', { method: 'POST' }),
    ).toBe(180_000);
  });

  it('does not apply the preview timeout to ticket creation', () => {
    expect(
      resolveRequestTimeoutMs('/workflows/:threadId/workspace/preview-ticket', {
        method: 'POST',
      }),
    ).toBe(30_000);
  });
});
