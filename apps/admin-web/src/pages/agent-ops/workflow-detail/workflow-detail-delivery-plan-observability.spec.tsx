import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import {
  OBSERVABILITY_TIMELINE_LIMIT,
  observabilityUsage,
  WorkflowDeliveryObservabilitySection,
} from './workflow-detail-delivery-observability-sections';
import { WorkflowDeliveryPlanSection } from './workflow-detail-delivery-plan-sections';
import type {
  DeliveryAllowedActions,
  DeliveryFailureTriage,
  DeliveryObservabilityView,
  DeliveryPlan,
  DeliverySchedule,
  DeliveryView,
  DeliveryWorkerOrder,
} from './workflow-detail-delivery-service';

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

const plan: DeliveryPlan = {
  schemaVersion: 1,
  changeId: 'thread-1',
  revision: 1,
  version: 2,
  requirement: '补充交付面板',
  requirementDigest: 'a'.repeat(64),
  risk: 'high',
  baseCommit: 'b'.repeat(40),
  acceptanceIds: ['AC-01', 'AC-02'],
  allowedWritePaths: ['apps/admin-web'],
  rationale: {
    strategy: 'split',
    summary: '跨前后端且存在共享契约，拆为前端、后端与测试任务。',
    justifications: [
      { reason: 'fullstack', evidence: '同时修改前端面板与后端接口' },
      { reason: 'shared_contract', evidence: 'contract v2 被两侧依赖' },
    ],
  },
  tasks: [
    {
      taskId: 'task-backend',
      key: 'backend-contract',
      role: 'backend',
      kind: 'implementation',
      readOnly: false,
      dependsOn: [],
      writePaths: ['apps/admin-api'],
      acceptanceIds: ['AC-01'],
      toolPermissions: ['read_repository', 'write_repository'],
      rationale: '先冻结契约',
    },
    {
      taskId: 'task-frontend',
      key: 'frontend-panel',
      role: 'frontend',
      kind: 'implementation',
      readOnly: false,
      dependsOn: ['task-backend'],
      writePaths: ['apps/admin-web'],
      acceptanceIds: ['AC-01', 'AC-02'],
      toolPermissions: ['write_repository', 'run_local_checks'],
      rationale: '依赖后端契约',
    },
    {
      taskId: 'task-analysis',
      key: 'readonly-analysis',
      role: 'product',
      kind: 'analysis',
      readOnly: true,
      dependsOn: [],
      writePaths: [],
      acceptanceIds: ['AC-02'],
      toolPermissions: ['read_repository'],
      rationale: '只读梳理验收',
    },
  ],
  planDigest: 'c'.repeat(64),
};

const planSchedule: DeliverySchedule = {
  digest: 'd'.repeat(64),
  planDigests: [plan.planDigest],
  maxParallel: 2,
  waves: [
    {
      index: 1,
      taskIds: ['task-backend', 'task-analysis'],
      parallel: true,
    },
    { index: 2, taskIds: ['task-frontend'], parallel: false },
  ],
  pendingTaskIds: ['task-backend', 'task-analysis', 'task-frontend'],
  skipped: [],
  blocked: [],
};

const workerOrder: DeliveryWorkerOrder = {
  orderId: 'worker-order:abc123',
  digest: 'e'.repeat(64),
  taskId: 'task-backend',
  runId: 'run-1',
  role: 'backend',
  model: 'deepseek-flash',
  objective: '实现交付接口',
  specDigest: 's'.repeat(64),
  specRevision: 1,
  baseCommit: 'b'.repeat(40),
  writePaths: ['apps/admin-api'],
  acceptanceIds: ['AC-01'],
  allowedTools: ['read_repository', 'write_repository'],
  requiredTools: ['read_repository'],
  budget: {
    maxCalls: 20,
    maxTokens: 50000,
    maxDurationMs: 600000,
    maxCostUsd: 1.5,
  },
  inputVersions: [
    {
      kind: 'spec',
      id: 'thread-1',
      version: '1',
      digest: 's'.repeat(64),
    },
  ],
  skillVersions: [
    {
      skillId: 'backend-dev',
      version: '1.2.0',
      digest: 'k'.repeat(64),
      tools: ['write_repository'],
    },
  ],
};

