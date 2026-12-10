import { Logger } from '@nestjs/common';
import type {
  OrchestrationBudget,
  PlannedTask,
  V2ActorContext,
  V2ExecutorInput,
  V2ExecutorResult,
  V2RunRecord,
} from '../contracts/orchestration-v2.types';
import { V2RagExecutor } from '../executors/v2-rag.executor';
import { V2WorkflowExecutor } from '../executors/v2-workflow.executor';
import { V2DagSchedulerService } from './v2-dag-scheduler.service';

describe('V2DagSchedulerService', () => {
  it('blocks a rejected task without consuming model budget or dispatching a worker', async () => {
    const { run, actor } = createRun({
      approvalDecision: 'rejected',
      maxModelCalls: 0,
    });
    const harness = createSchedulerHarness(run);

    await execute(harness.scheduler, run, actor);

    expect(run.status).toBe('blocked');
    expect(run.failureAttribution).toBe('policy_block');
    expect(run.taskStates.answer.task.status).toBe('blocked');
    expect(run.budget.used.steps).toBe(0);
    expect(run.budget.used.modelCalls).toBe(0);
    expect(harness.executors.get).not.toHaveBeenCalled();
    expect(harness.evaluator.evaluate).not.toHaveBeenCalled();
    expect(
      harness.emittedEvents.some(
        (event) =>
          event.eventType === 'task.failed' &&
          event.taskId === 'answer' &&
          event.payload.status === 'blocked',
      ),
    ).toBe(true);
  });

  it('executes a ready task and persists a V2 artifact before completing the run', async () => {
    const { run, actor } = createRun({ maxModelCalls: 1 });
    const harness = createSchedulerHarness(run, {
      result: {
        status: 'completed',
        artifactType: 'rag_answer',
        content: { answer: '验收通过' },
        sourceRefs: ['doc://local/source-1'],
      },
    });

    await execute(harness.scheduler, run, actor);

    expect(run.status).toBe('completed');
    expect(run.entryVersion).toBe('v2');
    expect(run.plan.planVersion).toBe(1);
    expect(run.budget.used.steps).toBe(1);
    expect(Object.values(run.artifacts)).toEqual([
      expect.objectContaining({
        taskId: 'answer',
        artifactType: 'rag_answer',
        schemaVersion: '2.0',
        content: { answer: '验收通过' },
        sourceRefs: ['doc://local/source-1'],
        producer: 'rag_v2',
        validationStatus: 'passed',
      }),
    ]);
    expect(harness.evaluator.evaluate).toHaveBeenCalledWith(
      run,
      expect.any(AbortSignal),
    );
    expect(harness.emittedEvents.map((event) => event.eventType)).toEqual(
      expect.arrayContaining([
        'task.started',
        'task.completed',
        'evaluation.completed',
        'run.completed',
      ]),
    );
  });

  it('simulates retrieved rules and completes a cited V2 RAG artifact', async () => {
    const { run, actor } = createRun({ maxModelCalls: 1 });
    const references = [
      {
        id: 'doc://lottery/rule-a',
        content: '方案 A：每位用户每天可抽奖一次。',
        docId: 'lottery-rule-a',
        chunkIndex: 0,
        totalScore: 0.92,
        score: 0.92,
        bm25Score: 0.88,
        cosineScore: 0.94,
        citationLabel: '抽奖规则 A，第 1 条',
      },
      {
        id: 'doc://lottery/rule-b',
        content: '方案 B：活动期间累计消费满额后获得一次抽奖机会。',
        docId: 'lottery-rule-b',
        chunkIndex: 2,
        totalScore: 0.87,
        score: 0.87,
        bm25Score: 0.83,
        cosineScore: 0.9,
        citationLabel: '抽奖规则 B，第 3 条',
      },
    ];
    const rag = {
      answer: jest.fn().mockResolvedValue({
        answer: '示例资料包含每日一次和累计消费触发两种抽奖方案。',
        references,
        retrievalSufficient: true,
        retrievalReason: '两条规则均有来源支撑',
      }),
      unsupportedReliableAnswer: jest.fn(),
    };
    const ragExecutor = new V2RagExecutor(rag);
    const harness = createSchedulerHarness(run, {
      execute: (input) => ragExecutor.execute(input),
    });

    await execute(harness.scheduler, run, actor);

    expect(run.status).toBe('completed');
    expect(run.budget.used.modelCalls).toBe(0);
    expect(rag.answer).toHaveBeenCalledWith(
      '本地验收问题',
      [],
      actor.userId,
      [],
      undefined,
      expect.objectContaining({
        tenantId: actor.tenantId,
        knowledgeOnly: true,
        runtimeRunId: run.runId,
      }),
    );
    expect(Object.values(run.artifacts)).toEqual([
      expect.objectContaining({
        artifactType: 'rag_answer',
        content: {
          summary: '示例资料包含每日一次和累计消费触发两种抽奖方案。',
          references,
          retrievalSufficient: true,
          retrievalReason: '两条规则均有来源支撑',
        },
        sourceRefs: ['doc://lottery/rule-a', 'doc://lottery/rule-b'],
        validationStatus: 'passed',
      }),
    ]);
    const taskCompleted = harness.emittedEvents.find(
      (event) => event.eventType === 'task.completed',
    );
    expect(taskCompleted?.taskId).toBe('answer');
    expect(taskCompleted?.payload).toMatchObject({
      executor: 'rag_v2',
      referenceCount: 2,
      retrievalSufficient: true,
    });
    const evaluationCompleted = harness.emittedEvents.find(
      (event) => event.eventType === 'evaluation.completed',
    );
    expect(evaluationCompleted?.payload.passed).toBe(true);
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'run.completed',
      ),
    ).toBe(true);
  });

  it('runs a Super-Agent DAG into Workflow and logs the combined orchestration', async () => {
    const { run, actor } = createRun({ maxModelCalls: 1 });
    const [evidenceTask] = run.plan.tasks;
    const tasks: PlannedTask[] = [
      { ...evidenceTask, taskId: 'evidence', objective: '检索抽奖规则' },
      {
        ...evidenceTask,
        taskId: 'product-analysis',
        taskType: 'analysis',
        executor: 'loop',
        agentRole: 'product_analyst',
        objective: '分析抽奖方案的产品规则',
        dependsOn: ['evidence'],
        workerMode: 'react',
      },
      {
        ...evidenceTask,
        taskId: 'risk-analysis',
        taskType: 'analysis',
        executor: 'loop',
        agentRole: 'risk_analyst',
        objective: '分析抽奖方案的风险',
        dependsOn: ['evidence'],
        workerMode: 'react',
      },
      {
        ...evidenceTask,
        taskId: 'synthesis',
        taskType: 'analysis',
        executor: 'loop',
        agentRole: 'synthesizer',
        objective: '整合产品与风险分析',
        dependsOn: ['product-analysis', 'risk-analysis'],
        workerMode: 'react',
      },
      {
        ...evidenceTask,
        taskId: 'review',
        taskType: 'analysis',
        executor: 'loop',
        agentRole: 'reviewer',
        objective: '复核最终方案',
        dependsOn: ['synthesis'],
        workerMode: 'react',
      },
      {
        ...evidenceTask,
        taskId: 'workflow',
        taskType: 'workflow',
        executor: 'workflow',
        objective: '复核完成后发起需求评审流程',
        dependsOn: ['review'],
        inputRefs: ['review'],
        input: {
          projectId: 'project-1',
          brief: '对比抽奖方案后发起需求评审流程',
          roles: ['product'],
        },
      },
    ];
    const budget = {
      ...run.budget.limits,
      maxSteps: 10,
      maxDelegations: 10,
      maxParallelTasks: 3,
      maxGraphNodes: 10,
      maxCost: 1,
    };
    run.plan = {
      ...run.plan,
      objective: '对比抽奖方案后发起需求评审流程',
      taskType: 'multi_agent',
      classification: {
        ...run.plan.classification,
        taskType: 'multi_agent',
        complexity: 'complex',
        needsMultipleWorkers: true,
        requiredCapabilities: ['retrieval', 'analysis'],
        reasonCode: 'multi_worker_simulation',
      },
      orchestration: {
        coordinator: 'supervisor',
        execution: 'plan_execute',
        scheduler: 'dag',
        planner: 'deterministic',
        strategyChain: ['plan_execute', 'super_agent', 'react', 'workflow'],
      },
      tasks,
      budget,
      completionCriteria: tasks.map((task) => `task:${task.taskId}:completed`),
    };
    run.budget.limits = budget;
    run.taskStates = Object.fromEntries(
      tasks.map((task) => [
        task.taskId,
        { task, attempts: 0, updatedAt: new Date().toISOString() },
      ]),
    );
    const workflow = {
      startAsync: jest.fn().mockResolvedValue(undefined),
      status: jest.fn().mockResolvedValue({
        runId: 'workflow-run-1',
        status: 'completed',
        selectedRoles: ['product'],
        completedRoles: ['product'],
        stages: [{ role: 'product', status: 'completed' }],
      }),
      pendingApproval: jest.fn(),
      resumeAsync: jest.fn().mockResolvedValue(undefined),
      cancel: jest.fn().mockResolvedValue(undefined),
    };
    const workflowExecutor = new V2WorkflowExecutor(workflow as never);
    const inputsByTask = new Map<string, V2ExecutorInput['inputs']>();
    const executor = jest.fn((input: V2ExecutorInput) => {
      inputsByTask.set(input.task.taskId, input.inputs);
      if (input.task.taskId === 'workflow') {
        return workflowExecutor.execute(input);
      }
      const summaries = input.inputs.map(
        (artifact) => (artifact.content as { summary: string }).summary,
      );
      return Promise.resolve({
        status: 'completed' as const,
        artifactType:
          input.task.taskId === 'evidence' ? 'rag_evidence' : 'agent_analysis',
        content: {
          summary:
            input.task.taskId === 'evidence'
              ? '规则资料：每日抽奖一次。'
              : `${input.task.agentRole} 基于 ${summaries.join('；')}`,
        },
        sourceRefs:
          input.task.taskId === 'evidence' ? ['doc://lottery/daily-limit'] : [],
      });
    });
    const harness = createSchedulerHarness(run, {
      childUsage: {
        runId: 'workflow-run-1',
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        tokens: 0,
        toolCalls: 0,
        steps: 0,
        delegations: 0,
      },
      execute: executor,
    });
    const logger = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    let orchestrationLogs = '';
    try {
      await execute(harness.scheduler, run, actor);
      orchestrationLogs = logger.mock.calls.flat().join('\n');
    } finally {
      logger.mockRestore();
    }

    expect(run.status).toBe('completed');
    expect(
      tasks.map((task) => run.taskStates[task.taskId].task.status),
    ).toEqual(tasks.map(() => 'completed'));
    expect(Object.keys(run.artifacts)).toHaveLength(tasks.length);
    expect(run.budget.used.modelCalls).toBe(0);
    expect(executor.mock.calls.map(([input]) => input.task.taskId)).toEqual(
      tasks.map((task) => task.taskId),
    );
    expect(inputsByTask.get('product-analysis')?.[0]).toMatchObject({
      taskId: 'evidence',
      sourceRefs: ['doc://lottery/daily-limit'],
    });
    expect(inputsByTask.get('risk-analysis')?.[0]).toMatchObject({
      taskId: 'evidence',
    });
    expect(
      inputsByTask.get('synthesis')?.map((artifact) => artifact.taskId),
    ).toEqual(['product-analysis', 'risk-analysis']);
    expect(inputsByTask.get('review')?.[0]).toMatchObject({
      taskId: 'synthesis',
    });
    const workflowInput = inputsByTask.get('workflow')?.[0];
    expect(workflowInput?.taskId).toBe('review');
    expect(workflowInput?.content.summary).toContain(
      'reviewer 基于 synthesizer',
    );
    const workflowStartCall = workflow.startAsync.mock.calls[0] as unknown as
      | [{ projectId: string; brief: string }, string, string, string]
      | undefined;
    expect(workflowStartCall?.[0].projectId).toBe('project-1');
    expect(workflowStartCall?.[0].brief).toContain('reviewer 基于 synthesizer');
    expect(workflowStartCall?.slice(1)).toEqual([
      actor.userId,
      actor.tenantId,
      run.runId,
    ]);
    const workflowArtifact = Object.values(run.artifacts).find(
      (artifact) => artifact.taskId === 'workflow',
    );
    expect(workflowArtifact?.content.status).toBe('completed');
    expect(workflowArtifact?.content.summary).toContain(
      'reviewer 基于 synthesizer',
    );
    expect(workflowArtifact?.content.upstreamArtifactIds).toEqual([
      run.taskStates.review.artifactId,
    ]);
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'supervisor.started',
      ),
    ).toBe(true);
    for (const task of tasks.filter((candidate) => candidate.agentRole)) {
      expect(
        harness.emittedEvents.some(
          (event) =>
            event.eventType === 'agent.completed' &&
            event.taskId === task.taskId,
        ),
      ).toBe(true);
    }
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'evaluation.completed',
      ),
    ).toBe(true);
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'workflow.started',
      ),
    ).toBe(true);
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'workflow.progress',
      ),
    ).toBe(true);
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'run.completed',
      ),
    ).toBe(true);
    expect(orchestrationLogs).toContain('"event":"v2.supervisor.started"');
    expect(orchestrationLogs).toContain('"event":"v2.agent.completed"');
    expect(orchestrationLogs).toContain('"event":"v2.workflow.started"');
    expect(orchestrationLogs).toContain('"event":"v2.run.completed"');
  });

  it('records a sanitized provider failure code in V2 events and logs', async () => {
    const { run, actor } = createRun({ maxModelCalls: 1 });
    run.budget.limits.maxCost = 1;
    const harness = createSchedulerHarness(run, {
      execute: async (input) => {
        await input.onEvent('model.call.started', input.task.taskId, {
          executor: 'loop',
          workerRole: 'product_analyst',
          step: 1,
        });
        return {
          status: 'failed',
          artifactType: 'loop_result',
          error:
            '429 You have exceeded your current request limit; api-key=secret',
          attribution: 'execution_miss',
        };
      },
    });

    await execute(harness.scheduler, run, actor);

    const failed = harness.emittedEvents.find(
      (event) => event.eventType === 'task.failed' && event.taskId === 'answer',
    );
    expect(failed?.payload).toMatchObject({
      reasonCode: 'execution_miss',
      errorCode: 'provider_rate_limited',
    });
    expect(JSON.stringify(failed?.payload)).not.toContain('secret');
    expect(run.budget.used).toMatchObject({ modelCalls: 1 });
    expect(run.budget.used.estimatedCostUsd).toBeGreaterThan(0);
    expect(
      harness.emittedEvents.some(
        (event) => event.eventType === 'model.call.started',
      ),
    ).toBe(true);
  });

  it('reconciles cumulative usage from a V2 child run into the parent budget', async () => {
    const { run, actor } = createRun({ maxModelCalls: 2 });
    run.budget.limits.maxSteps = 10;
    run.budget.limits.maxToolCalls = 5;
    run.budget.limits.maxDelegations = 2;
    run.budget.limits.maxTokens = 100;
    run.budget.limits.maxCost = 1;
    const harness = createSchedulerHarness(run, {
      childUsage: {
        runId: 'child-1',
        modelCalls: 1,
        inputTokens: 20,
        outputTokens: 8,
        tokens: 28,
        toolCalls: 2,
        steps: 4,
        delegations: 1,
      },
      execute: async (input: V2ExecutorInput): Promise<V2ExecutorResult> => {
        await input.onCheckpoint({ runId: 'child-1' });
        await input.onChildUsage('child-1');
        return {
          status: 'completed',
          artifactType: 'rag_answer',
          content: { answer: '子运行已完成' },
          childRun: { runId: 'child-1' },
        };
      },
    });

    await execute(harness.scheduler, run, actor);

    expect(run.status).toBe('completed');
    expect(run.budget.used).toMatchObject({
      modelCalls: 1,
      tokens: 28,
      toolCalls: 2,
      steps: 5,
      delegations: 1,
      estimatedCostUsd: 0.02,
    });
    expect(run.taskStates.answer.childRun).toMatchObject({
      runId: 'child-1',
      budgetUsage: { runId: 'child-1', modelCalls: 1, tokens: 28 },
    });
  });

  it('persists role-worker model usage under its child AgentRun', async () => {
    const { run, actor } = createRun({ maxModelCalls: 2 });
    run.budget.limits.maxCost = 1;
    run.taskStates.answer.childRun = { agentRunId: 'worker-run-1' };
    const usage = { inputTokens: 3, outputTokens: 4, totalTokens: 7 };
    const harness = createSchedulerHarness(run, {
      usage,
      execute: async (input) => {
        await input.onEvent('model.call.started', input.task.taskId, {
          executor: 'loop',
          workerRole: 'product_analyst',
          step: 1,
        });
        return {
          status: 'completed',
          artifactType: 'loop_result',
          content: { summary: '验收通过' },
        };
      },
    });

    await execute(harness.scheduler, run, actor);

    expect(harness.agentRuns.recordV2ChildModelUsage).toHaveBeenCalledWith(
      'worker-run-1',
      run.runId,
      usage,
    );
    expect(run.budget.used).toMatchObject({ modelCalls: 1, tokens: 7 });
  });
});

