import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  WorkflowDeliveryAcceptanceSection,
  WorkflowDeliveryPullRequestSection,
  WorkflowDeliveryRepairBatches,
} from './workflow-detail-delivery-acceptance-sections';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import {
  WorkflowDeliveryCiSection,
  WorkflowDeliveryDeploymentSection,
} from './workflow-detail-delivery-release-sections';
import { WorkflowDeliverySection } from './workflow-detail-delivery-sections';
import type {
  DeliveryAllowedActions,
  DeliveryCandidate,
  DeliveryCiState,
  DeliveryDeployment,
  DeliveryMergeCheck,
  DeliveryPullRequest,
  DeliverySpec,
  DeliveryView,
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

const spec: DeliverySpec = {
  changeId: 'thread-1',
  revision: 1,
  baseCommit: 'b'.repeat(40),
  acceptanceIds: ['AC-01', 'AC-02'],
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
  status: 'accepted',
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
      logUrl: 'https://ci.example.com/job/42/test.log',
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

const pullRequest: DeliveryPullRequest = {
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

const blockers: DeliveryMergeCheck = {
  ready: false,
  blockers: ['PR/MR 存在合并冲突', '仍未通过独立 CI'],
  candidateDigest: candidate.digest,
  commit: candidate.commit,
  pullRequestUrl: pullRequest.url,
};

function deliveryView(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    threadId: 'thread-1',
    revisionNumber: 1,
    handoffDigest: 'a'.repeat(64),
    status: 'accepted',
    codeDeliveryStatus: 'accepted',
    applicable: true,
    stale: false,
    spec,
    specApproval: {
      status: 'approved',
      actorUserId: 'admin-42',
      decidedAt: '2026-12-17T03:01:00.000Z',
    },
    availableAcceptanceIds: ['AC-01', 'AC-02'],
    attempt: { current: 1, max: 3, running: false },
    candidate,
    candidates: [candidate],
    checks: [],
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
    repairBatches: [],
    pullRequest,
    mergeCheck: blockers,
    archive: null,
    archivedAt: null,
    checkDecision: 'awaiting_review',
    review: {
      reviewId: 'review-1',
      candidateDigest: candidate.digest,
      decision: 'approved',
      actorUserId: 'reviewer-1',
      comment: '代码审核通过',
      reviewedAt: '2026-12-17T03:10:00.000Z',
    },
    rework: null,
    error: '',
    events: [],
    stages: [],
    allowedActions: actionsOff,
    createdAt: '2026-12-17T03:00:00.000Z',
    updatedAt: '2026-12-17T03:50:00.000Z',
    ...overrides,
  };
}

function controllerFor(
  overrides: Partial<WorkflowDeliveryController> = {},
): WorkflowDeliveryController {
  return {
    delivery: deliveryView(),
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

describe('WorkflowDeliveryCiSection', () => {
  it('shows independent CI status, run links, reports, evidence and failure reasons', () => {
    const failed: DeliveryCiState = {
      ...ciPassed,
      status: 'failed',
      failureKind: 'test',
      message: '必测项 test 未通过',
      externalRunId: 'build-43',
      externalUrl: 'https://ci.example.com/job/43',
      reports: [
        {
          name: 'test',
          status: 'failed',
          evidenceId: 'ci-evidence-test',
          output: '2 tests failed',
          logUrl: 'https://ci.example.com/job/43/test.log',
          screenshotUrl: 'https://ci.example.com/job/43/failure.png',
          acceptanceIds: ['AC-01'],
          recordedAt: '2026-12-17T03:05:00.000Z',
        },
        {
          name: 'build',
          status: 'skipped',
          evidenceId: 'ci-evidence-build',
        },
      ],
    };
    render(
      <WorkflowDeliveryCiSection
        delivery={deliveryView({ ci: failed, status: 'blocked' })}
      />,
    );

    expect(screen.getByTestId('delivery-ci-status')).toHaveTextContent('失败');
    expect(screen.getByText('必测项 test 未通过')).toBeInTheDocument();
    expect(screen.getByText('测试问题')).toBeInTheDocument();
    expect(screen.getByText('CI test: 失败')).toBeInTheDocument();
    expect(screen.getByText('CI build: 跳过')).toBeInTheDocument();
    expect(screen.getByText('2 tests failed')).toBeInTheDocument();
    expect(screen.getByText(/ci-evidence-test/)).toBeInTheDocument();
    expect(screen.getByText(/验收 AC-01/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'https://ci.example.com/job/43' }),
    ).toHaveAttribute('href', 'https://ci.example.com/job/43');
    expect(screen.getByRole('link', { name: 'CI 日志' })).toHaveAttribute(
      'href',
      'https://ci.example.com/job/43/test.log',
    );
    expect(screen.getByRole('link', { name: '截图' })).toHaveAttribute(
      'href',
      'https://ci.example.com/job/43/failure.png',
    );
    expect(screen.getByText('build-43')).toBeInTheDocument();
  });

  it('does not claim success when independent CI is missing or not configured', () => {
    const { rerender } = render(
      <WorkflowDeliveryCiSection delivery={deliveryView({ ci: null })} />,
    );
    expect(
      screen.getByText('尚未触发独立 CI，当前没有可信的独立 CI 报告。'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('delivery-ci-status')).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliveryCiSection
        delivery={deliveryView({
          ci: {
            ...ciPassed,
            status: 'not_configured',
            reports: [],
            message: '独立 CI（Jenkins）未配置。',
          },
        })}
      />,
    );
    expect(screen.getByTestId('delivery-ci-status')).toHaveTextContent(
      '未接入（未配置）',
    );
    expect(screen.getByText('独立 CI（Jenkins）未配置。')).toBeInTheDocument();
    expect(screen.getByText('独立 CI 报告尚未回传。')).toBeInTheDocument();
  });
});

describe('WorkflowDeliveryDeploymentSection', () => {
  it('shows test deployment URL, logs, smoke checks and history', () => {
    const previous: DeliveryDeployment = {
      ...deploymentDeployed,
      deploymentId: 'deploy-0',
      url: 'https://test.example.com/preview/0',
      error: '旧版本部署失败',
    };
    render(
      <WorkflowDeliveryDeploymentSection
        delivery={deliveryView({
          deployments: [previous, deploymentDeployed],
        })}
        controller={controllerFor()}
      />,
    );

    expect(screen.getByTestId('delivery-deployment-status')).toHaveTextContent(
      '已部署',
    );
    expect(screen.getByTestId('delivery-smoke-status')).toHaveTextContent(
      '通过',
    );
    expect(
      screen.getAllByRole('link', {
        name: 'https://test.example.com/preview/1',
      })[0],
    ).toHaveAttribute('href', 'https://test.example.com/preview/1');
    expect(
      screen.getByRole('link', { name: 'https://test.example.com/logs/1' }),
    ).toHaveAttribute('href', 'https://test.example.com/logs/1');
    expect(screen.getByText(/deploy started/)).toBeInTheDocument();
    expect(screen.getByText('health: 通过')).toBeInTheDocument();
    expect(screen.getByText('HTTP 200')).toBeInTheDocument();
    expect(screen.getByText('部署历史（2）')).toBeInTheDocument();
    expect(screen.getByText(/旧版本部署失败/)).toBeInTheDocument();
  });

  it('shows failure reason and rollback audit details', () => {
    render(
      <WorkflowDeliveryDeploymentSection
        delivery={deliveryView({
          deployment: {
            ...deploymentDeployed,
            status: 'rolled_back',
            error: '冒烟检查失败：HTTP 500',
            rolledBackAt: '2026-12-17T03:30:00.000Z',
            rollbackActorUserId: 'admin-42',
            rollbackReason: '阻断验收',
          },
        })}
        controller={controllerFor()}
      />,
    );

    expect(screen.getByText('冒烟检查失败：HTTP 500')).toBeInTheDocument();
    expect(screen.getByText('测试部署已回滚')).toBeInTheDocument();
    expect(screen.getByText(/阻断验收/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '部署到测试环境' }),
    ).not.toBeInTheDocument();
  });

  it('deploys with the chosen environment only when allowed', async () => {
    const deploy = vi.fn().mockResolvedValue(true);
    const allowed = deliveryView({
      deployment: null,
      deployments: [],
      allowedActions: { ...actionsOff, deploy: true },
    });
    const { rerender } = render(
      <WorkflowDeliveryDeploymentSection
        delivery={deliveryView({ deployment: null, deployments: [] })}
        controller={controllerFor({ deploy })}
      />,
    );
    expect(
      screen.queryByRole('button', { name: '部署到测试环境' }),
    ).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliveryDeploymentSection
        delivery={allowed}
        controller={controllerFor({ deploy })}
      />,
    );
    fireEvent.change(screen.getByLabelText('测试部署环境'), {
      target: { value: 'staging' },
    });
    fireEvent.click(screen.getByRole('button', { name: '部署到测试环境' }));
    await waitFor(() => {
      expect(deploy).toHaveBeenCalledWith('staging');
    });
  });

  it('reconciles and rolls back a deployment with explicit confirmation', async () => {
    const reconcileDeployment = vi.fn().mockResolvedValue(true);
    const rollbackDeployment = vi.fn().mockResolvedValue(true);
    const deploying = deliveryView({
      deployment: { ...deploymentDeployed, status: 'deploying' },
      allowedActions: { ...actionsOff, rollbackDeployment: true },
    });
    const { rerender } = render(
      <WorkflowDeliveryDeploymentSection
        delivery={deploying}
        controller={controllerFor({ reconcileDeployment })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '对账部署状态' }));
    await waitFor(() => {
      expect(reconcileDeployment).toHaveBeenCalledTimes(1);
    });

    rerender(
      <WorkflowDeliveryDeploymentSection
        delivery={deliveryView({
          allowedActions: { ...actionsOff, rollbackDeployment: true },
        })}
        controller={controllerFor({ rollbackDeployment })}
      />,
    );
    fireEvent.change(screen.getByLabelText('回滚原因'), {
      target: { value: '冒烟发现阻断问题' },
    });
    fireEvent.click(screen.getByRole('button', { name: '回滚测试部署' }));
    await waitFor(() => {
      expect(rollbackDeployment).toHaveBeenCalledWith('冒烟发现阻断问题');
    });
  });

  it('disables deploy and rollback while an action is in flight', () => {
    render(
      <WorkflowDeliveryDeploymentSection
        delivery={deliveryView({
          allowedActions: {
            ...actionsOff,
            deploy: true,
            rollbackDeployment: true,
          },
        })}
        controller={controllerFor({ actionBusy: true, busyAction: 'deploy' })}
      />,
    );
    expect(
      screen.getByRole('button', { name: '部署到测试环境' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: '回滚测试部署' })).toBeDisabled();
  });
});

