import { buildDeliveryObservability } from './delivery-observability';
import { verifyTrace } from './observability';
import type { DeliveryRecord } from './delivery.types';

function record(): DeliveryRecord {
  return {
    version: 1,
    threadId: 'thread-1',
    ownerUserId: 'owner-1',
    tenantId: 'tenant-1',
    revisionNumber: 1,
    handoffDigest: 'h'.repeat(64),
    status: 'accepted',
    spec: {
      changeId: 'thread-1',
      revision: 1,
      baseCommit: 'base-1',
      acceptanceIds: ['AC-01'],
      writePaths: ['src'],
      requiredChecks: ['lint'],
      handoffDigest: 'h'.repeat(64),
      digest: 'a'.repeat(64),
      responsibilities: ['backend'],
      executorRole: 'backend',
      sources: [],
    },
    specApproval: { status: 'approved' },
    attempt: { current: 1, max: 2 },
    coding: {
      attemptId: 'attempt-1',
      taskId: 'task-1',
      runId: 'run-1',
      role: 'backend',
      status: 'completed',
      startedAt: new Date().toISOString(),
    },
    candidate: {
      candidateId: 'candidate-1',
      digest: 'b'.repeat(64),
      specDigest: 'a'.repeat(64),
      revision: 'r'.repeat(64),
      commit: 'c'.repeat(40),
      taskId: 'task-1',
      runId: 'run-1',
      environment: 'workspace:artifact:artifact-1',
      checkBatchId: 'checks:local',
      changedPaths: ['src/a.ts'],
      attempt: 1,
      createdAt: new Date().toISOString(),
      status: 'accepted',
    },
    candidates: [],
    checks: [],
    ci: {
      provider: 'fake',
      batchId: 'ci:' + 'd'.repeat(32),
      candidateDigest: 'b'.repeat(64),
      environment: 'workspace:artifact:artifact-1',
      requiredChecks: ['lint'],
      status: 'passed',
      reports: [
        {
          name: 'lint',
          status: 'passed',
          evidenceId: 'ci:lint',
          recordedAt: new Date().toISOString(),
        },
      ],
      seenEventIds: [],
      attempts: 1,
      startedAt: new Date().toISOString(),
    },
    deployment: {
      deploymentId: 'deploy-1',
      provider: 'fake',
      environment: 'test',
      candidateDigest: 'b'.repeat(64),
      specDigest: 'a'.repeat(64),
      revision: 'r'.repeat(64),
      status: 'deployed',
      url: 'https://test.example.test/preview',
      logs: [],
      smoke: { status: 'passed', checks: [] },
      startedAt: new Date().toISOString(),
    },
    review: {
      reviewId: 'review-1',
      candidateDigest: 'b'.repeat(64),
      decision: 'approved',
      actorUserId: 'owner-1',
      comment: 'ok',
      reviewedAt: new Date().toISOString(),
    },
    businessAcceptance: {
      status: 'passed',
      items: [
        {
          acceptanceId: 'AC-01',
          status: 'passed',
          decidedBy: 'owner-1',
          decidedAt: new Date().toISOString(),
          candidateDigest: 'b'.repeat(64),
          evidenceIds: ['ci:lint'],
        },
      ],
    },
    rework: null,
    runtimeUsage: {
      inputTokens: 1200,
      outputTokens: 300,
      totalTokens: 1500,
      llmCalls: 2,
      durationMs: 5000,
      costUsd: null,
      tokensCaptured: true,
      model: 'deepseek-chat',
      agent: 'production-workspace-agent',
      tools: ['workspace_agent_command'],
      capturedAt: '2026-12-17T05:01:30.000Z',
    },
    error: '',
    events: [
      {
        sequence: 1,
        type: 'spec.proposed',
        createdAt: '2026-12-17T05:00:00.000Z',
        payload: {
          specDigest: 'a'.repeat(64),
          secretToken: 'super-secret-token',
        },
      },
      {
        sequence: 2,
        type: 'candidate.registered',
        createdAt: '2026-12-17T05:01:00.000Z',
        payload: {
          candidateId: 'candidate-1',
          candidateDigest: 'b'.repeat(64),
        },
      },
      {
        sequence: 3,
        type: 'review.approved',
        createdAt: '2026-12-17T05:02:00.000Z',
        payload: { candidateDigest: 'b'.repeat(64), reviewId: 'review-1' },
      },
    ],
    createdAt: '2026-12-17T05:00:00.000Z',
    updatedAt: '2026-12-17T05:02:00.000Z',
  } as DeliveryRecord;
}

describe('delivery observability projection', () => {
  it('builds an integrity-checked, sanitized, read-only replay trace with evidence links', () => {
    const input = record();
    const access = {
      actorUserId: 'owner-1',
      tenantId: 'tenant-1',
      permissions: ['observability:read', 'observability:replay'] as const,
    };
    const view = buildDeliveryObservability(input, access);
    expect(verifyTrace(view.snapshot).ok).toBe(true);
    expect(view.statistics.eventCount).toBe(view.snapshot.events.length);
    expect(view.statistics.invocationCount).toBe(1);
    expect(view.statistics.totalTokens).toBe(1500);
    expect(view.statistics.inputTokens).toBe(1200);
    expect(view.statistics.outputTokens).toBe(300);
    expect(view.replay.readOnly).toBe(true);
    expect(view.replay.writeOperations).toBe(0);
    expect(view.replay.links.candidateDigests).toContain('b'.repeat(64));
    expect(view.replay.evidence.length).toBeGreaterThan(0);
    expect(view.replay.links.eventIds.length).toBeGreaterThan(0);
    expect(JSON.stringify(view.snapshot)).not.toContain('super-secret-token');
    expect(view.snapshot.events.length).toBe(input.events.length + 2);
    expect(view.evidenceSummary).toMatchObject({
      candidateDigest: 'b'.repeat(64),
      commit: 'c'.repeat(40),
      deploymentId: 'deploy-1',
    });
    // 回放不得重新执行或修改源记录。
    expect(input.events.length).toBe(3);
    expect(input.status).toBe('accepted');
  });
});
