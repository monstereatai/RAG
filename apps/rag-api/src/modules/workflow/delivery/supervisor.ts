/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import type { ProductionRole } from '../production-workflow.state';
import { FAILURE_CATEGORIES, type FailureCategory, type RepairTaskScope } from './failure-attribution';
import {
  stableDigest, createBudgetLedger, consumeBudget, normalizeBudgetUsage,
  type RuntimeBudget, type BudgetLedger, type BudgetUsage,
} from './runtime-control';

/**
 * P2.11 Supervisor 按需协调：
 * - 仅证据冲突 / 归属不清 / 依赖变化触发；明确归因（含明确环境异常）不触发，不占用预算。
 * - 调查计划严格只读且可并行；汇总证据后只提出受影响任务的局部计划。
 * - 轮次与预算有上限；需求不明确、冲突持续或超预算转人工；可降级为单执行者串行执行。
 */

export const SUPERVISOR_TRIGGERS = ['evidence_conflict', 'unclear_attribution', 'dependency_change'] as const;
export type SupervisorTriggerReason = (typeof SUPERVISOR_TRIGGERS)[number];
export const SUPERVISOR_READ_ONLY_TOOLS = ['repo.read', 'evidence.read', 'log.read', 'dependency.read', 'contract.read'] as const;
export type SupervisorExecutionMode = 'coordinated' | 'single_executor';
export type SupervisorHumanReason = 'requirement_unclear' | 'budget_exhausted' | 'max_rounds' | 'conflict_unresolved' | 'ownership_unresolved';
const HUMAN_LABEL: Record<SupervisorHumanReason, string> = {
  requirement_unclear: '需求不明确', budget_exhausted: '协调预算耗尽', max_rounds: '达到最大协调轮次',
  conflict_unresolved: '证据冲突未解决', ownership_unresolved: '归属/依赖影响未确认',
};
const SUPERVISOR_PLAN_STRATEGIES = ['local_fix', 'full_ci_rework', 'recover_environment'] as const;
type PlanStrategy = (typeof SUPERVISOR_PLAN_STRATEGIES)[number];

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const EVIDENCE = /^[A-Za-z0-9_.:/?#@!$&'()*+,;=%-]{1,512}$/;
const CHECK = /^[a-z][a-z0-9._-]{0,63}$/;
const ACCEPTANCE = /^[A-Za-z0-9_.:-]{1,80}$/;
const PRODUCTION_ROLES = ['product', 'design', 'frontend', 'backend', 'qa', 'operations'] as const;
const TRACKS = ['evidence', 'ownership', 'dependency'] as const;
type Track = (typeof TRACKS)[number];
const TRACK_QUESTION: Record<Track, string> = {
  evidence: '只读核对冲突证据的来源、候选摘要与检查批次一致性，列出支持与反对证据。',
  ownership: '只读核对失败证据到任务/验收项的归属，给出可反驳的备选归属。',
  dependency: '只读核对依赖变化前后版本及受影响任务，判断是否需要局部重排或重跑。',
};
const TRACK_TOOLS: Record<Track, readonly string[]> = {
  evidence: ['repo.read', 'evidence.read', 'log.read'],
  ownership: ['repo.read', 'evidence.read'],
  dependency: ['repo.read', 'dependency.read'],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Invalid ${label}`);
}
function str(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}
function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid ${label}`);
  return value;
}
function sorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}
function safePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value || value.length > 300 || value.startsWith('/') || value.includes('\\') || value.includes('\0') || value.includes('*') || value.includes('?')) throw new Error(`Invalid ${label}`);
  if (value.split('/').some((segment) => !segment || segment === '.' || segment === '..')) throw new Error(`Invalid ${label}`);
  return value;
}
function pathList(value: unknown, label: string): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 200) throw new Error(`Invalid ${label}`);
  return sorted(value.map((item) => safePath(item, label)));
}
function strList(value: unknown, pattern: RegExp, label: string, allowEmpty = true): readonly string[] {
  if (value === undefined) {
    if (allowEmpty) return [];
    throw new Error(`Invalid ${label}`);
  }
  if (!Array.isArray(value) || value.length > 200) throw new Error(`Invalid ${label}`);
  const list = sorted(value.map((item) => str(item, pattern, label)));
  if (!allowEmpty && !list.length) throw new Error(`Invalid ${label}`);
  return list;
}
function pathOverlaps(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

// ---------------------------------------------------------------------------
// 触发判断
// ---------------------------------------------------------------------------

export type DependencyChange = { taskId: string; dependencyTaskId: string; before: string | null; after: string | null; detail?: string };
export type SupervisorAttributionSignal = {
  category: FailureCategory; evidenceConflict?: boolean; conflicts?: readonly string[];
  affectedTasks?: readonly string[]; digest?: string;
};
export type SupervisorSignal = {
  attribution?: SupervisorAttributionSignal; evidenceConflicts?: readonly string[];
  ownershipUnclear?: boolean; dependencyChanges?: readonly DependencyChange[]; requirementClear?: boolean;
};
export type SupervisorTriggerDecision = {
  required: boolean; reasons: readonly SupervisorTriggerReason[]; details: readonly string[];
  requirementClear: boolean; digest: string;
};

function versionPart(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  return text(value, label, 80);
}
function normalizeDependencyChanges(value: unknown): readonly DependencyChange[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new Error('Invalid dependency changes');
  const changes = value.map((item, index) => {
    assertRecord(item, `dependency change ${index}`);
    const change: DependencyChange = {
      taskId: str(item.taskId, ID, 'dependency taskId'),
      dependencyTaskId: str(item.dependencyTaskId, ID, 'dependencyTaskId'),
      before: versionPart(item.before, 'dependency before'),
      after: versionPart(item.after, 'dependency after'),
    };
    if (item.detail !== undefined) change.detail = text(item.detail, 'dependency detail', 300);
    if (change.before === change.after) throw new Error('Dependency change must alter before/after');
    return change;
  });
  return changes.sort((left, right) =>
    `${left.taskId}|${left.dependencyTaskId}|${left.before ?? ''}|${left.after ?? ''}`.localeCompare(
      `${right.taskId}|${right.dependencyTaskId}|${right.before ?? ''}|${right.after ?? ''}`,
    ),
  );
}
function normalizeAttributionSignal(value: unknown): SupervisorAttributionSignal | undefined {
  if (value === undefined) return undefined;
  assertRecord(value, 'supervisor attribution');
  if (!(FAILURE_CATEGORIES as readonly string[]).includes(value.category as string)) throw new Error('Invalid supervisor attribution category');
  if (value.evidenceConflict !== undefined && typeof value.evidenceConflict !== 'boolean') throw new Error('Invalid evidenceConflict');
  const result: SupervisorAttributionSignal = { category: value.category as FailureCategory };
  if (value.evidenceConflict !== undefined) result.evidenceConflict = value.evidenceConflict;
  if (value.conflicts !== undefined) {
    if (!Array.isArray(value.conflicts) || value.conflicts.some((item) => typeof item !== 'string')) throw new Error('Invalid attribution conflicts');
    result.conflicts = [...(value.conflicts as string[])];
  }
  if (value.affectedTasks !== undefined) {
    if (!Array.isArray(value.affectedTasks) || value.affectedTasks.some((item) => typeof item !== 'string')) throw new Error('Invalid attribution affectedTasks');
    result.affectedTasks = [...(value.affectedTasks as string[])];
  }
  if (value.digest !== undefined) result.digest = text(value.digest, 'attribution digest', 128);
  return result;
}

/**
 * 三种触发条件之外一律不触发：明确前端/后端/契约/测试/环境归因且归属任务明确时不调用 Supervisor。
 */
export function shouldTriggerSupervisor(signal: SupervisorSignal): SupervisorTriggerDecision {
  assertRecord(signal, 'supervisor signal');
  const attribution = normalizeAttributionSignal(signal.attribution);
  if (signal.evidenceConflicts !== undefined && (!Array.isArray(signal.evidenceConflicts) || signal.evidenceConflicts.some((item) => typeof item !== 'string'))) {
    throw new Error('Invalid evidence conflicts');
  }
  if (signal.ownershipUnclear !== undefined && typeof signal.ownershipUnclear !== 'boolean') throw new Error('Invalid ownershipUnclear');
  if (signal.requirementClear !== undefined && typeof signal.requirementClear !== 'boolean') throw new Error('Invalid requirementClear');
  const dependencyChanges = normalizeDependencyChanges(signal.dependencyChanges);
  const requirementClear = signal.requirementClear ?? true;
  const conflicts = sorted([...(attribution?.conflicts ?? []), ...(signal.evidenceConflicts ?? [])]);
  const reasons: SupervisorTriggerReason[] = [];
  const details: string[] = [];
  if (attribution?.evidenceConflict === true || conflicts.length > 0) {
    reasons.push('evidence_conflict');
    details.push(...(conflicts.length ? conflicts : ['attribution marked evidenceConflict']));
  }
  let unclear = signal.ownershipUnclear === true;
  if (attribution) {
    if (attribution.category === 'unknown') unclear = true;
    else if (attribution.category !== 'environment' && !(attribution.affectedTasks ?? []).length) unclear = true;
  }
  if (unclear) {
    reasons.push('unclear_attribution');
    details.push(attribution?.category === 'unknown' ? 'attribution category=unknown' : 'no clear affected task ownership');
  }
  if (dependencyChanges.length) {
    reasons.push('dependency_change');
    details.push(...dependencyChanges.map((change) => `${change.taskId} -> ${change.dependencyTaskId}: ${change.before ?? '∅'} -> ${change.after ?? '∅'}`));
  }
  const body = {
    attribution: attribution
      ? { category: attribution.category, evidenceConflict: attribution.evidenceConflict ?? false, conflicts: sorted(attribution.conflicts ?? []), affectedTasks: sorted(attribution.affectedTasks ?? []), digest: attribution.digest ?? null }
      : null,
    evidenceConflicts: sorted(signal.evidenceConflicts ?? []),
    ownershipUnclear: signal.ownershipUnclear ?? false,
    dependencyChanges, requirementClear,
  };
  return { required: reasons.length > 0, reasons, details, requirementClear, digest: stableDigest('supervisor-trigger', body) };
}

// ---------------------------------------------------------------------------
// 只读调查计划（可并行、无写权限）
// ---------------------------------------------------------------------------

export type SupervisorInvestigationTask = {
  taskId: string; track: Track; readOnly: true; allowedTools: readonly string[]; question: string;
};
export type SupervisorInvestigationPlan = {
  planId: string; sessionId: string; readOnly: true; writeAllowed: false;
  tasks: readonly SupervisorInvestigationTask[]; waves: readonly (readonly string[])[]; digest: string;
};

function investigationBody(plan: Omit<SupervisorInvestigationPlan, 'planId' | 'digest'>) {
  return { sessionId: plan.sessionId, readOnly: plan.readOnly, writeAllowed: plan.writeAllowed, tasks: plan.tasks, waves: plan.waves };
}
function sealInvestigation(plan: Omit<SupervisorInvestigationPlan, 'planId' | 'digest'>): SupervisorInvestigationPlan {
  const digest = stableDigest('supervisor-investigation', investigationBody(plan));
  return { planId: `investigation:${digest.slice(0, 32)}`, ...plan, digest };
}

/** 生成只读调查计划：冲突/归属调查可并行；依赖变化单独成轨；全部工具均为只读能力。 */
export function planInvestigation(session: SupervisorSession): SupervisorInvestigationPlan {
  assertRecord(session, 'supervisor session');
  if (session.status !== 'investigating') throw new Error(`Cannot plan investigation for status ${session.status}`);
  const reasons = new Set(session.trigger.reasons);
  const tracks: Track[] = [];
  if (reasons.has('evidence_conflict') || reasons.has('unclear_attribution')) tracks.push('evidence', 'ownership');
  if (reasons.has('dependency_change')) tracks.push('dependency');
  if (!tracks.length) throw new Error('Supervisor has no trigger to investigate');
  const tasks: SupervisorInvestigationTask[] = tracks.map((track) => ({
    taskId: `investigation:${track}`, track, readOnly: true,
    allowedTools: [...TRACK_TOOLS[track]], question: TRACK_QUESTION[track],
  }));
  const plan = sealInvestigation({
    sessionId: session.sessionId, readOnly: true, writeAllowed: false, tasks,
    waves: [tasks.map((task) => task.taskId)],
  });
  assertReadOnlyInvestigation(plan);
  return plan;
}

/** 程序校验：任何写能力、非只读标记、任务遗漏或摘要被篡改都拒绝。 */
export function assertReadOnlyInvestigation(plan: SupervisorInvestigationPlan): void {
  assertRecord(plan, 'investigation plan');
  const reasons: string[] = [];
  if (plan.readOnly !== true) reasons.push('investigation must be readOnly');
  if (plan.writeAllowed !== false) reasons.push('investigation must forbid writes');
  if (!Array.isArray(plan.tasks) || !plan.tasks.length) reasons.push('investigation tasks missing');
  const taskIds: string[] = [];
  for (const task of Array.isArray(plan.tasks) ? plan.tasks : []) {
    if (!isRecord(task)) { reasons.push('invalid investigation task'); continue; }
    taskIds.push(String(task.taskId));
    if (task.readOnly !== true) reasons.push(`task ${String(task.taskId)} is not readOnly`);
    if (!(TRACKS as readonly string[]).includes(String(task.track))) reasons.push(`task ${String(task.taskId)} has invalid track`);
    if (!Array.isArray(task.allowedTools) || !task.allowedTools.length || task.allowedTools.some((tool) => !(SUPERVISOR_READ_ONLY_TOOLS as readonly string[]).includes(tool))) {
      reasons.push(`task ${String(task.taskId)} requests non read-only tools`);
    }
    if (typeof task.question !== 'string' || !task.question.trim()) reasons.push(`task ${String(task.taskId)} lacks question`);
  }
  if (!Array.isArray(plan.waves) || plan.waves.flat().length !== taskIds.length || sorted(plan.waves.flat()).join('|') !== sorted(taskIds).join('|')) {
    reasons.push('investigation waves do not match tasks');
  }
  try {
    const { planId, digest: actualDigest, ...body } = plan;
    const expected = stableDigest('supervisor-investigation', investigationBody(body));
    if (actualDigest !== expected) reasons.push('investigation digest mismatch');
    if (planId !== `investigation:${expected.slice(0, 32)}`) reasons.push('investigation id mismatch');
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : 'invalid investigation plan');
  }
  if (reasons.length) throw new Error(`Read-only investigation violated: ${reasons.join('; ')}`);
}

