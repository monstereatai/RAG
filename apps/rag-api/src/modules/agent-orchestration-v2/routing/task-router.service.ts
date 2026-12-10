import { Injectable, Logger } from '@nestjs/common';
import { LlmProvider } from '../../../providers/llm/llm.provider';
import {
  taskClassificationSchema,
  type TaskClassification,
  type V2TaskType,
} from '../contracts/orchestration-v2.types';
import {
  isExplicitWorkflowRequest,
  isHybridWorkflowRequest,
} from './orchestration-intent';

@Injectable()
export class V2TaskRouterService {
  private readonly logger = new Logger(V2TaskRouterService.name);

  constructor(private readonly llm: LlmProvider) {}

  async classify(input: {
    objective: string;
    taskTypeHint?: V2TaskType;
    planningMode: 'auto' | 'rules' | 'llm';
    signal?: AbortSignal;
  }): Promise<{ classification: TaskClassification; modelCalls: number }> {
    const objective = input.objective.trim();
    if (input.taskTypeHint) {
      return {
        classification: this.classificationFor(
          input.taskTypeHint,
          1,
          'explicit_task_type',
        ),
        modelCalls: 0,
      };
    }

    if (isHybridWorkflowRequest(objective)) {
      return {
        classification: this.classificationFor(
          'multi_agent',
          0.91,
          'rule_hybrid_super_agent_workflow',
        ),
        modelCalls: 0,
      };
    }

    const ruleResult = this.classifyByRules(objective);
    if (
      input.planningMode === 'rules' ||
      (input.planningMode !== 'llm' && ruleResult.confidence >= 0.75)
    ) {
      return { classification: ruleResult, modelCalls: 0 };
    }

    try {
      const model = this.llm.getModel();
      const structured = model.withStructuredOutput(taskClassificationSchema);
      const classification = await structured.invoke(
        [
          {
            role: 'system',
            content:
              '将用户目标分类为受限任务类型。只返回结构化分类，不制定权限、预算、ACL、工具白名单或审批决定。把不确定任务标记为 simple/rag_qa，并使用低 confidence。',
          },
          { role: 'user', content: objective },
        ],
        { signal: input.signal },
      );
      return {
        classification: this.sanitizeClassification(classification),
        modelCalls: 1,
      };
    } catch (error) {
      if (input.signal?.aborted) throw error;
      this.logger.warn(
        JSON.stringify({
          event: 'v2.router.fallback',
          reasonCode: 'structured_classification_failed',
          errorType: error instanceof Error ? error.name : 'unknown',
        }),
      );
      return {
        classification:
          ruleResult.confidence > 0.4
            ? ruleResult
            : this.classificationFor('rag_qa', 0.35, 'router_safe_fallback'),
        modelCalls: 1,
      };
    }
  }

  classificationFor(
    taskType: V2TaskType,
    confidence: number,
    reasonCode: string,
  ): TaskClassification {
    const isRag = ['rag_qa', 'research', 'analysis', 'multi_agent'].includes(
      taskType,
    );
    const needsTools = [
      'tool_task',
      'workflow',
      'coding_task',
      'multi_agent',
    ].includes(taskType);
    const multiple = [
      'research',
      'analysis',
      'workflow',
      'coding_task',
      'multi_agent',
    ].includes(taskType);
    return {
      taskType,
      complexity:
        taskType === 'rag_qa' ? 'simple' : multiple ? 'complex' : 'moderate',
      needsRetrieval: isRag,
      needsTools,
      needsMultipleWorkers: multiple,
      needsHumanApproval: ['workflow', 'coding_task', 'tool_task'].includes(
        taskType,
      ),
      requiredCapabilities: isRag ? ['retrieval'] : needsTools ? ['tools'] : [],
      confidence,
      reasonCode,
    };
  }

  private classifyByRules(objective: string): TaskClassification {
    const text = objective.toLowerCase();
    if (
      /代码|实现|修复|重构|coding task|implement|fix.*bug|写代码/.test(text)
    ) {
      return this.classificationFor('coding_task', 0.92, 'rule_coding_task');
    }
    if (isExplicitWorkflowRequest(objective)) {
      return this.classificationFor('workflow', 0.9, 'rule_workflow');
    }
    if (/搜索.*并|调用.*工具|创建.*任务|执行.*工具|tool task/.test(text)) {
      return this.classificationFor('tool_task', 0.82, 'rule_tool_task');
    }
    if (
      /(对比|比对|比较).{0,16}(方案|规则|选项)|(方案|规则|选项).{0,16}(对比|比对|比较)/.test(
        text,
      )
    ) {
      return this.classificationFor(
        'multi_agent',
        0.85,
        'rule_comparison_supervisor',
      );
    }
    if (
      /多 agent|多agent|多角色|多个角色|多个角度|从.{0,8}角度.{0,8}分析|分别.*研究|竞品.*需求|multi.agent/.test(
        text,
      )
    ) {
      return this.classificationFor('multi_agent', 0.86, 'rule_multi_agent');
    }
    if (
      /研究|调研|对比|比对|比较|差异|优缺点|方案对照|综述|分析.*资料|research/.test(
        text,
      )
    ) {
      return this.classificationFor('research', 0.84, 'rule_research');
    }
    if (/分析|归纳|总结|推理|评估|缺失|遗漏|不足|差距|规划|拆解/.test(text)) {
      return this.classificationFor('analysis', 0.8, 'rule_analysis');
    }
    if (
      /是什么|什么是|为什么|如何|怎么做|解释|介绍|定义|文档中|资料里|知识库中|根据.{0,12}(资料|文档|知识库)/.test(
        text,
      )
    ) {
      return this.classificationFor('rag_qa', 0.82, 'rule_simple_rag');
    }
    return this.classificationFor('rag_qa', 0.45, 'rule_ambiguous');
  }

  private sanitizeClassification(
    value: TaskClassification,
  ): TaskClassification {
    const parsed = taskClassificationSchema.parse(value);
    const serverDerived = this.classificationFor(
      parsed.taskType,
      parsed.confidence,
      parsed.reasonCode,
    );
    const complexityRank = { simple: 0, moderate: 1, complex: 2 } as const;
    return {
      ...serverDerived,
      complexity:
        complexityRank[parsed.complexity] >
        complexityRank[serverDerived.complexity]
          ? parsed.complexity
          : serverDerived.complexity,
      confidence: parsed.confidence,
      reasonCode: parsed.reasonCode,
      needsHumanApproval:
        serverDerived.needsHumanApproval || parsed.needsHumanApproval,
    };
  }
}
