import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductionWorkflow } from '../service';
import type {
  DeliveryAllowedActions,
  DeliveryCandidate,
  DeliveryCiState,
  DeliveryDeployment,
  DeliveryObservabilityView,
  DeliverySpec,
  DeliveryView,
} from './workflow-detail-delivery-service';

const mocks = vi.hoisted(() => ({
  getProductionWorkflowDelivery: vi.fn(),
  proposeProductionWorkflowDeliverySpec: vi.fn(),
  approveProductionWorkflowDeliverySpec: vi.fn(),
  startProductionWorkflowDeliveryCoding: vi.fn(),
  cancelProductionWorkflowDeliveryCoding: vi.fn(),
  pauseProductionWorkflowDeliveryCoding: vi.fn(),
  resumeProductionWorkflowDeliveryCoding: vi.fn(),
  reviewProductionWorkflowDelivery: vi.fn(),
  reworkProductionWorkflowDelivery: vi.fn(),
  deployProductionWorkflowDelivery: vi.fn(),
  reconcileProductionWorkflowDeliveryDeployment: vi.fn(),
  rollbackProductionWorkflowDeliveryDeployment: vi.fn(),
  decideProductionWorkflowDeliveryAcceptance: vi.fn(),
  archiveProductionWorkflowDelivery: vi.fn(),
  createProductionWorkflowDeliveryPullRequest: vi.fn(),
  refreshProductionWorkflowDeliveryPullRequest: vi.fn(),
  getProductionWorkflowDeliveryMergeCheck: vi.fn(),
  getDeliveryObservability: vi.fn(),
}));

vi.mock('./workflow-detail-delivery-service', () => ({
  ...mocks,
}));

import {
  deliveryNeedsPolling,
  useWorkflowDeliveryController,
} from './workflow-detail-delivery-controller';

const actionsOff: DeliveryAllowedActions = {
  proposeSpec: false,
  approveSpec: false,
  startCoding: false,
  review: false,
  rework: false,
  cancel: false,
  deploy: false,
  rollbackDeployment: false,
  decideAcceptance: false,
  archive: false,
  createPullRequest: false,
  refreshPullRequest: false,
  pause: false,
  resume: false,
};

const spec: DeliverySpec = {
  changeId: 'thread-1',
  revision: 1,
  baseCommit: 'b'.repeat(40),
  acceptanceIds: ['AC-01'],
  writePaths: ['src'],
  requiredChecks: ['lint', 'test', 'build'],
  handoffDigest: 'a'.repeat(64),
  digest: 'c'.repeat(64),
  responsibilities: ['frontend'],
  source: { kind: 'repository', provider: 'github', repositoryId: 'repo-1' },
  sources: [{ role: 'product', revision: 1 }],
};

const candidate: DeliveryCandidate = {
  candidateId: 'candidate-1',
  digest: 'd'.repeat(64),
  specDigest: spec.digest,
  revision: 'candidate-rev-1',
  commit: 'deadbeef',
  branch: 'feature/thread-1',
  baseCommit: spec.baseCommit,
  changedPaths: ['src/App.tsx'],
  environment: 'local-sandbox',
  checkBatchId: 'local-batch-1',
  attempt: 1,
  createdAt: '2026-12-17T03:00:00.000Z',
  status: 'pending_review',
};

const ciPassed: DeliveryCiState = {
  provider: 'jenkins',
  batchId: 'ci-batch-1',
  candidateDigest: candidate.digest,
  commit: candidate.commit,
  environment: 'ci',
  requiredChecks: ['lint', 'test', 'build'],
  status: 'passed',
  externalRunId: 'build-42',
  externalUrl: 'https://ci.example.com/job/42',
  reports: [
    {
      name: 'lint',
      status: 'passed',
      evidenceId: 'ci-evidence-lint',
      recordedAt: '2026-12-17T03:05:00.000Z',
    },
    {
      name: 'test',
      status: 'passed',
      evidenceId: 'ci-evidence-test',
      recordedAt: '2026-12-17T03:05:00.000Z',
    },
    {
      name: 'build',
      status: 'passed',
      evidenceId: 'ci-evidence-build',
      recordedAt: '2026-12-17T03:05:00.000Z',
    },
  ],
  completedAt: '2026-12-17T03:06:00.000Z',
};

