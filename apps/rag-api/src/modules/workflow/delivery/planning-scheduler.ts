/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { createHash } from 'node:crypto';
import {
  overlappingWritePaths,
  verifyPlan,
  type ChangePlan,
  type PlannedTask,
  type TaskCondition,
} from './planner';

/* P1.07 Scheduler：多变更 DAG 校验、串并行波次、条件/优先级/并发上限与局部失效。
 * 纯函数模块：不派发 Worker、不写入状态；相同输入产生相同 digest 与波次。
 * 波次是静态计划：每波执行后应把成功结果与最新 facts 传回重新 buildSchedule。
 * 为满足单文件 ≤1000 行约束，采用紧凑排版；校验与调度语义不因排版弱化。 */

export const DEFAULT_MAX_PARALLEL = 4;
export const MAX_PARALLEL_LIMIT = 32;
export const TASK_RESULT_STATUSES = ['succeeded', 'failed', 'cancelled', 'skipped'] as const;
export type TaskResultStatus = (typeof TASK_RESULT_STATUSES)[number];

export type ConditionFacts = Readonly<Record<string, string | number | boolean | null | undefined>>;
/** true/false 为确定结果；undefined 表示事实未知（不能当作 false 跳过）。 */
export type ConditionEvaluation = boolean | undefined;

/** 跨变更（或同变更）的额外顺序约束，典型用于共享契约冻结与跨变更路径交叉。 */
export interface CrossChangeDependency { taskId: string; dependsOn: string }

export interface TaskExecutionResult {
  taskId: string;
  /** 必须与当前任务的 fingerprint 一致，否则结果失效。 */
  fingerprint: string;
  status: TaskResultStatus;
  attempt?: number;
  outputDigest?: string;
  artifactIds?: readonly string[];
}
/** 只读产物复用记录；fingerprint 匹配的 readOnly 任务可直接复用，不启动 Worker。 */
export interface ReadOnlyArtifactReuse {
  fingerprint: string;
  artifactIds: readonly string[];
  outputDigest: string;
  sourceTaskId?: string;
}
export type InvalidationReason =
  | 'marked_changed'
  | 'task_definition_changed'
  | 'previous_attempt_failed'
  | 'upstream_changed';
export interface InvalidatedTask {
  taskId: string;
  reason: InvalidationReason;
  upstreamTaskId?: string;
}
export interface ReusedReadOnlyArtifact {
  taskId: string;
  fingerprint: string;
  artifactIds: readonly string[];
  outputDigest: string;
  sourceTaskId?: string;
}
export interface InvalidationResult {
  /** 指纹一致且依赖全部完成、可复用的成功结果。 */
  retained: readonly TaskExecutionResult[];
  reusedArtifacts: readonly ReusedReadOnlyArtifact[];
  invalidated: readonly InvalidatedTask[];
  /** 需要重新执行（或按条件跳过/阻塞）的任务；按 taskId 排序。 */
  pendingTaskIds: readonly string[];
  ignoredResultTaskIds: readonly string[];
}
export interface InvalidationOptions {
  extraDependencies?: readonly CrossChangeDependency[];
  /** 上游被明确改变的任务；其全部下游结果失效。 */
  changedTaskIds?: readonly string[];
  readOnlyArtifacts?: readonly ReadOnlyArtifactReuse[];
}

export type SchedulingIssueCode =
  | 'empty_schedule'
  | 'plan_integrity'
  | 'duplicate_change'
  | 'duplicate_task'
  | 'unknown_dependency'
  | 'self_dependency'
  | 'dependency_cycle'
  | 'write_path_conflict'
  | 'contract_provider_missing'
  | 'contract_provider_duplicate'
  | 'contract_version_mismatch'
  | 'contract_dependency_missing'
  | 'invalid_extra_dependency';
