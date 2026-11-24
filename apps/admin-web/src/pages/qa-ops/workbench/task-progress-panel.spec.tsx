import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAgentTasks.mockResolvedValue({
    data: [
      {
        id: 'retry-task',
        threadId: 'thread-a',
        taskType: 'workflow_role',
        title: '失败的 Agent 子任务',
        status: 'failed',
        resultSummary: '生成中断',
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
    data: { threadId: 'thread-a', status: 'pending_approval', brief: '搭建管理页' },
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
    expect(screen.getAllByText('等待处理')).toHaveLength(2);
    expect(screen.getByText('工作区编码任务')).toBeInTheDocument();
    expect(screen.getByText('等待审阅')).toBeInTheDocument();
    expect(screen.queryByText('sensitive-event-token')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(onTasksChange).toHaveBeenCalledWith(
        'thread-a',
        expect.arrayContaining([expect.objectContaining({ id: 'retry-task' })]),
      ),
    );

    fireEvent.click(screen.getAllByRole('button', { name: '批准' })[1]);
    await waitFor(() =>
      expect(mocks.resumeProductionWorkflow).toHaveBeenCalledWith('thread-a', {
        approval: 'approved',
      }),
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
});