// ---------------------------------------------------------------------------
// 证据汇总
// ---------------------------------------------------------------------------

export type SupervisorFinding = {
  findingId: string; track: Track; claim: string; conclusion: 'confirmed' | 'conflict' | 'unresolved';
  evidenceIds: readonly string[]; affectedTasks?: readonly string[]; affectedPaths?: readonly string[];
  acceptanceIds?: readonly string[]; checkNames?: readonly string[]; strategy?: PlanStrategy;
};
export type SupervisorEvidenceSummary = {
  summaryId: string; findingIds: readonly string[]; evidenceIds: readonly string[];
  evidence: readonly { evidenceId: string; tracks: readonly Track[]; findingIds: readonly string[] }[];
  conflicts: readonly string[]; unresolved: readonly string[]; confirmed: readonly string[];
  affectedTasks: readonly string[]; affectedPaths: readonly string[]; acceptanceIds: readonly string[];
  checkNames: readonly string[]; strategies: readonly PlanStrategy[]; resolved: boolean; digest: string;
};

function normalizeFindings(value: unknown): readonly SupervisorFinding[] {
  if (!Array.isArray(value) || !value.length || value.length > 50) throw new Error('Invalid supervisor findings');
  const ids = new Set<string>();
  return value.map((item, index) => {
    assertRecord(item, `supervisor finding ${index}`);
    const findingId = str(item.findingId, ID, 'findingId');
    if (ids.has(findingId)) throw new Error('Duplicate supervisor finding');
    ids.add(findingId);
    if (!(TRACKS as readonly string[]).includes(item.track as string)) throw new Error('Invalid finding track');
    const conclusion = item.conclusion;
    if (conclusion !== 'confirmed' && conclusion !== 'conflict' && conclusion !== 'unresolved') throw new Error('Invalid finding conclusion');
    if (!Array.isArray(item.evidenceIds) || !item.evidenceIds.length) throw new Error('Finding requires evidence');
    const finding: SupervisorFinding = {
      findingId, track: item.track as Track, claim: text(item.claim, 'finding claim', 500),
      conclusion, evidenceIds: sorted(item.evidenceIds.map((evidenceId) => str(evidenceId, EVIDENCE, 'finding evidenceId'))),
    };
    if (item.affectedTasks !== undefined) finding.affectedTasks = strList(item.affectedTasks, ID, 'finding affectedTasks');
    if (item.affectedPaths !== undefined) finding.affectedPaths = pathList(item.affectedPaths, 'finding affectedPaths');
    if (item.acceptanceIds !== undefined) finding.acceptanceIds = strList(item.acceptanceIds, ACCEPTANCE, 'finding acceptanceIds');
    if (item.checkNames !== undefined) finding.checkNames = strList(item.checkNames, CHECK, 'finding checkNames');
    if (item.strategy !== undefined) {
      if (!(SUPERVISOR_PLAN_STRATEGIES as readonly string[]).includes(item.strategy as string)) throw new Error('Invalid finding strategy');
      finding.strategy = item.strategy as PlanStrategy;
    }
    return finding;
  });
}

