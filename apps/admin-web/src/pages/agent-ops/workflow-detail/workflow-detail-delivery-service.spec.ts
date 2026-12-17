import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authRequest } from '@/services/rag-admin/api';
import {
  approveProductionWorkflowDeliverySpec,
  archiveProductionWorkflowDelivery,
  cancelProductionWorkflowDeliveryCoding,
  createProductionWorkflowDeliveryPullRequest,
  type DeliveryView,
  decideProductionWorkflowDeliveryAcceptance,
  deployProductionWorkflowDelivery,
  getDeliveryObservability,
  getProductionWorkflowDelivery,
  getProductionWorkflowDeliveryMergeCheck,
  pauseProductionWorkflowDeliveryCoding,
  proposeProductionWorkflowDeliverySpec,
  reconcileProductionWorkflowDeliveryDeployment,
  refreshProductionWorkflowDeliveryPullRequest,
  resumeProductionWorkflowDeliveryCoding,
  reviewProductionWorkflowDelivery,
  reworkProductionWorkflowDelivery,
  rollbackProductionWorkflowDeliveryDeployment,
  startProductionWorkflowDeliveryCoding,
} from './workflow-detail-delivery-service';

vi.mock('@/services/rag-admin/api', () => ({
  authRequest: vi.fn(),
}));

const view = {
  threadId: 'thread-1',
  status: 'awaiting_spec',
  codeDeliveryStatus: 'awaiting_spec',
  applicable: true,
  stale: false,
  allowedActions: {},
} as unknown as DeliveryView;

const wrapped = {
  available: true,
  status: 200,
  data: { code: 200, message: 'success', data: view },
};

