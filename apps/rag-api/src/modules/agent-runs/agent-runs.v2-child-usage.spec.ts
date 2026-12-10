import { AgentRunsService } from './agent-runs.service';

describe('AgentRunsService V2 child usage', () => {
  const createService = (child = {}) => {
    const run = {
      id: 'child-1',
      threadId: 'thread-child-1',
      userId: 'user-1',
      tenantId: 'tenant-1',
      orchestrationParentRunId: 'parent-v2',
      actionCount: 3,
      modelCallCount: 2,
      inputTokenCount: 12,
      outputTokenCount: 7,
      tokenCount: 19,
      toolCallCount: 2,
      delegationCount: 1,
      ...child,
    };
    const updates: Array<{
      where: Record<string, unknown>;
      values: Record<string, unknown>;
    }> = [];
    const runRepo = {
      findOne: jest.fn().mockResolvedValue(run),
      update: jest.fn(
        (where: Record<string, unknown>, values: Record<string, unknown>) => {
          updates.push({ where, values });
          return Promise.resolve({ affected: 1 });
        },
      ),
    };
    const events = {
      metrics: jest.fn().mockResolvedValue({ toolCalls: 0 }),
    };
    const service = new AgentRunsService(
      runRepo as never,
      {} as never,
      events as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, runRepo, events, run, updates };
  };

  it('increments model and token counters only under the matching parent run', async () => {
    const { service, updates } = createService();

    await service.recordV2ChildModelUsage('child-1', 'parent-v2', {
      inputTokens: 12,
      outputTokens: 7,
      totalTokens: 20,
    });

    expect(updates[0]?.where).toEqual({
      id: 'child-1',
      orchestrationParentRunId: 'parent-v2',
    });
    expect(Object.keys(updates[0]?.values ?? {}).sort()).toEqual([
      'inputTokenCount',
      'modelCallCount',
      'outputTokenCount',
      'tokenCount',
    ]);
    expect(expressionString(updates[0]?.values.modelCallCount)).toBe(
      'modelCallCount + 1',
    );
    expect(expressionString(updates[0]?.values.inputTokenCount)).toBe(
      'inputTokenCount + 12',
    );
    expect(expressionString(updates[0]?.values.outputTokenCount)).toBe(
      'outputTokenCount + 7',
    );
    expect(expressionString(updates[0]?.values.tokenCount)).toBe(
      'tokenCount + 20',
    );
  });

  it('rejects usage reads outside the child owner, tenant, or parent scope', async () => {
    const { service, runRepo, events } = createService();

    await expect(
      service.getV2ChildRunUsage(
        'child-1',
        'other-parent',
        'user-1',
        'tenant-1',
      ),
    ).resolves.toBeNull();
    expect(events.metrics).not.toHaveBeenCalled();

    runRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.getV2ChildRunUsage(
        'child-1',
        'parent-v2',
        'other-user',
        'tenant-1',
      ),
    ).resolves.toBeNull();
    expect(runRepo.findOne).toHaveBeenLastCalledWith({
      where: { id: 'child-1', userId: 'other-user', tenantId: 'tenant-1' },
    });
    expect(events.metrics).not.toHaveBeenCalled();
  });

  it('reads child status only within the parent, owner, and tenant scope', async () => {
    const { service, runRepo, run } = createService({
      status: 'waiting_approval',
    });

    await expect(
      service.getV2ChildRunStatus('child-1', 'parent-v2', 'user-1', 'tenant-1'),
    ).resolves.toBe('waiting_approval');
    expect(runRepo.findOne).toHaveBeenCalledWith({
      where: { id: 'child-1', userId: 'user-1', tenantId: 'tenant-1' },
    });

    await expect(
      service.getV2ChildRunStatus(
        'child-1',
        'other-parent',
        'user-1',
        'tenant-1',
      ),
    ).resolves.toBeNull();
    expect(run.status).toBe('waiting_approval');
  });

  it('returns cumulative usage and counts tools observed in runtime events', async () => {
    const { service, events } = createService();
    events.metrics.mockResolvedValueOnce({ toolCalls: 5 });

    await expect(
      service.getV2ChildRunUsage('child-1', 'parent-v2', 'user-1', 'tenant-1'),
    ).resolves.toEqual({
      runId: 'child-1',
      modelCalls: 2,
      inputTokens: 12,
      outputTokens: 7,
      tokens: 19,
      toolCalls: 5,
      steps: 7,
      delegations: 1,
    });
    expect(events.metrics).toHaveBeenCalledWith(
      'thread-child-1',
      'child-1',
      'tenant-1',
    );
  });
});

function expressionString(value: unknown): string {
  if (typeof value !== 'function') {
    throw new Error('Expected a SQL increment expression');
  }
  return (value as () => string)();
}