const failureTriages: DeliveryFailureTriage[] = [
  {
    attribution: {
      attributionId: 'attribution-1',
      category: 'backend',
      confidence: 'high',
      evidenceConflict: false,
      conflicts: [],
      failedChecks: ['test'],
      failedEvidenceIds: ['ci-test-1'],
      affectedPaths: ['apps/admin-api/src/a.ts'],
      affectedAcceptanceIds: ['AC-01'],
      affectedTasks: ['task-backend'],
      evidenceRefs: [
        {
          evidenceId: 'ci-test-1',
          kind: 'report',
          source: 'ci',
          checkName: 'test',
          excerpt: '1 test failed: delivery view fields',
          excerptDigest: 'u'.repeat(64),
          acceptanceIds: ['AC-01'],
          logUrl: 'https://ci.example.com/logs/test',
        },
      ],
      digest: 't'.repeat(64),
    },
    order: {
      orderId: 'repair-order-1',
      summary: '后端单测失败，重跑 task-backend 的 test',
      strategy: 'local_fix',
      evidenceRefs: [
        {
          evidenceId: 'ci-test-1',
          kind: 'report',
          source: 'ci',
          checkName: 'test',
          excerpt: '1 test failed: delivery view fields',
          excerptDigest: 'u'.repeat(64),
          acceptanceIds: ['AC-01'],
          logUrl: 'https://ci.example.com/logs/test',
        },
      ],
      reproductionSteps: ['运行 pnpm test -- delivery', '观察 AC-01 用例失败'],
      affectedPaths: ['apps/admin-api/src/a.ts'],
      affectedAcceptanceIds: ['AC-01'],
      affectedTasks: ['task-backend'],
      requiresFullCi: false,
      rerun: {
        directTaskIds: ['task-backend'],
        taskIds: ['task-backend', 'task-frontend'],
        checks: ['test', 'build'],
        acceptanceIds: ['AC-01'],
        paths: ['apps/admin-api/src/a.ts'],
        unmapped: false,
      },
      digest: 'v'.repeat(64),
    },
    digest: 'w'.repeat(64),
  },
];

function baseView(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    threadId: 'thread-1',
    revisionNumber: 1,
    handoffDigest: 'handoff-digest',
    status: 'coding',
    codeDeliveryStatus: 'coding',
    applicable: true,
    stale: false,
    spec: null,
    specApproval: null,
    availableAcceptanceIds: ['AC-01', 'AC-02'],
    attempt: { current: 1, max: 3, running: true },
    candidate: null,
    candidates: [],
    checks: [],
    checkDecision: null,
    review: null,
    rework: null,
    error: '',
    events: [],
    stages: [],
    allowedActions: { ...actionsOff },
    createdAt: '2026-12-17T03:00:00.000Z',
    updatedAt: '2026-12-17T03:05:00.000Z',
    ...overrides,
  };
}