function createRun(options: {
  approvalDecision?: 'approved' | 'rejected';
  maxModelCalls: number;
}): { run: V2RunRecord; actor: V2ActorContext } {
  const limits: OrchestrationBudget = {
    maxSteps: 1,
    maxModelCalls: options.maxModelCalls,
    maxToolCalls: 0,
    maxDelegations: 0,
    maxRetries: 0,
    maxReplans: 0,
    maxTokens: 100,
    maxCost: 0,
    maxDurationMs: 10_000,
    maxParallelTasks: 1,
    maxGraphNodes: 1,
  };
  const task: PlannedTask = {
    taskId: 'answer',
    taskType: 'rag_qa',
    executor: 'rag_v2',
    objective: '回答本地验收问题',
    dependsOn: [],
    workerMode: 'direct',
    inputRefs: [],
    input: { query: '本地验收问题' },
    outputSchema: {},
    retryPolicy: { maxRetries: 0, retryableErrors: [] },
    approvalPolicy: { required: false },
    status: 'pending',
  };
  const timestamp = new Date().toISOString();
  const run: V2RunRecord = {
    runId: `run-${options.approvalDecision ?? 'success'}`,
    traceId: `trace-${options.approvalDecision ?? 'success'}`,
    threadId: `v2_run-${options.approvalDecision ?? 'success'}`,
    entryVersion: 'v2',
    userId: 'user-1',
    tenantId: 'tenant-1',
    plan: {
      planId: 'a69d1b80-75fc-4726-8966-95d36b6938ef',
      planVersion: 1,
      schemaVersion: '2.0',
      objective: task.objective,
      taskType: 'rag_qa',
      classification: {
        taskType: 'rag_qa',
        complexity: 'simple',
        needsRetrieval: true,
        needsTools: false,
        needsMultipleWorkers: false,
        needsHumanApproval: false,
        requiredCapabilities: ['retrieval'],
        confidence: 1,
        reasonCode: 'explicit_task_type',
      },
      orchestration: {
        coordinator: 'none',
        execution: 'direct',
        scheduler: 'single',
        planner: 'deterministic',
        strategyChain: ['direct'],
      },
      tasks: [task],
      budget: limits,
      completionCriteria: ['task:answer:completed'],
    },
    taskStates: {
      answer: {
        task,
        attempts: 0,
        ...(options.approvalDecision
          ? { approvalDecision: options.approvalDecision }
          : {}),
        approvalFeedback: '本地验收拒绝审批',
        updatedAt: timestamp,
      },
    },
    artifacts: {},
    status: 'queued',
    allowDynamicReplanning: true,
    approvalMode: options.approvalDecision ? 'always' : 'policy',
    createdAt: timestamp,
    updatedAt: timestamp,
    budget: {
      limits,
      used: {
        steps: 0,
        modelCalls: 0,
        toolCalls: 0,
        delegations: 0,
        retries: 0,
        replans: 0,
        tokens: 0,
        estimatedCostUsd: 0,
      },
      startedAt: timestamp,
      deadlineAt: new Date(Date.now() + limits.maxDurationMs).toISOString(),
    },
  };
  return {
    run,
    actor: {
      userId: run.userId,
      tenantId: run.tenantId,
      roles: ['admin'],
      departmentIds: [],
    },
  };
}

