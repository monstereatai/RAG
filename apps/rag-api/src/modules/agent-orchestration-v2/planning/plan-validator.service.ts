import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { McpProvider } from '../../../providers/mcp/mcp.provider';
import {
  orchestrationBudgetSchema,
  deriveV2StrategyChain,
  executionPlanV2Schema,
  type ExecutionPlanV2,
  type OrchestrationBudget,
} from '../contracts/orchestration-v2.types';

const DEFAULT_BUDGET: OrchestrationBudget = {
  maxSteps: 18,
  maxModelCalls: 24,
  maxToolCalls: 24,
  maxDelegations: 6,
  maxRetries: 4,
  maxReplans: 2,
  maxTokens: 120_000,
  maxCost: 1,
  maxDurationMs: 900_000,
  maxParallelTasks: 4,
  maxGraphNodes: 24,
};

@Injectable()
export class V2PlanValidatorService {
  constructor(
    private readonly config: ConfigService,
    private readonly mcp: McpProvider,
  ) {}

  serverBudget(): OrchestrationBudget {
    const configured =
      this.config.get<Partial<OrchestrationBudget>>(
        'agentOrchestrationV2.budget',
      ) ?? {};
    return orchestrationBudgetSchema.parse({
      ...DEFAULT_BUDGET,
      ...configured,
    });
  }

  effectiveBudget(
    requested?: Partial<OrchestrationBudget>,
  ): OrchestrationBudget {
    const server = this.serverBudget();
    const merged = { ...server };
    for (const key of Object.keys(server) as Array<keyof OrchestrationBudget>) {
      const value = requested?.[key];
      if (value === undefined) continue;
      if (value > server[key]) {
        throw new BadRequestException(`预算 ${key} 不能超过服务端上限`);
      }
      merged[key] = value;
    }
    return orchestrationBudgetSchema.parse(merged);
  }

  validate(plan: ExecutionPlanV2, tenantId: string): ExecutionPlanV2 {
    const parsed = executionPlanV2Schema.parse(plan);
    const budget = this.serverBudget();
    if (parsed.taskType !== parsed.classification.taskType) {
      throw new BadRequestException('计划任务类型与分类结果不一致');
    }
    if (
      parsed.taskType === 'multi_agent' &&
      (parsed.tasks.length < 2 ||
        parsed.orchestration.coordinator !== 'supervisor')
    ) {
      throw new BadRequestException(
        'multi_agent 计划必须由 Supervisor 协调至少两个任务',
      );
    }
    if (
      parsed.orchestration.coordinator === 'supervisor' &&
      parsed.taskType !== 'multi_agent'
    ) {
      throw new BadRequestException(
        'Supervisor 协调器只允许用于 multi_agent 计划',
      );
    }
    const expectedStrategyChain = deriveV2StrategyChain({
      coordinator: parsed.orchestration.coordinator,
      execution: parsed.orchestration.execution,
      tasks: parsed.tasks,
    });
    if (
      JSON.stringify(parsed.orchestration.strategyChain) !==
      JSON.stringify(expectedStrategyChain)
    ) {
      throw new BadRequestException('编排策略与计划任务结构不匹配');
    }
    if (parsed.taskType === 'multi_agent') {
      const roles = new Set(
        parsed.tasks
          .map((task) => task.agentRole)
          .filter((role): role is NonNullable<typeof role> => Boolean(role)),
      );
      const specialistTasks = parsed.tasks.filter(
        (task) =>
          task.executor === 'loop' &&
          task.agentRole &&
          !['generalist', 'planner', 'synthesizer', 'reviewer'].includes(
            task.agentRole,
          ),
      );
      const specialistRoles = new Set(
        specialistTasks.map((task) => task.agentRole),
      );
      const evidenceTasks = parsed.tasks.filter(
        (task) => task.executor === 'rag_v2',
      );
      const sharedEvidenceTask = evidenceTasks.find((evidence) =>
        specialistTasks.every((task) =>
          task.dependsOn.includes(evidence.taskId),
        ),
      );
      const specialistTaskIds = new Set(
        specialistTasks.map((task) => task.taskId),
      );
      const synthesizer = parsed.tasks.find(
        (task) => task.executor === 'loop' && task.agentRole === 'synthesizer',
      );
      const reviewer = parsed.tasks.find(
        (task) => task.executor === 'loop' && task.agentRole === 'reviewer',
      );
      if (
        roles.size < 3 ||
        specialistRoles.size < 2 ||
        !roles.has('synthesizer') ||
        !roles.has('reviewer') ||
        !sharedEvidenceTask ||
        !synthesizer ||
        !reviewer ||
        specialistTasks.some((task) =>
          task.dependsOn.some((dependency) =>
            specialistTaskIds.has(dependency),
          ),
        ) ||
        specialistTasks.some(
          (task) => !synthesizer.dependsOn.includes(task.taskId),
        ) ||
        !reviewer.dependsOn.includes(synthesizer.taskId)
      ) {
        throw new BadRequestException(
          'Super-Agent 计划必须包含共享证据、至少两个并行专业 Worker、综合 Worker 和复核 Worker',
        );
      }
    }
    if (
      parsed.orchestration.scheduler !==
      (parsed.tasks.length > 1 ? 'dag' : 'single')
    ) {
      throw new BadRequestException('调度模式与计划任务数不匹配');
    }
    if (parsed.tasks.length > budget.maxGraphNodes) {
      throw new BadRequestException('任务图节点数超过服务端上限');
    }
    if (parsed.tasks.length - 1 > parsed.budget.maxDelegations) {
      throw new BadRequestException('计划任务数超过当前 Run 的 Agent 委派预算');
    }
    for (const key of Object.keys(budget) as Array<keyof OrchestrationBudget>) {
      if (parsed.budget[key] > budget[key]) {
        throw new BadRequestException(`计划预算 ${key} 超过服务端上限`);
      }
    }

    const ids = new Set<string>();
    for (const task of parsed.tasks) {
      if (ids.has(task.taskId))
        throw new BadRequestException(`重复任务 ID：${task.taskId}`);
      ids.add(task.taskId);
      if (task.executor === 'workflow' && task.taskType !== 'workflow') {
        throw new BadRequestException(
          `Workflow 执行器不能承载 ${task.taskType} 任务`,
        );
      }
      if (task.executor === 'coding_task' && task.taskType !== 'coding_task') {
        throw new BadRequestException(
          `Coding 执行器不能承载 ${task.taskType} 任务`,
        );
      }
      if (task.executor === 'loop' && task.workerMode !== 'react') {
        throw new BadRequestException(
          `loop 任务 ${task.taskId} 必须使用 react workerMode`,
        );
      }
      if (task.executor !== 'loop' && task.workerMode !== 'direct') {
        throw new BadRequestException(
          `非 loop 任务 ${task.taskId} 必须使用 direct workerMode`,
        );
      }
      if (task.agentRole && task.executor !== 'loop') {
        throw new BadRequestException(
          `专业角色 ${task.agentRole} 必须由 loop Worker 执行`,
        );
      }
      this.validateExecutorInput(task.executor, task.input);
      if (task.executor === 'loop') {
        const requested = Array.isArray(task.input.allowedTools)
          ? task.input.allowedTools.filter(
              (item): item is string => typeof item === 'string',
            )
          : [];
        const available = new Set(
          this.mcp.getMcpTools(tenantId).map((tool) => tool.name),
        );
        const unknown = requested.filter((tool) => !available.has(tool));
        if (unknown.length > 0) {
          throw new BadRequestException(
            `工具未注册或未授权：${unknown.join(', ')}`,
          );
        }
      }
    }
    for (const task of parsed.tasks) {
      if (new Set(task.dependsOn).size !== task.dependsOn.length) {
        throw new BadRequestException(`任务 ${task.taskId} 包含重复依赖`);
      }
      if (new Set(task.inputRefs).size !== task.inputRefs.length) {
        throw new BadRequestException(`任务 ${task.taskId} 包含重复产物引用`);
      }
      if (task.dependsOn.includes(task.taskId)) {
        throw new BadRequestException(`任务 ${task.taskId} 不能依赖自身`);
      }
      for (const dependency of task.dependsOn) {
        if (!ids.has(dependency)) {
          throw new BadRequestException(
            `任务 ${task.taskId} 依赖不存在的任务 ${dependency}`,
          );
        }
      }
      for (const ref of task.inputRefs) {
        if (!ids.has(ref)) {
          throw new BadRequestException(
            `任务 ${task.taskId} 引用了不存在的产物 ${ref}`,
          );
        }
        if (!task.dependsOn.includes(ref)) {
          throw new BadRequestException(
            `任务 ${task.taskId} 的产物引用必须是其依赖任务`,
          );
        }
      }
    }
    this.assertAcyclic(parsed);
    return parsed;
  }

