/* eslint-disable @typescript-eslint/require-await */
import { ForbiddenException, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  signCiPayload,
  validateCiCallbackPayload,
  verifyCiSignature,
  type DeliveryCiReport,
  type DeliveryCiState,
} from './ci';
import { DeliveryCiCoordinator } from './ci-coordinator';
import { DeliveryStateStore } from './delivery-store';
import type { DeliveryCandidate, DeliveryRecord } from './delivery.types';
import type { ChangeSpec } from './runtime';

const SECRET = 'ci-test-secret';
const THREAD = 'thread-1';

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function makeCandidate(): DeliveryCandidate {
  return {
    candidateId: 'candidate-1',
    digest: 'a'.repeat(64),
    specDigest: 'c'.repeat(64),
    revision: 'r'.repeat(64),
    commit: 'b'.repeat(40),
    environment: 'workspace:artifact:artifact-1',
    checkBatchId: 'checks:local',
    attempt: 1,
    changedPaths: ['src/a.ts'],
    createdAt: new Date().toISOString(),
    status: 'pending_review',
  };
}

function makeSpec(): ChangeSpec {
  return {
    digest: 'c'.repeat(64),
    requiredChecks: ['lint', 'e2e'],
  } as ChangeSpec;
}

function passedReports(): DeliveryCiReport[] {
  return ['lint', 'e2e'].map((name) => ({
    name,
    status: 'passed' as const,
    evidenceId: sha256(`ci-evidence:${name}`),
    recordedAt: new Date().toISOString(),
  }));
}

function makeStore() {
  return new DeliveryStateStore({ isEnabled: () => false } as never);
}

function makeCoordinator(
  store: DeliveryStateStore,
  trigger: jest.Mock = jest.fn(),
) {
  const ci = {
    name: 'fake-jenkins',
    isConfigured: () => true,
    trigger,
    verifyCallback: (signature: string | undefined, payload: unknown) =>
      verifyCiSignature(SECRET, payload, signature),
    parseCallback: validateCiCallbackPayload,
  };
  return {
    coordinator: new DeliveryCiCoordinator(
      store,
      ci as never,
      new Logger('test'),
    ),
    trigger,
  };
}