/** 汇总证据：去重 evidenceId、标记冲突/未决结论与已确认的受影响范围。 */
export function aggregateSupervisorFindings(findingsInput: readonly SupervisorFinding[]): SupervisorEvidenceSummary {
  const findings = normalizeFindings(findingsInput);
  const conflicts = sorted(findings.filter((item) => item.conclusion === 'conflict').map((item) => item.claim));
  const unresolved = sorted(findings.filter((item) => item.conclusion === 'unresolved').map((item) => item.claim));
  const confirmed = sorted(findings.filter((item) => item.conclusion === 'confirmed').map((item) => item.claim));
  const evidenceMap = new Map<string, { tracks: Set<Track>; findingIds: Set<string> }>();
  const strategies = new Set<PlanStrategy>();
  for (const finding of findings) {
    for (const evidenceId of finding.evidenceIds) {
      const entry = evidenceMap.get(evidenceId) ?? { tracks: new Set<Track>(), findingIds: new Set<string>() };
      entry.tracks.add(finding.track);
      entry.findingIds.add(finding.findingId);
      evidenceMap.set(evidenceId, entry);
    }
    if (finding.strategy) strategies.add(finding.strategy);
  }
  const evidence = [...evidenceMap.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([evidenceId, entry]) => ({
    evidenceId, tracks: [...entry.tracks].sort(), findingIds: [...entry.findingIds].sort(),
  }));
  const affectedTasks = sorted(findings.flatMap((finding) => [...(finding.affectedTasks ?? [])]));
  const affectedPaths = sorted(findings.flatMap((finding) => [...(finding.affectedPaths ?? [])]));
  const acceptanceIds = sorted(findings.flatMap((finding) => [...(finding.acceptanceIds ?? [])]));
  const checkNames = sorted(findings.flatMap((finding) => [...(finding.checkNames ?? [])]));
  const strategyList = [...strategies].sort();
  const resolved = conflicts.length === 0 && unresolved.length === 0 && confirmed.length > 0
    && (affectedTasks.length > 0 || strategyList.includes('recover_environment'));
  const body = {
    findingIds: findings.map((finding) => finding.findingId).sort(), evidenceIds: evidence.map((item) => item.evidenceId),
    evidence, conflicts, unresolved, confirmed, affectedTasks, affectedPaths, acceptanceIds, checkNames,
    strategies: strategyList, resolved,
  };
  const digest = stableDigest('supervisor-evidence-summary', body);
  return { summaryId: `evidence-summary:${digest.slice(0, 32)}`, ...body, digest };
}