describe('WorkflowDeliveryAcceptanceSection', () => {
  it('shows each acceptance item with evidence, decision identity, time and comment', () => {
    render(
      <WorkflowDeliveryAcceptanceSection
        delivery={deliveryView()}
        controller={controllerFor()}
      />,
    );

    expect(screen.getByTestId('delivery-acceptance-status')).toHaveTextContent(
      '部分通过',
    );
    expect(screen.getByTestId('acceptance-item-AC-01')).toHaveTextContent(
      '决策人 business-1',
    );
    expect(screen.getByTestId('acceptance-item-AC-01')).toHaveTextContent(
      '首页展示正常',
    );
    expect(screen.getByText(/ci-evidence-test/)).toBeInTheDocument();
    expect(screen.getByText(/deployment:deploy-1:smoke/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /人工代码审核通过（accepted）只代表代码审核结论，不等于业务验收通过/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '通过验收项 AC-01' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '归档交付证据' }),
    ).not.toBeInTheDocument();
  });

  it('passes or rejects one acceptance item with its own comment', async () => {
    const decideAcceptance = vi.fn().mockResolvedValue(true);
    render(
      <WorkflowDeliveryAcceptanceSection
        delivery={deliveryView({
          allowedActions: { ...actionsOff, decideAcceptance: true },
        })}
        controller={controllerFor({ decideAcceptance })}
      />,
    );

    fireEvent.change(screen.getByLabelText('验收项 AC-02 意见'), {
      target: { value: '  待补充截图  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: '驳回验收项 AC-02' }));
    await waitFor(() => {
      expect(decideAcceptance).toHaveBeenCalledWith(
        'AC-02',
        'rejected',
        '  待补充截图  ',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: '通过验收项 AC-01' }));
    await waitFor(() => {
      expect(decideAcceptance).toHaveBeenCalledWith('AC-01', 'passed', '');
    });
  });

  it('creates acceptance items from the spec when business acceptance is not initialised', () => {
    render(
      <WorkflowDeliveryAcceptanceSection
        delivery={deliveryView({
          businessAcceptance: null,
          allowedActions: { ...actionsOff, decideAcceptance: true },
        })}
        controller={controllerFor()}
      />,
    );

    expect(screen.getByTestId('acceptance-item-AC-01')).toHaveTextContent(
      '待验收',
    );
    expect(screen.getByTestId('acceptance-item-AC-02')).toHaveTextContent(
      '暂无可引用证据',
    );
    expect(
      screen.getByRole('button', { name: '通过验收项 AC-01' }),
    ).toBeInTheDocument();
  });

  it('archives only when the archive action is allowed and shows the archive record afterwards', async () => {
    const archiveDelivery = vi.fn().mockResolvedValue(true);
    const passed = deliveryView({
      allowedActions: { ...actionsOff, archive: true },
      businessAcceptance: {
        status: 'passed',
        items: [
          { acceptanceId: 'AC-01', status: 'passed', evidenceIds: [] },
          { acceptanceId: 'AC-02', status: 'passed', evidenceIds: [] },
        ],
      },
    });
    const { rerender } = render(
      <WorkflowDeliveryAcceptanceSection
        delivery={deliveryView({
          businessAcceptance: passed.businessAcceptance,
        })}
        controller={controllerFor({ archiveDelivery })}
      />,
    );
    expect(
      screen.queryByRole('button', { name: '归档交付证据' }),
    ).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliveryAcceptanceSection
        delivery={passed}
        controller={controllerFor({ archiveDelivery })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '归档交付证据' }));
    await waitFor(() => {
      expect(archiveDelivery).toHaveBeenCalledTimes(1);
    });

    rerender(
      <WorkflowDeliveryAcceptanceSection
        delivery={deliveryView({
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
        })}
        controller={controllerFor({ archiveDelivery })}
      />,
    );
    expect(screen.getByTestId('delivery-archive-status')).toHaveTextContent(
      '已归档',
    );
    expect(screen.getByText('archive-1')).toBeInTheDocument();
    expect(screen.getByText('review-1')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '归档交付证据' }),
    ).not.toBeInTheDocument();
  });

  it('disables acceptance and archive buttons while an action is in flight', () => {
    render(
      <WorkflowDeliveryAcceptanceSection
        delivery={deliveryView({
          allowedActions: {
            ...actionsOff,
            decideAcceptance: true,
            archive: true,
          },
        })}
        controller={controllerFor({
          actionBusy: true,
          busyAction: 'decideAcceptance',
          busyTarget: 'AC-02',
        })}
      />,
    );
    expect(
      screen.getByRole('button', { name: '通过验收项 AC-01' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: '驳回验收项 AC-02' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: '归档交付证据' })).toBeDisabled();
  });
});