function observabilityView(
  overrides: Partial<DeliveryObservabilityView> = {},
): DeliveryObservabilityView {
  return {
    snapshot: {
      version: 1,
      digest: 'f'.repeat(64),
      run: { runId: 'run-1', threadId: 'thread-1' },
      events: [],
    },
    timeline: {
      runId: 'run-1',
      traceDigest: '1'.repeat(64),
      total: 2,
      entries: [
        {
          eventId: 'event-1',
          sequence: 1,
          occurredAt: '2026-12-17T03:00:00.000Z',
          kind: 'plan.decided',
          summary: '规划[split] 2 Worker：前端与后端并行',
          taskId: 'task-backend',
        },
        {
          eventId: 'event-2',
          sequence: 2,
          occurredAt: '2026-12-17T03:02:00.000Z',
          kind: 'run.failed',
          summary: '运行失败 test：2 tests failed',
          failureKind: 'test',
          evidenceCount: 2,
        },
      ],
    },
    statistics: {
      runId: 'run-1',
      eventCount: 4,
      invocationCount: 2,
      inputTokens: 1000,
      outputTokens: 234,
      totalTokens: 1234,
      costUsd: 0.0123,
      failureCount: 1,
      failureKinds: { test: 1 },
      conflicts: 1,
      retryCount: 1,
      evidenceCount: 3,
      terminal: 'failed',
    },
    replay: {
      runId: 'run-1',
      mode: 'read_only',
      readOnly: true,
      writeOperations: 0,
      traceDigest: '1'.repeat(64),
      replayDigest: '2'.repeat(64),
      alerts: [
        {
          code: 'failure_rate_exceeded',
          severity: 'critical',
          value: 0.5,
          threshold: 0.4,
          message: '失败率超过阈值',
        },
      ],
    },
    planDigest: plan.planDigest,
    workerOrderDigest: workerOrder.digest,
    evidenceSummary: {
      candidateDigest: 'd'.repeat(64),
      commit: 'deadbeef',
      ciBatchId: 'ci-batch-1',
      deploymentId: 'deploy-1',
      reviewId: 'review-1',
    },
    ...overrides,
  };
}