// ---------------------------------------------------------------------------
// 局部计划与单执行者降级
// ---------------------------------------------------------------------------

export type SupervisorTaskScope = RepairTaskScope & { allowedTools: readonly string[] };

function normalizeTaskScopes(value: unknown): readonly SupervisorTaskScope[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) throw new Error('Invalid supervisor task scopes');
  const ids = new Set<string>();
  const scopes = value.map((item, index) => {
    assertRecord(item, `supervisor task scope ${index}`);
    const taskId = str(item.taskId, ID, 'task scope taskId');
    if (ids.has(taskId)) throw new Error('Duplicate supervisor task scope');
    ids.add(taskId);
    if (!(PRODUCTION_ROLES as readonly string[]).includes(item.role as string)) throw new Error('Invalid supervisor task role');
    if (!Array.isArray(item.allowedTools) || !item.allowedTools.length || item.allowedTools.some((tool) => typeof tool !== 'string' || !tool.trim())) throw new Error('Invalid supervisor task allowedTools');
    const dependsOn = item.dependsOn === undefined ? [] : strList(item.dependsOn, ID, 'task dependsOn');
    return {
      taskId, role: item.role as ProductionRole,
      writePaths: pathList(item.writePaths, 'task writePaths'),
      acceptanceIds: strList(item.acceptanceIds, ACCEPTANCE, 'task acceptanceIds'),
      checks: strList(item.checks, CHECK, 'task checks'),
      allowedTools: sorted(item.allowedTools as string[]), dependsOn,
    };
  });
  for (const scope of scopes) if (scope.dependsOn?.some((dep) => !ids.has(dep))) throw new Error('Unknown supervisor task dependency');
  return scopes;
}

