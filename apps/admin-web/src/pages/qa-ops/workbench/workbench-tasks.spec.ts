import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildWorkbenchTasks,
  classifyWorkbenchTaskReadError,
  getWorkbenchTaskPollDelay,
  mapWorkbenchTaskStatus,
  useWorkbenchTasks,
} from './workbench-tasks';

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
    ['waiting_human_input', 'input'],
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['budget_exceeded', 'failed'],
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
            {
              sequence: 2,
              eventType: 'tool.result',
              createdAt: '2026-11-24T00:00:01.000Z',
              payload: { output: 'debug' },
            },
          ],
          role: 'frontend',
          taskType: 'code',
          parentTaskId: 'parent-task',
          outputArtifactId: 'artifact-output',
          verification: {
            checkedAt: '2026-11-24T00:00:00.000Z',
            diff: { added: [], modified: [], deleted: [] },
            checks: {
              lint: { status: 'passed', command: 'pnpm lint', exitCode: 0, output: '' },
              test: { status: 'not_run', command: null, exitCode: null, output: '' },
              build: { status: 'not_applicable', command: null, exitCode: null, output: '' },
            },
          },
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
    expect(tasks[0]).toMatchObject({
      role: 'frontend',
      taskType: 'code',
      parentTaskId: 'parent-task',
      outputArtifactId: 'artifact-output',
      verification: expect.objectContaining({
        checks: expect.objectContaining({ lint: expect.objectContaining({ status: 'passed' }) }),
      }),
    });
    expect(JSON.stringify(tasks)).not.toContain('do-not-render');
  });

  it('maps the backend workflow stage results and revision history', () => {
    const task = buildWorkbenchTasks({
      threadId: 'thread-a',
      workflow: {
        threadId: 'thread-a',
        status: 'running',
        currentRole: 'frontend',
        stageIndex: 2,
        stepCount: 3,
        maxSteps: 5,
        pendingApprovalRoles: ['frontend'],
        revisionNumber: 2,
        results: {
          frontend: {
            role: 'frontend',
            revision: 2,
            reviewStatus: 'pending',
            summary: '前端阶段摘要',
            deliverables: [],
            lowCodeSchemas: [],
            claims: [],
            evidence: [],
            evidenceCoverage: 0,
            issues: [],
            downstreamRisks: [],
            riskLevel: 'low',
            toolExecutions: [{ tool: 'workspace', status: 'success', durationMs: 1250, evidenceCount: 0 }],
            readyForApproval: true,
            completedAt: '2026-11-24T01:00:00.000Z',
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
      } as never,
    })[0];

    expect(task.workflow).toMatchObject({
      currentRole: 'frontend',
      stageIndex: 2,
      stepCount: 3,
      maxSteps: 5,
      pendingApprovalRoles: ['frontend'],
      revisionNumber: 2,
      results: { frontend: { summary: '前端阶段摘要' } },
      revisionHistory: [{ feedback: '补充输入校验' }],
    });
  });

  it('limits coding task detail requests and classifies polling delays/errors', async () => {
    let active = 0;
    let peak = 0;
    const records = Array.from({ length: 5 }, (_, index) => ({
      id: `coding-${index}`,
      threadId: 'thread-a',
      taskType: 'coding_task',
      status: 'running',
    }));
    mocks.getAgentTasks.mockResolvedValue({ data: records });
    mocks.getProductionWorkspaceCodingTask.mockImplementation(async (_threadId: string, taskId: string) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 0));
      active -= 1;
      return { data: { taskId, threadId: 'thread-a', status: 'running', events: [] } };
    });

    const { result } = renderHook(() => useWorkbenchTasks('thread-a'));
    await waitFor(() => expect(result.current.tasks).toHaveLength(5));
    expect(peak).toBeLessThanOrEqual(3);

    const activeSnapshot = {
      threadId: 'thread-a',
      tasks: [result.current.tasks[0]],
      loading: false,
    };
    expect(getWorkbenchTaskPollDelay(activeSnapshot, 'thread-a', 'visible')).toBe(2_500);
    expect(getWorkbenchTaskPollDelay(activeSnapshot, 'thread-a', 'hidden')).toBe(30_000);
    expect(getWorkbenchTaskPollDelay(activeSnapshot, 'thread-a', 'visible', 2)).toBe(10_000);
    expect(classifyWorkbenchTaskReadError({ status: 404 }, false)).toContain('404');
    expect(classifyWorkbenchTaskReadError({ response: { status: 403 } }, false)).toContain('无权');
  });

  it('stops scheduled polling after all returned tasks reach terminal states', () => {
    const terminalTask = buildWorkbenchTasks({
      threadId: 'thread-a',
      agentTasks: [{ id: 'done', threadId: 'thread-a', taskType: 'workflow_role', status: 'completed' }],
    })[0];
    const terminalSnapshot = {
      threadId: 'thread-a',
      tasks: [terminalTask],
      loading: false,
    };
    expect(getWorkbenchTaskPollDelay(terminalSnapshot, 'thread-a', 'visible')).toBeUndefined();
    expect(getWorkbenchTaskPollDelay(terminalSnapshot, 'thread-a', 'visible', 1)).toBe(30_000);
    expect(getWorkbenchTaskPollDelay({
      ...terminalSnapshot,
      tasks: [{ ...terminalTask, rawStatus: 'budget_exceeded' }],
    }, 'thread-a', 'visible')).toBeUndefined();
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
    expect(mocks.getAgentTasks).toHaveBeenCalledWith('thread-old', expect.any(AbortSignal));
    expect(mocks.getAgentTasks).toHaveBeenCalledWith('thread-new', expect.any(AbortSignal));
    expect(mocks.getAgentTasks.mock.calls[0][1].aborted).toBe(true);
  });

  it('keeps tasks from an unavailable source while updating the other source', async () => {
    mocks.getAgentTasks.mockResolvedValueOnce({
      data: [{ id: 'role-task', threadId: 'thread-a', status: 'running' }],
    }).mockRejectedValueOnce(new Error('request failed'));
    mocks.getProductionWorkflow
      .mockResolvedValueOnce({ data: workflow('thread-a') })
      .mockResolvedValueOnce({ data: workflow('thread-a', 'completed') });
    const { result } = renderHook(() => useWorkbenchTasks('thread-a'));
    await waitFor(() => expect(result.current.tasks).toHaveLength(2));

    await act(async () => result.current.refresh());
    expect(result.current.error).toBeDefined();
    expect(result.current.tasks.find((task) => task.id === 'role-task')?.status).toBe('running');
    expect(result.current.tasks.find((task) => task.source === 'workflow')?.status).toBe('completed');
  });

  it('does not refresh the old thread after an action resolves following a thread switch', async () => {
    let resolveRetry!: () => void;
    mocks.getAgentTasks.mockImplementation((threadId: string) =>
      Promise.resolve({
        data: threadId === 'thread-old'
          ? [{
              id: 'old-task',
              threadId,
              taskType: 'workflow_role',
              status: 'failed',
            }]
          : [{
              id: 'new-task',
              threadId,
              taskType: 'workflow_role',
              status: 'running',
            }],
      }),
    );
    mocks.retryAgentTask.mockImplementation(
      () => new Promise<void>((resolve) => { resolveRetry = resolve; }),
    );

    const { result, rerender } = renderHook(
      ({ activeThread }) => useWorkbenchTasks(activeThread),
      { initialProps: { activeThread: 'thread-old' as string | undefined } },
    );
    await waitFor(() => expect(result.current.tasks.map((task) => task.id)).toContain('old-task'));
    const oldTask = result.current.tasks[0];
    let actionPromise!: Promise<void>;
    act(() => {
      actionPromise = result.current.runAction(oldTask, 'retry');
    });
    await waitFor(() => expect(mocks.retryAgentTask).toHaveBeenCalledWith('old-task'));

    rerender({ activeThread: 'thread-new' });
    await waitFor(() => expect(result.current.tasks.map((task) => task.id)).toContain('new-task'));
    const oldThreadRequestCount = mocks.getAgentTasks.mock.calls.filter(
      ([threadId]) => threadId === 'thread-old',
    ).length;

    await act(async () => {
      resolveRetry();
      await actionPromise;
    });

    expect(mocks.getAgentTasks.mock.calls.filter(([threadId]) => threadId === 'thread-old'))
      .toHaveLength(oldThreadRequestCount);
    expect(result.current.threadId).toBe('thread-new');
    expect(result.current.tasks.some((task) => task.id === 'new-task')).toBe(true);
    expect(result.current.tasks.every((task) => task.threadId === 'thread-new')).toBe(true);
  });

  it('skips detail fetches for terminal coding tasks on later polls', async () => {
    mocks.getAgentTasks.mockResolvedValue({
      data: [
        {
          id: 'coding-done',
          threadId: 'thread-a',
          taskType: 'coding_task',
          status: 'completed',
        },
        {
          id: 'coding-run',
          threadId: 'thread-a',
          taskType: 'coding_task',
          status: 'running',
        },
      ],
    });
    mocks.getProductionWorkspaceCodingTask.mockImplementation(
      async (_threadId: string, taskId: string) => ({
        data: {
          taskId,
          threadId: 'thread-a',
          status: taskId === 'coding-done' ? 'completed' : 'running',
          attempt: 1,
          lastCompletedStep: 1,
          summary: null,
          error: null,
          events: [],
          updatedAt: '2026-11-24T00:00:00.000Z',
          runId: null,
        },
      }),
    );

    const { result } = renderHook(() => useWorkbenchTasks('thread-a'));
    await waitFor(() => expect(result.current.tasks.length).toBeGreaterThanOrEqual(2));
    expect(mocks.getProductionWorkspaceCodingTask).toHaveBeenCalledTimes(2);

    await act(async () => result.current.refresh());
    expect(
      mocks.getProductionWorkspaceCodingTask.mock.calls.filter(
        ([, taskId]) => taskId === 'coding-done',
      ),
    ).toHaveLength(1);
    expect(
      mocks.getProductionWorkspaceCodingTask.mock.calls.filter(
        ([, taskId]) => taskId === 'coding-run',
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('schedules continuous polls while tasks are active and stops when terminal', async () => {
    vi.useFakeTimers();
    mocks.getAgentTasks.mockResolvedValue({
      data: [{
        id: 'role-task',
        threadId: 'thread-a',
        taskType: 'workflow_role',
        status: 'running',
      }],
    });
    mocks.getProductionWorkflow.mockResolvedValue({
      data: workflow('thread-a', 'running'),
    });

    const { result, unmount } = renderHook(() => useWorkbenchTasks('thread-a'));
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.tasks.length).toBeGreaterThan(0);
      const afterFirst = mocks.getAgentTasks.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_500);
      });
      expect(mocks.getAgentTasks.mock.calls.length).toBeGreaterThan(afterFirst);

      mocks.getAgentTasks.mockResolvedValue({
        data: [{
          id: 'role-task',
          threadId: 'thread-a',
          taskType: 'workflow_role',
          status: 'completed',
        }],
      });
      mocks.getProductionWorkflow.mockResolvedValue({
        data: workflow('thread-a', 'completed'),
      });
      await act(async () => {
        await result.current.refresh();
      });
      // A timer scheduled before the terminal refresh may still fire once.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_500);
      });
      const afterTerminal = mocks.getAgentTasks.mock.calls.length;
      expect(getWorkbenchTaskPollDelay(
        {
          threadId: 'thread-a',
          tasks: result.current.tasks,
          loading: false,
        },
        'thread-a',
        'visible',
      )).toBeUndefined();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(mocks.getAgentTasks.mock.calls.length).toBe(afterTerminal);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });
});