export interface SchedulingIssue {
  code: SchedulingIssueCode;
  message: string;
  taskIds?: readonly string[];
  changeIds?: readonly string[];
  paths?: readonly string[];
  contractId?: string;
}
export class ScheduleValidationError extends Error {
  constructor(readonly issues: readonly SchedulingIssue[]) {
    super(issues.map((issue) => issue.message).join('; '));
    this.name = 'ScheduleValidationError';
  }
}
export interface SchedulingGraphOptions { extraDependencies?: readonly CrossChangeDependency[] }
export interface ScheduleOptions extends InvalidationOptions, SchedulingGraphOptions {
  maxParallel?: number;
  facts?: ConditionFacts;
  results?: readonly TaskExecutionResult[];
}
export interface ExecutionWave {
  /** 从 1 开始的波次序号。 */
  index: number;
  taskIds: readonly string[];
  changeIds: readonly string[];
  parallel: boolean;
}
export type DeferredTaskReason =
  | 'condition_false'
  | 'condition_unknown'
  | 'upstream_skipped'
  | 'upstream_blocked'
  | 'unresolved_dependency';
export interface DeferredTask { taskId: string; reason: DeferredTaskReason }
export interface ScheduleResult {
  planDigests: readonly string[];
  maxParallel: number;
  waves: readonly ExecutionWave[];
  retained: readonly TaskExecutionResult[];
  reusedArtifacts: readonly ReusedReadOnlyArtifact[];
  invalidated: readonly InvalidatedTask[];
  skipped: readonly DeferredTask[];
  blocked: readonly DeferredTask[];
  /** 按波次顺序展开的全部待执行任务。 */
  pendingTaskIds: readonly string[];
  digest: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  return value;
}
function digestValue(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** 条件求值（三值逻辑）；undefined 表示事实未知，调度器会阻塞而不是跳过。 */
export function evaluateCondition(
  condition: TaskCondition | undefined,
  facts: ConditionFacts = {},
): ConditionEvaluation {
  if (!condition) return true;
  if (condition.kind === 'fact') {
    if (!Object.prototype.hasOwnProperty.call(facts, condition.key)) return undefined;
    const value = facts[condition.key];
    if (value === undefined || value === null) return undefined;
    return value === condition.equals;
  }
  const values = condition.conditions.map((item) => evaluateCondition(item, facts));
  if (condition.kind === 'all') {
    if (values.some((value) => value === false)) return false;
    return values.every((value) => value === true) ? true : undefined;
  }
  if (values.some((value) => value === true)) return true;
  return values.every((value) => value === false) ? false : undefined;
}

interface Graph {
  plans: readonly ChangePlan[];
  tasks: readonly PlannedTask[];
  taskById: Map<string, PlannedTask>;
  deps: Map<string, string[]>;
  dependents: Map<string, string[]>;
  ancestors: Map<string, Set<string>>;
  topoOrder: readonly string[];
  planDigests: readonly string[];
}
function dependenciesOf(plans: readonly ChangePlan[], extra: readonly CrossChangeDependency[]): Map<string, string[]> {
  const deps = new Map<string, string[]>();
  for (const plan of plans)
    for (const task of plan.tasks) deps.set(task.taskId, [...new Set(task.dependsOn)].sort());
  for (const link of extra) {
    const current = deps.get(link.taskId);
    if (!current || !deps.has(link.dependsOn)) continue;
    if (!current.includes(link.dependsOn)) current.push(link.dependsOn);
    current.sort();
  }
  return deps;
}
function topoSort(ids: readonly string[], deps: Map<string, string[]>): { order: string[]; cyclic: string[] } {
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const id of ids) { indegree.set(id, 0); dependents.set(id, []); }
  for (const id of ids) for (const dep of deps.get(id) ?? []) {
    if (!indegree.has(dep)) continue;
    indegree.set(id, (indegree.get(id) ?? 0) + 1);
    dependents.get(dep)!.push(id);
  }
  const ready = ids.filter((id) => indegree.get(id) === 0).sort(compareText);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of dependents.get(id)!) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) { ready.push(next); ready.sort(compareText); }
    }
  }
  return { order, cyclic: ids.filter((id) => (indegree.get(id) ?? 0) > 0).sort(compareText) };
}
function computeAncestors(ids: readonly string[], deps: Map<string, string[]>): Map<string, Set<string>> {
  const memo = new Map<string, Set<string>>();
  const visit = (id: string): Set<string> => {
    const cached = memo.get(id);
    if (cached) return cached;
    const ancestors = new Set<string>();
    for (const dep of deps.get(id) ?? []) {
      ancestors.add(dep);
      for (const item of visit(dep)) ancestors.add(item);
    }
    memo.set(id, ancestors);
    return ancestors;
  };
  for (const id of ids) visit(id);
  return memo;
}

