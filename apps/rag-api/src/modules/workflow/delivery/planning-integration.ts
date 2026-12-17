import type { ChangeSpec } from './runtime';
import type { LoadedContext } from './delivery.helpers';
import {
  buildTemplatePlan,
  type ChangePlan,
  type PlanningRequest,
  type PlanningRisk,
} from './planner';
import { buildSchedule, type ScheduleResult } from './planning-scheduler';
import {
  buildWorkerTaskOrder,
  createBudgetLedger,
  createSkillRegistry,
  registerSkill,
  type WorkerTaskOrder,
} from './runtime-control';

type PlanningHandoff = NonNullable<LoadedContext['handoff']>;

export interface DeliveryPlanBundle {
  plan: ChangePlan;
  schedule: ScheduleResult;
  generatedAt: string;
}

function riskFromHandoff(handoff: PlanningHandoff): PlanningRisk {
  const levels = handoff.context.stages
    .map((stage) => stage.riskLevel)
    .filter(
      (value): value is PlanningRisk =>
        value === 'low' || value === 'medium' || value === 'high',
    );
  if (levels.includes('high')) return 'high';
  if (levels.includes('medium')) return 'medium';
  return levels.length ? 'low' : 'medium';
}

function requirementFromHandoff(
  spec: ChangeSpec,
  handoff: PlanningHandoff,
): string {
  const brief = handoff.context.brief?.trim() || '按已批准交接包完成变更。';
  const summaries = handoff.context.stages
    .map((stage) => `${stage.role}: ${stage.summary ?? ''}`.trim())
    .filter(Boolean)
    .join('\n');
  return (
    `${brief}\n${summaries}`.trim().slice(0, 7_800) || `完成 ${spec.changeId}`
  );
}

/**
 * 从已批准 Spec 与交接包构造 Planner 的结构化请求。只负责适配，不执行计划；
 * 影响面按角色与写范围拆分（测试路径单独形成 tests 面），风险取交接包最高风险。
 */
export function buildDeliveryPlanningRequest(
  spec: ChangeSpec,
  handoff: PlanningHandoff,
): PlanningRequest {
  const testPaths = spec.writePaths.filter((path) =>
    /^(tests?|e2e)(\/|$)/.test(path),
  );
  const codePaths = spec.writePaths.filter((path) => !testPaths.includes(path));
  const surfaces: Array<{
    module: string;
    area: 'frontend' | 'backend' | 'tests';
    writePaths: string[];
  }> = [];
  if (codePaths.length) {
    surfaces.push({
      module: 'delivery-app',
      area: spec.executorRole === 'frontend' ? 'frontend' : 'backend',
      writePaths: codePaths,
    });
  }
  if (testPaths.length) {
    surfaces.push({
      module: 'delivery-tests',
      area: 'tests',
      writePaths: testPaths,
    });
  }
  if (!surfaces.length) {
    surfaces.push({
      module: 'delivery-app',
      area: spec.executorRole === 'frontend' ? 'frontend' : 'backend',
      writePaths: [...spec.writePaths],
    });
  }
  const risk = riskFromHandoff(handoff);
  return {
    changeId: spec.changeId,
    revision: spec.revision,
    requirement: requirementFromHandoff(spec, handoff),
    baseCommit: spec.baseCommit,
    risk,
    mode: 'change',
    acceptanceIds: [...spec.acceptanceIds],
    impact: { surfaces },
    budget: {
      maxToolCalls: 80,
      maxTokens: 120_000,
      maxDurationMs: 900_000,
      maxCostUsd: 5,
    },
  };
}

/** P1.06 模板规划 + P1.07 初始波次；返回值完全由程序校验后的 plan 派生。 */
export function buildDeliveryPlanBundle(
  spec: ChangeSpec,
  handoff: PlanningHandoff,
): DeliveryPlanBundle {
  const request = buildDeliveryPlanningRequest(spec, handoff);
  const plan = buildTemplatePlan(request);
  const schedule = buildSchedule([plan], { maxParallel: 4 });
  return { plan, schedule, generatedAt: new Date().toISOString() };
}

export const DEFAULT_WORKER_BUDGET = {
  maxCalls: 80,
  maxTokens: 160_000,
  maxDurationMs: 900_000,
  maxCostUsd: 5,
} as const;

/** P1.08 结构化 Worker 任务单：绑定模型、工具、Spec/输入版本、验收条件与预算。 */
export function buildDeliveryWorkerOrder(input: {
  spec: ChangeSpec;
  taskId: string;
  runId: string;
  role: 'frontend' | 'backend';
  objective: string;
  model?: string;
  allowedTools: readonly string[];
}): {
  order: WorkerTaskOrder;
  budgetLedger: ReturnType<typeof createBudgetLedger>;
} {
  const registry = registerSkill(createSkillRegistry(), {
    skillId: 'delivery-builder',
    version: '1.0.0',
    title: 'V1 delivery builder',
    roles: ['frontend', 'backend'],
    tools: ['workspace_agent_command'],
    instructions: 'Follow the approved Spec, write scope and workspace policy.',
  }).registry;
  const order = buildWorkerTaskOrder({
    spec: input.spec,
    taskId: input.taskId,
    runId: input.runId,
    role: input.role,
    model: input.model || 'configured-model',
    objective: input.objective.slice(0, 4_000),
    allowedTools: input.allowedTools,
    requiredTools: ['workspace_agent_command'],
    acceptanceIds: [...input.spec.acceptanceIds],
    writePaths: [...input.spec.writePaths],
    budget: { ...DEFAULT_WORKER_BUDGET },
    skillRegistry: registry,
    skills: [{ skillId: 'delivery-builder', version: '1.0.0' }],
    inputVersions: [],
  });
  return {
    order,
    budgetLedger: createBudgetLedger(input.taskId, order.budget),
  };
}