describe('workflow detail delivery service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads delivery from the Admin API and unwraps nested service envelopes', async () => {
    vi.mocked(authRequest).mockResolvedValue(wrapped);

    await expect(getProductionWorkflowDelivery('thread/1')).resolves.toEqual(
      view,
    );
    expect(authRequest).toHaveBeenCalledWith(
      '/api/admin/agent-ops/workflows/thread%2F1/delivery',
    );
  });

  it('posts every delivery action to its contract path with JSON data', async () => {
    vi.mocked(authRequest).mockResolvedValue({ ...wrapped, status: 201 });
    const specInput = {
      baseCommit: 'b'.repeat(40),
      acceptanceIds: ['AC-01'],
      writePaths: ['src'],
      requiredChecks: ['lint', 'test', 'build'],
      source: {
        kind: 'repository' as const,
        provider: 'github' as const,
        repositoryId: 'repo-1',
      },
    };

    await proposeProductionWorkflowDeliverySpec('thread-1', specInput);
    await approveProductionWorkflowDeliverySpec('thread-1', {
      digest: 'c'.repeat(64),
      decision: 'approved',
    });
    await startProductionWorkflowDeliveryCoding('thread-1', {
      specDigest: 'c'.repeat(64),
      requestId: 'start-request-id',
    });
    await cancelProductionWorkflowDeliveryCoding('thread-1', {
      reason: '停止本次尝试',
    });
    await reviewProductionWorkflowDelivery('thread-1', {
      candidateDigest: 'd'.repeat(64),
      decision: 'rejected',
      comment: '需要补充边界检查',
      reviewId: 'review-request-id',
    });
    await reworkProductionWorkflowDelivery('thread-1', {
      feedback: '补充边界测试',
    });

    expect(vi.mocked(authRequest).mock.calls).toEqual([
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/spec',
        { method: 'POST', data: specInput },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/spec/approve',
        {
          method: 'POST',
          data: { digest: 'c'.repeat(64), decision: 'approved' },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/coding/start',
        {
          method: 'POST',
          data: {
            specDigest: 'c'.repeat(64),
            requestId: 'start-request-id',
          },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/coding/cancel',
        { method: 'POST', data: { reason: '停止本次尝试' } },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/review',
        {
          method: 'POST',
          data: {
            candidateDigest: 'd'.repeat(64),
            decision: 'rejected',
            comment: '需要补充边界检查',
            reviewId: 'review-request-id',
          },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/rework',
        { method: 'POST', data: { feedback: '补充边界测试' } },
      ],
    ]);
  });

  it('rejects malformed delivery responses instead of treating them as empty state', async () => {
    vi.mocked(authRequest).mockResolvedValue({
      available: true,
      status: 200,
      data: { code: 200, data: { foo: 'bar' } },
    });

    await expect(getProductionWorkflowDelivery('thread-1')).rejects.toThrow(
      '有效',
    );
  });

  it('propagates an upstream failure to the controller', async () => {
    vi.mocked(authRequest).mockRejectedValue(
      new Error('Spec 摘要已过期，请刷新后重新确认。'),
    );

    await expect(getProductionWorkflowDelivery('thread-1')).rejects.toThrow(
      'Spec 摘要已过期',
    );
  });

  it('posts deployment, acceptance, archive and pull-request actions to their contract paths', async () => {
    vi.mocked(authRequest).mockResolvedValue({ ...wrapped, status: 201 });

    await pauseProductionWorkflowDeliveryCoding('thread-1');
    await resumeProductionWorkflowDeliveryCoding('thread-1');
    await deployProductionWorkflowDelivery('thread-1', {
      environment: 'staging',
      requestId: 'deploy-request-id',
    });
    await reconcileProductionWorkflowDeliveryDeployment('thread-1');
    await rollbackProductionWorkflowDeliveryDeployment('thread-1', {
      confirmRollback: true,
      reason: '冒烟发现阻断问题',
    });
    await decideProductionWorkflowDeliveryAcceptance('thread-1', {
      acceptanceId: 'AC-01',
      decision: 'passed',
      comment: '符合验收标准',
    });
    await archiveProductionWorkflowDelivery('thread-1');
    await createProductionWorkflowDeliveryPullRequest('thread-1', {
      confirmCreatePullRequest: true,
      title: '候选实现',
      body: '人工代码审核通过',
    });
    await refreshProductionWorkflowDeliveryPullRequest('thread-1');

    expect(vi.mocked(authRequest).mock.calls).toEqual([
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/coding/pause',
        { method: 'POST', data: {} },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/coding/resume',
        { method: 'POST', data: {} },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/deployment',
        {
          method: 'POST',
          data: { environment: 'staging', requestId: 'deploy-request-id' },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/deployment/reconcile',
        { method: 'POST', data: {} },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/deployment/rollback',
        {
          method: 'POST',
          data: {
            confirmRollback: true,
            reason: '冒烟发现阻断问题',
          },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/acceptance',
        {
          method: 'POST',
          data: {
            acceptanceId: 'AC-01',
            decision: 'passed',
            comment: '符合验收标准',
          },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/archive',
        { method: 'POST', data: {} },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/pull-request',
        {
          method: 'POST',
          data: {
            confirmCreatePullRequest: true,
            title: '候选实现',
            body: '人工代码审核通过',
          },
        },
      ],
      [
        '/api/admin/agent-ops/workflows/thread-1/delivery/pull-request/refresh',
        { method: 'POST', data: {} },
      ],
    ]);
  });

  it('reads the read-only merge check and unwraps the Admin/RAG envelopes', async () => {
    const mergeCheck = {
      ready: false,
      blockers: ['独立 CI 未通过', '尚未创建 PR/MR'],
      candidateDigest: 'd'.repeat(64),
      commit: 'deadbeef',
      pullRequestUrl: 'https://github.com/org/repo/pull/12',
    };
    vi.mocked(authRequest).mockResolvedValue({
      code: 200,
      message: 'success',
      data: {
        available: true,
        status: 200,
        data: { code: 200, message: 'success', data: mergeCheck },
      },
    });

    await expect(
      getProductionWorkflowDeliveryMergeCheck('thread-1'),
    ).resolves.toEqual(mergeCheck);
    expect(authRequest).toHaveBeenCalledWith(
      '/api/admin/agent-ops/workflows/thread-1/delivery/merge-check',
    );
  });

  it('rejects malformed merge check responses instead of claiming merge readiness', async () => {
    vi.mocked(authRequest).mockResolvedValue({
      code: 200,
      message: 'success',
      data: { ready: 'yes', blockers: 'none' },
    });

    await expect(
      getProductionWorkflowDeliveryMergeCheck('thread-1'),
    ).rejects.toThrow('有效');
  });

  it('reads the read-only observability view and unwraps the Admin/RAG envelopes', async () => {
    const observability = {
      snapshot: {
        version: 1,
        digest: 'f'.repeat(64),
        run: { runId: 'run-1' },
        events: [],
      },
      timeline: {
        runId: 'run-1',
        traceDigest: '1'.repeat(64),
        total: 0,
        entries: [],
      },
      statistics: {
        runId: 'run-1',
        eventCount: 2,
        invocationCount: 1,
        totalTokens: 120,
        costUsd: 0.0015,
        failureCount: 0,
        conflicts: 0,
      },
      replay: { readOnly: true, writeOperations: 0, alerts: [] },
      planDigest: 'p'.repeat(64),
      workerOrderDigest: 'w'.repeat(64),
      evidenceSummary: { candidateDigest: null },
    };
    vi.mocked(authRequest).mockResolvedValue({
      code: 200,
      message: 'success',
      data: {
        available: true,
        status: 200,
        data: { code: 200, message: 'success', data: observability },
      },
    });

    await expect(getDeliveryObservability('thread-1')).resolves.toEqual(
      observability,
    );
    expect(authRequest).toHaveBeenCalledWith(
      '/api/admin/agent-ops/workflows/thread-1/delivery/observability',
    );
  });

  it('rejects malformed observability responses instead of treating them as read-only success', async () => {
    vi.mocked(authRequest).mockResolvedValue({
      data: {
        snapshot: {},
        timeline: {},
        statistics: {},
        replay: { readOnly: 'yes', writeOperations: '0' },
      },
    });

    await expect(getDeliveryObservability('thread-1')).rejects.toThrow('有效');
  });
});