function extraDependenciesOf(value: unknown, issues: SchedulingIssue[]): CrossChangeDependency[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push({ code: 'invalid_extra_dependency', message: 'extraDependencies must be an array' });
    return [];
  }
  const out: CrossChangeDependency[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.taskId !== 'string' || !raw.taskId.trim() ||
      typeof raw.dependsOn !== 'string' || !raw.dependsOn.trim()) {
      issues.push({ code: 'invalid_extra_dependency', message: 'extraDependencies items need taskId and dependsOn' });
      continue;
    }
    out.push({ taskId: raw.taskId.trim(), dependsOn: raw.dependsOn.trim() });
  }
  return out;
}

/**
 * 调度图校验（收集全部问题、不抛错）：计划完整性、重复 change/task、依赖环、写路径交叉、
 * 共享契约的提供者/版本/顺序，以及额外依赖的合法性。未排序的写路径重叠会被拒绝；
 * 需要串行时由计划依赖或 extraDependencies 显式给出顺序，不静默决定写入先后。
 */
export function validateSchedule(plans: readonly ChangePlan[], options: SchedulingGraphOptions = {}): SchedulingIssue[] {
  const issues: SchedulingIssue[] = [];
  if (!plans || !plans.length) {
    issues.push({ code: 'empty_schedule', message: 'At least one change plan is required' });
    return issues;
  }
  for (const plan of plans) {
    if (!verifyPlan(plan)) {
      const changeId = isRecord(plan) && typeof plan.changeId === 'string' ? [plan.changeId] : [];
      issues.push({ code: 'plan_integrity', message: 'Plan failed integrity verification (digest/taskId/fingerprint)', changeIds: changeId });
    }
  }
  if (issues.length) return issues;

  const sortedPlans = [...plans].sort((a, b) => compareText(a.changeId, b.changeId));
  const taskById = new Map<string, PlannedTask>();
  const changeIds = new Set<string>();
  let duplicates = false;
  for (const plan of sortedPlans) {
    if (changeIds.has(plan.changeId)) {
      issues.push({ code: 'duplicate_change', message: `Duplicate changeId in schedule: ${plan.changeId}`, changeIds: [plan.changeId] });
      duplicates = true;
    }
    changeIds.add(plan.changeId);
    for (const task of plan.tasks) {
      if (taskById.has(task.taskId)) {
        issues.push({ code: 'duplicate_task', message: `Duplicate taskId in schedule: ${task.taskId}`, taskIds: [task.taskId] });
        duplicates = true;
      }
      taskById.set(task.taskId, task);
    }
  }
  if (duplicates) return issues;

  const ids = [...taskById.keys()].sort(compareText);
  const deps = dependenciesOf(sortedPlans, []);
  const extra = extraDependenciesOf(options.extraDependencies, issues);
  for (const link of extra) {
    if (!taskById.has(link.taskId) || !taskById.has(link.dependsOn)) {
      issues.push({ code: 'unknown_dependency', message: `Extra dependency references unknown task: ${link.taskId} -> ${link.dependsOn}`, taskIds: [link.taskId, link.dependsOn] });
      continue;
    }
    if (link.taskId === link.dependsOn) {
      issues.push({ code: 'self_dependency', message: 'Extra dependency cannot reference itself', taskIds: [link.taskId] });
      continue;
    }
    const current = deps.get(link.taskId)!;
    if (!current.includes(link.dependsOn)) current.push(link.dependsOn);
    current.sort(compareText);
  }
  for (const id of ids) for (const dep of deps.get(id) ?? []) {
    if (!taskById.has(dep)) issues.push({ code: 'unknown_dependency', message: `Task ${id} depends on unknown task: ${dep}`, taskIds: [id, dep] });
    if (dep === id) issues.push({ code: 'self_dependency', message: 'A task cannot depend on itself', taskIds: [id] });
  }
  const validDeps = new Map(ids.map((id) => [id, (deps.get(id) ?? []).filter((dep) => taskById.has(dep))]));
  const { cyclic } = topoSort(ids, validDeps);
  if (cyclic.length) {
    issues.push({ code: 'dependency_cycle', message: `Dependency cycle detected among tasks: ${cyclic.join(', ')}`, taskIds: cyclic });
    return issues;
  }

  const ancestors = computeAncestors(ids, validDeps);
  const writeTasks = ids.map((id) => taskById.get(id)!);
  for (let left = 0; left < writeTasks.length; left += 1) for (let right = left + 1; right < writeTasks.length; right += 1) {
    const a = writeTasks[left]; const b = writeTasks[right];
    const overlaps = overlappingWritePaths(a.writePaths, b.writePaths);
    if (!overlaps.length) continue;
    if (ancestors.get(a.taskId)?.has(b.taskId) || ancestors.get(b.taskId)?.has(a.taskId)) continue;
    issues.push({
      code: 'write_path_conflict',
      message: `Tasks ${a.key} and ${b.key} have overlapping write paths without dependency ordering: ${overlaps.join(', ')}`,
      taskIds: [a.taskId, b.taskId], paths: overlaps,
    });
  }

  const providers = new Map<string, Array<{ taskId: string; version: string }>>();
  const consumers: Array<{ taskId: string; contractId: string; version: string }> = [];
  for (const task of writeTasks) for (const binding of task.contracts ?? []) {
    if (binding.access === 'provides') {
      providers.set(binding.contractId, [...(providers.get(binding.contractId) ?? []), { taskId: task.taskId, version: binding.version }]);
    } else {
      consumers.push({ taskId: task.taskId, contractId: binding.contractId, version: binding.version });
    }
  }
  for (const [contractId, list] of [...providers.entries()].sort(([a], [b]) => compareText(a, b))) {
    if (list.length > 1) {
      issues.push({
        code: 'contract_provider_duplicate',
        message: `Shared contract ${contractId} is provided by multiple tasks: ${list.map((item) => item.taskId).sort().join(', ')}`,
        taskIds: list.map((item) => item.taskId).sort(), contractId,
      });
    }
  }
  for (const consumer of consumers) {
    const list = providers.get(consumer.contractId) ?? [];
    if (!list.length) {
      issues.push({
        code: 'contract_provider_missing',
        message: `Task ${consumer.taskId} consumes ${consumer.contractId} but no provider exists in the schedule`,
        taskIds: [consumer.taskId], contractId: consumer.contractId,
      });
      continue;
    }
    if (list.length > 1) continue;
    const provider = list[0];
    if (provider.version !== consumer.version) {
      issues.push({
        code: 'contract_version_mismatch',
        message: `Task ${consumer.taskId} consumes ${consumer.contractId}@${consumer.version}, provider uses @${provider.version}`,
        taskIds: [consumer.taskId, provider.taskId], contractId: consumer.contractId,
      });
    }
    if (!ancestors.get(consumer.taskId)?.has(provider.taskId)) {
      issues.push({
        code: 'contract_dependency_missing',
        message: `Task ${consumer.taskId} consumes ${consumer.contractId} but does not depend on provider ${provider.taskId}`,
        taskIds: [consumer.taskId, provider.taskId], contractId: consumer.contractId,
      });
    }
  }
  return issues;
}

