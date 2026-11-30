import { QueueIdempotencyService } from './queue-idempotency.service';

describe('QueueIdempotencyService (I08)', () => {
  it('reuses existing queue definitions and deduplicates duplicate jobs deterministically', () => {
    const service = new QueueIdempotencyService();
    const queues = service.inventoryExistingQueues();
    expect(queues.map((q) => q.name)).toContain('production-workflow');
    expect(queues.map((q) => q.name)).toContain('scheduled-analysis-jobs');

    const first = service.enqueueIdempotent({
      tenantId: 'tenant-1',
      operation: 'workflow.start',
      idempotencyKey: 'msg-123',
      payload: { projectId: 'p-1' },
    });
    const duplicate = service.enqueueIdempotent({
      tenantId: 'tenant-1',
      operation: 'workflow.start',
      idempotencyKey: 'msg-123',
      payload: { projectId: 'p-1' },
    });

    expect(first.accepted).toBe(true);
    expect(first.deduplicated).toBe(false);
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.job.jobId).toBe(first.job.jobId);
  });

  it('enforces per-tenant concurrency limits and fair multi-tenant scheduling under backlog', () => {
    const service = new QueueIdempotencyService();
    for (let i = 1; i <= 3; i += 1) {
      service.enqueueIdempotent({
        tenantId: 'tenant-a',
        operation: 'task',
        idempotencyKey: `a-${i}`,
        payload: {},
      });
    }
    service.enqueueIdempotent({
      tenantId: 'tenant-b',
      operation: 'task',
      idempotencyKey: 'b-1',
      payload: {},
    });

    const job1 = service.claimNextForWorker({ maxActivePerTenant: 1 });
    const job2 = service.claimNextForWorker({ maxActivePerTenant: 1 });
    const job3 = service.claimNextForWorker({ maxActivePerTenant: 1 });

    expect(job1?.tenantId).toBe('tenant-a');
    expect(job2?.tenantId).toBe('tenant-b');
    expect(job3).toBeNull();
  });

  it('classifies transient retries with backoff, sends permanent/exhausted failures to DLQ, and fences stale crashed workers', () => {
    const service = new QueueIdempotencyService();
    const { job } = service.enqueueIdempotent({
      tenantId: 'tenant-1',
      operation: 'sync',
      idempotencyKey: 'k-retry',
      payload: {},
      maxAttempts: 2,
    });
    service.claimNextForWorker();

    const retry1 = service.classifyFailureAndSchedule(
      job.jobId,
      Object.assign(new Error('429 rate limit'), { status: 429 }),
      1000,
    );
    expect(retry1.action).toBe('retry');
    expect(retry1.delayMs).toBeGreaterThanOrEqual(30_000);

    service.claimNextForWorker({ now: 1000 + (retry1.delayMs ?? 0) });
    const dlq = service.classifyFailureAndSchedule(
      job.jobId,
      new Error('ETIMEDOUT again'),
      2000,
    );
    expect(dlq.action).toBe('dead_letter');
    expect(service.getDeadLetters()).toHaveLength(1);

    // Worker crash + lease expiration + fencing token protection
    const lease1 = service.acquireLease('workspace:w1', 'worker-1', 1000, 5000);
    expect(lease1).not.toBeNull();
    expect(
      service.acquireLease('workspace:w1', 'worker-2', 1000, 5500),
    ).toBeNull();

    // After lease1 expires at 6000, worker-2 takes over with higher fencingToken
    const lease2 = service.acquireLease('workspace:w1', 'worker-2', 1000, 6100);
    expect(lease2).not.toBeNull();
    expect(lease2!.fencingToken).toBeGreaterThan(lease1!.fencingToken);

    expect(() =>
      service.assertLeaseValid(
        'workspace:w1',
        'worker-1',
        lease1!.fencingToken,
        6200,
      ),
    ).toThrow(/Stale or expired worker lease/);
  });

  it('guards external side effects with receipt inspection: skips confirmed duplicates and blocks unknown retries for reconciliation', async () => {
    const service = new QueueIdempotencyService();
    const lease = service.acquireLease('order:ord-1', 'worker-1', 10_000)!;
    const writeFn = jest
      .fn()
      .mockResolvedValue({ externalRef: 'ext-100', result: { ok: true } });

    const first = await service.executeWithReceiptGuard({
      tenantId: 'tenant-1',
      idempotencyKey: 'approve-ord-1',
      resourceKey: 'order:ord-1',
      holderId: 'worker-1',
      fencingToken: lease.fencingToken,
      executeSideEffect: writeFn,
    });
    expect(first.outcome).toBe('executed');
    expect(writeFn).toHaveBeenCalledTimes(1);

    // Replay / duplicate delivery skips re-execution
    const replay = await service.executeWithReceiptGuard({
      tenantId: 'tenant-1',
      idempotencyKey: 'approve-ord-1',
      resourceKey: 'order:ord-1',
      holderId: 'worker-1',
      fencingToken: lease.fencingToken,
      executeSideEffect: writeFn,
    });
    expect(replay.outcome).toBe('deduplicated_confirmed');
    expect(writeFn).toHaveBeenCalledTimes(1);

    // Timeout during side effect writes 'unknown' receipt and blocks blind retry
    const slowWrite = jest.fn(
      () => new Promise<{ result: unknown }>(() => undefined),
    );
    const timeoutResult = await service.executeWithReceiptGuard({
      tenantId: 'tenant-1',
      idempotencyKey: 'approve-ord-2',
      resourceKey: 'order:ord-1',
      holderId: 'worker-1',
      fencingToken: lease.fencingToken,
      timeoutMs: 50,
      executeSideEffect: slowWrite,
    });
    expect(timeoutResult.outcome).toBe('needs_reconciliation');
    expect(timeoutResult.receipt.status).toBe('unknown');

    const retryBlocked = await service.executeWithReceiptGuard({
      tenantId: 'tenant-1',
      idempotencyKey: 'approve-ord-2',
      resourceKey: 'order:ord-1',
      holderId: 'worker-1',
      fencingToken: lease.fencingToken,
      executeSideEffect: writeFn,
    });
    expect(retryBlocked.outcome).toBe('needs_reconciliation');
    expect(writeFn).toHaveBeenCalledTimes(1);
  });
});