export type SupervisorPlanStep = {
  stepId: string; kind: 'local_fix' | 'rerun_checks' | 'recover_environment';
  taskId?: string; role?: ProductionRole; writePaths: readonly string[]; acceptanceIds: readonly string[];
  allowedTools: readonly string[]; checkNames: readonly string[]; readOnly: boolean; evidenceIds: readonly string[];
};
export type SupervisorLocalPlan = {
  planId: string; sessionId: string; mode: SupervisorExecutionMode; strategy: PlanStrategy;
  steps: readonly SupervisorPlanStep[]; waves: readonly (readonly string[])[];
  affectedTasks: readonly string[]; affectedPaths: readonly string[]; acceptanceIds: readonly string[];
  evidenceIds: readonly string[]; requiresFullCi: boolean; digest: string;
};

function planBody(plan: Omit<SupervisorLocalPlan, 'planId' | 'digest'>) {
  return {
    sessionId: plan.sessionId, mode: plan.mode, strategy: plan.strategy, steps: plan.steps, waves: plan.waves,
    affectedTasks: plan.affectedTasks, affectedPaths: plan.affectedPaths, acceptanceIds: plan.acceptanceIds,
    evidenceIds: plan.evidenceIds, requiresFullCi: plan.requiresFullCi,
  };
}
function sealPlan(plan: Omit<SupervisorLocalPlan, 'planId' | 'digest'>): SupervisorLocalPlan {
  const digest = stableDigest('supervisor-local-plan', planBody(plan));
  return { planId: `supervisor-plan:${digest.slice(0, 32)}`, ...plan, digest };
}
function serialiseWaves(steps: readonly SupervisorPlanStep[], waves: readonly (readonly string[])[]): string[][] {
  const order = new Map(steps.map((step, index) => [step.stepId, index]));
  return waves.flat().sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0)).map((stepId) => [stepId]);
}