export function assertSchedulable(plans: readonly ChangePlan[], options: SchedulingGraphOptions = {}): void {
  const issues = validateSchedule(plans, options);
  if (issues.length) throw new ScheduleValidationError(issues);
}

function buildGraph(plans: readonly ChangePlan[], options: SchedulingGraphOptions = {}): Graph {
  assertSchedulable(plans, options);
  const sortedPlans = [...plans].sort((a, b) => compareText(a.changeId, b.changeId));
  const tasks = sortedPlans.flatMap((plan) => [...plan.tasks].sort((a, b) => compareText(a.key, b.key)));
  const taskById = new Map(tasks.map((task) => [task.taskId, task]));
  const deps = dependenciesOf(sortedPlans, options.extraDependencies ?? []);
  const ids = tasks.map((task) => task.taskId);
  const dependents = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const id of ids) for (const dep of deps.get(id) ?? []) dependents.get(dep)!.push(id);
  for (const list of dependents.values()) list.sort(compareText);
  const { order } = topoSort(ids, deps);
  return {
    plans: sortedPlans, tasks, taskById, deps, dependents,
    ancestors: computeAncestors(ids, deps), topoOrder: order,
    planDigests: sortedPlans.map((plan) => plan.planDigest),
  };
}

function normalizeResults(raw: unknown): TaskExecutionResult[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('results must be an array');
  return raw.map((item, index) => {
    if (!isRecord(item)) throw new Error(`results[${index}] must be an object`);
    if (typeof item.taskId !== 'string' || !item.taskId.trim()) throw new Error(`results[${index}].taskId is required`);
    if (typeof item.fingerprint !== 'string' || !item.fingerprint.trim()) throw new Error(`results[${index}].fingerprint is required`);
    if (typeof item.status !== 'string' || !(TASK_RESULT_STATUSES as readonly string[]).includes(item.status))
      throw new Error(`results[${index}].status is invalid`);
    const out: TaskExecutionResult = { taskId: item.taskId, fingerprint: item.fingerprint, status: item.status as TaskResultStatus };
    if (item.attempt !== undefined) {
      if (typeof item.attempt !== 'number' || !Number.isSafeInteger(item.attempt) || item.attempt < 1)
        throw new Error(`results[${index}].attempt must be a positive integer`);
      out.attempt = item.attempt;
    }
    if (item.outputDigest !== undefined) {
      if (typeof item.outputDigest !== 'string' || !item.outputDigest.trim())
        throw new Error(`results[${index}].outputDigest must be a non-empty string`);
      out.outputDigest = item.outputDigest;
    }
    if (item.artifactIds !== undefined) {
      out.artifactIds = stringArrayOf(item.artifactIds, `results[${index}].artifactIds`);
    }
    return out;
  });
}
function stringArrayOf(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.length || value.some((item) => typeof item !== 'string' || !item.trim()))
    throw new Error(`${label} must be a non-empty string array`);
  return [...(value as string[])];
}
function normalizeReadOnlyArtifacts(raw: unknown): ReadOnlyArtifactReuse[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('readOnlyArtifacts must be an array');
  return raw.map((item, index) => {
    if (!isRecord(item)) throw new Error(`readOnlyArtifacts[${index}] must be an object`);
    if (typeof item.fingerprint !== 'string' || !item.fingerprint.trim()) throw new Error(`readOnlyArtifacts[${index}].fingerprint is required`);
    if (typeof item.outputDigest !== 'string' || !item.outputDigest.trim()) throw new Error(`readOnlyArtifacts[${index}].outputDigest is required`);
    const artifactIds = stringArrayOf(item.artifactIds, `readOnlyArtifacts[${index}].artifactIds`);
    if (item.sourceTaskId !== undefined && (typeof item.sourceTaskId !== 'string' || !item.sourceTaskId.trim()))
      throw new Error(`readOnlyArtifacts[${index}].sourceTaskId must be a non-empty string`);
    return {
      fingerprint: item.fingerprint, artifactIds, outputDigest: item.outputDigest,
      ...(item.sourceTaskId ? { sourceTaskId: item.sourceTaskId } : {}),
    };
  });
}
function normalizeChangedTaskIds(raw: unknown, taskById: Map<string, PlannedTask>): Set<string> {
  if (raw === undefined) return new Set();
  if (!Array.isArray(raw)) throw new Error('changedTaskIds must be an array');
  const changed = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) throw new Error('changedTaskIds items must be non-empty strings');
    if (!taskById.has(item)) throw new Error(`changedTaskIds references an unknown task: ${item}`);
    changed.add(item);
  }
  return changed;
}
function latestResults(results: readonly TaskExecutionResult[]): Map<string, TaskExecutionResult> {
  const latest = new Map<string, TaskExecutionResult>();
  for (const result of results) {
    const previous = latest.get(result.taskId);
    if (!previous || (result.attempt ?? 0) >= (previous.attempt ?? 0)) latest.set(result.taskId, result);
  }
  return latest;
}

