import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LlmProvider } from '../../../providers/llm/llm.provider';
import {
  taskClassificationSchema,
  deriveV2StrategyChain,
  workerRoleSchema,
  type ExecutionPlanV2,
  type OrchestrationBudget,
  type PlannedTask,
  type TaskClassification,
} from '../contracts/orchestration-v2.types';
import { isHybridWorkflowRequest } from '../routing/orchestration-intent';

const candidateTaskSchema = z.object({
  taskId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
  taskType: z.string().min(1).max(64),
  executor: z.enum(['rag_v2', 'loop', 'workflow', 'coding_task']),
  objective: z.string().min(1).max(8_000),
  dependsOn: z.array(z.string()).max(100),
  workerMode: z.enum(['direct', 'react']),
  inputRefs: z.array(z.string()).max(100).default([]),
  input: z.record(z.string(), z.unknown()).default({}),
  outputSchema: z.record(z.string(), z.unknown()).default({}),
  retryPolicy: z
    .object({
      maxRetries: z.number().int().min(0).max(5).default(1),
      retryableErrors: z
        .array(z.string())
        .max(16)
        .default(['UPSTREAM_TIMEOUT']),
    })
    .default({ maxRetries: 1, retryableErrors: ['UPSTREAM_TIMEOUT'] }),
  agentRole: workerRoleSchema.optional(),
  approvalPolicy: z
    .object({
      required: z.boolean().default(false),
      reason: z.string().max(500).optional(),
    })
    .default({ required: false }),
});

const candidatePlanSchema = z.object({
  tasks: z.array(candidateTaskSchema).min(1).max(24),
});

@Injectable()
export class V2TypedPlanBuilderService {
  private readonly logger = new Logger(V2TypedPlanBuilderService.name);

  constructor(private readonly llm: LlmProvider) {}

