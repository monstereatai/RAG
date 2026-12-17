import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductionWorkflow } from '../service';
import type {
  DeliveryAllowedActions,
  DeliveryCandidate,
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
  retryProductionWorkflowDeliveryCi: vi.fn(),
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
  deliveryErrorMessage,
  useWorkflowDeliveryController,
  workflowUsesDigitalDelivery,
} from './workflow-detail-delivery-controller';
import { WorkflowDeliveryPanel } from './workflow-detail-delivery-sections';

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

const completedNonCoding = {
  threadId: 'legacy-1',
  status: 'completed',
  selectedRoles: ['product'],
} as ProductionWorkflow;

const flushPromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('workflow delivery controller', () => {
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

  it('only enables delivery for completed workflows with a coding role', () => {
    expect(workflowUsesDigitalDelivery(completedCoding)).toBe(true);
    expect(workflowUsesDigitalDelivery(completedNonCoding)).toBe(false);
    expect(
      workflowUsesDigitalDelivery({
        threadId: 'running-1',
        status: 'running',
        selectedRoles: ['frontend'],
      } as ProductionWorkflow),
    ).toBe(false);
    expect(
      workflowUsesDigitalDelivery({ threadId: 'legacy' } as ProductionWorkflow),
    ).toBe(false);
  });

  it('does not load or break legacy workflows in the delivery panel', async () => {
    const { container } = render(
      <WorkflowDeliveryPanel workflow={completedNonCoding} />,
    );
    await act(async () => {
      await flushPromises();
    });

    expect(container.firstChild).toBeNull();
    expect(mocks.getProductionWorkflowDelivery).not.toHaveBeenCalled();
  });

  it('loads delivery and stops polling once the backend leaves coding', async () => {
    mocks.getProductionWorkflowDelivery
      .mockResolvedValueOnce(
        deliveryView({
          status: 'coding',
          codeDeliveryStatus: 'coding',
          attempt: { current: 1, max: 3, running: true },
          allowedActions: { ...actionsOff, cancel: true },
        }),
      )
      .mockResolvedValueOnce(
        deliveryView({
          status: 'awaiting_review',
          codeDeliveryStatus: 'awaiting_review',
          candidate,
          candidates: [candidate],
          allowedActions: { ...actionsOff, review: true },
        }),
      );

    const { result, unmount } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    expect(result.current.enabled).toBe(true);
    expect(result.current.delivery?.status).toBe('coding');
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(1);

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

  it('does not poll a terminal delivery state', async () => {
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      deliveryView({
        status: 'accepted',
        codeDeliveryStatus: 'accepted',
        candidate,
        candidates: [candidate],
        allowedActions: { ...actionsOff },
      }),
    );
    renderHook(() => useWorkflowDeliveryController(completedCoding));
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mocks.getProductionWorkflowDelivery).toHaveBeenCalledTimes(1);
  });

  it('requires a review comment before calling the review endpoint', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn(() => 'review-request-id'),
    });
    const awaitingReview = deliveryView({
      status: 'awaiting_review',
      codeDeliveryStatus: 'awaiting_review',
      candidate,
      candidates: [candidate],
      allowedActions: { ...actionsOff, review: true },
    });
    const reworkView = deliveryView({
      status: 'rework_required',
      codeDeliveryStatus: 'rework_required',
      candidate,
      candidates: [candidate],
      allowedActions: { ...actionsOff, rework: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(awaitingReview);
    mocks.reviewProductionWorkflowDelivery.mockResolvedValueOnce(reworkView);

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    let accepted = true;
    await act(async () => {
      accepted = await result.current.reviewCandidate('rejected', '   ');
    });
    expect(accepted).toBe(false);
    expect(result.current.actionError).toContain('请填写人工审核意见');
    expect(mocks.reviewProductionWorkflowDelivery).not.toHaveBeenCalled();

    await act(async () => {
      accepted = await result.current.reviewCandidate(
        'rejected',
        '需要补充边界检查',
      );
    });
    expect(accepted).toBe(true);
    expect(mocks.reviewProductionWorkflowDelivery).toHaveBeenCalledWith(
      'thread-1',
      {
        candidateDigest: candidate.digest,
        decision: 'rejected',
        comment: '需要补充边界检查',
        reviewId: 'review-request-id',
      },
    );
    expect(result.current.delivery?.status).toBe('rework_required');
  });

  it('surfaces an apply failure without losing the current delivery view', async () => {
    mocks.proposeProductionWorkflowDeliverySpec.mockRejectedValueOnce(
      new Error('Sandbox 未配置'),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    const before = result.current.delivery;
    let accepted = true;
    await act(async () => {
      accepted = await result.current.proposeSpec({
        baseCommit: spec.baseCommit,
        acceptanceIds: spec.acceptanceIds,
        writePaths: spec.writePaths,
        requiredChecks: spec.requiredChecks,
        source: spec.source as NonNullable<DeliverySpec['source']>,
      });
    });

    expect(accepted).toBe(false);
    expect(result.current.actionError).toBe('Sandbox 未配置');
    expect(result.current.actionBusy).toBe(false);
    expect(result.current.delivery).toBe(before);
  });

  it('reuses a start requestId after failure and clears it after success', async () => {
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn(() => 'start-request-id'),
    });
    const approved = deliveryView({
      status: 'spec_approved',
      codeDeliveryStatus: 'spec_approved',
      spec,
      specApproval: {
        status: 'approved',
        actorUserId: 'admin-42',
        decidedAt: '2026-12-17T03:00:00.000Z',
      },
      allowedActions: { ...actionsOff, startCoding: true, cancel: true },
    });
    const coding = deliveryView({
      status: 'coding',
      codeDeliveryStatus: 'coding',
      spec,
      attempt: { current: 1, max: 3, running: true },
      allowedActions: { ...actionsOff, cancel: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(approved);
    mocks.startProductionWorkflowDeliveryCoding
      .mockRejectedValueOnce(new Error('暂时不可用'))
      .mockResolvedValueOnce(coding);

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await result.current.startCoding();
    });
    await act(async () => {
      await result.current.startCoding();
    });
    expect(
      mocks.startProductionWorkflowDeliveryCoding.mock.calls.map(
        (call) => call[1].requestId,
      ),
    ).toEqual(['start-request-id', 'start-request-id']);
    expect(result.current.delivery?.status).toBe('coding');
  });

  it('extracts a readable message from upstream error shapes', () => {
    expect(
      deliveryErrorMessage(
        {
          response: {
            data: { message: ['writePaths 非法', '必测项不能为空'] },
          },
        },
        'fallback',
      ),
    ).toBe('writePaths 非法；必测项不能为空');
    expect(deliveryErrorMessage(new Error('raw error'), 'fallback')).toBe(
      'raw error',
    );
    expect(deliveryErrorMessage({}, 'fallback')).toBe('fallback');
  });

  it('loads the read-only observability view once the delivery record exists', async () => {
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await flushPromises();
    });

    expect(mocks.getDeliveryObservability).toHaveBeenCalledWith('thread-1');
    expect(result.current.observability?.statistics.eventCount).toBe(1);
    expect(result.current.observability?.replay.readOnly).toBe(true);
    expect(result.current.observabilityLoading).toBe(false);
    expect(result.current.observabilityError).toBe('');
  });

  it('does not request observability before a delivery record exists', async () => {
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      deliveryView({ createdAt: null, updatedAt: null }),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await flushPromises();
    });

    expect(mocks.getDeliveryObservability).not.toHaveBeenCalled();
    expect(result.current.observability).toBeNull();
    expect(result.current.observabilityLoading).toBe(false);
  });

  it('shows an observability load failure without success data and recovers on retry', async () => {
    mocks.getDeliveryObservability.mockRejectedValueOnce(
      new Error('回放快照完整性校验失败'),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await flushPromises();
    });

    expect(result.current.observabilityError).toBe('回放快照完整性校验失败');
    expect(result.current.observability).toBeNull();
    expect(result.current.observabilityLoading).toBe(false);

    let ok = false;
    await act(async () => {
      ok = await result.current.refreshObservability();
    });
    expect(ok).toBe(true);
    expect(result.current.observabilityError).toBe('');
    expect(result.current.observability?.statistics.eventCount).toBe(1);
    expect(result.current.observabilityLoading).toBe(false);
  });

  it('clears stale observability success data when a refresh fails', async () => {
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await flushPromises();
    });
    expect(result.current.observability).not.toBeNull();

    mocks.getDeliveryObservability.mockRejectedValueOnce(
      new Error('回放服务超时'),
    );
    await act(async () => {
      expect(await result.current.refreshObservability()).toBe(false);
    });
    expect(result.current.observability).toBeNull();
    expect(result.current.observabilityError).toBe('回放服务超时');
    expect(result.current.observabilityLoading).toBe(false);
  });

  it('reloads observability when the delivery header refresh succeeds', async () => {
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await flushPromises();
    });
    const before = mocks.getDeliveryObservability.mock.calls.length;

    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(deliveryView());
    await act(async () => {
      await result.current.refreshDelivery();
    });
    expect(mocks.getDeliveryObservability.mock.calls.length).toBe(before + 1);
  });

  it('pauses coding and resumes a paused run only through allowedActions', async () => {
    const coding = deliveryView({
      status: 'coding',
      codeDeliveryStatus: 'coding',
      allowedActions: { ...actionsOff, pause: true, cancel: true },
    });
    const paused = deliveryView({
      status: 'paused',
      codeDeliveryStatus: 'paused',
      allowedActions: { ...actionsOff, resume: true, cancel: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(coding);
    mocks.pauseProductionWorkflowDeliveryCoding.mockResolvedValueOnce(paused);
    mocks.resumeProductionWorkflowDeliveryCoding.mockResolvedValueOnce(coding);

    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });

    await act(async () => {
      expect(await result.current.pauseCoding()).toBe(true);
    });
    expect(mocks.pauseProductionWorkflowDeliveryCoding).toHaveBeenCalledWith(
      'thread-1',
    );
    expect(result.current.delivery?.status).toBe('paused');
    expect(result.current.busyAction).toBeNull();

    await act(async () => {
      expect(await result.current.resumeCoding()).toBe(true);
    });
    expect(mocks.resumeProductionWorkflowDeliveryCoding).toHaveBeenCalledWith(
      'thread-1',
    );
    expect(result.current.delivery?.status).toBe('coding');
  });

  it('retries a failed CI batch only when allowedActions.retryCi is true', async () => {
    const failed = deliveryView({
      status: 'rework_required',
      codeDeliveryStatus: 'rework_required',
      allowedActions: { ...actionsOff, rework: true, retryCi: true },
    });
    const passing = deliveryView({ status: 'ci_pending' });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(failed);
    mocks.retryProductionWorkflowDeliveryCi.mockResolvedValueOnce(passing);
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await result.current.retryCi()).toBe(true);
    });
    expect(mocks.retryProductionWorkflowDeliveryCi).toHaveBeenCalledWith(
      'thread-1',
    );
    expect(result.current.delivery?.status).toBe('ci_pending');

    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      deliveryView({ status: 'rework_required' }),
    );
    const { result: blocked } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await blocked.current.retryCi()).toBe(false);
    });
    expect(blocked.current.actionError).toContain('不允许局部重试');
    expect(mocks.retryProductionWorkflowDeliveryCi).toHaveBeenCalledTimes(1);
  });

  it('blocks pause/resume outside their status gates', async () => {
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(
      deliveryView({ status: 'awaiting_review' }),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await result.current.pauseCoding()).toBe(false);
    });
    expect(result.current.actionError).toContain('不允许暂停');
    await act(async () => {
      expect(await result.current.resumeCoding()).toBe(false);
    });
    expect(result.current.actionError).toContain('不允许继续');
    expect(mocks.pauseProductionWorkflowDeliveryCoding).not.toHaveBeenCalled();
    expect(mocks.resumeProductionWorkflowDeliveryCoding).not.toHaveBeenCalled();
  });

  it('keeps the coding view and surfaces an error when pause fails', async () => {
    const coding = deliveryView({
      status: 'coding',
      codeDeliveryStatus: 'coding',
      allowedActions: { ...actionsOff, pause: true, cancel: true },
    });
    mocks.getProductionWorkflowDelivery.mockResolvedValueOnce(coding);
    mocks.pauseProductionWorkflowDeliveryCoding.mockRejectedValueOnce(
      new Error('暂停失败，任务状态已变化'),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      expect(await result.current.pauseCoding()).toBe(false);
    });
    expect(result.current.actionError).toBe('暂停失败，任务状态已变化');
    expect(result.current.delivery).toBe(coding);
    expect(result.current.actionBusy).toBe(false);
    expect(result.current.busyAction).toBeNull();
  });

  it('does not start a second observability request while one is in flight', async () => {
    let resolveObs: ((view: DeliveryObservabilityView) => void) | undefined;
    mocks.getDeliveryObservability.mockImplementationOnce(
      () =>
        new Promise<DeliveryObservabilityView>((resolve) => {
          resolveObs = resolve;
        }),
    );
    const { result } = renderHook(() =>
      useWorkflowDeliveryController(completedCoding),
    );
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await flushPromises();
    });
    expect(mocks.getDeliveryObservability).toHaveBeenCalledTimes(1);
    expect(result.current.observabilityLoading).toBe(true);

    let refreshed = true;
    await act(async () => {
      refreshed = await result.current.refreshObservability();
    });
    expect(refreshed).toBe(false);
    expect(mocks.getDeliveryObservability).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveObs?.(observabilityView);
      await flushPromises();
    });
    expect(result.current.observability?.statistics.eventCount).toBe(1);
    expect(result.current.observabilityLoading).toBe(false);
  });
});
