import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import { WorkflowDeliverySection } from './workflow-detail-delivery-sections';
import type {
  DeliveryAllowedActions,
  DeliveryCandidate,
  DeliveryCiState,
  DeliveryDeployment,
  DeliveryPullRequest,
  DeliverySpec,
  DeliveryView,
} from './workflow-detail-delivery-service';

const allActionsOff: DeliveryAllowedActions = {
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
  revision: 2,
  baseCommit: 'b'.repeat(40),
  acceptanceIds: ['AC-01', 'AC-02'],
  writePaths: ['src/pages'],
  requiredChecks: ['lint', 'test', 'build'],
  handoffDigest: 'a'.repeat(64),
  digest: 'c'.repeat(64),
  responsibilities: ['frontend', 'backend'],
  source: { kind: 'repository', provider: 'github', repositoryId: 'repo-1' },
  sources: [{ role: 'product', revision: 2 }],
};

const candidate: DeliveryCandidate = {
  candidateId: 'candidate-1',
  digest: 'd'.repeat(64),
  specDigest: spec.digest,
  revision: 'candidate-rev-1',
  commit: 'deadbeef',
  branch: 'feature/thread-1',
  baseCommit: spec.baseCommit,
  changedPaths: ['src/pages/App.tsx', 'src/pages/App.css'],
  environment: 'local-sandbox',
  checkBatchId: 'local-batch-1',
  attempt: 1,
  createdAt: '2026-12-17T03:00:00.000Z',
  status: 'rejected',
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
  startedAt: '2026-12-17T03:04:00.000Z',
  completedAt: '2026-12-17T03:06:00.000Z',
};

const deploymentDeployed: DeliveryDeployment = {
  deploymentId: 'deploy-1',
  provider: 'test-env',
  environment: 'test',
  candidateDigest: candidate.digest,
  commit: candidate.commit,
  status: 'deployed',
  externalId: 'env-deploy-1',
  url: 'https://test.example.com/preview/1',
  logUrl: 'https://test.example.com/logs/1',
  logs: ['deploy started', 'deploy finished'],
  smoke: {
    status: 'passed',
    checkedAt: '2026-12-17T03:20:00.000Z',
    url: 'https://test.example.com/preview/1/health',
    checks: [{ name: 'health', status: 'passed', output: 'HTTP 200' }],
  },
  startedAt: '2026-12-17T03:15:00.000Z',
  completedAt: '2026-12-17T03:20:00.000Z',
};

const openPullRequest: DeliveryPullRequest = {
  provider: 'github',
  repositoryId: 'repo-1',
  repositoryFullName: 'org/repo',
  number: 12,
  url: 'https://github.com/org/repo/pull/12',
  state: 'open',
  merged: false,
  mergeable: true,
  conflict: false,
  headBranch: 'feature/thread-1',
  baseBranch: 'main',
  commit: candidate.commit,
  headSha: candidate.commit,
  createdBy: 'admin-42',
  createdAt: '2026-12-17T03:45:00.000Z',
  refreshedAt: '2026-12-17T03:50:00.000Z',
};