/** 把协调计划降级为单执行者串行执行：步骤、写入范围、工具权限与验收项都不变，只取消并行。 */
export function degradeToSingleExecutor(plan: SupervisorLocalPlan): SupervisorLocalPlan {
  assertRecord(plan, 'supervisor plan');
  if (!Array.isArray(plan.steps) || !Array.isArray(plan.waves)) throw new Error('Invalid supervisor plan');
  return sealPlan({ ...planBody(plan), mode: 'single_executor', waves: serialiseWaves(plan.steps, plan.waves) });
}

function buildLocalPlan(session: SupervisorSession, summary: SupervisorEvidenceSummary, taskInput: unknown): SupervisorLocalPlan {
  const scopes = normalizeTaskScopes(taskInput);
  const scopeById = new Map(scopes.map((scope) => [scope.taskId, scope]));
  let strategy: PlanStrategy;
  if (!summary.affectedTasks.length && summary.strategies.includes('recover_environment')) strategy = 'recover_environment';
  else if (summary.strategies.includes('full_ci_rework') || summary.affectedTasks.length > 1) strategy = 'full_ci_rework';
  else strategy = 'local_fix';
  const evidenceIds = summary.evidenceIds;
  const steps: SupervisorPlanStep[] = [];
  let affectedAcceptance = [...summary.acceptanceIds];
  let affectedPaths = [...summary.affectedPaths];
  let checkNames = [...summary.checkNames];
  if (strategy === 'recover_environment') {
    steps.push({
      stepId: 'step:recover_environment', kind: 'recover_environment', writePaths: [], acceptanceIds: summary.acceptanceIds,
      allowedTools: [], checkNames: summary.checkNames, readOnly: false, evidenceIds,
    });
  } else {
    const fixes: SupervisorPlanStep[] = [];
    for (const taskId of summary.affectedTasks) {
      const scope = scopeById.get(taskId);
      if (!scope) throw new Error(`Unknown affected task scope: ${taskId}`);
      fixes.push({
        stepId: `step:fix:${taskId}`, kind: 'local_fix', taskId, role: scope.role, writePaths: scope.writePaths,
        acceptanceIds: scope.acceptanceIds, allowedTools: scope.allowedTools, checkNames: scope.checks,
        readOnly: false, evidenceIds,
      });
      affectedAcceptance = sorted([...affectedAcceptance, ...scope.acceptanceIds]);
      affectedPaths = sorted([...affectedPaths, ...scope.writePaths]);
      checkNames = sorted([...checkNames, ...scope.checks]);
    }
    if (!fixes.length) throw new Error('Supervisor plan has no affected task to fix');
    steps.push(...fixes);
    steps.push({
      stepId: 'step:rerun_checks', kind: 'rerun_checks', writePaths: [], acceptanceIds: affectedAcceptance,
      allowedTools: [], checkNames, readOnly: false, evidenceIds,
    });
  }
  const byId = new Map(steps.map((step) => [step.stepId, step]));
  const fixSteps = steps.filter((step) => step.kind === 'local_fix');
  const waves: string[][] = [];
  for (const step of fixSteps) {
    const wave = waves.find((candidate) =>
      candidate.every((id) => {
        const other = byId.get(id);
        return !!other && !step.writePaths.some((path) => other.writePaths.some((scope) => pathOverlaps(path, scope)));
      }),
    );
    if (wave) wave.push(step.stepId);
    else waves.push([step.stepId]);
  }
  for (const step of steps.filter((item) => item.kind !== 'local_fix')) waves.push([step.stepId]);
  const coordinated = sealPlan({
    sessionId: session.sessionId, mode: 'coordinated', strategy, steps, waves,
    affectedTasks: strategy === 'recover_environment' ? [] : [...summary.affectedTasks].sort(),
    affectedPaths: sorted(affectedPaths), acceptanceIds: sorted(affectedAcceptance),
    evidenceIds, requiresFullCi: true,
  });
  return session.policy.executionMode === 'single_executor' ? degradeToSingleExecutor(coordinated) : coordinated;
}