describe('WorkflowDeliveryPullRequestSection', () => {
  it('shows PR details and merge-check blockers without offering auto merge', () => {
    render(
      <WorkflowDeliveryPullRequestSection
        delivery={deliveryView()}
        controller={controllerFor()}
      />,
    );

    expect(screen.getByTestId('delivery-pr-state')).toHaveTextContent('开放中');
    expect(screen.getByText('#12')).toBeInTheDocument();
    expect(screen.getByText('main ← feature/thread-1')).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', {
        name: 'https://github.com/org/repo/pull/12',
      })[0],
    ).toHaveAttribute('href', 'https://github.com/org/repo/pull/12');
    expect(screen.getByTestId('delivery-merge-check-ready')).toHaveTextContent(
      '存在阻塞项',
    );
    expect(screen.getByTestId('merge-check-blockers')).toHaveTextContent(
      'PR/MR 存在合并冲突',
    );
    expect(screen.getByTestId('merge-check-blockers')).toHaveTextContent(
      '仍未通过独立 CI',
    );
    expect(
      screen.queryByRole('button', { name: /自动合并|立即合并|合并 PR/ }),
    ).not.toBeInTheDocument();
  });

  it('creates a PR/MR with explicit confirmation and trimmed optional fields', async () => {
    const createPullRequest = vi.fn().mockResolvedValue(true);
    render(
      <WorkflowDeliveryPullRequestSection
        delivery={deliveryView({
          pullRequest: null,
          mergeCheck: {
            ready: false,
            blockers: ['尚未创建 PR/MR'],
            candidateDigest: candidate.digest,
          },
          allowedActions: { ...actionsOff, createPullRequest: true },
        })}
        controller={controllerFor({ createPullRequest })}
      />,
    );

    fireEvent.change(screen.getByLabelText('PR/MR 标题'), {
      target: { value: '  候选实现  ' },
    });
    fireEvent.change(screen.getByLabelText('PR/MR 描述'), {
      target: { value: '  人工代码审核通过  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: '创建 PR/MR' }));
    await waitFor(() => {
      expect(createPullRequest).toHaveBeenCalledWith({
        title: '候选实现',
        body: '人工代码审核通过',
      });
    });
  });

  it('refreshes the PR status and the read-only merge check', async () => {
    const refreshPullRequest = vi.fn().mockResolvedValue(true);
    const refreshMergeCheck = vi.fn().mockResolvedValue(true);
    render(
      <WorkflowDeliveryPullRequestSection
        delivery={deliveryView({
          allowedActions: { ...actionsOff, refreshPullRequest: true },
        })}
        controller={controllerFor({ refreshPullRequest, refreshMergeCheck })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '刷新 PR/MR 状态' }));
    fireEvent.click(screen.getByRole('button', { name: '刷新合并校验' }));
    await waitFor(() => {
      expect(refreshPullRequest).toHaveBeenCalledTimes(1);
      expect(refreshMergeCheck).toHaveBeenCalledTimes(1);
    });
  });

  it('shows merge-check readiness, refresh failures and keeps the read-only action available', () => {
    const { rerender } = render(
      <WorkflowDeliveryPullRequestSection
        delivery={deliveryView({
          mergeCheck: {
            ready: true,
            blockers: [],
            candidateDigest: candidate.digest,
            commit: candidate.commit,
            pullRequestUrl: pullRequest.url,
          },
        })}
        controller={controllerFor({ mergeCheckError: '合并校验服务不可用' })}
      />,
    );

    expect(screen.getByTestId('delivery-merge-check-ready')).toHaveTextContent(
      '满足合并前置条件',
    );
    expect(
      screen.getByText(/仍需人工在代码仓库完成合并，本页面不会自动合并/),
    ).toBeInTheDocument();
    expect(screen.getByText('合并校验服务不可用')).toBeInTheDocument();

    rerender(
      <WorkflowDeliveryPullRequestSection
        delivery={deliveryView({ mergeCheck: null })}
        controller={controllerFor()}
      />,
    );
    expect(
      screen.getByText('暂无合并前校验结果，可点击“刷新合并校验”读取。'),
    ).toBeInTheDocument();
  });

  it('hides creation and refresh controls when their flags are off', () => {
    render(
      <WorkflowDeliveryPullRequestSection
        delivery={deliveryView({ pullRequest: null })}
        controller={controllerFor()}
      />,
    );
    expect(
      screen.queryByRole('button', { name: '创建 PR/MR' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '刷新 PR/MR 状态' }),
    ).not.toBeInTheDocument();
  });
});

