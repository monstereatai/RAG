/* eslint-disable @typescript-eslint/require-await */
import { Logger } from '@nestjs/common';
import {
  DeliveryAcceptanceCoordinator,
  buildAcceptanceItems,
} from './acceptance-coordinator';
import { DeliveryDeploymentCoordinator } from './deployment-coordinator';
import { DeliveryStateStore } from './delivery-store';
import type {
  DeliveryCandidate,
  DeliveryDeployment,
  DeliveryRecord,
} from './delivery.types';
import type { ChangeSpec } from './runtime';

const THREAD = 'thread-1';
const OWNER = 'owner-1';

function makeSpec(): ChangeSpec {
  return {
    digest: 's'.repeat(64),
    acceptanceIds: ['AC-01', 'AC-02'],
    requiredChecks: ['lint', 'e2e'],
  } as ChangeSpec;
}

function makeCandidate(): DeliveryCandidate {
  return {
    candidateId: 'candidate-1',
    digest: 'a'.repeat(64),
    specDigest: 's'.repeat(64),
    revision: 'r'.repeat(64),
    commit: 'b'.repeat(40),
    environment: 'workspace:artifact:artifact-1',
    checkBatchId: 'checks:local',
    attempt: 1,
    changedPaths: ['src/a.ts'],
    createdAt: new Date().toISOString(),
    status: 'accepted',
  };
}

function makeStore() {
  return new DeliveryStateStore({ isEnabled: () => false } as never);
}