function deliveryView(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    threadId: 'thread-1',
    revisionNumber: 2,
    handoffDigest: 'a'.repeat(64),
    status: 'awaiting_review',
    codeDeliveryStatus: 'awaiting_review',
    applicable: true,
    stale: false,
    spec,
    specApproval: {
      status: 'approved',
      actorUserId: 'reviewer-1',
      decidedAt: '2026-12-17T03:00:00.000Z',
      comment: '范围确认',
    },
    availableAcceptanceIds: ['AC-01'],
    attempt: { current: 1, max: 3, running: false },
    candidate,
    candidates: [candidate],
    checks: [
      {
        reportId: 'report-1',
        candidateDigest: candidate.digest,
        checkBatchId: 'batch-1',
        environment: 'local-sandbox',
        name: 'lint',
        status: 'passed',
        evidenceId: 'evidence-lint',
        recordedAt: '2026-12-17T03:00:00.000Z',
      },
      {
        reportId: 'report-2',
        candidateDigest: candidate.digest,
        checkBatchId: 'batch-1',
        environment: 'local-sandbox',
        name: 'test',
        status: 'failed',
        evidenceId: 'evidence-test',
        output: '1 test failed',
        recordedAt: '2026-12-17T03:00:00.000Z',
      },
      {
        reportId: 'report-3',
        candidateDigest: candidate.digest,
        checkBatchId: 'batch-1',
        environment: 'local-sandbox',
        name: 'build',
        status: 'skipped',
        evidenceId: 'evidence-build',
        recordedAt: '2026-12-17T03:00:00.000Z',
      },
      {
        reportId: 'report-4',
        candidateDigest: candidate.digest,
        checkBatchId: 'batch-1',
        environment: 'local-sandbox',
        name: 'e2e',
        status: 'infra_error',
        evidenceId: 'evidence-e2e',
        recordedAt: '2026-12-17T03:00:00.000Z',
      },
    ],
    ci: ciPassed,
    deployment: deploymentDeployed,
    deployments: [deploymentDeployed],
    businessAcceptance: {
      status: 'in_progress',
      updatedAt: '2026-12-17T03:40:00.000Z',
      items: [
        {
          acceptanceId: 'AC-01',
          status: 'passed',
          decidedBy: 'business-1',
          decidedAt: '2026-12-17T03:35:00.000Z',
          comment: '首页展示正常',
          evidenceIds: ['ci-evidence-test', 'deployment:deploy-1:smoke'],
        },
        {
          acceptanceId: 'AC-02',
          status: 'pending',
          evidenceIds: ['ci-evidence-build'],
        },
      ],
    },
    repairBatches: [
      {
        repairId: 'repair-1',
        kind: 'review',
        reason: '需要补充边界检查',
        acceptanceIds: ['AC-01'],
        candidateDigest: candidate.digest,
        attempt: 1,
        status: 'completed',
        createdAt: '2026-12-17T03:12:00.000Z',
      },
    ],
    pullRequest: openPullRequest,
    mergeCheck: {
      ready: false,
      blockers: ['PR/MR 存在合并冲突'],
      candidateDigest: candidate.digest,
      commit: candidate.commit,
      pullRequestUrl: openPullRequest.url,
    },
    archive: null,
    archivedAt: null,
    checkDecision: 'triage',
    review: {
      reviewId: 'review-1',
      candidateDigest: candidate.digest,
      decision: 'rejected',
      actorUserId: 'reviewer-1',
      comment: '需要补充边界检查',
      reviewedAt: '2026-12-17T03:10:00.000Z',
    },
    rework: { round: 1, maxRounds: 3, reason: '需要补充边界检查' },
    error: '本地 lint 失败',
    events: [
      {
        sequence: 1,
        type: 'delivery.review.decided',
        createdAt: '2026-12-17T03:10:00.000Z',
        payload: { decision: 'rejected' },
      },
    ],
    stages: [
      { key: 'spec', label: 'Change Spec', status: 'done' },
      { key: 'isolated_coding', label: '隔离编码', status: 'done' },
      { key: 'review', label: '人工审核', status: 'blocked' },
    ],
    allowedActions: allActionsOff,
    createdAt: '2026-12-17T03:00:00.000Z',
    updatedAt: '2026-12-17T03:10:00.000Z',
    ...overrides,
  };
}