function computeInvalidation(
  graph: Graph,
  rawResults: unknown,
  options: InvalidationOptions = {},
): InvalidationResult {
  const latest = latestResults(normalizeResults(rawResults));
  const artifacts = normalizeReadOnlyArtifacts(options.readOnlyArtifacts);
  const changed = normalizeChangedTaskIds(options.changedTaskIds, graph.taskById);
  const retained: TaskExecutionResult[] = [];
  const reusedArtifacts: ReusedReadOnlyArtifact[] = [];
  const invalidated: InvalidatedTask[] = [];
  const pendingTaskIds: string[] = [];
  const completed = new Set<string>();
  for (const taskId of graph.topoOrder) {
    const task = graph.taskById.get(taskId)!;
    const depsDone = (graph.deps.get(taskId) ?? []).every((dep) => completed.has(dep));
    const result = latest.get(taskId);
    const ownValid = Boolean(
      result && result.status === 'succeeded' && result.fingerprint === task.fingerprint && !changed.has(taskId),
    );
    if (depsDone && ownValid) {
      retained.push(result!);
      completed.add(taskId);
      continue;
    }
    const artifact = !changed.has(taskId) && task.readOnly && depsDone
      ? artifacts.find((item) => item.fingerprint === task.fingerprint)
      : undefined;
    if (artifact) {
      reusedArtifacts.push({
        taskId, fingerprint: artifact.fingerprint, artifactIds: [...artifact.artifactIds],
        outputDigest: artifact.outputDigest, ...(artifact.sourceTaskId ? { sourceTaskId: artifact.sourceTaskId } : {}),
      });
      completed.add(taskId);
      continue;
    }
    pendingTaskIds.push(taskId);
    if (result) {
      let reason: InvalidationReason;
      let upstreamTaskId: string | undefined;
      if (!depsDone) {
        reason = 'upstream_changed';
        upstreamTaskId = (graph.deps.get(taskId) ?? []).find((dep) => !completed.has(dep));
      } else if (changed.has(taskId)) reason = 'marked_changed';
      else if (result.fingerprint !== task.fingerprint) reason = 'task_definition_changed';
      else reason = 'previous_attempt_failed';
      invalidated.push({ taskId, reason, ...(upstreamTaskId ? { upstreamTaskId } : {}) });
    }
  }
  return {
    retained: retained.sort((a, b) => compareText(a.taskId, b.taskId)),
    reusedArtifacts: reusedArtifacts.sort((a, b) => compareText(a.taskId, b.taskId)),
    invalidated: invalidated.sort((a, b) => compareText(a.taskId, b.taskId)),
    pendingTaskIds: pendingTaskIds.sort(compareText),
    ignoredResultTaskIds: [...latest.keys()].filter((taskId) => !graph.taskById.has(taskId)).sort(compareText),
  };
}