const deploymentDeployed: DeliveryDeployment = {
  deploymentId: 'deploy-1',
  provider: 'test-env',
  environment: 'test',
  candidateDigest: candidate.digest,
  commit: candidate.commit,
  status: 'deployed',
  url: 'https://test.example.com/preview/1',
  logUrl: 'https://test.example.com/logs/1',
  logs: ['deploy started', 'deploy finished'],
  smoke: {
    status: 'passed',
    checkedAt: '2026-12-17T03:20:00.000Z',
    checks: [{ name: 'health', status: 'passed' }],
  },
  startedAt: '2026-12-17T03:15:00.000Z',
  completedAt: '2026-12-17T03:20:00.000Z',
};

function deliveryView(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    threadId: 'thread-1',
    revisionNumber: 1,
    handoffDigest: 'a'.repeat(64),
    status: 'awaiting_spec',
    codeDeliveryStatus: 'awaiting_spec',
    applicable: true,
    stale: false,
    spec: null,
    specApproval: null,
    availableAcceptanceIds: ['AC-01'],
    attempt: { current: 0, max: 3, running: false },
    candidate: null,
    candidates: [],
    checks: [],
    ci: null,
    deployment: null,
    deployments: [],
    businessAcceptance: null,
    repairBatches: [],
    pullRequest: null,
    mergeCheck: {
      ready: false,
      blockers: ['当前候选未通过人工代码审核'],
      candidateDigest: null,
    },
    archive: null,
    archivedAt: null,
    checkDecision: null,
    review: null,
    rework: null,
    error: '',
    events: [],
    stages: [],
    allowedActions: { ...actionsOff, proposeSpec: true, cancel: true },
    createdAt: '2026-12-17T03:00:00.000Z',
    updatedAt: '2026-12-17T03:00:00.000Z',
    ...overrides,
  };
}

function acceptedView(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return deliveryView({
    status: 'accepted',
    codeDeliveryStatus: 'accepted',
    spec,
    specApproval: {
      status: 'approved',
      actorUserId: 'admin-42',
      decidedAt: '2026-12-17T03:01:00.000Z',
    },
    candidate,
    candidates: [candidate],
    ci: ciPassed,
    review: {
      reviewId: 'review-1',
      candidateDigest: candidate.digest,
      decision: 'approved',
      actorUserId: 'reviewer-1',
      comment: '代码审核通过',
      reviewedAt: '2026-12-17T03:10:00.000Z',
    },
    deployment: deploymentDeployed,
    deployments: [deploymentDeployed],
    businessAcceptance: {
      status: 'pending',
      items: [
        {
          acceptanceId: 'AC-01',
          status: 'pending',
          evidenceIds: ['ci-evidence-test', 'deployment:deploy-1:smoke'],
        },
        {
          acceptanceId: 'AC-02',
          status: 'pending',
          evidenceIds: ['ci-evidence-build'],
        },
      ],
    },
    mergeCheck: {
      ready: false,
      blockers: ['尚未创建 PR/MR'],
      candidateDigest: candidate.digest,
      commit: candidate.commit,
    },
    allowedActions: { ...actionsOff },
    ...overrides,
  });
}

const observabilityView: DeliveryObservabilityView = {
  snapshot: {
    version: 1,
    digest: 'f'.repeat(64),
    run: { runId: 'run-1', threadId: 'thread-1' },
    events: [],
  },
  timeline: {
    runId: 'run-1',
    traceDigest: '1'.repeat(64),
    total: 1,
    entries: [
      {
        eventId: 'event-1',
        sequence: 1,
        occurredAt: '2026-12-17T03:00:00.000Z',
        kind: 'run.started',
        summary: '运行开始',
      },
    ],
  },
  statistics: {
    runId: 'run-1',
    eventCount: 1,
    invocationCount: 0,
    totalTokens: 0,
    costUsd: 0,
    failureCount: 0,
    conflicts: 0,
  },
  replay: {
    runId: 'run-1',
    mode: 'read_only',
    readOnly: true,
    writeOperations: 0,
    alerts: [],
  },
  planDigest: null,
  workerOrderDigest: null,
  evidenceSummary: { candidateDigest: null },
};

const completedCoding = {
  threadId: 'thread-1',
  status: 'completed',
  selectedRoles: ['frontend'],
} as ProductionWorkflow;

const _completedNonCoding = {
  threadId: 'legacy-1',
  status: 'completed',
  selectedRoles: ['product'],
} as ProductionWorkflow;

const flushPromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('workflow delivery release controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mocks.getProductionWorkflowDelivery.mockResolvedValue(deliveryView());
    mocks.getDeliveryObservability.mockResolvedValue(observabilityView);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('polls ci_pending until the independent CI result arrives', async () => {
    mocks.getProductionWorkflowDelivery
      .mockResolvedValueOnce(
        deliveryView({
          status: 'ci_pending',
          codeDeliveryStatus: 'ci_pending',
          candidate,
          candidates: [candidate],
          ci: {
            ...ciPassed,
            status: 'running',
            reports: [],
            completedAt: undefined,
          },
          allowedActions: { ...actionsOff, cancel: true },
        }),
      )
      .mockResolvedValueOnce(
        deliveryView({
          status: 'awaiting_review',
          codeDeliveryStatus: 'awaiting_review',
          candidate,
          candidates: [candidate],
          ci: ciPassed,
          allowedActions: { ...actionsOff, review: true },
        }),
      );

    const { result, unmount } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    expect(result.current.delivery?.status).toBe('ci_pending');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.delivery?.status).toBe('awaiting_review');
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('polls while the test deployment is still deploying', async () => {
    const deployingView = acceptedView({
      deployment: {
        ...deploymentDeployed,
        status: 'deploying',
        completedAt: undefined,
      },
      allowedActions: { ...actionsOff, rollbackDeployment: true },
    });
    const deployedView = acceptedView({
      allowedActions: { ...actionsOff, decideAcceptance: true, archive: true },
    });
    mocks.getProductionWorkflowDelivery
      .mockResolvedValueOnce(deployingView)
      .mockResolvedValueOnce(deployedView);

    const { result, unmount } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    expect(result.current.delivery?.deployment?.status).toBe('deploying');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.delivery?.deployment?.status).toBe('deployed');
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('recognises only coding, CI and deployment progress as polling states', () => {
    expect(deliveryNeedsPolling(null)).toBe(false);
    expect(deliveryNeedsPolling(deliveryView())).toBe(false);
    expect(deliveryNeedsPolling(deliveryView({ status: 'coding' }))).toBe(true);
    expect(deliveryNeedsPolling(deliveryView({ status: 'paused' }))).toBe(
      false,
    );
    expect(deliveryNeedsPolling(deliveryView({ status: 'ci_pending' }))).toBe(
      true,
    );
    expect(
      deliveryNeedsPolling(
        deliveryView({
          deployment: { ...deploymentDeployed, status: 'deploying' },
        }),
      ),
    ).toBe(true);
    expect(
      deliveryNeedsPolling(
        deliveryView({
          deployment: { ...deploymentDeployed, status: 'timed_out' },
        }),
      ),
    ).toBe(false);
  });

  it('reuses the deploy requestId after failure and clears it after success', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn(() => 'deploy-request-id'),
    });
    const deployable = acceptedView({
      deployment: null,
      deployments: [],
      businessAcceptance: null,
      allowedActions: {
        ...actionsOff,
        deploy: true,
        rollbackDeployment: false,
      },
    });
    const deploying = acceptedView({
      deployment: { ...deploymentDeployed, status: 'deploying' },
      allowedActions: { ...actionsOff, rollbackDeployment: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(deployable);
    mocks.deployProductionWorkflowDelivery
      .mockRejectedValueOnce(new Error('测试部署服务不可用'))
      .mockResolvedValueOnce(deploying);

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    await act(async () => {
      expect(await result.current.deploy('staging')).toBe(false);
    });
    expect(result.current.actionError).toBe('测试部署服务不可用');
    expect(result.current.actionBusy).toBe(false);

    await act(async () => {
      expect(await result.current.deploy('staging')).toBe(true);
    });
    expect(mocks.deployProductionWorkflowDelivery).toHaveBeenCalledTimes(2);
    expect(mocks.deployProductionWorkflowDelivery.mock.calls).toEqual([
      ['thread-1', { environment: 'staging', requestId: 'deploy-request-id' }],
      ['thread-1', { environment: 'staging', requestId: 'deploy-request-id' }],
    ]);
    expect(result.current.delivery?.deployment?.status).toBe('deploying');
    expect(result.current.busyAction).toBeNull();
  });

  it('ignores repeated action clicks while a deploy request is in flight', async () => {
    let resolveDeploy: ((view: DeliveryView) => void) | undefined;
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      acceptedView({
        deployment: null,
        deployments: [],
        businessAcceptance: null,
        allowedActions: { ...actionsOff, deploy: true },
      }),
    );
    mocks.deployProductionWorkflowDelivery.mockImplementationOnce(
      () =>
        new Promise<DeliveryView>((resolve) => {
          resolveDeploy = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    let first: Promise<boolean> | undefined;
    let second: Promise<boolean> | undefined;
    act(() => {
      first = result.current.deploy('test');
      second = result.current.deploy('test');
    });
    expect(mocks.deployProductionWorkflowDelivery).toHaveBeenCalledTimes(1);
    expect(result.current.actionBusy).toBe(true);
    expect(result.current.busyAction).toBe('deploy');

    await act(async () => {
      resolveDeploy?.(
        acceptedView({
          deployment: { ...deploymentDeployed, status: 'deploying' },
          allowedActions: { ...actionsOff, rollbackDeployment: true },
        }),
      );
      expect(await first).toBe(true);
      expect(await second).toBe(false);
    });
    expect(result.current.actionBusy).toBe(false);
    expect(result.current.busyAction).toBeNull();
  });

  it('refuses deploy, rollback, acceptance, archive and PR actions when not allowed', async () => {
    const blocked = acceptedView({
      allowedActions: { ...actionsOff },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(blocked);

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    await act(async () => {
      expect(await result.current.deploy('test')).toBe(false);
    });
    expect(result.current.actionError).toContain('不允许部署');
    await act(async () => {
      expect(await result.current.rollbackDeployment('回滚')).toBe(false);
    });
    expect(result.current.actionError).toContain('没有可回滚');
    await act(async () => {
      expect(await result.current.decideAcceptance('AC-01', 'passed')).toBe(
        false,
      );
    });
    expect(result.current.actionError).toContain('不允许业务验收');
    await act(async () => {
      expect(await result.current.archiveDelivery()).toBe(false);
    });
    expect(result.current.actionError).toContain('归档条件');
    await act(async () => {
      expect(await result.current.createPullRequest({ title: '标题' })).toBe(
        false,
      );
    });
    expect(result.current.actionError).toContain('创建 PR/MR 的条件');
    await act(async () => {
      expect(await result.current.refreshPullRequest()).toBe(false);
    });
    expect(result.current.actionError).toContain('刷新 PR/MR 的条件');

    expect(mocks.deployProductionWorkflowDelivery).not.toHaveBeenCalled();
    expect(
      mocks.rollbackProductionWorkflowDeliveryDeployment,
    ).not.toHaveBeenCalled();
    expect(
      mocks.decideProductionWorkflowDeliveryAcceptance,
    ).not.toHaveBeenCalled();
    expect(mocks.archiveProductionWorkflowDelivery).not.toHaveBeenCalled();
    expect(
      mocks.createProductionWorkflowDeliveryPullRequest,
    ).not.toHaveBeenCalled();
    expect(
      mocks.refreshProductionWorkflowDeliveryPullRequest,
    ).not.toHaveBeenCalled();
  });

  it('posts rollback confirmation and reason, then restores the rolled back view', async () => {
    const rollbackView = acceptedView({
      deployment: {
        ...deploymentDeployed,
        status: 'rolled_back',
        rolledBackAt: '2026-12-17T03:30:00.000Z',
        rollbackActorUserId: 'admin-42',
        rollbackReason: '冒烟发现阻断问题',
      },
      allowedActions: { ...actionsOff, deploy: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      acceptedView({
        allowedActions: { ...actionsOff, rollbackDeployment: true },
      }),
    );
    mocks.rollbackProductionWorkflowDeliveryDeployment.mockResolvedValueOnce(
      rollbackView,
    );

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(
        await result.current.rollbackDeployment('  冒烟发现阻断问题  '),
      ).toBe(true);
    });
    expect(
      mocks.rollbackProductionWorkflowDeliveryDeployment,
    ).toHaveBeenCalledWith('thread-1', {
      confirmRollback: true,
      reason: '冒烟发现阻断问题',
    });
    expect(result.current.delivery?.deployment?.status).toBe('rolled_back');
    expect(result.current.busyAction).toBeNull();
  });

  it('decides business acceptance item by item and records the busy target', async () => {
    const accepted = acceptedView({
      allowedActions: { ...actionsOff, decideAcceptance: true },
    });
    const decided = acceptedView({
      businessAcceptance: {
        status: 'in_progress',
        items: [
          {
            acceptanceId: 'AC-01',
            status: 'passed',
            decidedBy: 'admin-42',
            decidedAt: '2026-12-17T03:40:00.000Z',
            comment: '符合预期',
            evidenceIds: ['ci-evidence-test', 'deployment:deploy-1:smoke'],
          },
          { acceptanceId: 'AC-02', status: 'pending', evidenceIds: [] },
        ],
      },
      allowedActions: { ...actionsOff, decideAcceptance: true },
    });
    let resolveDecision: ((view: DeliveryView) => void) | undefined;
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(accepted);
    mocks.decideProductionWorkflowDeliveryAcceptance.mockImplementationOnce(
      () =>
        new Promise<DeliveryView>((resolve) => {
          resolveDecision = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    let pending: Promise<boolean> | undefined;
    act(() => {
      pending = result.current.decideAcceptance(
        'AC-01',
        'passed',
        ' 符合预期 ',
      );
    });
    expect(result.current.busyAction).toBe('decideAcceptance');
    expect(result.current.busyTarget).toBe('AC-01');
    await act(async () => {
      resolveDecision?.(decided);
      expect(await pending).toBe(true);
    });
    expect(
      mocks.decideProductionWorkflowDeliveryAcceptance,
    ).toHaveBeenCalledWith('thread-1', {
      acceptanceId: 'AC-01',
      decision: 'passed',
      comment: '符合预期',
    });
    expect(result.current.busyTarget).toBe('');
    expect(result.current.delivery?.businessAcceptance?.items[0]?.status).toBe(
      'passed',
    );
  });

  it('omits an empty acceptance comment and surfaces acceptance failures', async () => {
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      acceptedView({
        allowedActions: { ...actionsOff, decideAcceptance: true },
      }),
    );
    mocks.decideProductionWorkflowDeliveryAcceptance.mockRejectedValueOnce(
      new Error(
        '当前候选未完成人工审核、独立 CI 或测试部署冒烟，不能业务验收。',
      ),
    );

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(
        await result.current.decideAcceptance('AC-02', 'rejected', '   '),
      ).toBe(false);
    });
    expect(
      mocks.decideProductionWorkflowDeliveryAcceptance,
    ).toHaveBeenCalledWith('thread-1', {
      acceptanceId: 'AC-02',
      decision: 'rejected',
    });
    expect(result.current.actionError).toContain('不能业务验收');
    expect(result.current.actionBusy).toBe(false);
    expect(result.current.busyAction).toBeNull();
  });

  it('archives only after the archive action is allowed', async () => {
    const archived = acceptedView({
      archivedAt: '2026-12-17T04:00:00.000Z',
      archive: {
        archiveId: 'archive-1',
        archivedAt: '2026-12-17T04:00:00.000Z',
        candidateDigest: candidate.digest,
        commit: candidate.commit,
        revision: candidate.revision,
        reviewId: 'review-1',
        ciBatchId: 'ci-batch-1',
        deploymentId: 'deploy-1',
        acceptanceIds: ['AC-01'],
        digest: 'e'.repeat(64),
      },
      allowedActions: { ...actionsOff },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      acceptedView({ allowedActions: { ...actionsOff, archive: true } }),
    );
    mocks.archiveProductionWorkflowDelivery.mockResolvedValueOnce(archived);

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await result.current.archiveDelivery()).toBe(true);
    });
    expect(mocks.archiveProductionWorkflowDelivery).toHaveBeenCalledWith(
      'thread-1',
    );
    expect(result.current.delivery?.archivedAt).toBe(
      '2026-12-17T04:00:00.000Z',
    );
  });

  it('creates a PR/MR with explicit confirmation and refreshes it', async () => {
    const pullRequest = {
      provider: 'github' as const,
      repositoryId: 'repo-1',
      repositoryFullName: 'org/repo',
      number: 12,
      url: 'https://github.com/org/repo/pull/12',
      state: 'open' as const,
      merged: false,
      mergeable: true,
      conflict: false,
      headBranch: 'feature/thread-1',
      baseBranch: 'main',
      commit: candidate.commit,
      headSha: candidate.commit,
      createdBy: 'admin-42',
      createdAt: '2026-12-17T03:45:00.000Z',
      refreshedAt: '2026-12-17T03:45:00.000Z',
    };
    const created = acceptedView({
      pullRequest,
      mergeCheck: {
        ready: true,
        blockers: [],
        candidateDigest: candidate.digest,
        commit: candidate.commit,
        pullRequestUrl: pullRequest.url,
      },
      allowedActions: { ...actionsOff, refreshPullRequest: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      acceptedView({
        pullRequest: null,
        allowedActions: { ...actionsOff, createPullRequest: true },
      }),
    );
    mocks.createProductionWorkflowDeliveryPullRequest.mockResolvedValueOnce(
      created,
    );
    mocks.refreshProductionWorkflowDeliveryPullRequest.mockResolvedValueOnce(
      created,
    );

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(
        await result.current.createPullRequest({
          title: '  候选实现  ',
          body: '  审核通过后创建  ',
        }),
      ).toBe(true);
    });
    expect(
      mocks.createProductionWorkflowDeliveryPullRequest,
    ).toHaveBeenCalledWith('thread-1', {
      confirmCreatePullRequest: true,
      title: '候选实现',
      body: '审核通过后创建',
    });
    expect(result.current.delivery?.pullRequest?.number).toBe(12);

    await act(async () => {
      expect(await result.current.refreshPullRequest()).toBe(true);
    });
    expect(
      mocks.refreshProductionWorkflowDeliveryPullRequest,
    ).toHaveBeenCalledWith('thread-1');
  });

  it('refreshes the read-only merge check and keeps the previous value on failure', async () => {
    const mergeCheck = {
      ready: false,
      blockers: ['PR/MR 存在合并冲突'],
      candidateDigest: candidate.digest,
      commit: candidate.commit,
    };
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      acceptedView({ mergeCheck }),
    );
    mocks.getProductionWorkflowDeliveryMergeCheck.mockResolvedValueOnce({
      ...mergeCheck,
      ready: true,
      blockers: [],
    });

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await result.current.refreshMergeCheck()).toBe(true);
    });
    expect(mocks.getProductionWorkflowDeliveryMergeCheck).toHaveBeenCalledWith(
      'thread-1',
    );
    expect(result.current.delivery?.mergeCheck?.ready).toBe(true);
    expect(result.current.mergeCheckError).toBe('');

    mocks.getProductionWorkflowDeliveryMergeCheck.mockRejectedValueOnce(
      new Error('合并校验服务不可用'),
    );
    await act(async () => {
      expect(await result.current.refreshMergeCheck()).toBe(false);
    });
    expect(result.current.mergeCheckError).toBe('合并校验服务不可用');
    expect(result.current.delivery?.mergeCheck?.ready).toBe(true);
    expect(result.current.mergeCheckBusy).toBe(false);
  });

  it('restores the latest backend state after a manual refresh', async () => {
    mocks.getProductionWorkflowDelivery
      .mockResolvedValueOnce(
        acceptedView({
          allowedActions: { ...actionsOff, deploy: true },
        }),
      )
      .mockResolvedValueOnce(
        acceptedView({
          businessAcceptance: {
            status: 'passed',
            items: [
              {
                acceptanceId: 'AC-01',
                status: 'passed',
                decidedBy: 'business-owner',
                decidedAt: '2026-12-17T05:00:00.000Z',
                comment: '验收通过',
                evidenceIds: ['ci-evidence-test', 'deployment:deploy-1:smoke'],
              },
            ],
          },
          allowedActions: { ...actionsOff, archive: true },
        }),
      );

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    expect(result.current.delivery?.businessAcceptance?.status).toBe('pending');

    await act(async () => {
      await result.current.refreshDelivery();
    });
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(false);
    expect(result.current.delivery?.businessAcceptance?.status).toBe('passed');
    expect(
      result.current.delivery?.businessAcceptance?.items[0]?.decidedBy,
    ).toBe('business-owner');
    expect(result.current.delivery?.allowedActions.archive).toBe(true);
  });

  it('surfaces new action failures without dropping the current delivery view', async () => {
    const current = acceptedView({
      allowedActions: { ...actionsOff, deploy: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(current);
    mocks.deployProductionWorkflowDelivery.mockRejectedValueOnce(
      new Error('测试环境部署适配器未配置（DELIVERY_DEPLOY_URL）。'),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await result.current.deploy('test')).toBe(false);
    });
    expect(result.current.actionError).toBe(
      '测试环境部署适配器未配置（DELIVERY_DEPLOY_URL）。',
    );
    expect(result.current.delivery).toBe(current);
    expect(result.current.actionBusy).toBe(false);
  });
});