  async build(input: {
    objective: string;
    context: Record<string, unknown>;
    classification: TaskClassification;
    budget: OrchestrationBudget;
    planningMode: 'auto' | 'rules' | 'llm';
    signal?: AbortSignal;
  }): Promise<{ plan: ExecutionPlanV2; modelCalls: number }> {
    const requiresProjectId =
      input.classification.taskType === 'workflow' ||
      (input.classification.taskType === 'multi_agent' &&
        isHybridWorkflowRequest(input.objective));
    if (
      requiresProjectId &&
      (typeof input.context.projectId !== 'string' ||
        !input.context.projectId.trim())
    ) {
      throw new BadRequestException(
        '该任务需要先提供有效的项目 ID，才能执行工作流阶段',
      );
    }

    let tasks = this.deterministicPlan(
      input.objective,
      input.context,
      input.classification,
    );
    let modelCalls = 0;
    let plannerSource: 'deterministic' | 'model' | 'model_fallback' =
      'deterministic';
    const shouldUseLlmPlanner =
      input.planningMode === 'llm' ||
      (input.planningMode === 'auto' &&
        input.classification.complexity !== 'simple');
    if (
      shouldUseLlmPlanner &&
      !['workflow', 'coding_task'].includes(input.classification.taskType)
    ) {
      try {
        const isSuperAgent = input.classification.taskType === 'multi_agent';
        const structured = this.llm
          .getModel()
          .withStructuredOutput(candidatePlanSchema);
        modelCalls = 1;
        const draft = await structured.invoke(
          [
            {
              role: 'system',
              content: isSuperAgent
                ? '你是 V2 Super-Agent Supervisor。为目标生成受控 DAG，只使用 rag_v2、loop；只有用户明确要求启动项目工作流且 context.projectId 非空时，才可额外创建一个 workflow 任务，并且必须让它依赖 reviewer、放在 DAG 最末端，projectId 必须等于 context.projectId。必须先有 rag_v2 证据任务，再至少委派两个不同专业角色的 loop Worker 并行分析同一证据；之后由 synthesizer 综合所有专业分析，最后由 reviewer 依赖综合结果进行复核。每个 loop 任务必须选择 workerRole：researcher、analyst、product_analyst、risk_analyst、market_analyst、technical_analyst、compliance_analyst、customer_analyst、synthesizer 或 reviewer；loop 使用 react，rag_v2、workflow 使用 direct。不要创建 coding_task，不要生成代码、工具 URL、权限、工具白名单或更高预算。工具必须来自给定 allowlist。每个任务写明依赖、输入、输出合同和完成目标。'
                : '拆解目标为有限的受控任务 DAG。只用 rag_v2、loop、workflow、coding_task 执行器；不要生成代码、工具 URL、权限、工具白名单或更高预算。RAG 任务只负责证据检索/问答，工具必须来自给定 allowlist。loop 任务必须使用 react workerMode；rag_v2、workflow、coding_task 使用 direct workerMode。需要专业分工时，可为 loop 任务指定 generalist、researcher、planner、analyst、product_analyst、risk_analyst、market_analyst、technical_analyst、compliance_analyst、customer_analyst、synthesizer 或 reviewer 角色。每个任务写明依赖、输入、输出合同和完成目标。',
            },
            {
              role: 'user',
              content: JSON.stringify({
                objective: input.objective,
                taskType: input.classification.taskType,
                complexity: input.classification.complexity,
                context: input.context,
                allowedTools: this.stringArray(input.context.allowedTools),
                maxNodes: Math.min(input.budget.maxGraphNodes, 24),
              }),
            },
          ],
          { signal: input.signal },
        );
        const draftedTasks = draft.tasks.map((task) =>
          this.normalizeCandidateTask(
            task,
            this.stringArray(input.context.allowedTools),
            input.context,
          ),
        );
        const validTaskGraph = this.isValidTaskGraph(
          draftedTasks,
          input.classification,
          input.context,
          input.budget,
        );
        if (
          validTaskGraph &&
          (!isSuperAgent ||
            this.isValidSuperAgentPlan(
              draftedTasks,
              isHybridWorkflowRequest(input.objective),
            ))
        ) {
          tasks = draftedTasks;
          plannerSource = 'model';
        } else {
          plannerSource = 'model_fallback';
          this.logger.warn(
            JSON.stringify({
              event: 'v2.planner.fallback',
              reasonCode: isSuperAgent
                ? 'super_agent_shape_invalid'
                : 'plan_validation_failed',
              taskType: input.classification.taskType,
              errorType: 'PlanValidationError',
            }),
          );
        }
      } catch (error) {
        if (input.signal?.aborted) throw error;
        plannerSource = 'model_fallback';
        this.logger.warn(
          JSON.stringify({
            event: 'v2.planner.fallback',
            reasonCode: 'structured_plan_failed',
            taskType: input.classification.taskType,
            errorType: error instanceof Error ? error.name : 'unknown',
          }),
        );
        modelCalls = 1;
      }
    }

    const classification = taskClassificationSchema.parse(input.classification);
    const coordinator =
      classification.taskType === 'multi_agent' ? 'supervisor' : 'none';
    const execution =
      classification.complexity === 'simple' && tasks.length === 1
        ? 'direct'
        : 'plan_execute';
    const plan: ExecutionPlanV2 = {
      planId: randomUUID(),
      planVersion: 1,
      schemaVersion: '2.0',
      objective: input.objective,
      taskType: classification.taskType,
      classification,
      orchestration: {
        coordinator,
        execution,
        scheduler: tasks.length === 1 ? 'single' : 'dag',
        planner: plannerSource,
        strategyChain: deriveV2StrategyChain({
          coordinator,
          execution,
          tasks,
        }),
      },
      tasks,
      budget: input.budget,
      completionCriteria: tasks.map((task) => `task:${task.taskId}:completed`),
    };
    return { plan, modelCalls };
  }