/**
 * 根据当前计划与既有结果计算：哪些成果可保留、哪些失效、哪些任务需要重跑。
 * 失效沿依赖传递：上游变更/重跑会让全部下游结果失效，无关分支的成果保持不变。
 */
export function invalidateTaskResults(
  plans: readonly ChangePlan[],
  results: readonly TaskExecutionResult[] = [],
  options: InvalidationOptions = {},
): InvalidationResult {
  return computeInvalidation(buildGraph(plans, options), results, options);
}

function normalizeMaxParallel(value: unknown): number {
  if (value === undefined) return DEFAULT_MAX_PARALLEL;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_PARALLEL_LIMIT)
    throw new Error(`maxParallel must be an integer between 1 and ${MAX_PARALLEL_LIMIT}`);
  return value;
}
function normalizeFacts(value: unknown): ConditionFacts {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error('facts must be an object');
  const facts: Record<string, string | number | boolean | null | undefined> = {};
  for (const [key, fact] of Object.entries(value)) {
    if (fact !== null && fact !== undefined && typeof fact !== 'string' && typeof fact !== 'number' && typeof fact !== 'boolean')
      throw new Error(`facts.${key} must be a string, number, boolean, null or undefined`);
    facts[key] = fact;
  }
  return facts;
}

/**
 * 生成串行/并行执行波次：
 * - 依赖全部完成且条件为 true 的任务才进入候选；条件 false 跳过、事实未知阻塞；
 * - 候选按 priority 降序、taskId 升序选取，受 maxParallel 与写路径互斥限制；
 * - 只有指纹匹配且依赖未失效的既有成功结果会被保留，其余任务进入波次重跑。
 */
