import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskProgressPanel } from './task-progress-panel';

const mocks = vi.hoisted(() => ({
  cancelProductionWorkflow: vi.fn(),
  getAgentTasks: vi.fn(),
  getProductionWorkflow: vi.fn(),
  resumeProductionWorkflow: vi.fn(),
  retryAgentTask: vi.fn(),
  cancelProductionWorkspaceCodingTask: vi.fn(),
  getProductionWorkspaceCodingTask: vi.fn(),
  resumeProductionWorkspaceCodingTask: vi.fn(),
  reviewProductionWorkspaceCodingTask: vi.fn(),
  downloadProductionWorkspaceCodingTaskLogs: vi.fn(),
  downloadProductionWorkspaceCodingTaskReport: vi.fn(),
}));

vi.mock('../../agent-ops/service', () => ({
  cancelProductionWorkflow: mocks.cancelProductionWorkflow,
  getAgentTasks: mocks.getAgentTasks,
  getProductionWorkflow: mocks.getProductionWorkflow,
  resumeProductionWorkflow: mocks.resumeProductionWorkflow,
  retryAgentTask: mocks.retryAgentTask,
  unwrapData: (value: unknown) =>
    value && typeof value === 'object' && 'data' in value
      ? (value as { data: unknown }).data
      : value,
}));