function createSchedulerHarness(
  run: V2RunRecord,
  options: {
    result?: Record<string, unknown>;
    childUsage?: {
      runId: string;
      modelCalls: number;
      inputTokens: number;
      outputTokens: number;
      tokens: number;
      toolCalls: number;
      steps: number;
      delegations: number;
    };
    usage?: { inputTokens: number; outputTokens: number; totalTokens?: number };
    execute?: (input: V2ExecutorInput) => Promise<V2ExecutorResult>;
  } = {},
) {
  const store = {
    acquireRunLock: jest.fn().mockResolvedValue('lock-token'),
    get: jest.fn().mockResolvedValue(run),
    renewRunLock: jest.fn().mockResolvedValue(true),
    cancellationReason: jest.fn().mockResolvedValue(null),
    clearCancellation: jest.fn().mockResolvedValue(undefined),
    save: jest.fn().mockResolvedValue(undefined),
    releaseRunLock: jest.fn().mockResolvedValue(undefined),
  };
  const executor = {
    execute: options.execute
      ? jest.fn(options.execute)
      : jest.fn().mockResolvedValue(
          options.result ?? {
            status: 'completed',
            artifactType: 'rag_answer',
            content: { answer: '验收通过' },
          },
        ),
  };
  const executors = { get: jest.fn().mockReturnValue(executor) };
  const evaluator = {
    evaluate: jest.fn().mockResolvedValue({
      passed: true,
      score: 1,
      missingCriteria: [],
      failedChecks: [],
      attribution: 'llm_miss',
      suggestedAction: 'complete',
    }),
  };
  const emittedEvents: Array<{
    eventType: string;
    taskId?: string;
    payload: Record<string, unknown>;
  }> = [];
  const events = {
    emit: jest.fn((event: (typeof emittedEvents)[number]) => {
      emittedEvents.push(event);
      return Promise.resolve();
    }),
  };
  const agentRuns = {
    getV2ChildRunUsage: jest.fn().mockResolvedValue(options.childUsage ?? null),
    recordV2ChildModelUsage: jest.fn().mockResolvedValue(undefined),
  };
  let usageMetered = false;
  const llm = {
    runWithUsage: jest.fn(
      async (
        meter: (usage: {
          inputTokens: number;
          outputTokens: number;
          totalTokens?: number;
        }) => void,
        runWithMeter: () => unknown,
      ) => {
        const result = await runWithMeter();
        if (options.usage && !usageMetered) {
          meter(options.usage);
          usageMetered = true;
        }
        return result;
      },
    ),
    runWithRequestBudget: jest.fn((operation: () => unknown) => operation()),
  };
  const scheduler = new V2DagSchedulerService(
    store as never,
    executors as never,
    {} as never,
    evaluator as never,
    {} as never,
    events as never,
    llm as never,
    agentRuns as never,
    { get: jest.fn().mockReturnValue(0.02) } as never,
  );
  return { scheduler, executors, evaluator, emittedEvents, agentRuns };
}

function execute(
  scheduler: V2DagSchedulerService,
  run: V2RunRecord,
  actor: V2ActorContext,
) {
  return (
    scheduler as never as {
      executeRun: (
        runId: string,
        actor: V2ActorContext,
        signal: AbortSignal,
      ) => Promise<void>;
    }
  ).executeRun(run.runId, actor, new AbortController().signal);
}