function seedRecord(
  candidate: DeliveryCandidate,
  ci: DeliveryCiState,
  overrides: Partial<DeliveryRecord> = {},
): DeliveryRecord {
  return {
    version: 1,
    threadId: THREAD,
    ownerUserId: 'owner-1',
    tenantId: 'tenant-1',
    revisionNumber: 1,
    handoffDigest: 'h'.repeat(64),
    status: 'ci_pending',
    spec: makeSpec(),
    specApproval: {
      status: 'approved',
      actorUserId: 'owner-1',
      decidedAt: new Date().toISOString(),
    },
    attempt: { current: 1, max: 2 },
    coding: {
      attemptId: 'attempt-1',
      taskId: 'task-1',
      runId: 'run-1',
      role: 'frontend',
      status: 'completed',
      startedAt: new Date().toISOString(),
    },
    candidate,
    candidates: [candidate],
    checks: [],
    ci,
    checkDecision: 'awaiting_review',
    checkBatchId: candidate.checkBatchId,
    environment: candidate.environment,
    review: null,
    rework: null,
    error: '',
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function seed(store: DeliveryStateStore, record: DeliveryRecord) {
  await store.mutate(THREAD, () => record);
}

describe('DeliveryCiCoordinator', () => {
  it('triggers CI with sync reports and only enters review after checks pass', async () => {
    const store = makeStore();
    const candidate = makeCandidate();
    const spec = makeSpec();
    const trigger = jest.fn(async () => ({
      externalRunId: 'run-1',
      externalUrl: 'https://ci.example.test/runs/1',
      reports: passedReports(),
    }));
    const { coordinator } = makeCoordinator(store, trigger);
    const state = coordinator.createState(candidate, spec);
    await seed(store, seedRecord(candidate, state));
    await coordinator.trigger(THREAD, spec, candidate, state, true);
    const updated = await store.get(THREAD);
    expect(updated?.status).toBe('awaiting_review');
    expect(updated?.ci?.status).toBe('passed');
    expect(updated?.ci?.reports).toHaveLength(2);
    expect(trigger).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateDigest: candidate.digest,
        batchId: state.batchId,
        requiredChecks: ['lint', 'e2e'],
      }),
    );
  });

  it('closes a signed asynchronous callback, deduplicates events and gates every required check', async () => {
    const store = makeStore();
    const candidate = makeCandidate();
    const spec = makeSpec();
    const { coordinator } = makeCoordinator(store);
    const state = {
      ...coordinator.createState(candidate, spec),
      status: 'running' as const,
      externalRunId: 'run-1',
    };
    await seed(store, seedRecord(candidate, state));
    const payload = {
      eventId: 'evt-1',
      threadId: THREAD,
      candidateDigest: candidate.digest,
      batchId: state.batchId,
      environment: candidate.environment,
      commit: candidate.commit,
      reports: passedReports(),
    };
    const ack = await coordinator.handleCallback(
      THREAD,
      signCiPayload(SECRET, payload),
      payload,
    );
    expect(ack).toMatchObject({
      ok: true,
      duplicate: false,
      status: 'awaiting_review',
    });
    const updated = await store.get(THREAD);
    expect(updated?.status).toBe('awaiting_review');
    expect(updated?.ci?.seenEventIds).toEqual(['evt-1']);
    const duplicate = await coordinator.handleCallback(
      THREAD,
      signCiPayload(SECRET, payload),
      payload,
    );
    expect(duplicate.duplicate).toBe(true);
    expect((await store.get(THREAD))?.events.length).toBe(
      updated?.events.length,
    );
  });

  it('rejects forged or stale callbacks and blocks incomplete reports without changing approval', async () => {
    const store = makeStore();
    const candidate = makeCandidate();
    const spec = makeSpec();
    const { coordinator } = makeCoordinator(store);
    const state = {
      ...coordinator.createState(candidate, spec),
      status: 'running' as const,
    };
    await seed(store, seedRecord(candidate, state));
    const payload = {
      eventId: 'evt-2',
      threadId: THREAD,
      candidateDigest: candidate.digest,
      batchId: state.batchId,
      environment: candidate.environment,
      commit: candidate.commit,
      reports: passedReports(),
    };
    await expect(
      coordinator.handleCallback(THREAD, 'sha256=' + '0'.repeat(64), payload),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const stalePayload = {
      ...payload,
      batchId: 'ci:' + 'f'.repeat(32),
    };
    await expect(
      coordinator.handleCallback(
        THREAD,
        signCiPayload(SECRET, stalePayload),
        stalePayload,
      ),
    ).rejects.toThrow('does not match');
    const incompletePayload = {
      ...payload,
      eventId: 'evt-3',
      reports: [passedReports()[0]],
    };
    await expect(
      coordinator.handleCallback(
        THREAD,
        signCiPayload(SECRET, incompletePayload),
        incompletePayload,
      ),
    ).resolves.toMatchObject({ status: 'blocked' });
    const updated = await store.get(THREAD);
    expect(updated?.status).toBe('blocked');
    expect(updated?.ci?.status).toBe('incomplete');
    expect(updated?.review).toBeNull();
  });

  it('routes failed CI back to rework while attempts remain and blocks when exhausted', async () => {
    const store = makeStore();
    const candidate = makeCandidate();
    const spec = makeSpec();
    const { coordinator } = makeCoordinator(store);
    const state = {
      ...coordinator.createState(candidate, spec),
      status: 'running' as const,
    };
    await seed(store, seedRecord(candidate, state));
    const failed = passedReports().map((report, index) =>
      index === 1 ? { ...report, status: 'failed' as const } : report,
    );
    const payload = {
      eventId: 'evt-failed',
      threadId: THREAD,
      candidateDigest: candidate.digest,
      batchId: state.batchId,
      environment: candidate.environment,
      commit: candidate.commit,
      reports: failed,
    };
    const ack = await coordinator.handleCallback(
      THREAD,
      signCiPayload(SECRET, payload),
      payload,
    );
    expect(ack.status).toBe('rework_required');
    const updated = await store.get(THREAD);
    expect(updated?.status).toBe('rework_required');
    expect(updated?.ci?.status).toBe('failed');
    expect(updated?.rework?.reason).toContain('独立 CI');
    expect(updated?.review).toBeNull();
    expect(updated?.failureTriages?.length).toBe(1);
    expect(
      updated?.failureTriages?.[0]?.order.reproductionSteps.length,
    ).toBeGreaterThan(0);
    expect(
      updated?.repairBatches?.some(
        (batch) => batch.kind === 'ci' && batch.status === 'queued',
      ),
    ).toBe(true);
    expect(updated?.supervisor?.trigger.required).toBe(true);
    expect(updated?.supervisor?.session?.status).toBe('investigating');
    expect(updated?.supervisor?.investigation?.readOnly).toBe(true);
    expect(updated?.supervisor?.investigation?.writeAllowed).toBe(false);
  });

  it('does not let a late callback move a cancelled delivery', async () => {
    const store = makeStore();
    const candidate = makeCandidate();
    const spec = makeSpec();
    const { coordinator } = makeCoordinator(store);
    const state = {
      ...coordinator.createState(candidate, spec),
      status: 'running' as const,
    };
    await seed(store, seedRecord(candidate, state, { status: 'cancelled' }));
    const payload = {
      eventId: 'evt-late',
      threadId: THREAD,
      candidateDigest: candidate.digest,
      batchId: state.batchId,
      environment: candidate.environment,
      commit: candidate.commit,
      reports: passedReports(),
    };
    await expect(
      coordinator.handleCallback(
        THREAD,
        signCiPayload(SECRET, payload),
        payload,
      ),
    ).rejects.toThrow('stale');
    expect((await store.get(THREAD))?.status).toBe('cancelled');
  });
});
