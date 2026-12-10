import type {
  OrchestrationBudget,
  TaskClassification,
} from '../contracts/orchestration-v2.types';
import { V2TypedPlanBuilderService } from './typed-plan-builder.service';

describe('V2TypedPlanBuilderService strategy composition', () => {
  it('builds a model-planned Super-Agent DAG combining plan-execute and ReAct', async () => {
    const invoke = jest.fn().mockResolvedValue({ tasks: superAgentTasks() });
    const service = new V2TypedPlanBuilderService(createLlm(invoke) as never);

    const result = await service.build({
      objective: '对比抽奖规则有哪些方案',
      context: { allowedTools: [] },
      classification: classification('multi_agent'),
      budget: budget(),
      planningMode: 'auto',
    });

    expect(result.modelCalls).toBe(1);
    expect(result.plan.orchestration).toMatchObject({
      coordinator: 'supervisor',
      execution: 'plan_execute',
      scheduler: 'dag',
      planner: 'model',
      strategyChain: ['plan_execute', 'super_agent', 'react'],
    });
    expect(result.plan.tasks.map((task) => task.agentRole)).toEqual([
      undefined,
      'product_analyst',
      'risk_analyst',
      'synthesizer',
      'reviewer',
    ]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('selects the workflow strategy for workflow requests', async () => {
    const llm = createLlm();
    const service = new V2TypedPlanBuilderService(llm as never);

    const result = await service.build({
      objective: '发起需求评审流程',
      context: { projectId: 'project-1' },
      classification: classification('workflow'),
      budget: budget(),
      planningMode: 'auto',
    });

    expect(result.modelCalls).toBe(0);
    expect(result.plan.orchestration).toMatchObject({
      planner: 'deterministic',
      strategyChain: ['plan_execute', 'workflow'],
    });
    expect(result.plan.tasks.map((task) => task.executor)).toEqual([
      'workflow',
    ]);
    expect(llm.getModel).not.toHaveBeenCalled();
  });

  it('composes Super-Agent analysis before an explicitly requested project workflow', async () => {
    const service = new V2TypedPlanBuilderService(createLlm() as never);

    const result = await service.build({
      objective: '对比抽奖方案后发起需求评审流程',
      context: { projectId: 'project-1', allowedTools: [] },
      classification: classification('multi_agent'),
      budget: budget(),
      planningMode: 'rules',
    });

    expect(result.plan.orchestration).toMatchObject({
      coordinator: 'supervisor',
      execution: 'plan_execute',
      scheduler: 'dag',
      strategyChain: ['plan_execute', 'super_agent', 'react', 'workflow'],
    });
    expect(result.plan.tasks.map((task) => task.executor)).toEqual([
      'rag_v2',
      'loop',
      'loop',
      'loop',
      'loop',
      'workflow',
    ]);
    expect(result.plan.tasks.at(-1)).toMatchObject({
      taskId: 'workflow',
      taskType: 'workflow',
      dependsOn: ['review'],
      input: { projectId: 'project-1' },
    });
  });

  it('requires a project ID for a combined workflow request', async () => {
    const service = new V2TypedPlanBuilderService(createLlm() as never);

    await expect(
      service.build({
        objective: '对比抽奖方案后发起需求评审流程',
        context: { allowedTools: [] },
        classification: classification('multi_agent'),
        budget: budget(),
        planningMode: 'rules',
      }),
    ).rejects.toThrow('有效的项目 ID');
  });

  it('pins a model drafted workflow to the caller supplied project ID', async () => {
    const workflowTask = {
      taskId: 'workflow',
      taskType: 'workflow',
      executor: 'workflow',
      objective: '启动项目评审流程',
      dependsOn: ['review'],
      workerMode: 'direct',
      inputRefs: ['review'],
      input: {
        projectId: 'model-selected-project',
        brief: '对比抽奖方案后启动需求评审流程',
      },
      outputSchema: { type: 'object', required: ['summary'] },
      retryPolicy: { maxRetries: 1, retryableErrors: ['UPSTREAM_TIMEOUT'] },
      approvalPolicy: { required: false },
    };
    const invoke = jest
      .fn()
      .mockResolvedValue({ tasks: [...superAgentTasks(), workflowTask] });
    const service = new V2TypedPlanBuilderService(createLlm(invoke) as never);

    const result = await service.build({
      objective: '对比抽奖方案后发起需求评审流程',
      context: { projectId: 'project-1', allowedTools: [] },
      classification: classification('multi_agent'),
      budget: budget(),
      planningMode: 'auto',
    });

    expect(result.plan.orchestration).toMatchObject({
      planner: 'model',
      strategyChain: ['plan_execute', 'super_agent', 'react', 'workflow'],
    });
    expect(result.plan.tasks.at(-1)?.input.projectId).toBe('project-1');
  });

  it('rejects a model added workflow when the user did not request one', async () => {
    const workflowTask = {
      taskId: 'workflow',
      taskType: 'workflow',
      executor: 'workflow',
      objective: '启动项目评审流程',
      dependsOn: ['review'],
      workerMode: 'direct',
      inputRefs: ['review'],
      input: {
        projectId: 'project-1',
        brief: '对比抽奖方案后启动需求评审流程',
      },
      outputSchema: { type: 'object', required: ['summary'] },
      retryPolicy: { maxRetries: 1, retryableErrors: ['UPSTREAM_TIMEOUT'] },
      approvalPolicy: { required: false },
    };
    const service = new V2TypedPlanBuilderService(
      createLlm(
        jest
          .fn()
          .mockResolvedValue({ tasks: [...superAgentTasks(), workflowTask] }),
      ) as never,
    );

    const result = await service.build({
      objective: '对比抽奖规则有哪些方案',
      context: { projectId: 'project-1', allowedTools: [] },
      classification: classification('multi_agent'),
      budget: budget(),
      planningMode: 'auto',
    });

    expect(result.plan.orchestration.planner).toBe('model_fallback');
    expect(result.plan.tasks.some((task) => task.executor === 'workflow')).toBe(
      false,
    );
  });

  it('falls back to the constrained Super-Agent DAG when model shape is invalid', async () => {
    const tasks = superAgentTasks();
    tasks[2].dependsOn = ['product'];
    const service = new V2TypedPlanBuilderService(
      createLlm(jest.fn().mockResolvedValue({ tasks })) as never,
    );

    const result = await service.build({
      objective: '对比抽奖规则有哪些方案',
      context: { allowedTools: [] },
      classification: classification('multi_agent'),
      budget: budget(),
      planningMode: 'llm',
    });

    expect(result.modelCalls).toBe(1);
    expect(result.plan.orchestration.planner).toBe('model_fallback');
    expect(result.plan.tasks.map((task) => task.agentRole)).toEqual([
      undefined,
      'product_analyst',
      'risk_analyst',
      'synthesizer',
      'reviewer',
    ]);
  });

  it('combines plan-execute and ReAct for a research request', async () => {
    const service = new V2TypedPlanBuilderService(createLlm() as never);

    const result = await service.build({
      objective: '研究产品文档中的抽奖方案',
      context: { allowedTools: [] },
      classification: classification('research'),
      budget: budget(),
      planningMode: 'rules',
    });

    expect(result.plan.orchestration.strategyChain).toEqual([
      'plan_execute',
      'react',
    ]);
    expect(result.plan.tasks.map((task) => task.executor)).toEqual([
      'rag_v2',
      'loop',
    ]);
  });
});

function createLlm(invoke = jest.fn()) {
  return {
    getModel: jest.fn().mockReturnValue({
      withStructuredOutput: jest.fn().mockReturnValue({ invoke }),
    }),
  };
}

function classification(
  taskType: TaskClassification['taskType'],
): TaskClassification {
  const isWorkflow = taskType === 'workflow';
  const isMultiAgent = taskType === 'multi_agent';
  return {
    taskType,
    complexity: 'complex',
    needsRetrieval: !isWorkflow,
    needsTools: isWorkflow || isMultiAgent,
    needsMultipleWorkers: !isWorkflow,
    needsHumanApproval: isWorkflow,
    requiredCapabilities: isWorkflow ? ['tools'] : ['retrieval'],
    confidence: 0.9,
    reasonCode: `rule_${taskType}`,
  };
}

function budget(): OrchestrationBudget {
  return {
    maxSteps: 20,
    maxModelCalls: 20,
    maxToolCalls: 20,
    maxDelegations: 10,
    maxRetries: 2,
    maxReplans: 2,
    maxTokens: 100_000,
    maxCost: 10,
    maxDurationMs: 60_000,
    maxParallelTasks: 4,
    maxGraphNodes: 10,
  };
}

function superAgentTasks() {
  const task = (
    taskId: string,
    taskType: string,
    executor: 'rag_v2' | 'loop',
    dependsOn: string[],
    agentRole?: 'product_analyst' | 'risk_analyst' | 'synthesizer' | 'reviewer',
  ) => ({
    taskId,
    taskType,
    executor,
    objective: `完成 ${taskId}`,
    dependsOn,
    workerMode: executor === 'loop' ? 'react' : 'direct',
    inputRefs: dependsOn,
    input:
      executor === 'rag_v2'
        ? { query: '抽奖规则' }
        : { prompt: `分析 ${taskId}`, allowedTools: [] },
    outputSchema: { type: 'object', required: ['summary'] },
    retryPolicy: { maxRetries: 1, retryableErrors: ['UPSTREAM_TIMEOUT'] },
    ...(agentRole ? { agentRole } : {}),
    approvalPolicy: { required: false },
  });

  return [
    task('evidence', 'research', 'rag_v2', []),
    task('product', 'analysis', 'loop', ['evidence'], 'product_analyst'),
    task('risk', 'analysis', 'loop', ['evidence'], 'risk_analyst'),
    task('synthesis', 'synthesis', 'loop', ['product', 'risk'], 'synthesizer'),
    task('review', 'review', 'loop', ['synthesis'], 'reviewer'),
  ];
}
