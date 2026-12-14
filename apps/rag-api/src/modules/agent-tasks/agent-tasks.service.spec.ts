import { AgentTasksService } from './agent-tasks.service';

describe('AgentTasksService retry execution handoff', () => {
  it('only retries failed tasks and dispatches the real workflow handler', async () => {
    const task = {
      id: 'task-1',
      threadId: 'thread-1',
      role: 'frontend',
      status: 'failed',
      retryCount: 0,
      errorMessage: '模型超时',
    };
    const handler = jest.fn().mockResolvedValue(undefined);
    const repo = {
      findOne: jest.fn().mockResolvedValue(task),
      save: jest.fn().mockImplementation((value) => Promise.resolve(value)),
    };
    const events = { emit: jest.fn().mockResolvedValue(undefined) };
    const service = new AgentTasksService(repo as never, events as never);
    service.registerRetryHandler(handler);

    const result = await service.retry('task-1');
    await new Promise((resolve) => setImmediate(resolve));

    expect(result).toMatchObject({ status: 'pending', retryCount: 1 });
    expect(handler).toHaveBeenCalledWith(result);
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'task.retry' }),
    );
  });

  it('does not claim waiting approval is a runnable task retry', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'task-1',
        threadId: 'thread-1',
        role: 'frontend',
        status: 'waiting_approval',
        retryCount: 0,
      }),
    };
    const service = new AgentTasksService(
      repo as never,
      { emit: jest.fn() } as never,
    );

    await expect(service.retry('task-1')).rejects.toThrow(
      'not retryable from waiting_approval',
    );
  });

  it('returns a bounded newest-first page with a timestamp cursor', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({
      id: `task-${String(index).padStart(3, '0')}`,
      threadId: 'thread-1',
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 100 - index)),
    }));
    const repository = { find: jest.fn().mockResolvedValue(rows) };
    const service = new AgentTasksService(repository as never, {} as never);

    const page = await service.listForThreads(['thread-1']);
    expect(page.items).toEqual(rows.slice(0, 100));
    expect(page.hasMore).toBe(true);
    expect(JSON.parse(Buffer.from(page.nextCursor!, 'base64url').toString('utf8'))).toEqual({
      createdAt: rows[99]!.createdAt.toISOString(),
    });

    const [options] = repository.find.mock.calls[0] as [{
      where: { threadId: { _type?: string; _value?: unknown } }
      order: { createdAt: string; id: string }
      take: number
    }];
    expect(options.where.threadId._type).toBe('in');
    expect(options.where.threadId._value).toEqual(['thread-1']);
    expect(options.order).toEqual({ createdAt: 'DESC', id: 'DESC' });
    expect(options.take).toBe(101);
  });

  it('does not issue an unscoped task query for an empty workflow list', async () => {
    const repository = { find: jest.fn() };
    const service = new AgentTasksService(repository as never, {} as never);

    await expect(service.listForThreads([])).resolves.toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(repository.find).not.toHaveBeenCalled();
  });

  it('uses the cursor timestamp as an exclusive continuation boundary', async () => {
    const repository = { find: jest.fn().mockResolvedValue([{ id: 'older', createdAt: new Date('2026-01-01T00:00:00.000Z') }]) };
    const service = new AgentTasksService(repository as never, {} as never);
    const cursor = Buffer.from(JSON.stringify({
      createdAt: '2026-01-01T00:00:01.000Z',
    })).toString('base64url');

    await service.listForThreads(['thread-1'], cursor, 25);

    const [options] = repository.find.mock.calls[0] as [{
      where: {
        threadId: { _type?: string; _value?: unknown };
        createdAt: { _type?: string; _value?: unknown };
      };
      take: number;
    }];
    expect(options.take).toBe(26);
    expect(options.where.threadId._type).toBe('in');
    expect(options.where.createdAt).toMatchObject({
      _type: 'lessThan',
      _value: new Date('2026-01-01T00:00:01.000Z'),
    });
  });

  it('searches only the supplied workflow scope and escapes SQL LIKE wildcards', async () => {
    const repository = { find: jest.fn().mockResolvedValue([]) };
    const service = new AgentTasksService(repository as never, {} as never);

    await service.listForThreads(['owned-thread'], undefined, 25, 'risk_review%');

    const [options] = repository.find.mock.calls[0] as [{
      where: Array<Record<string, unknown>>;
      take: number;
    }];
    expect(options.take).toBe(26);
    expect(options.where).toHaveLength(3);
    for (const clause of options.where) {
      expect(clause.threadId).toMatchObject({ _type: 'in', _value: ['owned-thread'] });
      expect(clause.title ?? clause.description ?? clause.resultSummary).toMatchObject({
        _type: 'ilike',
        _value: '%risk\\_review\\%%',
      });
    }
  });

  it('rejects oversized task search queries before issuing a database query', async () => {
    const repository = { find: jest.fn() };
    const service = new AgentTasksService(repository as never, {} as never);

    await expect(service.listForThreads(['owned-thread'], undefined, 25, 'x'.repeat(121)))
      .rejects.toThrow('Task search query must be at most 120 characters');
    expect(repository.find).not.toHaveBeenCalled();
  });

  it('loads a complete millisecond bucket when database timestamps exceed JS precision', async () => {
    const createdAt = new Date('2026-01-01T00:00:01.123Z');
    const bucketRows = Array.from({ length: 103 }, (_, index) => ({
      id: `same-ms-${String(102 - index).padStart(3, '0')}`,
      threadId: 'thread-1',
      createdAt,
    }));
    const firstPageRows = bucketRows.slice(0, 101);
    const olderRow = { id: 'older-ms', threadId: 'thread-1', createdAt: new Date('2026-01-01T00:00:01.122Z') };
    const repository = {
      find: jest.fn()
        .mockResolvedValueOnce(firstPageRows)
        .mockResolvedValueOnce(bucketRows)
        .mockResolvedValueOnce([olderRow]),
    };
    const service = new AgentTasksService(repository as never, {} as never);

    const page = await service.listForThreads(['thread-1']);

    expect(page.items).toHaveLength(103);
    expect(page.items.map((item) => item.id)).toEqual(bucketRows.map((item) => item.id));
    expect(page.hasMore).toBe(true);
    expect(JSON.parse(Buffer.from(page.nextCursor!, 'base64url').toString('utf8'))).toEqual({
      createdAt: createdAt.toISOString(),
    });
    expect(repository.find).toHaveBeenCalledTimes(3);
    expect(repository.find.mock.calls[1]?.[0]).toMatchObject({
      where: {
        threadId: { _type: 'in', _value: ['thread-1'] },
      },
    });
    const bucketTimestamp = (repository.find.mock.calls[1]?.[0] as {
      where: { createdAt: { _type?: string; _value?: unknown[] } };
    }).where.createdAt;
    expect(bucketTimestamp._type).toBe('and');
    expect(bucketTimestamp._value).toEqual([
      expect.objectContaining({ _type: 'moreThanOrEqual', _value: createdAt }),
      expect.objectContaining({ _type: 'lessThan', _value: new Date(createdAt.getTime() + 1) }),
    ]);
    expect(repository.find.mock.calls[2]?.[0]).toMatchObject({
      where: {
        threadId: { _type: 'in', _value: ['thread-1'] },
        createdAt: { _type: 'lessThan', _value: createdAt },
      },
      take: 1,
    });
  });

  it('rejects malformed cursors and out-of-range page sizes', async () => {
    const service = new AgentTasksService({ find: jest.fn() } as never, {} as never);

    await expect(service.listForThreads(['thread-1'], 'bad cursor')).rejects.toThrow('Invalid task cursor');
    await expect(service.listForThreads(['thread-1'], undefined, 101)).rejects.toThrow('Invalid task page size');
  });

  it('routes coding tasks away from the legacy retry handler', async () => {
    const task = {
      id: 'task-1',
      threadId: 'thread-1',
      taskType: 'coding_task',
      status: 'failed',
      retryCount: 0,
    };
    const retryHandler = jest.fn();
    const service = new AgentTasksService(
      { findOne: jest.fn().mockResolvedValue(task) } as never,
      { emit: jest.fn() } as never,
    );
    service.registerRetryHandler(retryHandler);

    await expect(service.retry('task-1')).rejects.toThrow(
      'Coding tasks must use the Coding Task resume endpoint.',
    );
    expect(retryHandler).not.toHaveBeenCalled();
  });

  it('creates coding tasks through the caller transaction manager', async () => {
    const taskRepository = {
      create: jest.fn((value) => value),
      save: jest.fn((value) => Promise.resolve(value)),
    };
    const manager = {
      getRepository: jest.fn().mockReturnValue(taskRepository),
    };
    const service = new AgentTasksService({} as never, {} as never);

    const task = await service.createCodingTask(
      {
        id: 'task-1',
        threadId: 'thread-1',
        runId: 'run-1',
        tenantId: 'tenant-1',
        ownerUserId: 'owner-1',
        requestId: 'request-1',
        requestHash: 'hash-1',
        artifactId: 'artifact-1',
        instruction: '修复 lint',
      },
      manager as never,
    );

    expect(manager.getRepository).toHaveBeenCalled();
    expect(taskRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'task-1',
        taskType: 'coding_task',
        ownerUserId: 'owner-1',
        runId: 'run-1',
      }),
    );
    expect(task).toMatchObject({ status: 'queued', retryCount: 0 });
  });

  it('scopes task reads by owner, tenant, and thread', async () => {
    const repository = { findOne: jest.fn().mockResolvedValue({ id: 'task-1' }) };
    const service = new AgentTasksService(repository as never, {} as never);

    await service.findOwnedCodingTask('task-1', 'owner-1', 'tenant-1', 'thread-1');

    expect(repository.findOne).toHaveBeenCalledWith({
      where: {
        id: 'task-1',
        taskType: 'coding_task',
        ownerUserId: 'owner-1',
        tenantId: 'tenant-1',
        threadId: 'thread-1',
      },
    });
  });

  it('uses a status compare-and-set for review transitions', async () => {
    const task = { id: 'task-1', taskType: 'coding_task', status: 'approved' };
    const repository = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      findOne: jest.fn().mockResolvedValue(task),
    };
    const service = new AgentTasksService(repository as never, {} as never);

    await expect(
      service.transitionCodingTask('task-1', 'waiting_review', {
        status: 'approved',
        verification: '{"review":{}}',
      }),
    ).resolves.toBe(task);
    expect(repository.update).toHaveBeenCalledWith(
      { id: 'task-1', taskType: 'coding_task', status: 'waiting_review' },
      { status: 'approved', verification: '{"review":{}}' },
    );
  });

  it('records the reviewer identity as the audit event actor', async () => {
    const events = { emit: jest.fn().mockResolvedValue(undefined) };
    const service = new AgentTasksService({} as never, events as never);

    await service.ensureCodingTaskEvent(
      { id: 'task-1', tenantId: 'tenant-1', threadId: 'thread-1', runId: 'run-1' } as never,
      'task.qa_approved',
      { status: 'approved' },
      'qa-review:task-1:review-1',
      'reviewer-1',
    );

    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ actor: 'reviewer-1', target: 'qa' }),
    );
  });
});