function controllerFor(
  overrides: Partial<WorkflowDeliveryController> = {},
): WorkflowDeliveryController {
  return {
    delivery: baseView(),
    enabled: true,
    loading: false,
    loadError: '',
    actionBusy: false,
    busyAction: null,
    busyTarget: '',
    actionError: '',
    pollError: '',
    mergeCheckBusy: false,
    mergeCheckError: '',
    observability: null,
    observabilityLoading: false,
    observabilityError: '',
    refreshDelivery: vi.fn().mockResolvedValue(undefined),
    proposeSpec: vi.fn().mockResolvedValue(true),
    approveSpec: vi.fn().mockResolvedValue(true),
    startCoding: vi.fn().mockResolvedValue(true),
    cancelDelivery: vi.fn().mockResolvedValue(true),
    pauseCoding: vi.fn().mockResolvedValue(true),
    resumeCoding: vi.fn().mockResolvedValue(true),
    retryCi: vi.fn().mockResolvedValue(true),
    reviewCandidate: vi.fn().mockResolvedValue(true),
    reworkCandidate: vi.fn().mockResolvedValue(true),
    deploy: vi.fn().mockResolvedValue(true),
    reconcileDeployment: vi.fn().mockResolvedValue(true),
    rollbackDeployment: vi.fn().mockResolvedValue(true),
    decideAcceptance: vi.fn().mockResolvedValue(true),
    archiveDelivery: vi.fn().mockResolvedValue(true),
    createPullRequest: vi.fn().mockResolvedValue(true),
    refreshPullRequest: vi.fn().mockResolvedValue(true),
    refreshMergeCheck: vi.fn().mockResolvedValue(true),
    refreshObservability: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

describe('WorkflowDeliveryPlanSection', () => {
  it('shows strategy, split rationale, plan digest, task DAG, waves, worker order and failure triage evidence', () => {
    render(
      <WorkflowDeliveryPlanSection
        delivery={baseView({
          plan,
          planSchedule,
          workerOrder,
          failureTriages,
        })}
      />,
    );

    expect(screen.getByText('动态计划与 Worker')).toBeInTheDocument();
    expect(screen.getByTestId('plan-strategy')).toHaveTextContent(
      '多 Worker 拆分',
    );
    expect(screen.getByTestId('plan-version')).toHaveTextContent('版本 v2');
    expect(
      screen.getByText('跨前后端且存在共享契约，拆为前端、后端与测试任务。'),
    ).toBeInTheDocument();
    expect(screen.getByText(/同时修改前端面板与后端接口/)).toBeInTheDocument();
    expect(screen.getByText(/contract v2 被两侧依赖/)).toBeInTheDocument();
    expect(screen.getByText('c'.repeat(64))).toBeInTheDocument();
    expect(screen.getByText('apps/admin-web')).toBeInTheDocument();

    const frontendTask = screen.getByTestId('plan-task-task-frontend');
    expect(frontendTask).toHaveTextContent('前端');
    expect(frontendTask).toHaveTextContent('实现');
    expect(frontendTask).toHaveTextContent('依赖：backend-contract');
    expect(frontendTask).toHaveTextContent('apps/admin-web');
    expect(frontendTask).toHaveTextContent('AC-01、AC-02');
    expect(frontendTask).toHaveTextContent('write_repository');
    expect(frontendTask).toHaveTextContent('依赖后端契约');

    const readonlyTask = screen.getByTestId('plan-task-task-analysis');
    expect(readonlyTask).toHaveTextContent('只读');
    expect(readonlyTask).toHaveTextContent('只读任务，不写入工作区');

    expect(screen.getByTestId('plan-wave-1')).toHaveTextContent('可并行');
    expect(screen.getByTestId('plan-wave-1')).toHaveTextContent(
      'backend-contract',
    );
    expect(screen.getByTestId('plan-wave-2')).toHaveTextContent('串行');
    expect(screen.getByTestId('plan-wave-2')).toHaveTextContent(
      'frontend-panel',
    );
    expect(screen.getByText('maxParallel 2')).toBeInTheDocument();

    const workerSection = screen.getByTestId('delivery-worker-order');
    expect(workerSection).toHaveTextContent('worker-order:abc123');
    expect(workerSection).toHaveTextContent('deepseek-flash');
    expect(workerSection).toHaveTextContent('run-1');
    expect(workerSection).toHaveTextContent(
      '调用 20 次 · Token 50000 · 时长 600000 ms · 费用上限 1.5',
    );
    expect(workerSection).toHaveTextContent('spec:thread-1@1');
    expect(workerSection).toHaveTextContent('backend-dev@1.2.0');

    const triage = screen.getByTestId('delivery-failure-triage');
    expect(triage).toHaveTextContent('后端问题');
    expect(triage).toHaveTextContent('置信度 高');
    expect(triage).toHaveTextContent('定向局部修复');
    expect(triage).toHaveTextContent('后端单测失败，重跑 task-backend 的 test');
    expect(triage).toHaveTextContent('本地定向修复');
    expect(triage).toHaveTextContent('ci-test-1');
    expect(triage).toHaveTextContent('1 test failed: delivery view fields');
    expect(triage).toHaveTextContent('运行 pnpm test -- delivery');
    expect(triage).toHaveTextContent(
      '重跑范围：任务 backend-contract、frontend-panel · 检查 test、build · 未映射 否',
    );
    expect(screen.getByRole('link', { name: '查看证据日志' })).toHaveAttribute(
      'href',
      'https://ci.example.com/logs/test',
    );
  });

  it('shows explicit not-generated states for old records without plan fields', () => {
    render(<WorkflowDeliveryPlanSection delivery={baseView()} />);

    expect(
      screen.getByText('尚未生成动态计划（旧记录未提供 plan）。'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('尚未生成执行波次（旧记录未提供 planSchedule）。'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('尚未生成 Worker 任务单（旧记录未提供 workerOrder）。'),
    ).toBeInTheDocument();
    expect(screen.getByText('暂无失败归因记录。')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-strategy')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('delivery-failure-triage'),
    ).not.toBeInTheDocument();
  });

  it('shows planning failures instead of claiming a plan exists', () => {
    render(
      <WorkflowDeliveryPlanSection
        delivery={baseView({
          planningError: 'Planner 校验失败：缺少验收映射',
        })}
      />,
    );

    expect(screen.getByText('动态计划生成失败')).toBeInTheDocument();
    expect(
      screen.getByText('Planner 校验失败：缺少验收映射'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('动态计划未生成，暂无任务 DAG。'),
    ).toBeInTheDocument();
  });

  it('lists skipped and blocked tasks when the scheduler deferred work', () => {
    render(
      <WorkflowDeliveryPlanSection
        delivery={baseView({
          plan,
          planSchedule: {
            ...planSchedule,
            skipped: [{ taskId: 'task-frontend', reason: 'condition_false' }],
            blocked: [
              { taskId: 'task-backend', reason: 'unresolved_dependency' },
            ],
          },
        })}
      />,
    );

    expect(
      screen.getByText(/跳过：frontend-panel（条件不成立）/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/阻塞：backend-contract（依赖未解析）/),
    ).toBeInTheDocument();
  });
});

describe('WorkflowDeliveryObservabilitySection', () => {
  it('shows recorded statistics, read-only flags, alerts and the first timeline entries', () => {
    render(
      <WorkflowDeliveryObservabilitySection
        controller={controllerFor({ observability: observabilityView() })}
      />,
    );

    expect(screen.getByText('只读 Trace / 回放与费用')).toBeInTheDocument();
    expect(screen.getByText(/不代表真实模型用量或计费/)).toBeInTheDocument();
    expect(screen.getByTestId('observability-readonly-flag')).toHaveTextContent(
      'readOnly=true',
    );
    expect(
      screen.getByTestId('observability-write-operations'),
    ).toHaveTextContent('writeOperations=0');
    expect(
      screen.getByTestId('observability-readonly-summary'),
    ).toHaveTextContent('只读回放，不重新执行写操作');
    expect(screen.queryByText('回放标记异常')).not.toBeInTheDocument();

    expect(screen.getByTestId('observability-event-count')).toHaveTextContent(
      '4',
    );
    expect(screen.getByTestId('observability-total-tokens')).toHaveTextContent(
      '1234 tokens',
    );
    expect(screen.getByTestId('observability-cost')).toHaveTextContent(
      '$0.0123',
    );
    expect(screen.getByTestId('observability-failure-count')).toHaveTextContent(
      '1',
    );
    expect(
      screen.getByTestId('observability-conflict-count'),
    ).toHaveTextContent('1');
    expect(screen.getByTestId('observability-alert-count')).toHaveTextContent(
      '1',
    );
    expect(screen.getByTestId('observability-alerts')).toHaveTextContent(
      'failure_rate_exceeded：失败率超过阈值',
    );
    expect(screen.getByText('时间线（共 2 条）')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-entry-1')).toHaveTextContent(
      '计划决策',
    );
    expect(screen.getByTestId('timeline-entry-1')).toHaveTextContent(
      '规划[split] 2 Worker：前端与后端并行',
    );
    expect(screen.getByTestId('timeline-entry-2')).toHaveTextContent(
      '运行失败',
    );
    expect(screen.getByTestId('timeline-entry-2')).toHaveTextContent(
      '失败分类 test',
    );
  });

  it('shows unavailable instead of fake token or cost values when no usage was recorded', () => {
    const noUsage = observabilityView({
      statistics: {
        eventCount: 2,
        invocationCount: 0,
        totalTokens: 0,
        costUsd: 0,
        failureCount: 0,
        conflicts: 0,
      },
      replay: { readOnly: true, writeOperations: 0, alerts: [] },
    });
    render(
      <WorkflowDeliveryObservabilitySection
        controller={controllerFor({ observability: noUsage })}
      />,
    );

    expect(screen.getByTestId('observability-total-tokens')).toHaveTextContent(
      'unavailable',
    );
    expect(screen.getByTestId('observability-cost')).toHaveTextContent(
      'unavailable',
    );
    expect(screen.getByTestId('observability-event-count')).toHaveTextContent(
      '2',
    );
    expect(
      screen.getByTestId('observability-conflict-count'),
    ).toHaveTextContent('0');

    expect(observabilityUsage(null)).toEqual({
      tokens: 'unavailable',
      cost: 'unavailable',
    });
    expect(
      observabilityUsage({
        eventCount: 1,
        invocationCount: 0,
        totalTokens: 0,
        costUsd: 0,
      }),
    ).toEqual({ tokens: 'unavailable', cost: 'unavailable' });
  });

  it('does not show success data when the observability load failed', () => {
    const refreshObservability = vi.fn().mockResolvedValue(true);
    render(
      <WorkflowDeliveryObservabilitySection
        controller={controllerFor({
          observability: null,
          observabilityError: '回放快照完整性校验失败',
          refreshObservability,
        })}
      />,
    );

    expect(screen.getByText('只读 Trace / 回放加载失败')).toBeInTheDocument();
    expect(screen.getByText('回放快照完整性校验失败')).toBeInTheDocument();
    expect(
      screen.getByText(
        '加载失败，未展示任何成功或统计结论；请点击“刷新只读 Trace”重试。',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('observability-event-count'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('只读回放，不重新执行写操作'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('observability-readonly-flag'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新只读 Trace' }));
    expect(refreshObservability).toHaveBeenCalledTimes(1);
  });

  it('flags abnormal replay markers instead of claiming a read-only replay', () => {
    render(
      <WorkflowDeliveryObservabilitySection
        controller={controllerFor({
          observability: observabilityView({
            replay: {
              mode: 'read_only',
              readOnly: false,
              writeOperations: 2,
              alerts: [],
            },
          }),
        })}
      />,
    );

    expect(screen.getByTestId('observability-readonly-flag')).toHaveTextContent(
      'readOnly=false',
    );
    expect(
      screen.getByTestId('observability-write-operations'),
    ).toHaveTextContent('writeOperations=2');
    expect(
      screen.getByTestId('observability-readonly-summary'),
    ).toHaveTextContent('回放标记异常，不能视为只读回放');
    expect(screen.getByText('回放标记异常')).toBeInTheDocument();
    expect(
      screen.queryByText('只读回放，不重新执行写操作'),
    ).not.toBeInTheDocument();
  });

  it('shows only the first N timeline entries and notes the total', () => {
    const entries = Array.from({ length: 25 }, (_, index) => ({
      eventId: `event-${index + 1}`,
      sequence: index + 1,
      occurredAt: '2026-12-17T03:00:00.000Z',
      kind: 'status.changed',
      summary: `事件 ${index + 1}`,
    }));
    render(
      <WorkflowDeliveryObservabilitySection
        controller={controllerFor({
          observability: observabilityView({
            timeline: {
              runId: 'run-1',
              traceDigest: '1'.repeat(64),
              total: 25,
              entries,
            },
          }),
        })}
      />,
    );

    expect(OBSERVABILITY_TIMELINE_LIMIT).toBe(20);
    expect(screen.getByTestId('timeline-entry-1')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-entry-20')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-entry-21')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('observability-timeline-truncated'),
    ).toHaveTextContent('仅展示前 20 条，共 25 条');
  });

  it('shows the not-loaded state and disables the refresh while loading', () => {
    const { rerender } = render(
      <WorkflowDeliveryObservabilitySection controller={controllerFor()} />,
    );
    expect(
      screen.getByText('尚未加载只读 Trace / 回放数据。'),
    ).toBeInTheDocument();

    rerender(
      <WorkflowDeliveryObservabilitySection
        controller={controllerFor({ observabilityLoading: true })}
      />,
    );
    expect(
      screen.getByRole('button', { name: '刷新只读 Trace' }),
    ).toBeDisabled();
  });
});