function controllerFor(
  delivery: DeliveryView | null,
  overrides: Partial<WorkflowDeliveryController> = {},
): WorkflowDeliveryController {
  return {
    delivery,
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

describe('WorkflowDeliverySection', () => {
  it('renders status, spec, candidate, read-only checks, review and errors', () => {
    render(
      <WorkflowDeliverySection
        controller={controllerFor(
          deliveryView({
            status: 'rework_required',
            codeDeliveryStatus: 'rework_required',
            allowedActions: { ...allActionsOff, rework: true },
          }),
        )}
      />,
    );

    expect(screen.getByText('数字工程师交付')).toBeInTheDocument();
    expect(screen.getByText('待返工')).toBeInTheDocument();
    expect(
      screen.getByText(
        '本地工作区检查不代表独立 CI；人工代码审核通过（accepted）仅代表代码审核，不代表业务验收、归档、合并或部署。',
      ),
    ).toBeInTheDocument();

    expect(screen.getAllByText('Change Spec').length).toBeGreaterThan(0);
    expect(screen.getByText('AC-01、AC-02')).toBeInTheDocument();
    expect(screen.getByText('src/pages')).toBeInTheDocument();
    expect(screen.getByText(candidate.candidateId)).toBeInTheDocument();
    expect(screen.getAllByText('deadbeef').length).toBeGreaterThan(0);
    expect(
      screen.getByText('src/pages/App.tsx、src/pages/App.css'),
    ).toBeInTheDocument();
    expect(screen.getByText('feature/thread-1')).toBeInTheDocument();

    expect(screen.getByText('本地检查（只读）')).toBeInTheDocument();
    expect(screen.getByText('动态计划与 Worker')).toBeInTheDocument();
    expect(screen.getByText('只读 Trace / 回放与费用')).toBeInTheDocument();
    expect(screen.getByText('lint: 通过')).toBeInTheDocument();
    expect(screen.getByText('test: 失败')).toBeInTheDocument();
    expect(screen.getByText('build: 跳过')).toBeInTheDocument();
    expect(screen.getByText('e2e: 环境异常')).toBeInTheDocument();
    expect(screen.getByText('检查失败，需要修复')).toBeInTheDocument();

    expect(screen.getByText('人工审核驳回')).toBeInTheDocument();
    expect(screen.getAllByText('需要补充边界检查').length).toBeGreaterThan(0);
    expect(screen.queryByText('操作未成功')).not.toBeInTheDocument();
    expect(screen.getByText('交付错误')).toBeInTheDocument();
    expect(screen.getByText('本地 lint 失败')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '提交检查' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /自动合并|立即合并|合并 PR|部署到生产|生产部署|发布到生产/,
      }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ['proposeSpec', '提交 Change Spec', {}],
    ['approveSpec', '批准 Spec', {}],
    ['startCoding', '开始隔离编码', {}],
    ['review', '通过人工审核', {}],
    ['rework', '发起返工', {}],
    ['cancel', '取消交付', {}],
    ['pause', '暂停隔离编码', { status: 'coding' }],
    ['resume', '继续隔离编码', { status: 'paused' }],
    ['deploy', '部署到测试环境', { status: 'accepted' }],
    ['rollbackDeployment', '回滚测试部署', { status: 'accepted' }],
    ['decideAcceptance', '通过验收项 AC-01', { status: 'accepted' }],
    ['archive', '归档交付证据', { status: 'accepted' }],
    [
      'createPullRequest',
      '创建 PR/MR',
      { status: 'accepted' as const, pullRequest: null },
    ],
    ['refreshPullRequest', '刷新 PR/MR 状态', { status: 'accepted' }],
  ] as const)('renders the %s button only when its allowedActions flag and state allow it', (action, buttonName, overrides) => {
    const off = controllerFor(
      deliveryView({
        ...overrides,
        allowedActions: allActionsOff,
      }),
    );
    const { rerender } = render(<WorkflowDeliverySection controller={off} />);
    expect(
      screen.queryByRole('button', { name: buttonName }),
    ).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliverySection
        controller={controllerFor(
          deliveryView({
            ...overrides,
            allowedActions: { ...allActionsOff, [action]: true },
          }),
        )}
      />,
    );
    expect(
      screen.getByRole('button', { name: buttonName }),
    ).toBeInTheDocument();
  });

  it('shows the paused status and disables pause/resume while a request is in flight', () => {
    const coding = deliveryView({
      status: 'coding',
      codeDeliveryStatus: 'coding',
      allowedActions: { ...allActionsOff, pause: true, cancel: true },
    });
    const { rerender } = render(
      <WorkflowDeliverySection controller={controllerFor(coding)} />,
    );
    expect(screen.getByText('隔离编码中')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '暂停隔离编码' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '继续隔离编码' }),
    ).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliverySection
        controller={controllerFor(coding, {
          actionBusy: true,
          busyAction: 'pause',
        })}
      />,
    );
    expect(screen.getByRole('button', { name: '暂停隔离编码' })).toBeDisabled();

    const paused = deliveryView({
      status: 'paused',
      codeDeliveryStatus: 'paused',
      allowedActions: { ...allActionsOff, resume: true, cancel: true },
    });
    rerender(
      <WorkflowDeliverySection
        controller={controllerFor(paused, {
          actionBusy: true,
          busyAction: 'resume',
        })}
      />,
    );
    expect(screen.getByText('隔离编码已暂停')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '继续隔离编码' })).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: '暂停隔离编码' }),
    ).not.toBeInTheDocument();
  });

  it('keeps state-gated buttons hidden even when a flag is set', () => {
    const stale = controllerFor(
      deliveryView({
        status: 'accepted',
        stale: true,
        allowedActions: {
          ...allActionsOff,
          deploy: true,
          archive: true,
          rollbackDeployment: true,
        },
      }),
    );
    const { rerender } = render(<WorkflowDeliverySection controller={stale} />);
    expect(
      screen.queryByRole('button', { name: '部署到测试环境' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '归档交付证据' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '回滚测试部署' }),
    ).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliverySection
        controller={controllerFor(
          deliveryView({
            status: 'awaiting_review',
            allowedActions: { ...allActionsOff, deploy: true },
          }),
        )}
      />,
    );
    expect(
      screen.queryByRole('button', { name: '部署到测试环境' }),
    ).not.toBeInTheDocument();
  });

  it('requires a non-empty review comment before calling the review action', async () => {
    const reviewCandidate = vi.fn().mockResolvedValue(true);
    render(
      <WorkflowDeliverySection
        controller={controllerFor(
          deliveryView({
            status: 'awaiting_review',
            review: null,
            rework: null,
            allowedActions: { ...allActionsOff, review: true },
          }),
          { reviewCandidate },
        )}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '通过人工审核' }));
    expect(await screen.findByText('请填写人工审核意见')).toBeInTheDocument();
    expect(reviewCandidate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('人工审核意见'), {
      target: { value: '补充边界测试后再提交' },
    });
    fireEvent.click(screen.getByRole('button', { name: '驳回并要求返工' }));
    await waitFor(() => {
      expect(reviewCandidate).toHaveBeenCalledWith(
        'rejected',
        '补充边界测试后再提交',
      );
    });
  });

  it('shows controller action failures and polling errors', () => {
    render(
      <WorkflowDeliverySection
        controller={controllerFor(deliveryView(), {
          actionError: 'Sandbox 未配置，暂时无法编码',
          pollError: '网络暂时不可用',
        })}
      />,
    );

    expect(screen.getByText('操作未成功')).toBeInTheDocument();
    expect(
      screen.getByText('Sandbox 未配置，暂时无法编码'),
    ).toBeInTheDocument();
    expect(screen.getByText('网络暂时不可用')).toBeInTheDocument();
  });

  it('shows stale and blocked explanations without exposing delivery actions', () => {
    render(
      <WorkflowDeliverySection
        controller={controllerFor(
          deliveryView({
            status: 'blocked',
            codeDeliveryStatus: 'blocked',
            stale: true,
            review: null,
            rework: null,
            ci: null,
            deployment: null,
            deployments: [],
            pullRequest: null,
            mergeCheck: null,
            error: 'Coding Harness 不可用',
            allowedActions: allActionsOff,
          }),
        )}
      />,
    );

    expect(screen.getByText('Change Spec 已过期')).toBeInTheDocument();
    expect(screen.getByText('Coding Harness 不可用')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '开始隔离编码' }),
    ).not.toBeInTheDocument();
    // 旧记录未提供 plan/planSchedule/workerOrder/failureTriages 时明确显示未生成。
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
    expect(
      screen.getByText('尚未加载只读 Trace / 回放数据。'),
    ).toBeInTheDocument();
    // 未接入独立 CI 时不能显示成功。
    expect(
      screen.getByText('尚未触发独立 CI，当前没有可信的独立 CI 报告。'),
    ).toBeInTheDocument();
    expect(screen.getByText('尚未发起测试部署。')).toBeInTheDocument();
  });

  it('explains that accepted only means manual code review, not business acceptance or archive', () => {
    render(
      <WorkflowDeliverySection
        controller={controllerFor(
          deliveryView({
            status: 'accepted',
            codeDeliveryStatus: 'accepted',
            allowedActions: { ...allActionsOff, deploy: true },
          }),
        )}
      />,
    );

    expect(
      screen.getByText('人工代码审核通过（accepted）'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'accepted 仅代表人工代码审核结论，不代表业务验收通过或已归档；请继续完成测试部署冒烟与逐项业务验收，满足条件后再归档。',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('业务验收与归档')).toBeInTheDocument();
    expect(screen.getByText('独立 CI（只读）')).toBeInTheDocument();
    expect(screen.getByText('测试部署与冒烟')).toBeInTheDocument();
    expect(screen.getByText('PR/MR 与合并前校验')).toBeInTheDocument();
  });

  it('shows the newest CI, deployment, acceptance, PR and archive state after a refresh', () => {
    const archived = deliveryView({
      status: 'accepted',
      codeDeliveryStatus: 'accepted',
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
        acceptanceIds: ['AC-01', 'AC-02'],
        digest: 'e'.repeat(64),
      },
      businessAcceptance: {
        status: 'passed',
        updatedAt: '2026-12-17T03:55:00.000Z',
        items: [
          {
            acceptanceId: 'AC-01',
            status: 'passed',
            decidedBy: 'business-1',
            decidedAt: '2026-12-17T03:35:00.000Z',
            evidenceIds: ['ci-evidence-test'],
          },
          {
            acceptanceId: 'AC-02',
            status: 'passed',
            decidedBy: 'business-2',
            decidedAt: '2026-12-17T03:50:00.000Z',
            evidenceIds: ['ci-evidence-build'],
          },
        ],
      },
      allowedActions: allActionsOff,
    });
    const refreshDelivery = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <WorkflowDeliverySection
        controller={controllerFor(deliveryView(), { refreshDelivery })}
      />,
    );
    expect(screen.queryByText('交付证据已归档')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新交付状态' }));
    expect(refreshDelivery).toHaveBeenCalledTimes(1);

    rerender(<WorkflowDeliverySection controller={controllerFor(archived)} />);
    expect(screen.getByText('已归档')).toBeInTheDocument();
    expect(screen.getByText('archive-1')).toBeInTheDocument();
    expect(screen.getByText('归档摘要')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '归档交付证据' }),
    ).not.toBeInTheDocument();
  });
});