function acceptedRecord(
  overrides: Partial<DeliveryRecord> = {},
): DeliveryRecord {
  const candidate = makeCandidate();
  return {
    version: 1,
    threadId: THREAD,
    ownerUserId: OWNER,
    tenantId: 'tenant-1',
    revisionNumber: 1,
    handoffDigest: 'h'.repeat(64),
    status: 'accepted',
    spec: makeSpec(),
    specApproval: {
      status: 'approved',
      actorUserId: OWNER,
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
    ci: {
      provider: 'fake-ci',
      batchId: 'ci:' + 'c'.repeat(32),
      candidateDigest: candidate.digest,
      commit: candidate.commit,
      environment: candidate.environment,
      requiredChecks: ['lint', 'e2e'],
      status: 'passed',
      reports: [
        {
          name: 'lint',
          status: 'passed',
          evidenceId: 'e:lint',
          recordedAt: new Date().toISOString(),
        },
        {
          name: 'e2e',
          status: 'passed',
          evidenceId: 'e:e2e',
          recordedAt: new Date().toISOString(),
        },
      ],
      seenEventIds: [],
      attempts: 1,
      startedAt: new Date().toISOString(),
    },
    checkDecision: 'awaiting_review',
    checkBatchId: candidate.checkBatchId,
    environment: candidate.environment,
    review: {
      reviewId: 'review-1',
      candidateDigest: candidate.digest,
      decision: 'approved',
      actorUserId: OWNER,
      comment: 'ok',
      reviewedAt: new Date().toISOString(),
    },
    businessAcceptance: {
      status: 'pending',
      items: buildAcceptanceItems(
        makeSpec(),
        candidate,
        [
          { name: 'lint', evidenceId: 'e:lint' },
          { name: 'e2e', evidenceId: 'e:e2e' },
        ],
        null,
        'review-1',
      ),
    },
    rework: null,
    error: '',
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function fakeProvider() {
  return {
    name: 'fake-deploy',
    isConfigured: jest.fn(() => true),
    getDefaultEnvironment: jest.fn(() => 'test'),
    deploy: jest.fn(async () => ({
      status: 'deployed' as const,
      externalId: 'ext-1',
      url: 'https://test.example.test/preview',
      logUrl: 'https://ci.example.test/logs/1',
      logs: ['deploying', 'ready'],
      candidateDigest: 'a'.repeat(64),
    })),
    reconcile: jest.fn(async () => ({
      status: 'deployed' as const,
      externalId: 'ext-1',
      url: 'https://test.example.test/preview',
      candidateDigest: 'a'.repeat(64),
    })),
    smoke: jest.fn(async () => ({
      status: 'passed' as const,
      checkedAt: new Date().toISOString(),
      url: 'https://test.example.test/preview',
      checks: [
        { name: 'http', status: 'passed' as const },
        { name: 'version', status: 'passed' as const },
      ],
    })),
    rollback: jest.fn(async () => ({
      status: 'rolled_back' as const,
      logs: ['rollback ok'],
    })),
  };
}

function coordinator(store: DeliveryStateStore, provider = fakeProvider()) {
  return {
    provider,
    deployment: new DeliveryDeploymentCoordinator(
      store,
      provider,
      new Logger('test'),
    ),
    acceptance: new DeliveryAcceptanceCoordinator(store),
  };
}

async function seed(store: DeliveryStateStore, record: DeliveryRecord) {
  await store.mutate(THREAD, () => record);
}

describe('test deployment and business acceptance', () => {
  it('deploys an accepted CI-passed candidate once, verifies smoke, and records access evidence', async () => {
    const store = makeStore();
    await seed(store, acceptedRecord());
    const { deployment, provider, acceptance } = coordinator(store);
    await deployment.deploy(THREAD, { requestId: 'deploy-1' }, OWNER);
    const record = await store.get(THREAD);
    expect(record?.deployment).toMatchObject({
      status: 'deployed',
      url: 'https://test.example.test/preview',
      externalId: 'ext-1',
      candidateDigest: 'a'.repeat(64),
    });
    expect(record?.deployment?.smoke.status).toBe('passed');
    expect(provider.deploy).toHaveBeenCalledTimes(1);
    expect(provider.smoke).toHaveBeenCalledWith(
      expect.objectContaining({ candidateDigest: 'a'.repeat(64) }),
    );

    await deployment.deploy(THREAD, { requestId: 'deploy-1' }, OWNER);
    expect(provider.deploy).toHaveBeenCalledTimes(1);
    await expect(
      deployment.deploy(THREAD, { requestId: 'deploy-2' }, OWNER),
    ).rejects.toThrow('已有测试部署');

    await acceptance.decide(
      THREAD,
      { acceptanceId: 'AC-01', decision: 'passed', comment: 'looks good' },
      OWNER,
    );
    let updated = await store.get(THREAD);
    expect(updated?.businessAcceptance?.items[0]).toMatchObject({
      acceptanceId: 'AC-01',
      status: 'passed',
      decidedBy: OWNER,
      candidateDigest: 'a'.repeat(64),
    });
    await expect(acceptance.archive(THREAD, OWNER)).rejects.toThrow('未通过');
    await acceptance.decide(
      THREAD,
      { acceptanceId: 'AC-02', decision: 'passed' },
      OWNER,
    );
    await acceptance.archive(THREAD, OWNER);
    updated = await store.get(THREAD);
    expect(updated?.archivedAt).toBeTruthy();
    expect(updated?.archive).toMatchObject({
      candidateDigest: 'a'.repeat(64),
      acceptanceIds: ['AC-01', 'AC-02'],
    });
    await expect(acceptance.archive(THREAD, OWNER)).rejects.toThrow('已归档');
  });

  it('does not allow deployment before human review and independent CI', async () => {
    const store = makeStore();
    await seed(store, acceptedRecord({ ci: undefined }));
    const { deployment } = coordinator(store);
    await expect(deployment.deploy(THREAD, {}, OWNER)).rejects.toThrow(
      '独立 CI 尚未通过',
    );
    const store2 = makeStore();
    await seed(store2, acceptedRecord({ status: 'awaiting_review' }));
    const { deployment: deployment2 } = coordinator(store2);
    await expect(deployment2.deploy(THREAD, {}, OWNER)).rejects.toThrow(
      '人工代码审核通过',
    );
  });

  it('does not enter acceptance when smoke fails and requires explicit rollback confirmation', async () => {
    const store = makeStore();
    await seed(store, acceptedRecord());
    const provider = fakeProvider();
    provider.smoke.mockResolvedValueOnce({
      status: 'failed',
      checkedAt: new Date().toISOString(),
      checks: [{ name: 'version', status: 'failed' }],
    });
    const { deployment, acceptance } = coordinator(store, provider);
    await deployment.deploy(THREAD, { requestId: 'deploy-smoke' }, OWNER);
    const record = await store.get(THREAD);
    expect(record?.deployment?.status).toBe('failed');
    expect(record?.deployment?.smoke.status).toBe('failed');
    await expect(
      acceptance.decide(
        THREAD,
        { acceptanceId: 'AC-01', decision: 'passed' },
        OWNER,
      ),
    ).rejects.toThrow('验收');
    await expect(
      deployment.rollback(THREAD, { confirmRollback: false }, OWNER),
    ).rejects.toThrow('confirmRollback');
    await deployment.rollback(
      THREAD,
      { confirmRollback: true, reason: 'smoke failed' },
      OWNER,
    );
    const rolled = await store.get(THREAD);
    expect(rolled?.deployment?.status).toBe('rolled_back');
    expect(rolled?.deployment?.rollbackActorUserId).toBe(OWNER);
    expect(rolled?.deployment?.rollbackReason).toBe('smoke failed');
    expect(rolled?.businessAcceptance?.status).toBe('stale');
  });

  it('reconciles a timed-out deployment before accepting it and never redeploys', async () => {
    const store = makeStore();
    await seed(store, acceptedRecord());
    const provider = fakeProvider();
    provider.deploy.mockResolvedValueOnce({
      status: 'timed_out' as const,
      error: 'gateway timeout',
    });
    const { deployment } = coordinator(store, provider);
    await deployment.deploy(THREAD, { requestId: 'deploy-timeout' }, OWNER);
    expect(provider.deploy).toHaveBeenCalledTimes(1);
    expect(provider.reconcile).toHaveBeenCalledTimes(1);
    const record = await store.get(THREAD);
    expect(record?.deployment?.status).toBe('deployed');
    expect(record?.deployment?.smoke.status).toBe('passed');
    await deployment.deploy(THREAD, { requestId: 'deploy-timeout' }, OWNER);
    expect(provider.deploy).toHaveBeenCalledTimes(1);
  });

  it('rejects an acceptance item, marks affected items for retest, creates a repair batch and reopens rework', async () => {
    const store = makeStore();
    const accepted = acceptedRecord();
    accepted.deployment = {
      deploymentId: 'deploy-1',
      provider: 'fake-deploy',
      environment: 'test',
      candidateDigest: 'a'.repeat(64),
      specDigest: 's'.repeat(64),
      revision: 'r'.repeat(64),
      commit: 'b'.repeat(40),
      requestId: 'deploy-1',
      status: 'deployed',
      url: 'https://test.example.test/preview',
      logs: [],
      smoke: {
        status: 'passed',
        checkedAt: new Date().toISOString(),
        checks: [{ name: 'http', status: 'passed' }],
      },
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    };
    await seed(store, accepted);
    const { acceptance } = coordinator(store);
    await acceptance.decide(
      THREAD,
      {
        acceptanceId: 'AC-01',
        decision: 'rejected',
        comment: '按钮文案不对',
      },
      OWNER,
    );
    const record = await store.get(THREAD);
    expect(record?.status).toBe('rework_required');
    expect(record?.businessAcceptance?.status).toBe('rejected');
    expect(
      record?.businessAcceptance?.items.find(
        (item) => item.acceptanceId === 'AC-01',
      )?.status,
    ).toBe('needs_retest');
    expect(record?.repairBatches?.[0]).toMatchObject({
      kind: 'acceptance',
      status: 'queued',
    });
    expect(record?.repairBatches?.[0]?.acceptanceIds).toEqual(
      expect.arrayContaining(['AC-01']),
    );
    expect(record?.review).toBeNull();
    expect(record?.deployment?.status).toBe('stale');
    expect(record?.rework?.reason).toContain('AC-01');
  });

  it('builds acceptance evidence links from CI reports and smoke', () => {
    const items = buildAcceptanceItems(
      makeSpec(),
      makeCandidate(),
      [
        { name: 'lint', evidenceId: 'e:lint', acceptanceIds: ['AC-01'] },
        { name: 'e2e', evidenceId: 'e:e2e' },
      ],
      {
        deploymentId: 'd1',
        smoke: { status: 'passed' },
      } as DeliveryDeployment,
      'review-1',
    );
    expect(items[0].evidenceIds).toEqual(
      expect.arrayContaining(['e:lint', 'e:e2e', 'deployment:d1:smoke']),
    );
    expect(items[1].evidenceIds).toContain('e:e2e');
  });
});
