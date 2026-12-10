import type { AgentLoopInput } from '../../agent-loop/agent-loop.types';
import type {
  V2ExecutorInput,
  V2RunRecord,
} from '../contracts/orchestration-v2.types';
import { V2LoopExecutor } from './v2-loop.executor';

type TestLoopState = {
  messages: Array<{ role: 'user' | 'assistant' | 'tool'; content: string }>;
  pendingApproval?: { toolName: string; toolInput: Record<string, unknown> };
};

describe('V2LoopExecutor delegated worker runs', () => {
  it('creates an independently traceable child run for a role worker', async () => {
    const { executor, input, loop, agentRuns, events } = createHarness();
    loop.resumeIfAvailable.mockImplementation(
      (loopInput: AgentLoopInput<TestLoopState, string>) =>
        Promise.resolve(completed(loopInput.initialState)),
    );

    const result = await executor.execute(input);

    expect(agentRuns.start).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'v2_parent-run_product-analysis_a1',
        userId: 'user-1',
        tenantId: 'tenant-1',
        orchestrationParentRunId: 'parent-run',
        mode: 'agentic',
        route: 'v2_worker:product_analyst',
      }),
    );
    expect(loop.resumeIfAvailable).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'worker-run-1',
        threadId: 'v2_parent-run_product-analysis_a1',
      }),
    );
    expect(result).toMatchObject({
      status: 'completed',
      childRun: { agentRunId: 'worker-run-1', runId: 'worker-run-1' },
    });
    expect(agentRuns.finish).toHaveBeenCalledWith(
      'worker-run-1',
      expect.objectContaining({
        status: 'completed',
        route: 'v2_worker:product_analyst',
        resultSummary: '产品分析完成',
      }),
    );
    expect(
      events.some(
        (event) =>
          event.eventType === 'worker.started' &&
          event.payload?.workerRunId === 'worker-run-1',
      ),
    ).toBe(true);
  });

  it('resumes an approval-waiting child run and closes it on approval', async () => {
    const { executor, input, loop, agentRuns } = createHarness();
    loop.resumeIfAvailable.mockImplementation(
      (loopInput: AgentLoopInput<TestLoopState, string>) =>
        Promise.resolve({
          ...completed(loopInput.initialState),
          status: 'blocked',
          state: {
            ...loopInput.initialState,
            pendingApproval: { toolName: 'read_doc', toolInput: {} },
          },
          output: undefined,
          terminationReason: '等待审批',
        }),
    );

    const waiting = await executor.execute(input);
    expect(waiting.status).toBe('waiting_approval');
    expect(agentRuns.finish).toHaveBeenLastCalledWith(
      'worker-run-1',
      expect.objectContaining({ status: 'waiting_approval' }),
    );

    input.approval = 'approved';
    loop.run.mockImplementation(
      (loopInput: AgentLoopInput<TestLoopState, string>) =>
        Promise.resolve(completed(loopInput.initialState)),
    );
    const resumed = await executor.execute(input);

    expect(agentRuns.beginResume).toHaveBeenCalledWith('worker-run-1');
    expect(loop.run).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'worker-run-1' }),
    );
    expect(resumed.status).toBe('completed');
    expect(agentRuns.finish).toHaveBeenLastCalledWith(
      'worker-run-1',
      expect.objectContaining({ status: 'completed' }),
    );
  });

  it('closes a pending child run when its tool approval is rejected', async () => {
    const { executor, input, loop, agentRuns } = createHarness();
    loop.resumeIfAvailable.mockImplementation(
      (loopInput: AgentLoopInput<TestLoopState, string>) =>
        Promise.resolve({
          ...completed(loopInput.initialState),
          status: 'blocked',
          state: {
            ...loopInput.initialState,
            pendingApproval: { toolName: 'read_doc', toolInput: {} },
          },
          output: undefined,
          terminationReason: '等待审批',
        }),
    );
    await executor.execute(input);

    input.approval = 'rejected';
    input.feedback = '拒绝该操作';
    const rejected = await executor.execute(input);

    expect(rejected.status).toBe('blocked');
    expect(rejected.childRun).toMatchObject({ agentRunId: 'worker-run-1' });
    expect(agentRuns.finish).toHaveBeenLastCalledWith(
      'worker-run-1',
      expect.objectContaining({
        status: 'failed',
        errorMessage: '拒绝该操作',
      }),
    );
  });

  it('starts a new child run after a terminal worker failure is retried', async () => {
    const { executor, input, loop, agentRuns } = createHarness();
    loop.resumeIfAvailable.mockImplementationOnce(
      (loopInput: AgentLoopInput<TestLoopState, string>) =>
        Promise.resolve({
          ...completed(loopInput.initialState),
          status: 'failed',
          output: undefined,
          terminationReason: 'UPSTREAM_TIMEOUT',
        }),
    );
    const failed = await executor.execute(input);
    expect(failed.status).toBe('failed');
    input.run.taskStates[input.task.taskId].childRun = failed.childRun;
    input.run.taskStates[input.task.taskId].attempts = 2;
    loop.resumeIfAvailable.mockImplementationOnce(
      (loopInput: AgentLoopInput<TestLoopState, string>) =>
        Promise.resolve(completed(loopInput.initialState)),
    );

    const retried = await executor.execute(input);

    expect(agentRuns.start).toHaveBeenCalledTimes(2);
    expect(agentRuns.start).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: 'v2_parent-run_product-analysis_a2',
      }),
    );
    expect(retried).toMatchObject({
      status: 'completed',
      childRun: { agentRunId: 'worker-run-2', workerAttempt: 2 },
    });
  });
});