  private deterministicPlan(
    objective: string,
    context: Record<string, unknown>,
    classification: TaskClassification,
  ): PlannedTask[] {
    const conversationHistory =
      typeof context.conversationHistory === 'string'
        ? context.conversationHistory.trim().slice(-8_000)
        : '';
    const contextualObjective = conversationHistory
      ? `对话上下文（仅用于理解当前目标）：\n${conversationHistory}\n\n当前用户消息：${objective}`
      : objective;

    const task = (
      taskId: string,
      taskType: string,
      executor: PlannedTask['executor'],
      taskObjective: string,
      input: Record<string, unknown>,
      dependsOn: string[] = [],
      workerMode: PlannedTask['workerMode'] = 'direct',
      agentRole?: PlannedTask['agentRole'],
    ): PlannedTask => ({
      taskId,
      taskType,
      executor,
      agentRole,
      objective: taskObjective,
      dependsOn,
      workerMode,
      inputRefs: dependsOn,
      input,
      outputSchema: { type: 'object', required: ['summary'] },
      retryPolicy: { maxRetries: 1, retryableErrors: ['UPSTREAM_TIMEOUT'] },
      approvalPolicy: { required: false },
      status: 'pending',
    });

    switch (classification.taskType) {
      case 'rag_qa':
        return [
          task('answer', 'rag_qa', 'rag_v2', objective, {
            query: contextualObjective,
          }),
        ];
      case 'research':
        return [
          task(
            'evidence',
            'research',
            'rag_v2',
            `检索与「${objective}」相关的本地证据`,
            { query: contextualObjective },
          ),
          task(
            'synthesis',
            'analysis',
            'loop',
            `基于检索证据完成研究综合：${objective}`,
            {
              prompt: contextualObjective,
              allowedTools: this.stringArray(context.allowedTools),
            },
            ['evidence'],
            'react',
            'synthesizer',
          ),
        ];
      case 'analysis':
        return [
          task(
            'evidence',
            'research',
            'rag_v2',
            `先获取分析所需资料：${objective}`,
            { query: contextualObjective },
          ),
          task(
            'analysis',
            'analysis',
            'loop',
            objective,
            {
              prompt: contextualObjective,
              allowedTools: this.stringArray(context.allowedTools),
            },
            ['evidence'],
            'react',
            'analyst',
          ),
        ];
      case 'tool_task':
        return [
          task(
            'tool',
            'tool_task',
            'loop',
            objective,
            {
              prompt: contextualObjective,
              allowedTools: this.stringArray(context.allowedTools),
            },
            [],
            'react',
            'generalist',
          ),
        ];
      case 'workflow':
        return [
          task(
            'workflow',
            'workflow',
            'workflow',
            objective,
            {
              projectId: context.projectId,
              brief: contextualObjective,
              roles: this.stringArray(context.roles),
              approvalMode: 'risk_based',
            },
            [],
            'direct',
          ),
        ];
      case 'coding_task':
        return [
          task(
            'coding',
            'coding_task',
            'coding_task',
            objective,
            {
              artifactId: context.artifactId,
              instruction:
                typeof context.instruction === 'string'
                  ? context.instruction
                  : contextualObjective,
              role: context.role,
              task: context.codingTask,
            },
            [],
            'direct',
          ),
        ];
      case 'multi_agent': {
        const tasks: PlannedTask[] = [
          task('research', 'research', 'rag_v2', objective, {
            query: contextualObjective,
          }),
          task(
            'product_analysis',
            'analysis',
            'loop',
            `从产品与用户价值角度分析证据，列出关键方案、依据和取舍：${objective}`,
            {
              prompt: `从产品与用户价值角度分析：${contextualObjective}`,
              allowedTools: this.stringArray(context.allowedTools),
            },
            ['research'],
            'react',
            'product_analyst',
          ),
          task(
            'risk_analysis',
            'analysis',
            'loop',
            `从风险与落地约束角度分析证据：${objective}`,
            {
              prompt: `从风险、依赖和落地约束角度分析：${contextualObjective}`,
              allowedTools: this.stringArray(context.allowedTools),
            },
            ['research'],
            'react',
            'risk_analyst',
          ),
          task(
            'synthesis',
            'synthesis',
            'loop',
            `综合各专业角色的分析，形成可执行结论：${objective}`,
            {
              prompt: `综合产品分析和风险分析，形成方案、依据、取舍与下一步：${contextualObjective}`,
              allowedTools: [],
            },
            ['product_analysis', 'risk_analysis'],
            'react',
            'synthesizer',
          ),
          task(
            'review',
            'review',
            'loop',
            `复核综合结论的证据、完整性和风险：${objective}`,
            {
              prompt: `复核综合结论是否有证据支撑、是否遗漏关键风险：${contextualObjective}`,
              allowedTools: [],
            },
            ['synthesis'],
            'react',
            'reviewer',
          ),
        ];
        if (isHybridWorkflowRequest(objective)) {
          tasks.push(
            task(
              'workflow',
              'workflow',
              'workflow',
              `复核完成后，在项目 ${String(context.projectId)} 中启动工作流：${objective}`,
              {
                projectId: context.projectId,
                brief: contextualObjective,
                roles: this.stringArray(context.roles),
                approvalMode: 'risk_based',
              },
              ['review'],
              'direct',
            ),
          );
        }
        return tasks;
      }
      default:
        return [
          task('answer', 'rag_qa', 'rag_v2', objective, {
            query: contextualObjective,
          }),
        ];
    }
  }

  private normalizeCandidateTask(
    task: unknown,
    allowedTools: string[],
    context: Record<string, unknown>,
  ): PlannedTask {
    const parsed = candidateTaskSchema.parse(task);
    const input = { ...parsed.input };
    if (parsed.executor === 'loop') {
      input.prompt =
        typeof input.prompt === 'string' && input.prompt.trim()
          ? input.prompt
          : parsed.objective;
      input.allowedTools = this.stringArray(input.allowedTools).filter((name) =>
        allowedTools.includes(name),
      );
    }
    if (parsed.executor === 'rag_v2') {
      input.query =
        typeof input.query === 'string' && input.query.trim()
          ? input.query
          : parsed.objective;
    }
    if (parsed.executor === 'workflow') {
      input.projectId = context.projectId;
      input.brief =
        typeof input.brief === 'string' && input.brief.trim()
          ? input.brief
          : parsed.objective;
    }
    if (parsed.executor === 'coding_task') {
      input.artifactId = context.artifactId;
    }
    return {
      ...parsed,
      input,
      workerMode: parsed.executor === 'loop' ? 'react' : 'direct',
      status: 'pending',
      inputRefs: parsed.dependsOn,
      retryPolicy: parsed.retryPolicy,
      approvalPolicy: parsed.approvalPolicy,
    };
  }

