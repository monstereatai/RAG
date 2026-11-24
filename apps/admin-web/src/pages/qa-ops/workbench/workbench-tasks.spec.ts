import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWorkbenchTasks, mapWorkbenchTaskStatus, useWorkbenchTasks } from './workbench-tasks';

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

const workflow = (threadId: string, status = 'running') => ({
  threadId,
  status,
  currentRole: 'frontend',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAgentTasks.mockResolvedValue({ data: [] });
  mocks.getProductionWorkflow.mockResolvedValue({ data: null });
  mocks.getProductionWorkspaceCodingTask.mockResolvedValue({ data: null });
});

describe('workbench task adapter', () => {
  it.each([
    ['pending', 'queued'],
    ['running', 'running'],
    ['pending_approval', 'approval'],
    ['waiting_review', 'approval'],
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
    ['server_new_status', 'unknown'],
  ] as const)('maps %s to %s', (raw, mapped) => {
    expect(mapWorkbenchTaskStatus(raw)).toBe(mapped);
  });

  it('keeps only current-thread tasks and drops event payloads', () => {
    const tasks = buildWorkbenchTasks({
      threadId: 'thread-a',
      agentTasks: [
        {
          id: 'agent-a',
          threadId: 'thread-a',
          taskType: 'workflow_role',
          title: '前端任务',
          status: 'failed',
          errorMessage: '构建失败',
        },
        {
          id: 'agent-b',
          threadId: 'thread-b',
          taskType: 'workflow_role',
          title: '其他会话任务',
          status: 'running',
        },
      ],
      codingTasks: [
        {
          taskId: 'coding-a',
          threadId: 'thread-a',
          runId: null,
          status: 'running',
          attempt: 1,
          lastCompletedStep: 2,
          summary: '正在验证',
          error: null,
          events: [
            {
              sequence: 1,
              eventType: 'task.started',
              createdAt: '2026-11-24T00:00:00.000Z',
              payload: { secret: 'do-not-render' },
            },
          ],
          updatedAt: '2026-11-24T00:00:00.000Z',
        },
      ],
      workflow: workflow('thread-b') as never,
    });

    expect(tasks.map((task) => task.id)).toEqual(['coding-a', 'agent-a']);
    expect(tasks[0].eventTypes).toEqual([
      {
        sequence: 1,
        type: 'task.started',
        createdAt: '2026-11-24T00:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(tasks)).not.toContain('do-not-render');
  });

  it('ignores status responses that arrive after switching threads', async () => {
    let resolveOld!: (value: unknown) => void;
    mocks.getAgentTasks.mockImplementation((threadId: string) =>
      threadId === 'thread-old'
        ? new Promise((resolve) => {
            resolveOld = resolve;
          })
        : Promise.resolve({
            data: [
              {
                id: 'new-task',
                threadId: 'thread-new',
                taskType: 'workflow_role',
                title: '新会话任务',
                status: 'running',
              },
            ],
          }),
    );
    mocks.getProductionWorkflow.mockImplementation((threadId: string) =>
      Promise.resolve({ data: workflow(threadId) }),
    );

    const { result, rerender } = renderHook(
      ({ activeThread }) => useWorkbenchTasks(activeThread),
      { initialProps: { activeThread: 'thread-old' as string | undefined } },
    );
    rerender({ activeThread: 'thread-new' });
    await waitFor(() => expect(result.current.tasks.map((task) => task.id)).toContain('new-task'));
    await act(async () => {
      resolveOld({ data: [] });
      await Promise.resolve();
    });

    expect(result.current.threadId).toBe('thread-new');
    expect(result.current.tasks.map((task) => task.threadId)).toEqual([
      'thread-new',
      'thread-new',
    ]);
    expect(mocks.getAgentTasks).toHaveBeenCalledWith('thread-old');
    expect(mocks.getAgentTasks).toHaveBeenCalledWith('thread-new');
  });
});
