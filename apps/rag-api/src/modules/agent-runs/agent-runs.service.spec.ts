import { AgentRunsService } from './agent-runs.service';

describe('AgentRunsService runtime controls', () => {
  const createService = () => {
    const run = {
      id: 'run-1',
      threadId: 'thread-1',
      userId: 'user-1',
      mode: 'agentic',
      status: 'running',
      retryCount: 0,
      cancelledAt: null,
      cancelReason: null,
      finishedAt: null,
    };
    const repo = {
      findOne: jest.fn().mockResolvedValue(run),
      save: jest.fn().mockImplementation((value) => Promise.resolve(value)),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation((_where, values) => {
        Object.assign(run, values);
        return Promise.resolve({ affected: 1 });
      }),
    };
    const events = {
      emit: jest.fn().mockResolvedValue(undefined),
      list: jest.fn().mockResolvedValue([]),
      metrics: jest.fn().mockResolvedValue({}),
    };
    const redis = {
      isEnabled: jest.fn().mockReturnValue(true),
      setRequiredOrThrow: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AgentRunsService(
      repo as never,
      { find: jest.fn().mockResolvedValue([]) } as never,
      events as never,
      { get: jest.fn() } as never,
      {
        analyzeFailureOnset: jest.fn().mockReturnValue({ found: false }),
      } as never,
      redis as never,
    );
    return { service, repo, events, redis, run };
  };

  it('cancels an active run idempotently and writes an audit event', async () => {
    const { service, repo, events, redis } = createService();
    const result = await service.cancel('run-1', '人工停止');

    expect(result).toMatchObject({ status: 'cancelled' });
    expect(repo.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'run-1' }),
      expect.objectContaining({
        status: 'cancelled',
        cancelReason: '人工停止',
      }),
    );
    expect(redis.setRequiredOrThrow).toHaveBeenCalledWith(
      'agent-loop:cancel:thread-1:run-1',
      'cancelled',
      86_400,
    );
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'run.cancelled' }),
    );
  });

  it('rejects resuming a run after cancellation won the state transition', async () => {
    const { service, repo, run } = createService();
    run.status = 'cancelled';
    repo.update.mockResolvedValueOnce({ affected: 0 });

    await expect(service.beginResume('run-1')).rejects.toThrow(
      '当前运行已被恢复或取消',
    );
    expect(repo.update).toHaveBeenCalledWith(
      { id: 'run-1', status: 'waiting_approval' },
      { status: 'running' },
    );
  });

  it('signals the live agent loop after a stale run is marked failed', async () => {
    const { service, repo, events, redis, run } = createService();
    const staleRun = {
      ...run,
      updatedAt: new Date(Date.now() - 31 * 60_000),
    };
    repo.find.mockResolvedValueOnce([]).mockResolvedValueOnce([staleRun]);

    await (
      service as unknown as { recoverStaleRuns: () => Promise<void> }
    ).recoverStaleRuns();

    expect(repo.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'run-1', status: 'running' }),
      expect.objectContaining({ status: 'failed' }),
    );
    expect(redis.setRequiredOrThrow).toHaveBeenCalledWith(
      'agent-loop:cancel:thread-1:run-1',
      'cancelled',
      86_400,
    );
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-1',
        eventType: 'run.failed',
      }),
    );
  });

  it('compares stale timestamps using UTC values for PostgreSQL', async () => {
    const { service, repo } = createService();
    const now = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-11-04T06:00:00.000Z'));
    try {
      await (
        service as unknown as { recoverStaleRuns: () => Promise<void> }
      ).recoverStaleRuns();
      const findCalls = repo.find.mock.calls as unknown as Array<
        [
          {
            where: {
              updatedAt: { objectLiteralParameters: Record<string, unknown> };
            };
          },
        ]
      >;
      const staleScan = findCalls[1]?.[0];
      expect(staleScan.where.updatedAt.objectLiteralParameters).toEqual({
        staleCutoffUtc: '2026-11-04 05:30:00.000',
      });
    } finally {
      now.mockRestore();
    }
  });

  it('does not signal cancellation when another transition wins stale-run CAS', async () => {
    const { service, repo, events, redis, run } = createService();
    const staleRun = {
      ...run,
      updatedAt: new Date(Date.now() - 31 * 60_000),
    };
    repo.find.mockResolvedValueOnce([]).mockResolvedValueOnce([staleRun]);
    repo.update.mockResolvedValueOnce({ affected: 0 });

    await (
      service as unknown as { recoverStaleRuns: () => Promise<void> }
    ).recoverStaleRuns();

    expect(redis.setRequiredOrThrow).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('retries a stale-run cancellation signal on the next recovery scan', async () => {
    const { service, repo, events, redis, run } = createService();
    const staleRun = {
      ...run,
      updatedAt: new Date(Date.now() - 31 * 60_000),
    };
    repo.find
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([staleRun])
      .mockResolvedValueOnce([run]);
    redis.setRequiredOrThrow.mockRejectedValueOnce(
      new Error('Redis temporarily unavailable'),
    );

    await (
      service as unknown as { recoverStaleRuns: () => Promise<void> }
    ).recoverStaleRuns();
    await (
      service as unknown as { recoverStaleRuns: () => Promise<void> }
    ).recoverStaleRuns();

    expect(redis.setRequiredOrThrow).toHaveBeenCalledTimes(2);
    expect(events.emit).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite a cancelled run during a late completion', async () => {
    const { service, repo, run } = createService();
    run.status = 'cancelled';

    const result = await service.finish('run-1', {
      status: 'completed',
      resultSummary: '不应覆盖取消状态',
    });

    expect(result).toMatchObject(run);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('resumes only a failed coding workspace run and keeps the run id', async () => {
    const { service, repo, events, run } = createService();
    Object.assign(run, {
      mode: 'coding',
      route: 'workspace_agent',
      status: 'failed',
      retryCount: 2,
      cancelSignalPending: false,
      cancelledAt: null,
    });

    const resumed = await service.prepareCodingResume('run-1');

    expect(repo.update).toHaveBeenCalledWith(
      { id: 'run-1', mode: 'coding', route: 'workspace_agent', status: 'failed' },
      expect.objectContaining({ status: 'running', retryCount: 3 }),
    );
    expect(resumed).toMatchObject({ id: 'run-1', status: 'running', retryCount: 3 });
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-1',
        eventType: 'run.resumed',
        idempotencyKey: 'run-resumed:run-1:3',
      }),
    );
  });

  it('does not resume a cancelled coding run', async () => {
    const { service, repo, run } = createService();
    Object.assign(run, {
      mode: 'coding',
      route: 'workspace_agent',
      status: 'failed',
      cancelSignalPending: true,
    });

    await expect(service.prepareCodingResume('run-1')).rejects.toThrow(
      'Coding Run is not safely resumable',
    );
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('does not complete a run when cancellation won the state transition race', async () => {
    const { service, repo, run } = createService();
    run.status = 'running';
    repo.update.mockResolvedValueOnce({ affected: 0 });
    repo.findOne.mockResolvedValue(run);

    const result = await service.finish('run-1', {
      status: 'completed',
      resultSummary: '迟到完成',
    });

    expect(result).toMatchObject(run);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('cancels only the active run owned by the requested user and thread', async () => {
    const { service, repo, redis } = createService();

    const result = await service.cancelActiveForThread('thread-1', 'user-1');

    expect(result).toMatchObject({ status: 'cancelled' });
    expect(repo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { threadId: 'thread-1', userId: 'user-1', status: 'running' },
          {
            threadId: 'thread-1',
            userId: 'user-1',
            status: 'waiting_approval',
          },
        ],
      }),
    );
    expect(redis.setRequiredOrThrow).toHaveBeenCalled();
  });

  it('reports recorded V2 child tokens and counts runs with recorded costs', async () => {
    const { service, repo, events } = createService();
    repo.find.mockResolvedValue([
      {
        id: 'run-1',
        threadId: 'thread-1',
        tenantId: 'tenant-1',
        orchestrationParentRunId: 'parent-1',
        status: 'completed',
        tokenCount: 1_250,
        costUsd: 0,
        toolCallCount: 1,
        retryCount: 0,
        requiresApproval: false,
        resultSummary: 'done',
      },
      {
        id: 'run-2',
        threadId: 'thread-2',
        tenantId: 'tenant-1',
        orchestrationParentRunId: 'parent-2',
        status: 'completed',
        tokenCount: 750,
        costUsd: 0.015,
        toolCallCount: 2,
        retryCount: 1,
        requiresApproval: false,
        resultSummary: 'done',
      },
      {
        id: 'parent-1',
        threadId: 'thread-1',
        tenantId: 'tenant-1',
        status: 'completed',
        tokenCount: 99_999,
        costUsd: 0,
        toolCallCount: 0,
        retryCount: 0,
        requiresApproval: false,
        resultSummary: 'done',
      },
    ] as never);
    events.metrics.mockResolvedValue({
      tasksCompleted: 0,
      tasksFailed: 0,
      toolResults: 0,
      recoveredToolCalls: 0,
      toolCalls: 0,
      toolFailures: 0,
    });

    const summary = await service.summary();

    expect(summary.totalV2ChildTokens).toBe(2_000);
    expect(summary.totalCostUsd).toBe(0.015);
    expect(summary.costRecordedRuns).toBe(1);
  });

  it('reports no recorded cost when all Agent Run costs are default zero', async () => {
    const { service, repo, events } = createService();
    repo.find.mockResolvedValue([
      {
        id: 'run-1',
        threadId: 'thread-1',
        tenantId: 'tenant-1',
        status: 'completed',
        tokenCount: 100,
        costUsd: 0,
        toolCallCount: 0,
        retryCount: 0,
        requiresApproval: false,
        resultSummary: 'done',
      },
    ] as never);
    events.metrics.mockResolvedValue({
      tasksCompleted: 0,
      tasksFailed: 0,
      toolResults: 0,
      recoveredToolCalls: 0,
      toolCalls: 0,
      toolFailures: 0,
    });

    const summary = await service.summary();

    expect(summary.totalCostUsd).toBe(0);
    expect(summary.costRecordedRuns).toBe(0);
  });
});