  private isValidTaskGraph(
    tasks: PlannedTask[],
    classification: TaskClassification,
    context: Record<string, unknown>,
    budget: OrchestrationBudget,
  ): boolean {
    if (
      tasks.length === 0 ||
      tasks.length > budget.maxGraphNodes ||
      tasks.length - 1 > budget.maxDelegations
    ) {
      return false;
    }
    const ids = new Set(tasks.map((task) => task.taskId));
    if (ids.size !== tasks.length) return false;

    for (const task of tasks) {
      if (
        task.dependsOn.includes(task.taskId) ||
        new Set(task.dependsOn).size !== task.dependsOn.length ||
        task.dependsOn.some((dependency) => !ids.has(dependency))
      ) {
        return false;
      }
      if (task.agentRole && task.executor !== 'loop') return false;
      if (task.executor === 'loop' && task.taskType === 'workflow')
        return false;
      if (task.executor === 'workflow') {
        if (
          !['workflow', 'multi_agent'].includes(classification.taskType) ||
          task.taskType !== 'workflow' ||
          typeof context.projectId !== 'string' ||
          !context.projectId.trim() ||
          task.input.projectId !== context.projectId
        ) {
          return false;
        }
      }
      if (
        task.executor === 'coding_task' &&
        (classification.taskType !== 'coding_task' ||
          task.taskType !== 'coding_task' ||
          typeof context.artifactId !== 'string' ||
          !context.artifactId.trim() ||
          task.input.artifactId !== context.artifactId)
      ) {
        return false;
      }
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const taskById = new Map(tasks.map((task) => [task.taskId, task]));
    const visit = (taskId: string): boolean => {
      if (visited.has(taskId)) return true;
      if (visiting.has(taskId)) return false;
      visiting.add(taskId);
      const task = taskById.get(taskId);
      if (!task || task.dependsOn.some((dependency) => !visit(dependency))) {
        return false;
      }
      visiting.delete(taskId);
      visited.add(taskId);
      return true;
    };
    return tasks.every((task) => visit(task.taskId));
  }

  private isValidSuperAgentPlan(
    tasks: PlannedTask[],
    allowWorkflow: boolean,
  ): boolean {
    if (
      tasks.some(
        (task) => !['rag_v2', 'loop', 'workflow'].includes(task.executor),
      )
    ) {
      return false;
    }
    const workflowTasks = tasks.filter((task) => task.executor === 'workflow');
    const evidenceIds = new Set(
      tasks
        .filter((task) => task.executor === 'rag_v2')
        .map((task) => task.taskId),
    );
    const specialists = tasks.filter(
      (task) =>
        task.executor === 'loop' &&
        task.agentRole &&
        !['generalist', 'planner', 'synthesizer', 'reviewer'].includes(
          task.agentRole,
        ),
    );
    const specialistRoles = new Set(specialists.map((task) => task.agentRole));
    const specialistIds = new Set(specialists.map((task) => task.taskId));
    const synthesizer = tasks.find(
      (task) => task.executor === 'loop' && task.agentRole === 'synthesizer',
    );
    const reviewer = tasks.find(
      (task) => task.executor === 'loop' && task.agentRole === 'reviewer',
    );
    if (
      (!allowWorkflow && workflowTasks.length > 0) ||
      workflowTasks.length > 1 ||
      evidenceIds.size === 0 ||
      specialistRoles.size < 2 ||
      !synthesizer ||
      !reviewer
    ) {
      return false;
    }
    const sharedEvidenceId = [...evidenceIds].find((evidenceId) =>
      specialists.every((task) => task.dependsOn.includes(evidenceId)),
    );
    if (
      !sharedEvidenceId ||
      specialists.some((task) =>
        task.dependsOn.some((dependency) => specialistIds.has(dependency)),
      ) ||
      specialists.some(
        (task) =>
          !task.dependsOn.some((dependency) => evidenceIds.has(dependency)),
      ) ||
      specialists.some(
        (task) => !synthesizer.dependsOn.includes(task.taskId),
      ) ||
      !reviewer.dependsOn.includes(synthesizer.taskId)
    ) {
      return false;
    }
    if (
      workflowTasks.some(
        (task) =>
          task.taskType !== 'workflow' ||
          task.agentRole !== undefined ||
          !task.dependsOn.includes(reviewer.taskId),
      )
    ) {
      return false;
    }
    return true;
  }

  private stringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === 'string')
          .slice(0, 32)
      : [];
  }
}