// ---------------------------------------------------------------------------
// 会话、轮次、预算与转人工
// ---------------------------------------------------------------------------

export type SupervisorPolicy = { maxRounds: number; budget: RuntimeBudget; executionMode?: SupervisorExecutionMode };
export type SupervisorRound = {
  roundId: string; round: number; findings: readonly SupervisorFinding[]; summary: SupervisorEvidenceSummary;
  usage: BudgetUsage; outcome: 'continue' | 'plan_ready' | 'human_required'; digest: string;
};
export type SupervisorSession = {
  sessionId: string; runId: string; trigger: SupervisorTriggerDecision; policy: SupervisorPolicy;
  status: 'investigating' | 'plan_ready' | 'human_required';
  rounds: readonly SupervisorRound[]; budget: BudgetLedger;
  humanReasons: readonly SupervisorHumanReason[]; localPlan?: SupervisorLocalPlan; digest: string;
};
export type SupervisorStartResult = {
  started: boolean; trigger: SupervisorTriggerDecision; session: SupervisorSession | null;
  investigation: SupervisorInvestigationPlan | null; decisionId: string;
};
export type SupervisorRoundInput = {
  findings: readonly SupervisorFinding[]; usage?: Partial<BudgetUsage>;
  requirementClear?: boolean; tasks?: readonly SupervisorTaskScope[];
};
export type SupervisorRoundDecision =
  | { outcome: 'continue'; session: SupervisorSession; round: SupervisorRound; summary: SupervisorEvidenceSummary; investigation: SupervisorInvestigationPlan; decisionId: string }
  | { outcome: 'plan_ready'; session: SupervisorSession; round: SupervisorRound; summary: SupervisorEvidenceSummary; plan: SupervisorLocalPlan; decisionId: string }
  | { outcome: 'human_required'; session: SupervisorSession; round: SupervisorRound; summary: SupervisorEvidenceSummary; reasons: readonly SupervisorHumanReason[]; message: string; decisionId: string };

function sessionBody(session: Omit<SupervisorSession, 'digest'>) {
  return {
    sessionId: session.sessionId, runId: session.runId, trigger: session.trigger, policy: session.policy,
    status: session.status, rounds: session.rounds, budget: session.budget,
    humanReasons: session.humanReasons, ...(session.localPlan ? { localPlan: session.localPlan } : {}),
  };
}
function sealSession(session: Omit<SupervisorSession, 'digest'>): SupervisorSession {
  return { ...session, digest: stableDigest('supervisor-session', sessionBody(session)) };
}
function validatePolicy(policy: SupervisorPolicy): { maxRounds: number; executionMode: SupervisorExecutionMode } {
  assertRecord(policy, 'supervisor policy');
  if (!Number.isSafeInteger(policy.maxRounds) || policy.maxRounds < 1) throw new Error('Invalid supervisor maxRounds');
  const executionMode = policy.executionMode ?? 'coordinated';
  if (executionMode !== 'coordinated' && executionMode !== 'single_executor') throw new Error('Invalid supervisor executionMode');
  const allowed = ['maxRounds', 'budget', 'executionMode'];
  if (Object.keys(policy).some((key) => !allowed.includes(key))) throw new Error('Invalid supervisor policy');
  return { maxRounds: policy.maxRounds, executionMode };
}

/**
 * 只有触发条件成立时才创建会话与预算账本；明确归因直接返回 started=false，不产生调查调用。
 */
export function startSupervisor(input: { runId: string; signal: SupervisorSignal; policy: SupervisorPolicy }): SupervisorStartResult {
  assertRecord(input, 'supervisor start input');
  const runId = str(input.runId, ID, 'runId');
  const trigger = shouldTriggerSupervisor(input.signal);
  validatePolicy(input.policy);
  const base = { trigger };
  if (!trigger.required) {
    return { started: false, ...base, session: null, investigation: null, decisionId: `supervisor-start:${stableDigest('supervisor-start', { runId, trigger: trigger.digest, started: false }).slice(0, 32)}` };
  }
  const { maxRounds, executionMode } = validatePolicy(input.policy);
  const ledger = createBudgetLedger(runId, input.policy.budget);
  const policy: SupervisorPolicy = { maxRounds, budget: ledger.budget, executionMode };
  const sessionId = `supervisor:${stableDigest('supervisor-session-id', { runId, trigger: trigger.digest, policy }).slice(0, 32)}`;
  const humanReasons: SupervisorHumanReason[] = [];
  if (!trigger.requirementClear) humanReasons.push('requirement_unclear');
  if (ledger.status === 'exhausted') humanReasons.push('budget_exhausted');
  const empty = {
    sessionId, runId, trigger, policy, rounds: [] as SupervisorRound[], budget: ledger,
    humanReasons, status: humanReasons.length ? ('human_required' as const) : ('investigating' as const),
  };
  const session = sealSession({ ...empty, status: empty.status });
  const investigation = session.status === 'investigating' ? planInvestigation(session) : null;
  return {
    started: true, trigger, session, investigation,
    decisionId: `supervisor-start:${stableDigest('supervisor-start', { runId, trigger: trigger.digest, started: true, status: session.status }).slice(0, 32)}`,
  };
}

