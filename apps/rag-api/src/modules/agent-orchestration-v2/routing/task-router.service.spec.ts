import type { TaskClassification } from '../contracts/orchestration-v2.types';
import { V2TaskRouterService } from './task-router.service';

describe('V2TaskRouterService', () => {
  it('routes rules comparison requests to the Super-Agent supervisor', async () => {
    const llm = createLlm();
    const router = new V2TaskRouterService(llm as never);

    const result = await router.classify({
      objective: '帮我对比抽奖规则有哪些方案',
      planningMode: 'auto',
    });

    expect(result).toMatchObject({
      classification: {
        taskType: 'multi_agent',
        complexity: 'complex',
        reasonCode: 'rule_comparison_supervisor',
      },
      modelCalls: 0,
    });
    expect(llm.getModel).not.toHaveBeenCalled();
  });

  it('routes a comparison followed by a project workflow as a hybrid plan', async () => {
    const llm = createLlm();
    const router = new V2TaskRouterService(llm as never);

    const result = await router.classify({
      objective: '对比抽奖方案后发起需求评审流程',
      planningMode: 'auto',
    });

    expect(result).toMatchObject({
      classification: {
        taskType: 'multi_agent',
        complexity: 'complex',
        reasonCode: 'rule_hybrid_super_agent_workflow',
      },
      modelCalls: 0,
    });
    expect(llm.getModel).not.toHaveBeenCalled();
  });

  it('keeps a standalone workflow request on the workflow route', async () => {
    const llm = createLlm();
    const router = new V2TaskRouterService(llm as never);

    const result = await router.classify({
      objective: '发起需求评审流程',
      planningMode: 'auto',
    });

    expect(result.classification).toMatchObject({
      taskType: 'workflow',
      reasonCode: 'rule_workflow',
    });
  });

  it('uses model intent recognition when rule confidence is low', async () => {
    const modelClassification: TaskClassification = {
      taskType: 'research',
      complexity: 'complex',
      needsRetrieval: false,
      needsTools: false,
      needsMultipleWorkers: false,
      needsHumanApproval: false,
      requiredCapabilities: [],
      confidence: 0.83,
      reasonCode: 'model_research',
    };
    const invoke = jest.fn().mockResolvedValue(modelClassification);
    const llm = createLlm(invoke);
    const router = new V2TaskRouterService(llm as never);

    const result = await router.classify({
      objective: '帮我看看这个事情怎么安排',
      planningMode: 'auto',
    });

    expect(result).toMatchObject({
      classification: {
        taskType: 'research',
        complexity: 'complex',
        needsRetrieval: true,
        requiredCapabilities: ['retrieval'],
        reasonCode: 'model_research',
      },
      modelCalls: 1,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('honors an explicit task type without calling the model', async () => {
    const llm = createLlm();
    const router = new V2TaskRouterService(llm as never);

    const result = await router.classify({
      objective: '任意目标',
      taskTypeHint: 'workflow',
      planningMode: 'auto',
    });

    expect(result).toMatchObject({
      classification: {
        taskType: 'workflow',
        reasonCode: 'explicit_task_type',
      },
      modelCalls: 0,
    });
    expect(llm.getModel).not.toHaveBeenCalled();
  });
});

function createLlm(invoke = jest.fn()) {
  return {
    getModel: jest.fn().mockReturnValue({
      withStructuredOutput: jest.fn().mockReturnValue({ invoke }),
    }),
  };
}