export function buildSchedule(
  plans: readonly ChangePlan[],
  options: ScheduleOptions = {},
): ScheduleResult {
  const graph = buildGraph(plans, options);
  const maxParallel = normalizeMaxParallel(options.maxParallel);
  const facts = normalizeFacts(options.facts);
  const invalidation = computeInvalidation(graph, options.results ?? [], options);
  const state = new Map<string, 'pending' | 'completed' | 'skipped' | 'blocked'>();
  for (const taskId of graph.tasks.map((task) => task.taskId)) {
    state.set(taskId, invalidation.pendingTaskIds.includes(taskId) ? 'pending' : 'completed');
  }
  const pendingOrder = graph.tasks.map((task) => task.taskId).filter((id) => state.get(id) === 'pending');
  const skipped: DeferredTask[] = [];
  const blocked: DeferredTask[] = [];
  const waves: ExecutionWave[] = [];
  const propagate = (): void => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const taskId of pendingOrder) {
        if (state.get(taskId) !== 'pending') continue;
        const depStates = (graph.deps.get(taskId) ?? []).map((dep) => state.get(dep));
        if (depStates.includes('skipped')) {
          state.set(taskId, 'skipped');
          skipped.push({ taskId, reason: 'upstream_skipped' });
          changed = true;
        } else if (depStates.includes('blocked')) {
          state.set(taskId, 'blocked');
          blocked.push({ taskId, reason: 'upstream_blocked' });
          changed = true;
        }
      }
    }
  };
  while (true) {
    propagate();
    let ready = pendingOrder.filter((taskId) =>
      state.get(taskId) === 'pending' && (graph.deps.get(taskId) ?? []).every((dep) => state.get(dep) === 'completed'));
    let changedByCondition = false;
    for (const taskId of ready) {
      const verdict = evaluateCondition(graph.taskById.get(taskId)!.condition, facts);
      if (verdict === false) {
        state.set(taskId, 'skipped');
        skipped.push({ taskId, reason: 'condition_false' });
        changedByCondition = true;
      } else if (verdict === undefined) {
        state.set(taskId, 'blocked');
        blocked.push({ taskId, reason: 'condition_unknown' });
        changedByCondition = true;
      }
    }
    ready = ready.filter((taskId) => state.get(taskId) === 'pending');
    if (!ready.length) {
      if (changedByCondition) continue;
      break;
    }
    ready.sort((a, b) => {
      const pa = graph.taskById.get(a)!.priority;
      const pb = graph.taskById.get(b)!.priority;
      return pa === pb ? compareText(a, b) : pb - pa;
    });
    const chosen: PlannedTask[] = [];
    for (const taskId of ready) {
      if (chosen.length >= maxParallel) break;
      const task = graph.taskById.get(taskId)!;
      if (chosen.some((item) => overlappingWritePaths(item.writePaths, task.writePaths).length)) continue;
      chosen.push(task);
    }
    if (!chosen.length) break;
    for (const task of chosen) state.set(task.taskId, 'completed');
    waves.push({
      index: waves.length + 1,
      taskIds: chosen.map((task) => task.taskId),
      changeIds: [...new Set(chosen.map((task) => task.changeId))],
      parallel: chosen.length > 1,
    });
  }
  for (const taskId of pendingOrder) {
    if (state.get(taskId) !== 'pending') continue;
    state.set(taskId, 'blocked');
    blocked.push({ taskId, reason: 'unresolved_dependency' });
  }
  skipped.sort((a, b) => compareText(a.taskId, b.taskId));
  blocked.sort((a, b) => compareText(a.taskId, b.taskId));
  const pendingTaskIds = waves.flatMap((wave) => wave.taskIds);
  const digest = digestValue({
    schema: 'delivery-schedule/v1',
    planDigests: graph.planDigests,
    maxParallel,
    facts,
    extraDependencies: [...(options.extraDependencies ?? [])].map((item) => ({ taskId: item.taskId, dependsOn: item.dependsOn }))
      .sort((a, b) => compareText(a.taskId, b.taskId) || compareText(a.dependsOn, b.dependsOn)),
    changedTaskIds: [...new Set(options.changedTaskIds ?? [])].sort(compareText),
    waves: waves.map((wave) => ({ index: wave.index, taskIds: wave.taskIds })),
    retained: invalidation.retained,
    reusedArtifacts: invalidation.reusedArtifacts,
    invalidated: invalidation.invalidated,
    skipped,
    blocked,
  });
  return {
    planDigests: graph.planDigests,
    maxParallel,
    waves,
    retained: invalidation.retained,
    reusedArtifacts: invalidation.reusedArtifacts,
    invalidated: invalidation.invalidated,
    skipped,
    blocked,
    pendingTaskIds,
    digest,
  };
}