function createHarness() {
  const task = {
    taskId: 'product-analysis',
    taskType: 'analysis',
    executor: 'loop' as const,
    agentRole: 'product_analyst' as const,
    objective: '分析产品价值',
    dependsOn: [],
    workerMode: 'react' as const,
    inputRefs: [],
    input: { prompt: '分析产品价值', allowedTools: [] },
    outputSchema: {},
    retryPolicy: { maxRetries: 0, retryableErrors: [] },
    approvalPolicy: { required: false },
    status: 'pending' as const,
  };
  const run = {
    runId: 'parent-run',
    traceId: 'parent-trace',
    tenantId: 'tenant-1',
    plan: { planVersion: 1 },
    taskStates: {
      [task.taskId]: { task, attempts: 1, updatedAt: new Date().toISOString() },
    },
    budget: {
      limits: { maxSteps: 10, maxToolCalls: 5 },
      used: { steps: 0, toolCalls: 0 },
      deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    },
  } as unknown as V2RunRecord;
  const events: Array<{
    eventType: string;
    taskId?: string;
    payload?: Record<string, unknown>;
  }> = [];
  const input: V2ExecutorInput = {
    run,
    task,
    actor: {
      userId: 'user-1',
      tenantId: 'tenant-1',
      roles: ['admin'],
      departmentIds: [],
    },
    inputs: [],
    signal: new AbortController().signal,
    onCheckpoint: jest.fn((childRun) => {
      run.taskStates[task.taskId].childRun = childRun;
      return Promise.resolve();
    }),
    onChildUsage: jest.fn(),
    onEvent: jest.fn((eventType, taskId, payload) => {
      events.push({ eventType, taskId, payload });
      return Promise.resolve();
    }),
  };
  const loop = {
    run: jest.fn(),
    resumeIfAvailable: jest.fn(),
  };
  let childStatus:
    | 'running'
    | 'waiting_approval'
    | 'completed'
    | 'failed'
    | 'cancelled' = 'running';
  let startedRuns = 0;
  const agentRuns = {
    getV2ChildRunStatus: jest
      .fn()
      .mockImplementation(() => Promise.resolve(childStatus)),
    start: jest.fn().mockImplementation((options: { threadId: string }) => {
      startedRuns += 1;
      childStatus = 'running';
      return Promise.resolve({
        id: `worker-run-${startedRuns}`,
        threadId: options.threadId,
      });
    }),
    beginResume: jest.fn().mockImplementation(() => {
      childStatus = 'running';
      return Promise.resolve(undefined);
    }),
    finish: jest
      .fn()
      .mockImplementation(
        (_runId: string, update: { status?: typeof childStatus }) => {
          if (update.status) childStatus = update.status;
          return Promise.resolve(undefined);
        },
      ),
  };
  const mcp = { getMcpTools: jest.fn().mockReturnValue([]) };
  const llm = {};
  const executor = new V2LoopExecutor(
    loop as never,
    llm as never,
    mcp as never,
    agentRuns as never,
  );
  return { executor, input, loop, agentRuns, events };
}

function completed(state: TestLoopState) {
  const completedState: TestLoopState = {
    ...state,
    messages: [
      ...state.messages,
      { role: 'assistant', content: '产品分析完成' },
    ],
  };
  delete completedState.pendingApproval;
  return {
    status: 'completed',
    state: completedState,
    output: '产品分析完成',
    steps: 1,
    toolCalls: 0,
    terminationReason: 'worker_completed',
  };
}
