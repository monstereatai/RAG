/* eslint-disable @typescript-eslint/require-await */
import { Logger } from '@nestjs/common';
import type { CodingTask } from './coding-harness';
import {
  DELIVERY_LEASE_TTL_MS,
  DeliveryAttemptDispatcher,
  codingTaskFromRecord,
  deliveryAttemptJobId,
} from './delivery-attempt-dispatcher';
import { DeliveryStateStore } from './delivery-store';
import type { DeliveryRecord } from './delivery.types';
import type { ChangeSpec } from './runtime';

const THREAD = 'thread-1';
const ATTEMPT_ID = 'attempt-1';

class FakeQueue {
  enabled = true;
  processor?: (job: Record<string, unknown>, attempt: unknown) => Promise<void>;
  enqueued: Array<Record<string, unknown>> = [];
  states = new Map<string, string>();
  isEnabled() {
    return this.enabled;
  }
  registerDeliveryProcessor(processor: never) {
    this.processor = processor;
  }
  async enqueue(job: Record<string, unknown>) {
    this.enqueued.push(job);
    return true;
  }
  async jobState(jobId: string) {
    return this.states.get(jobId) ?? null;
  }
}

function makeRecord(overrides: Partial<DeliveryRecord> = {}): DeliveryRecord {
  return {
    version: 1,
    threadId: THREAD,
    ownerUserId: 'owner-1',
    tenantId: 'tenant-1',
    revisionNumber: 1,
    handoffDigest: 'h'.repeat(64),
    status: 'coding',
    spec: {
      digest: 's'.repeat(64),
      sources: [],
      requiredChecks: ['lint'],
    } as ChangeSpec,
    specApproval: { status: 'approved' },
    attempt: { current: 1, max: 2 },
    coding: {
      attemptId: ATTEMPT_ID,
      taskId: 'task-1',
      runId: 'run-1',
      role: 'frontend',
      status: 'queued',
      startedAt: new Date().toISOString(),
      instruction: 'implement the approved change',
      dispatchMode: 'queue',
    },
    candidate: null,
    candidates: [],
    checks: [],
    checkDecision: null,
    checkBatchId: null,
    environment: null,
    review: null,
    rework: null,
    error: '',
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function harness(store: DeliveryStateStore, queue: FakeQueue) {
  const executed: Array<{
    record: DeliveryRecord;
    task: CodingTask;
    leaseId: string;
  }> = [];
  let release: (() => Promise<void>) | undefined;
  const execute = jest.fn(
    async (
      record: DeliveryRecord,
      task: CodingTask,
      _controller: AbortController,
      leaseId: string,
    ) => {
      executed.push({ record, task, leaseId });
      if (release) await release();
    },
  );
  const dispatcher = new DeliveryAttemptDispatcher(
    store,
    queue as never,
    execute as never,
    new Logger('test'),
  );
  dispatcher.initialize({ recover: false });
  return {
    dispatcher,
    execute,
    executed,
    hold() {
      release = () => new Promise((resolve) => setTimeout(resolve, 30));
    },
  };
}

describe('DeliveryAttemptDispatcher', () => {
  it('persists state before enqueue and executes the queued job with a lease', async () => {
    const store = new DeliveryStateStore({ isEnabled: () => false } as never);
    await store.mutate(THREAD, () => makeRecord());
    const queue = new FakeQueue();
    const { dispatcher, executed } = harness(store, queue);
    const record = (await store.get(THREAD))!;
    const task = codingTaskFromRecord(record)!;
    await expect(dispatcher.dispatch(record, task)).resolves.toBe(true);
    expect(queue.enqueued[0]).toMatchObject({
      operation: 'delivery_attempt',
      threadId: THREAD,
      attemptId: ATTEMPT_ID,
      specDigest: record.spec.digest,
    });
    const queued = await store.get(THREAD);
    expect(queued?.coding?.status).toBe('queued');
    expect(queued?.coding?.jobId).toBe(
      deliveryAttemptJobId(THREAD, ATTEMPT_ID, 0),
    );

    await queue.processor!(queue.enqueued[0], {
      attempt: 1,
      finalAttempt: true,
    });
    expect(executed).toHaveLength(1);
    expect(executed[0].task.instruction).toBe('implement the approved change');
    expect(executed[0].leaseId).toMatch(/[a-f0-9-]{36}/);
    const running = await store.get(THREAD);
    expect(running?.coding?.status).toBe('running');
    expect(running?.coding?.leaseId).toBe(executed[0].leaseId);
    expect(running?.coding?.leaseExpiresAt).toBeGreaterThan(Date.now());
  });

  it('holds the attempt lease across instances, so a duplicate worker does not run twice', async () => {
    const store = new DeliveryStateStore({ isEnabled: () => false } as never);
    await store.mutate(THREAD, () => makeRecord());
    const queue = new FakeQueue();
    const first = harness(store, queue);
    first.hold();
    const record = (await store.get(THREAD))!;
    const task = codingTaskFromRecord(record)!;
    await first.dispatcher.dispatch(record, task);
    const job = queue.enqueued[0];
    const running = queue.processor!(job, { attempt: 1, finalAttempt: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(first.executed).toHaveLength(1);

    // 另一个 dispatcher（模拟另一个实例）收到同一 job：租约仍有效，必须拒绝抢占。
    const secondQueue = new FakeQueue();
    const second = harness(store, secondQueue);
    await expect(
      secondQueue.processor!(job, { attempt: 1, finalAttempt: true }),
    ).rejects.toThrow('lease is held');
    expect(second.executed).toHaveLength(0);
    await running;
  });

  it('recovers a coding record whose queue job is missing or whose lease expired', async () => {
    const store = new DeliveryStateStore({ isEnabled: () => false } as never);
    const record = makeRecord({
      coding: {
        ...makeRecord().coding!,
        jobId: undefined,
        leaseExpiresAt: Date.now() - 1,
      },
    });
    await store.mutate(THREAD, () => record);
    const queue = new FakeQueue();
    const { dispatcher } = harness(store, queue);
    await expect(dispatcher.recoverPendingAttempts()).resolves.toBe(1);
    expect(queue.enqueued).toHaveLength(1);
    expect(queue.enqueued[0].id).toBe(
      deliveryAttemptJobId(THREAD, ATTEMPT_ID, 1),
    );
    const recovered = await store.get(THREAD);
    expect(recovered?.coding?.recoveryCount).toBe(1);
    expect(recovered?.status).toBe('coding');
    expect(recovered?.events.at(-1)?.type).toBe('coding.recovered');

    queue.states.set(String(queue.enqueued[0].id), 'waiting');
    await expect(dispatcher.recoverPendingAttempts()).resolves.toBe(0);
    expect(queue.enqueued).toHaveLength(1);
  });

  it('does not reclaim an unexpired lease and marks dispatch failure as blocked', async () => {
    const store = new DeliveryStateStore({ isEnabled: () => false } as never);
    const future = Date.now() + DELIVERY_LEASE_TTL_MS;
    await store.mutate(THREAD, () =>
      makeRecord({
        coding: {
          ...makeRecord().coding!,
          jobId: 'some-job',
          leaseExpiresAt: future,
          leaseOwner: 'other-instance',
        },
      }),
    );
    const queue = new FakeQueue();
    const { dispatcher } = harness(store, queue);
    await expect(dispatcher.recoverPendingAttempts()).resolves.toBe(0);

    await dispatcher.markDispatchFailure(THREAD, ATTEMPT_ID, 'redis down');
    const failed = await store.get(THREAD);
    expect(failed?.status).toBe('blocked');
    expect(failed?.coding?.status).toBe('failed');
    expect(failed?.error).toContain('redis down');
  });
});
