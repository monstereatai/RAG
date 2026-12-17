/* eslint-disable @typescript-eslint/require-await */
import { DeliveryPullRequestCoordinator } from './pull-request-coordinator';
import { DeliveryStateStore } from './delivery-store';
import type { DeliveryRecord } from './delivery.types';

const THREAD = 'thread-1';
const OWNER = 'owner-1';
function candidate() {
  return {
    candidateId: 'candidate-1',
    digest: 'a'.repeat(64),
    specDigest: 's'.repeat(64),
    revision: 'r'.repeat(64),
    commit: 'b'.repeat(40),
    branch: 'codex/delivery-thread-1-a1',
    baseCommit: 'c'.repeat(40),
    environment: 'workspace:repository:github:42',
    checkBatchId: 'checks:local',
    attempt: 1,
    changedPaths: ['src/a.ts'],
    createdAt: new Date().toISOString(),
    status: 'accepted' as const,
  };
}

function record(): DeliveryRecord {
  const cand = candidate();
  return {
    version: 1,
    threadId: THREAD,
    ownerUserId: OWNER,
    tenantId: 'tenant-1',
    revisionNumber: 1,
    handoffDigest: 'h'.repeat(64),
    status: 'accepted',
    spec: {
      digest: 's'.repeat(64),
      changeId: THREAD,
      acceptanceIds: ['AC-01'],
      requiredChecks: ['lint'],
      writePaths: ['src'],
      responsibilities: ['frontend'],
      executorRole: 'frontend',
      baseCommit: 'c'.repeat(40),
      source: { kind: 'repository', provider: 'github', repositoryId: '42' },
      sources: [],
    } as never,
    specApproval: { status: 'approved' },
    attempt: { current: 1, max: 2 },
    coding: {
      attemptId: 'attempt-1',
      taskId: 'task-1',
      runId: 'run-1',
      role: 'frontend',
      status: 'completed',
      startedAt: new Date().toISOString(),
    },
    candidate: cand,
    candidates: [cand],
    checks: [],
    ci: {
      provider: 'fake-ci',
      batchId: 'ci:' + 'd'.repeat(32),
      candidateDigest: cand.digest,
      commit: cand.commit,
      environment: cand.environment,
      requiredChecks: ['lint'],
      status: 'passed',
      reports: [
        {
          name: 'lint',
          status: 'passed',
          evidenceId: 'e:lint',
          recordedAt: new Date().toISOString(),
        },
      ],
      seenEventIds: [],
      attempts: 1,
      startedAt: new Date().toISOString(),
    },
    checkDecision: 'awaiting_review',
    checkBatchId: cand.checkBatchId,
    environment: cand.environment,
    review: {
      reviewId: 'review-1',
      candidateDigest: cand.digest,
      decision: 'approved',
      actorUserId: OWNER,
      comment: 'ok',
      reviewedAt: new Date().toISOString(),
    },
    rework: null,
    error: '',
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function provider(overrides: Record<string, unknown> = {}) {
  return {
    resolveRepository: jest.fn(async () => ({
      id: '42',
      provider: 'github' as const,
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    })),
    createPullRequest: jest.fn(async () => ({
      provider: 'github' as const,
      number: 7,
      url: 'https://github.com/team/web/pull/7',
      state: 'open' as const,
      merged: false,
      mergeable: true,
      conflict: false,
      headBranch: 'codex/delivery-thread-1-a1',
      baseBranch: 'main',
      headSha: 'b'.repeat(40),
      updatedAt: new Date().toISOString(),
    })),
    refreshPullRequest: jest.fn(),
    ...overrides,
  };
}

async function setup(
  overrides?: Record<string, unknown>,
  recordOverrides: Partial<DeliveryRecord> = {},
) {
  const store = new DeliveryStateStore({ isEnabled: () => false } as never);
  const rec = { ...record(), ...recordOverrides };
  await store.mutate(THREAD, () => rec);
  const git = provider(overrides);
  const flow = new DeliveryPullRequestCoordinator(store, git as never);
  return { store, git, flow };
}

describe('DeliveryPullRequestCoordinator', () => {
  it('requires explicit confirmation and creates one idempotent PR after review and CI', async () => {
    const { store, git, flow } = await setup();
    await expect(
      flow.create(THREAD, { confirmCreatePullRequest: false }, OWNER),
    ).rejects.toThrow('confirmCreatePullRequest');
    expect(git.createPullRequest).not.toHaveBeenCalled();
    await flow.create(
      THREAD,
      { confirmCreatePullRequest: true, title: 'V1 delivery' },
      OWNER,
    );
    const pr = await store.get(THREAD);
    expect(pr?.pullRequest).toMatchObject({
      number: 7,
      url: 'https://github.com/team/web/pull/7',
      state: 'open',
      conflict: false,
      commit: 'b'.repeat(40),
      createdBy: OWNER,
    });
    await expect(flow.assertMergeReady(THREAD, OWNER)).resolves.toMatchObject({
      ready: true,
      blockers: [],
    });
    expect(git.createPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        headBranch: 'codex/delivery-thread-1-a1',
        baseBranch: 'main',
      }),
    );
  });

  it('blocks merge when PR conflicts, state is stale or candidate is not approved', async () => {
    const conflict = await setup({
      createPullRequest: jest.fn(async () => ({
        provider: 'github' as const,
        number: 7,
        url: 'https://github.com/team/web/pull/7',
        state: 'open' as const,
        merged: false,
        mergeable: false,
        conflict: true,
        headBranch: 'codex/delivery-thread-1-a1',
        baseBranch: 'main',
        headSha: 'b'.repeat(40),
      })),
    });
    await conflict.flow.create(
      THREAD,
      { confirmCreatePullRequest: true },
      OWNER,
    );
    const check = await conflict.flow.assertMergeReady(THREAD, OWNER);
    expect(check.ready).toBe(false);
    expect(check.blockers).toEqual(
      expect.arrayContaining(['PR/MR 存在合并冲突']),
    );

    const stale = await setup(undefined, { ci: undefined });
    await expect(
      stale.flow.create(THREAD, { confirmCreatePullRequest: true }, OWNER),
    ).rejects.toThrow('独立 CI');
    const noPr = await setup();
    await expect(
      noPr.flow.assertMergeReady(THREAD, OWNER),
    ).resolves.toMatchObject({
      ready: false,
      blockers: ['尚未创建 PR/MR'],
    });
  });

  it('refreshes PR mergeability and rejects artifact-source candidates', async () => {
    const { store, git, flow } = await setup({
      refreshPullRequest: jest.fn(async () => ({
        provider: 'github' as const,
        number: 7,
        url: 'https://github.com/team/web/pull/7',
        state: 'open' as const,
        merged: false,
        mergeable: false,
        conflict: true,
        headBranch: 'codex/delivery-thread-1-a1',
        baseBranch: 'main',
        headSha: 'b'.repeat(40),
      })),
    });
    await flow.create(THREAD, { confirmCreatePullRequest: true }, OWNER);
    await flow.refresh(THREAD, OWNER);
    const updated = await store.get(THREAD);
    expect(updated?.pullRequest).toMatchObject({
      conflict: true,
      mergeable: false,
    });
    expect(git.refreshPullRequest).toHaveBeenCalledWith(
      expect.anything(),
      7,
      expect.objectContaining({ headBranch: 'codex/delivery-thread-1-a1' }),
    );

    const artifact = await setup(undefined, {
      spec: {
        ...record().spec,
        source: { kind: 'artifact', artifactId: 'artifact-1' },
      },
    });
    await expect(
      artifact.flow.create(THREAD, { confirmCreatePullRequest: true }, OWNER),
    ).rejects.toThrow('artifact 来源');
  });
});
