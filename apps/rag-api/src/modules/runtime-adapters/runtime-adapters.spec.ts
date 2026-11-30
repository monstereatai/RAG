import {
  RuntimeAdapterError,
  type RuntimeEvent,
} from './runtime-adapter.contract';
import { RagRuntimeAdapter } from './rag-runtime.adapter';
import { LoopRuntimeAdapter } from './loop-runtime.adapter';
import { WorkflowRuntimeAdapter } from './workflow-runtime.adapter';
import { CodingTaskRuntimeAdapter } from './coding-task-runtime.adapter';
import { RuntimeAdapterRegistryService } from './runtime-adapter.registry';
import { AgentLoopResumeError } from '../agent-loop/agent-loop.types';

describe('RuntimeAdapters & RuntimeAdapterRegistryService (I01)', () => {
  const actor = {
    userId: 'user-1',
    tenantId: 'tenant-1',
    threadId: 'thread-1',
  };

  function createHarness() {
    const chatService = {
      chat: jest.fn(
        (
          _dto: unknown,
          _userId: string,
          onEvent?: (event: { type: string; data: unknown }) => void,
        ) => {
          onEvent?.({ type: 'token', data: { text: 'hello' } });
          return Promise.resolve({
            answer: 'rag-answer',
            threadId: 'thread-1',
            runId: 'run-rag-1',
            references: [],
            executionState: {
              phase: 'completed',
              consumedSteps: 1,
              consumedToolCalls: 0,
              paused: false,
            },
          });
        },
      ),
      resume: jest.fn().mockResolvedValue({
        answer: 'rag-resumed',
        threadId: 'thread-1',
        runId: 'run-rag-1',
        references: [],
        executionState: {
          phase: 'completed',
          consumedSteps: 2,
          consumedToolCalls: 1,
          paused: false,
        },
      }),
    };

    const agentRuns = {
      findLatestByThread: jest.fn().mockResolvedValue({ id: 'run-rag-1' }),
      get: jest.fn((runId: string) =>
        Promise.resolve({
          id: runId,
          threadId: 'thread-1',
          status: 'waiting_approval',
          resultSummary: 'awaiting human approval',
          events: [
            {
              id: 'ev-1',
              sequence: 1,
              eventType: 'run.waiting_approval',
              actor: 'auto',
              createdAt: new Date('2026-11-30T08:00:00.000Z'),
              payload: { tool: 'write_file' },
            },
          ],
        }),
      ),
      cancel: jest.fn((runId: string, reason?: string) =>
        Promise.resolve({
          id: runId,
          threadId: 'thread-1',
          status: 'cancelled',
          cancelReason: reason ?? '用户取消运行',
        }),
      ),
      cancelActiveForThread: jest.fn().mockResolvedValue({
        id: 'run-rag-1',
        threadId: 'thread-1',
        status: 'cancelled',
        cancelReason: 'thread cancelled',
      }),
    };

    const agentLoop = {
      run: jest.fn().mockResolvedValue({
        status: 'budget_exceeded',
        state: { step: 3 },
        steps: 3,
        toolCalls: 2,
        terminationReason: 'max steps reached',
      }),
      resume: jest.fn().mockResolvedValue({
        status: 'completed',
        state: { step: 4 },
        output: { ok: true },
        steps: 4,
        toolCalls: 2,
        terminationReason: 'completed',
      }),
    };

    const runtimeEvents = {
      list: jest.fn().mockResolvedValue([
        {
          id: 'loop-ev-1',
          sequence: 1,
          eventType: 'agent.loop.completed',
          actor: 'loop-actor',
          createdAt: new Date('2026-11-30T08:01:00.000Z'),
          payload: { steps: 2 },
        },
      ]),
    };

    const redis = {
      isEnabled: jest.fn(() => true),
      setRequiredOrThrow: jest.fn().mockResolvedValue('OK'),
    };

    const workflowService = {
      startAsync: jest.fn().mockResolvedValue({
        threadId: 'thread-wf-1',
        runId: 'run-wf-1',
        status: 'running',
      }),
      start: jest.fn().mockResolvedValue({
        threadId: 'thread-wf-1',
        runId: 'run-wf-1',
        status: 'completed',
      }),
      status: jest.fn().mockResolvedValue({
        threadId: 'thread-wf-1',
        runId: 'run-wf-1',
        status: 'pending_approval',
      }),
      cancel: jest.fn().mockResolvedValue({
        threadId: 'thread-wf-1',
        runId: 'run-wf-1',
        status: 'cancelled',
      }),
      resumeAsync: jest.fn().mockResolvedValue({
        threadId: 'thread-wf-1',
        runId: 'run-wf-1',
        status: 'revision_required',
      }),
      resume: jest.fn().mockResolvedValue({
        threadId: 'thread-wf-1',
        runId: 'run-wf-1',
        status: 'completed',
      }),
    };

    const codingTaskService = {
      submit: jest.fn().mockResolvedValue({
        taskId: 'task-code-1',
        runId: 'run-code-1',
        status: 'queued',
      }),
      get: jest.fn().mockResolvedValue({
        taskId: 'task-code-1',
        runId: 'run-code-1',
        threadId: 'thread-1',
        status: 'waiting_review',
        summary: 'QA ready for review',
        events: [],
      }),
      cancel: jest.fn().mockResolvedValue({
        taskId: 'task-code-1',
        runId: 'run-code-1',
        status: 'cancelled',
      }),
      resume: jest.fn().mockResolvedValue({
        taskId: 'task-code-1',
        runId: 'run-code-1',
        status: 'queued',
      }),
    };

    const ragAdapter = new RagRuntimeAdapter(
      chatService as never,
      agentRuns as never,
    );
    const loopAdapter = new LoopRuntimeAdapter(
      agentLoop as never,
      runtimeEvents as never,
      redis as never,
      undefined,
    );
    const workflowAdapter = new WorkflowRuntimeAdapter(
      workflowService as never,
    );
    const codingTaskAdapter = new CodingTaskRuntimeAdapter(
      codingTaskService as never,
    );

    const registry = new RuntimeAdapterRegistryService(
      ragAdapter,
      loopAdapter,
      workflowAdapter,
      codingTaskAdapter,
    );

    return {
      registry,
      chatService,
      agentRuns,
      agentLoop,
      runtimeEvents,
      redis,
      workflowService,
      codingTaskService,
    };
  }

  it('invokes rag adapter uniformly for start, status, resume, and cancel while forwarding stream events', async () => {
    const { registry, chatService, agentRuns } = createHarness();
    const streamed: RuntimeEvent[] = [];

    const startRes = await registry.start({
      actor,
      requiredCapabilities: ['streaming', 'approvalGate'],
      onEvent: (ev) => streamed.push(ev),
      payload: { query: '什么是企业数字员工？' },
    });

    expect(startRes.executor).toBe('rag');
    expect(startRes.status).toBe('completed');
    expect(startRes.rawStatus).toBe('completed');
    expect(startRes.runId).toBe('run-rag-1');
    expect(streamed).toEqual([
      { eventType: 'token', payload: { text: 'hello' } },
    ]);
    expect(chatService.chat).toHaveBeenCalledTimes(1);

    const statusRes = await registry.status('rag', {
      actor,
      threadId: 'thread-1',
    });
    expect(statusRes.status).toBe('waiting_approval');
    expect(statusRes.rawStatus).toBe('waiting_approval');
    expect(statusRes.events).toHaveLength(1);

    const resumeRes = await registry.resume('rag', {
      actor,
      threadId: 'thread-1',
      payload: { approval: 'approved' },
    });
    expect(resumeRes.status).toBe('completed');

    const cancelRes = await registry.cancel('rag', {
      actor,
      runId: 'run-rag-1',
      reason: 'stop rag',
    });
    expect(cancelRes.status).toBe('cancelled');
    expect(agentRuns.cancel).toHaveBeenCalledWith('run-rag-1', 'stop rag');
  });

  it('preserves internal loop statuses and writes Redis cancel marker when no AgentRun exists', async () => {
    const { registry, agentLoop, redis } = createHarness();
    const decide = jest.fn();

    const startRes = await registry.start({
      actor,
      preferredExecutor: 'loop',
      payload: {
        runId: 'loop-run-1',
        initialState: { step: 0 },
        maxSteps: 3,
        maxToolCalls: 2,
        timeoutMs: 1000,
        decide,
      },
    });
    expect(startRes.executor).toBe('loop');
    expect(startRes.rawStatus).toBe('budget_exceeded');
    expect(startRes.status).toBe('failed');

    const statusRes = await registry.status('loop', {
      actor,
      threadId: 'thread-1',
      runId: 'loop-run-1',
    });
    expect(statusRes.status).toBe('completed');
    expect(statusRes.rawStatus).toBe('completed');

    const cancelRes = await registry.cancel('loop', {
      actor,
      threadId: 'thread-1',
      runId: 'loop-run-1',
      reason: 'user abort',
    });
    expect(cancelRes.status).toBe('cancelled');
    expect(redis.setRequiredOrThrow).toHaveBeenCalledWith(
      'agent-loop:cancel:thread-1:loop-run-1',
      'cancelled',
      86400,
    );

    agentLoop.resume.mockRejectedValueOnce(
      new AgentLoopResumeError('missing_checkpoint', 'no checkpoint'),
    );
    await expect(
      registry.resume('loop', {
        actor,
        threadId: 'thread-1',
        runId: 'loop-run-1',
        payload: {
          initialState: { step: 0 },
          maxSteps: 3,
          maxToolCalls: 2,
          timeoutMs: 1000,
          decide,
        },
      }),
    ).rejects.toMatchObject({
      name: 'RuntimeAdapterError',
      code: 'NOT_RESUMABLE',
      executor: 'loop',
    });
  });

  it('selects workflow for multiRoleDag and maps internal workflow states', async () => {
    const { registry, workflowService } = createHarness();

    const startRes = await registry.start({
      actor,
      requiredCapabilities: ['multiRoleDag', 'asyncQueue', 'approvalGate'],
      payload: {
        projectId: 'proj-1',
        brief: '构建企业审批模块',
      },
    });
    expect(startRes.executor).toBe('workflow');
    expect(startRes.status).toBe('running');
    expect(workflowService.startAsync).toHaveBeenCalledTimes(1);

    const statusRes = await registry.status('workflow', {
      actor,
      threadId: 'thread-wf-1',
    });
    expect(statusRes.rawStatus).toBe('pending_approval');
    expect(statusRes.status).toBe('waiting_approval');

    const resumeRes = await registry.resume('workflow', {
      actor,
      threadId: 'thread-wf-1',
      payload: { approval: 'rejected', comment: 'need tests' },
    });
    expect(resumeRes.rawStatus).toBe('revision_required');
    expect(resumeRes.status).toBe('revision_required');

    const cancelRes = await registry.cancel('workflow', {
      actor,
      threadId: 'thread-wf-1',
      reason: 'cancelled by user',
    });
    expect(cancelRes.status).toBe('cancelled');
  });

  it('selects coding_task for sandboxExecution and maps waiting_review', async () => {
    const { registry, codingTaskService } = createHarness();

    const startRes = await registry.start({
      actor,
      requiredCapabilities: ['sandboxExecution', 'asyncQueue'],
      payload: {
        artifactId: 'art-1',
        requestId: 'req-1',
        instruction: 'fix unit tests',
      },
    });
    expect(startRes.executor).toBe('coding_task');
    expect(startRes.status).toBe('queued');
    expect(startRes.taskId).toBe('task-code-1');
    expect(codingTaskService.submit).toHaveBeenCalledTimes(1);

    const statusRes = await registry.status('coding_task', {
      actor,
      threadId: 'thread-1',
      taskId: 'task-code-1',
    });
    expect(statusRes.rawStatus).toBe('waiting_review');
    expect(statusRes.status).toBe('waiting_approval');

    const resumeRes = await registry.resume('coding_task', {
      actor,
      threadId: 'thread-1',
      taskId: 'task-code-1',
    });
    expect(resumeRes.status).toBe('queued');

    const cancelRes = await registry.cancel('coding_task', {
      actor,
      threadId: 'thread-1',
      taskId: 'task-code-1',
      reason: 'abort coding',
    });
    expect(cancelRes.status).toBe('cancelled');
  });

  it('rejects unsupported capabilities by default and degrades explicitly when allowDegradation is true', async () => {
    const { registry } = createHarness();

    await expect(
      registry.start({
        actor,
        requiredCapabilities: ['streaming', 'sandboxExecution'],
        payload: { query: 'cannot satisfy both' },
      }),
    ).rejects.toMatchObject({
      name: 'RuntimeAdapterError',
      code: 'UNSUPPORTED_CAPABILITY',
    });

    await expect(
      registry.start({
        actor,
        preferredExecutor: 'loop',
        requiredCapabilities: ['multiRoleDag'],
        payload: {
          initialState: {},
          maxSteps: 2,
          maxToolCalls: 1,
          timeoutMs: 1000,
          decide: jest.fn(),
        },
      }),
    ).rejects.toBeInstanceOf(RuntimeAdapterError);

    const degradedRes = await registry.start({
      actor,
      preferredExecutor: 'rag',
      requiredCapabilities: ['streaming', 'sandboxExecution'],
      allowDegradation: true,
      payload: { query: 'fallback to rag streaming' },
    });

    expect(degradedRes.executor).toBe('rag');
    expect(degradedRes.status).toBe('completed');
    expect(degradedRes.degraded).toEqual({
      requestedCapabilities: ['streaming', 'sandboxExecution'],
      missingCapabilities: ['sandboxExecution'],
      reason: 'Preferred executor rag lacks capabilities: sandboxExecution',
    });
  });
});