describe('WorkflowDeliveryRepairBatches', () => {
  it('lists repair batches, and renders nothing when there are none', () => {
    const { rerender } = render(
      <WorkflowDeliveryRepairBatches repairBatches={[]} />,
    );
    expect(
      screen.queryByTestId('delivery-repair-batches'),
    ).not.toBeInTheDocument();

    rerender(
      <WorkflowDeliveryRepairBatches
        repairBatches={[
          {
            repairId: 'repair-1',
            kind: 'acceptance',
            reason: '验收项 AC-01 被驳回：截图不清晰',
            acceptanceIds: ['AC-01'],
            candidateDigest: candidate.digest,
            attempt: 2,
            status: 'queued',
            createdAt: '2026-12-17T03:55:00.000Z',
          },
        ]}
      />,
    );
    expect(screen.getByText('修复批次记录（1）')).toBeInTheDocument();
    expect(screen.getByText('验收修复 · 排队中')).toBeInTheDocument();
    expect(
      screen.getByText('验收项 AC-01 被驳回：截图不清晰'),
    ).toBeInTheDocument();
    expect(screen.getByText(/关联验收 AC-01/)).toBeInTheDocument();
  });
});

describe('WorkflowDeliverySection release actions', () => {
  it('disables every release action while a request is in flight', () => {
    const busyView = deliveryView({
      allowedActions: {
        ...actionsOff,
        deploy: true,
        rollbackDeployment: true,
        decideAcceptance: true,
        archive: true,
        refreshPullRequest: true,
      },
    });
    const { rerender } = render(
      <WorkflowDeliverySection
        controller={controllerFor({
          delivery: busyView,
          actionBusy: true,
          busyAction: 'deploy',
        })}
      />,
    );
    for (const name of [
      '部署到测试环境',
      '回滚测试部署',
      '通过验收项 AC-01',
      '驳回验收项 AC-02',
      '归档交付证据',
      '刷新 PR/MR 状态',
      '刷新合并校验',
    ]) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }

    rerender(
      <WorkflowDeliverySection
        controller={controllerFor({
          delivery: deliveryView({
            pullRequest: null,
            mergeCheck: {
              ready: false,
              blockers: ['尚未创建 PR/MR'],
              candidateDigest: candidate.digest,
            },
            allowedActions: { ...actionsOff, createPullRequest: true },
          }),
          actionBusy: true,
          busyAction: 'createPullRequest',
        })}
      />,
    );
    expect(screen.getByRole('button', { name: '创建 PR/MR' })).toBeDisabled();
  });

  it('keeps the release panel free of automatic merge or production deployment buttons', () => {
    render(
      <WorkflowDeliverySection
        controller={controllerFor({
          delivery: deliveryView({
            allowedActions: {
              ...actionsOff,
              deploy: true,
              rollbackDeployment: true,
              decideAcceptance: true,
              archive: true,
              createPullRequest: true,
              refreshPullRequest: true,
            },
          }),
        })}
      />,
    );
    expect(
      screen.queryByRole('button', {
        name: /自动合并|立即合并|合并 PR|部署到生产|生产部署|发布到生产/,
      }),
    ).not.toBeInTheDocument();
    // 测试部署按钮明确限定测试环境，而不是生产。
    expect(
      screen.getByRole('button', { name: '部署到测试环境' }),
    ).toBeInTheDocument();
  });
});