  private validateExecutorInput(
    executor: string,
    input: Record<string, unknown>,
  ) {
    if (executor === 'rag_v2') {
      const query = input.query;
      if (
        query !== undefined &&
        (typeof query !== 'string' || query.length > 10_000)
      ) {
        throw new BadRequestException('rag_v2.query 格式错误');
      }
    }
    if (executor === 'workflow') {
      if (typeof input.projectId !== 'string' || !input.projectId.trim()) {
        throw new BadRequestException('workflow 执行器需要 projectId');
      }
      if (typeof input.brief !== 'string' || input.brief.trim().length < 10) {
        throw new BadRequestException(
          'workflow 执行器需要至少 10 个字符的 brief',
        );
      }
    }
    if (executor === 'coding_task') {
      if (typeof input.artifactId !== 'string' || !input.artifactId.trim()) {
        throw new BadRequestException('coding_task 执行器需要 artifactId');
      }
      if (typeof input.instruction !== 'string' || !input.instruction.trim()) {
        throw new BadRequestException('coding_task 执行器需要 instruction');
      }
    }
    if (executor === 'loop') {
      if (typeof input.prompt !== 'string' || !input.prompt.trim()) {
        throw new BadRequestException('loop 执行器需要 prompt');
      }
    }
  }

  private assertAcyclic(plan: ExecutionPlanV2): void {
    const dependencies = new Map(
      plan.tasks.map((task) => [task.taskId, task.dependsOn]),
    );
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (taskId: string) => {
      if (visited.has(taskId)) return;
      if (visiting.has(taskId))
        throw new BadRequestException('任务依赖图包含环');
      visiting.add(taskId);
      for (const dependency of dependencies.get(taskId) ?? [])
        visit(dependency);
      visiting.delete(taskId);
      visited.add(taskId);
    };
    for (const task of plan.tasks) visit(task.taskId);
  }
}