vi.mock('../../agent-ops/workspace-service', () => ({
  cancelProductionWorkspaceCodingTask: mocks.cancelProductionWorkspaceCodingTask,
  getProductionWorkspaceCodingTask: mocks.getProductionWorkspaceCodingTask,
  resumeProductionWorkspaceCodingTask: mocks.resumeProductionWorkspaceCodingTask,
  reviewProductionWorkspaceCodingTask: mocks.reviewProductionWorkspaceCodingTask,
  downloadProductionWorkspaceCodingTaskLogs: mocks.downloadProductionWorkspaceCodingTaskLogs,
  downloadProductionWorkspaceCodingTaskReport: mocks.downloadProductionWorkspaceCodingTaskReport,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.downloadProductionWorkspaceCodingTaskLogs.mockResolvedValue({
    ok: true,
    blob: async () => new Blob(['logs']),
  });
  mocks.downloadProductionWorkspaceCodingTaskReport.mockResolvedValue({
    ok: true,
    blob: async () => new Blob(['report']),
  });
  mocks.getAgentTasks.mockResolvedValue({
    data: [
      {
        id: 'retry-task',
        threadId: 'thread-a',
        taskType: 'workflow_role',
        title: '失败的 Agent 子任务',
        status: 'failed',
        resultSummary: '生成中断',
        updatedAt: '2026-11-24T00:00:01.000Z',
      },
      {
        id: 'coding-task',
        threadId: 'thread-a',
        taskType: 'coding_task',
        title: 'Coding task',
        status: 'waiting_review',
      },
    ],
  });
  mocks.getProductionWorkflow.mockResolvedValue({
    data: {
      threadId: 'thread-a',
      status: 'pending_approval',
      brief: '搭建管理页',
      currentRole: 'frontend',
      stageIndex: 2,
      stepCount: 3,
      maxSteps: 5,
      pendingApprovalRoles: ['frontend'],
      revisionNumber: 2,
      results: {
        frontend: {
          role: 'frontend',
          reviewStatus: 'approved',
          summary: '前端阶段摘要',
          completedAt: '2026-11-24T01:00:00.000Z',
          toolExecutions: [
            { tool: 'workspace', status: 'success', durationMs: 1250, evidenceCount: 0 },
          ],
        },
      },
      revisionHistory: [{
        revision: 1,
        rejectedAt: '2026-11-23T23:00:00.000Z',
        feedback: '补充输入校验',
        rejectedRoles: ['frontend'],
        staleRoles: [],
        revisedAt: '2026-11-24T00:00:00.000Z',
        rerunRoles: ['frontend'],
        results: {},
      }],
    },
  });
  mocks.getProductionWorkspaceCodingTask.mockResolvedValue({
    data: {
      taskId: 'coding-task',
      threadId: 'thread-a',
      status: 'waiting_review',
      attempt: 2,
      lastCompletedStep: 3,
      summary: '等待审阅',
      error: null,
      updatedAt: '2026-11-24T00:00:00.000Z',
      verification: {
        artifactId: 'artifact-report',
        artifactVersion: '2',
        checks: [
          {
            name: 'lint',
            status: 'failed',
            exitCode: 1,
            summary: 'Lint 未通过',
            logPreview: '真实 lint 日志',
            logRef: 'log-ref',
          },
          {
            name: 'test',
            status: 'not_run',
            exitCode: null,
            summary: '未运行',
            logPreview: null,
            logRef: null,
          },
          {
            name: 'build',
            status: 'not_applicable',
            exitCode: null,
            summary: '不适用',
            logPreview: null,
            logRef: null,
          },
        ],
        diagnosis: '测试诊断说明',
        review: {
          reviewId: 'review-a',
          reviewerUserId: 'reviewer-123',
          reviewedAt: '2026-11-24T00:01:00.000Z',
          decision: 'rejected',
          comment: '需要补充验证证据',
          qaTaskId: 'coding-task',
          artifactId: 'artifact-report',
          qaReportArtifactId: 'artifact-report',
          artifactVersion: '2',
          remediationArtifactId: null,
          remediationTaskId: null,
        },
        evidenceRefs: [],
        suggestedFixes: ['修复 lint 错误'],
        requiresHumanReview: true,
        status: 'failed',
        summary: '验证失败摘要',
        parentRunId: null,
        traceId: 'trace-a',
        createdAt: '2026-11-24T00:00:00.000Z',
        updatedAt: '2026-11-24T00:00:00.000Z',
      },
      events: [
        {
          sequence: 1,
          eventType: 'task.started',
          createdAt: '2026-11-24T00:00:00.000Z',
          payload: { token: 'sensitive-event-token' },
        },
      ],
    },
  });
});

describe('TaskProgressPanel', () => {
  it('shows real workflow/coding states, omits event payloads, and calls workflow approval', async () => {
    const onWorkflowDetected = vi.fn();
    const onTasksChange = vi.fn();
    render(
      <TaskProgressPanel
        onWorkflowDetected={onWorkflowDetected}
        onTasksChange={onTasksChange}
        threadId="thread-a"
      />,
    );

    expect(await screen.findByText('产研工作流')).toBeInTheDocument();
    await waitFor(() => expect(onWorkflowDetected).toHaveBeenCalledWith(true));
    const workflowCard = screen.getByText('产研工作流').closest('article');
    const codingCard = screen.getByText('工作区编码任务').closest('article');
    expect(workflowCard && within(workflowCard).getByText('等待处理')).toBeInTheDocument();
    expect(codingCard && within(codingCard).getByText('等待处理')).toBeInTheDocument();
    expect(screen.getByText('工作区编码任务')).toBeInTheDocument();
    expect(screen.getByText('等待审阅')).toBeInTheDocument();
    expect(screen.getByText('验证中心')).toBeInTheDocument();
    expect(screen.getByText('Lint 未通过')).toBeInTheDocument();
    expect(screen.getByText('测试诊断说明')).toBeInTheDocument();
    expect(screen.getByText('审核人 reviewer-123')).toBeInTheDocument();
    expect(screen.getByText('需要补充验证证据')).toBeInTheDocument();
    expect(screen.getByText('前端阶段摘要')).toBeInTheDocument();
    expect(screen.getByText('workspace · success · 1250 ms')).toBeInTheDocument();
    fireEvent.click(screen.getByText('修订记录（1）'));
    expect(screen.getByText('补充输入校验')).toBeInTheDocument();
    expect(screen.queryByText('sensitive-event-token')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(onTasksChange).toHaveBeenCalledWith(
        'thread-a',
        expect.arrayContaining([expect.objectContaining({ id: 'retry-task' })]),
      ),
    );

    fireEvent.click(screen.getAllByRole('button', { name: '批准' })[1]);
    fireEvent.click(screen.getByRole('button', { name: '确认批准' }));
    await waitFor(() =>
      expect(mocks.resumeProductionWorkflow).toHaveBeenCalledWith('thread-a', {
        approval: 'approved',
        feedback: undefined,
      }),
    );
    if (codingCard) fireEvent.click(within(codingCard).getByRole('button', { name: '打开任务' }));
    fireEvent.click(await screen.findByRole('button', { name: '下载验证报告' }));
    await waitFor(() =>
      expect(mocks.downloadProductionWorkspaceCodingTaskReport).toHaveBeenCalledWith(
        'thread-a',
        'coding-task',
      ),
    );
  });

  it('retries a failed Agent task through its existing service', async () => {
    render(<TaskProgressPanel threadId="thread-a" />);
    expect(await screen.findByText('失败的 Agent 子任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(mocks.retryAgentTask).toHaveBeenCalledWith('retry-task'));
  });

  it('shows a light empty state without a thread', () => {
    render(<TaskProgressPanel />);
    expect(screen.getByText('选择会话后显示关联任务。')).toBeInTheDocument();
    expect(mocks.getAgentTasks).not.toHaveBeenCalled();
  });

  it('requires an approval confirmation and a non-empty rejection reason', async () => {
    const resume = vi.fn().mockResolvedValue({ data: null });
    mocks.resumeProductionWorkflow.mockImplementation(resume);
    render(<TaskProgressPanel threadId="thread-a" />);
    const workflowCard = (await screen.findByText('产研工作流')).closest('article');
    if (!workflowCard) throw new Error('workflow task card is missing');
    fireEvent.click(within(workflowCard).getByRole('button', { name: '驳回' }));
    const confirmReject = screen.getByRole('button', { name: '确认驳回' });
    expect(confirmReject).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: '驳回原因' }), {
      target: { value: '验证结论不完整' },
    });
    fireEvent.click(confirmReject);
    await waitFor(() =>
      expect(resume).toHaveBeenCalledWith('thread-a', {
        approval: 'rejected',
        feedback: '验证结论不完整',
      }),
    );
  });

  it('opens multiple task tabs, keeps tasks when a tab is closed, and filters real statuses', async () => {
    render(<TaskProgressPanel threadId="thread-a" />);
    const failedCard = (await screen.findByText('失败的 Agent 子任务')).closest('article');
    if (!failedCard) throw new Error('failed task card is missing');
    fireEvent.click(within(failedCard).getByRole('button', { name: '打开任务' }));
    const codingCard = (await screen.findByText('工作区编码任务')).closest('article');
    if (!codingCard) throw new Error('coding task card is missing');
    fireEvent.click(within(codingCard).getByRole('button', { name: '打开任务' }));

    expect(screen.getByRole('tab', { name: /失败的 Agent 子任务/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /工作区编码任务/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭 失败的 Agent 子任务 标签' }));
    expect(screen.getByText('失败的 Agent 子任务')).toBeInTheDocument();
    expect(mocks.getAgentTasks).toHaveBeenCalledWith('thread-a', expect.any(AbortSignal));

    expect(screen.getByLabelText('按任务来源筛选')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '失败 (1)' }));
    expect(screen.getByText('失败的 Agent 子任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '待审批 (2)' }));
    expect(screen.queryByText('失败的 Agent 子任务')).not.toBeInTheDocument();
  });

  it('notifies when a search task target is missing and consumes the request', async () => {
    const onSearchSelectionConsumed = vi.fn();
    render(
      <TaskProgressPanel
        threadId="thread-a"
        selectedTaskKey="missing-task"
        searchRequestId={88}
        onSearchSelectionConsumed={onSearchSelectionConsumed}
      />,
    );
    expect(await screen.findByText('搜索目标任务已不存在或已结束，任务列表已更新。')).toBeInTheDocument();
    expect(onSearchSelectionConsumed).toHaveBeenCalledWith(88);
  });
});