function normaliseRequirement(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw new Error('Invalid requirementClear');
  return value;
}

/**
 * 提交一轮只读调查结果：
 * - 需求不明确 / 冲突或归属未解决且达到轮次 / 预算耗尽 → 转人工；
 * - 证据已收敛且归属明确 → 生成局部计划（可按策略降级单执行者）；
 * - 否则返回下一轮只读调查计划，直至 maxRounds。
 * 一轮已产出明确局部计划时不再因预算恰好用尽而作废该计划。
 */
export function applySupervisorRound(session: SupervisorSession, input: SupervisorRoundInput): SupervisorRoundDecision {
  assertRecord(session, 'supervisor session');
  assertRecord(input, 'supervisor round input');
  if (stableDigest('supervisor-session', sessionBody(session)) !== session.digest) throw new Error('Supervisor session digest mismatch');
  if (session.status !== 'investigating') throw new Error(`Supervisor session is not investigating (status=${session.status})`);
  const rawFindings = normalizeFindings(input.findings);
  const summary = aggregateSupervisorFindings(rawFindings);
  const usage = normalizeBudgetUsage(input.usage);
  const requirementClear = normaliseRequirement(input.requirementClear);
  const nextBudget = consumeBudget(session.budget, usage);
  const roundNumber = session.rounds.length + 1;
  const maxRoundsReached = roundNumber >= session.policy.maxRounds;
  const budgetExhausted = nextBudget.status === 'exhausted';
  const unresolvedReason: SupervisorHumanReason = summary.conflicts.length ? 'conflict_unresolved' : 'ownership_unresolved';
  let outcome: SupervisorRound['outcome'];
  const humanReasons: SupervisorHumanReason[] = [];
  if (!requirementClear) {
    outcome = 'human_required';
    humanReasons.push('requirement_unclear');
    if (budgetExhausted) humanReasons.push('budget_exhausted');
    if (maxRoundsReached) humanReasons.push('max_rounds');
  } else if (summary.resolved) {
    // 本轮已形成明确局部计划：即使预算恰好在最后一轮用尽也可交付，不再作废。
    outcome = 'plan_ready';
  } else if (budgetExhausted) {
    outcome = 'human_required';
    humanReasons.push(unresolvedReason, 'budget_exhausted');
    if (maxRoundsReached) humanReasons.push('max_rounds');
  } else if (maxRoundsReached) {
    outcome = 'human_required';
    humanReasons.push(unresolvedReason, 'max_rounds');
  } else {
    outcome = 'continue';
  }
  const roundId = `supervisor-round:${stableDigest('supervisor-round-id', { sessionId: session.sessionId, round: roundNumber }).slice(0, 24)}`;
  const roundBody = { roundId, round: roundNumber, findings: rawFindings, summary, usage, outcome };
  const round: SupervisorRound = { ...roundBody, digest: stableDigest('supervisor-round', roundBody) };
  const rounds = [...session.rounds, round];
  if (outcome === 'plan_ready') {
    const plan = buildLocalPlan(session, summary, input.tasks);
    const next = sealSession({ ...session, rounds, budget: nextBudget, status: 'plan_ready', humanReasons: [], localPlan: plan });
    return { outcome, session: next, round, summary, plan, decisionId: `supervisor-decision:${stableDigest('supervisor-decision', { outcome, session: next.digest, roundId }).slice(0, 32)}` };
  }
  if (outcome === 'human_required') {
    const next = sealSession({ ...session, rounds, budget: nextBudget, status: 'human_required', humanReasons });
    const message = `Supervisor 转人工：${humanReasons.map((reason) => HUMAN_LABEL[reason]).join('、')}。`;
    return { outcome, session: next, round, summary, reasons: humanReasons, message, decisionId: `supervisor-decision:${stableDigest('supervisor-decision', { outcome, session: next.digest, roundId }).slice(0, 32)}` };
  }
  const next = sealSession({ ...session, rounds, budget: nextBudget, status: 'investigating', humanReasons: [] });
  const investigation = planInvestigation(next);
  return { outcome: 'continue', session: next, round, summary, investigation, decisionId: `supervisor-decision:${stableDigest('supervisor-decision', { outcome, session: next.digest, roundId }).slice(0, 32)}` };
}
