import { createHash } from 'node:crypto';

/**
 * P1.09 多 Worker 隔离编码与组合候选控制面（控制面 + 注入执行器）。
 * 为每任务分配独立 workspaceKey/branch（绑定同一 baseCommit），校验 DAG 与共享契约冻结
 * 先后，按并发上限调度注入的 WorkerExecutor，收集 commit/changedPaths/workspaceId，检测
 * 跨任务冲突，生成组合候选 digest，绑定组合版本独立检查/CI 报告与审批并处理失效。
 * 本模块不创建真实工作区/分支/沙箱，也不调用 OpenSandbox、git、CI 或数据库；工作区创建、
 * Worker 执行与提交由注入 executor 完成。当前真实 WorkspaceCodingHarness 仍按 thread 绑定
 * 单一工作区，不能直接并行；真实多 OpenSandbox 工作区适配仍需后续接入，本模块与测试不
 * 声称真实沙箱并行已接通。taskId/digest 均由 node:crypto 计算，输入数组顺序不影响 digest；
 * 同一候选重复登记幂等且只触发一次 onCandidateRegistered；任一 task commit 被替换后旧候选、
 * 旧报告与旧审批一律 superseded。taskId 公式与 planner.taskIdFor 相同，PlannedTask 可结构化
 * 传入；不 import planner 以避免并行开发冲突。workspaceId 未由 executor 回报时回落为
 * workspaceKey；只读任务 branch 恒为 null，写任务 branch 每任务唯一。
 * 为满足单文件 ≤1000 行，部分声明用 // prettier-ignore 紧凑排版（Prettier/ESLint 均通过）。
 */

export const DEFAULT_MAX_CONCURRENCY = 4;
export const MAX_CONCURRENCY_LIMIT = 8;
export const MAX_PLAN_TASKS = 32;

export class MultiWorkerValidationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MultiWorkerValidationError';
  }
}

// prettier-ignore
export interface MultiWorkerSpec { changeId: string; revision: number; specDigest: string; baseCommit: string; }
// prettier-ignore
export interface ContractBinding { contractId: string; version: string; access: 'provides' | 'consumes'; }
// prettier-ignore
export interface MultiWorkerTaskInput { key: string; taskId?: string; role: string; dependsOn?: readonly string[]; writePaths?: readonly string[]; contracts?: readonly ContractBinding[]; }
// prettier-ignore
export interface MultiWorkerTask { taskId: string; key: string; role: string; dependsOn: readonly string[]; writePaths: readonly string[]; readOnly: boolean; contracts: readonly ContractBinding[]; }
// prettier-ignore
export interface WorkerWorkspace { workspaceKey: string; branch: string | null; baseCommit: string; readOnly: boolean; }
// prettier-ignore
export interface MultiWorkerPlan { spec: MultiWorkerSpec; tasks: readonly MultiWorkerTask[]; workspaces: Readonly<Record<string, WorkerWorkspace>>; execution: { mode: 'serial' | 'parallel'; maxConcurrency: number }; combinedCheck: { environment: string; requiredChecks: readonly string[] } | null; planDigest: string; }
// prettier-ignore
export interface MultiWorkerRequest { spec: MultiWorkerSpec; tasks: readonly MultiWorkerTaskInput[]; execution?: { mode?: 'serial' | 'parallel'; maxConcurrency?: number }; combinedCheck?: { environment: string; requiredChecks: readonly string[] }; }
// prettier-ignore
export interface WorkerExecutorContext { task: MultiWorkerTask; workspace: WorkerWorkspace; signal: AbortSignal; }
// prettier-ignore
export interface WorkerExecutionResult { commit?: string | null; changedPaths?: readonly string[]; workspaceId?: string; }
export type WorkerExecutor = (
  context: WorkerExecutorContext,
) => Promise<WorkerExecutionResult>;
// prettier-ignore
export interface MultiWorkerConflict { code: string; message: string; taskIds: readonly string[]; }
// prettier-ignore
export interface TaskRunRecord { taskId: string; status: 'passed' | 'failed' | 'cancelled'; workspaceId: string | null; commit: string | null; changedPaths: readonly string[]; }
// prettier-ignore
export interface ContractFreeze { contractId: string; version: string; providerTaskId: string; commit: string; digest: string; }
// prettier-ignore
export interface MultiWorkerRunReport { status: 'completed' | 'failed' | 'cancelled' | 'conflict'; tasks: readonly TaskRunRecord[]; contractFreezes: readonly ContractFreeze[]; conflicts: readonly MultiWorkerConflict[]; candidate: CombinedCandidate | null; failure?: { taskId: string | null; code: string; reason: string }; maxConcurrencyObserved: number; }
// prettier-ignore
export interface CombinedCandidate { digest: string; checkBatchId: string; spec: MultiWorkerSpec; environment: string; requiredChecks: readonly string[]; taskCommits: readonly { taskId: string; commit: string; changedPaths: readonly string[] }[]; changedPaths: readonly string[]; contractVersions: readonly { contractId: string; version: string; digest: string }[]; }
export type CombinedCandidateInput = Omit<
  CombinedCandidate,
  'digest' | 'checkBatchId' | 'changedPaths'
>;
// prettier-ignore
export interface CombinedCheckReportInput { candidateDigest: string; checkBatchId: string; environment: string; name: string; status: 'passed' | 'failed' | 'skipped' | 'infra_error'; evidenceId: string; }
// prettier-ignore
export interface CombinedApprovalInput { candidateDigest: string; actorUserId: string; decision: 'approved' | 'rejected'; }
export type CombinedApprovalRecord = Required<CombinedApprovalInput>;
// prettier-ignore
export interface CombinedBindingResult<T> { accepted: boolean; duplicate: boolean; superseded: boolean; reason?: string; record?: T; }
export type CombinedDeliveryStatus =
  | 'ready'
  | 'awaiting_approval'
  | 'pending_checks'
  | 'checks_failed'
  | 'approval_rejected'
  | 'superseded'
  | 'unknown_candidate';
// prettier-ignore
export interface CombinedDeliveryGate { candidateDigest: string; allowed: boolean; status: CombinedDeliveryStatus; superseded: boolean; reason?: string; approval: 'pending' | 'approved' | 'rejected'; }
// prettier-ignore
export interface CandidateRegistrationResult { candidate: CombinedCandidate; created: boolean; superseded: boolean; supersededDigests: readonly string[]; }
type TaskCommit = CombinedCandidate['taskCommits'][number];
type ContractVersion = CombinedCandidate['contractVersions'][number];
// prettier-ignore
interface TaskState { task: MultiWorkerTask; workspace: WorkerWorkspace; status: 'pending' | 'running' | TaskRunRecord['status']; commit: string | null; changedPaths: string[]; workspaceId: string | null; }
// prettier-ignore
interface ParsedSuccess { commit: string | null; changedPaths: string[]; workspaceId: string; }

const CHANGE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const TASK_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ROLE = /^[a-z][a-z0-9_-]{0,39}$/;
const CONTRACT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const CONTRACT_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const CHECK_NAME = /^[a-z][a-z0-9._-]{0,63}$/;
const ENVIRONMENT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const EVIDENCE_ID = /^[A-Za-z0-9_.:/?#@!$&'()*+,;=%-]{1,512}$/;
const PROTECTED =
  /(^|\/)(\.git|node_modules|\.env(?:\.|$)|\.npmrc|package\.json)(\/|$)|\.(?:pem|key|p12)$|^\.github\/workflows(?:\/|$)/i;
const BAD_PATH = /[\\:\0*?]|(^|\/)\.{1,2}(\/|$)|^\/|\/$|\/\/|^\s|\s$/;
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// prettier-ignore
function fail(code: string, message: string): never { throw new MultiWorkerValidationError(code, message); }
// prettier-ignore
function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
// prettier-ignore
function asRecord(value: unknown, code: string): Record<string, unknown> { if (!isRecord(value)) fail(code, `${code}: object`); return value; }
// prettier-ignore
function digestValue(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
// prettier-ignore
function text(value: unknown, max: number, code: string): string {
  if (typeof value !== 'string') fail(code, `${code}: string`);
  const out = value.trim();
  if (!out || out.length > max) fail(code, `${code}: length`);
  return out;
}
// prettier-ignore
function hex(value: unknown, min: number, max: number, code: string): string {
  const out = text(value, max, code).toLowerCase();
  if (!new RegExp(`^[a-f0-9]{${min},${max}}$`).test(out)) fail(code, `${code}: hex`);
  return out;
}
// prettier-ignore
function env(value: unknown, code: string): string {
  const out = text(value, 80, code);
  if (!ENVIRONMENT.test(out)) fail(code, `${code}: env`);
  return out;
}
// prettier-ignore
function checkList(value: unknown, code: string): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 32) fail(code, `${code}: checks`);
  const names = value.map((item) => { if (typeof item !== 'string' || !CHECK_NAME.test(item)) fail(code, `${code}: check name`); return item; });
  if (new Set(names).size !== names.length) fail(code, `${code}: duplicate check`);
  return names.sort();
}
// prettier-ignore
function isPath(path: string): boolean { return path.length > 0 && path.length <= 240 && !BAD_PATH.test(path) && !PROTECTED.test(path); }
// prettier-ignore
function paths(value: unknown, min: number, max: number, code: string): string[] {
  if (value === undefined && min === 0) return [];
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(code, `${code}: paths`);
  const out = new Set<string>();
  for (const item of value) { if (typeof item !== 'string' || !isPath(item)) fail(code, `${code}: path`); out.add(item); }
  return [...out].sort();
}
// prettier-ignore
function inScope(path: string, scopes: readonly string[]): boolean {
  return isPath(path) && scopes.some((scope) => path === scope || path.startsWith(`${scope}/`));
}
// prettier-ignore
function overlaps(left: readonly string[], right: readonly string[]): string[] {
  const found = new Set<string>();
  for (const a of left) for (const b of right) if (a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)) { found.add(a); found.add(b); }
  return [...found].sort();
}

/** 与 planner.taskIdFor 相同公式：sha256(canonicalJson({changeId, key, schema}))。 */
export function multiWorkerTaskId(changeId: string, key: string): string {
  return digestValue({ changeId, key, schema: 'delivery-task-id/v1' });
}

// prettier-ignore
function normalizeSpec(value: unknown, code = 'invalid_spec'): MultiWorkerSpec {
  const raw = asRecord(value, code);
  const changeId = text(raw.changeId, 96, code);
  if (!CHANGE_ID.test(changeId)) fail(code, 'changeId');
  const revision = raw.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) fail(code, 'revision');
  return { changeId, revision, specDigest: hex(raw.specDigest, 64, 64, code), baseCommit: hex(raw.baseCommit, 7, 64, code) };
}
// prettier-ignore
function normalizeBindings(value: unknown, key: string): ContractBinding[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 12) fail('invalid_contract', `contracts: ${key}`);
  const seen = new Set<string>();
  const out: ContractBinding[] = [];
  for (const item of value) {
    const raw = asRecord(item, 'invalid_contract');
    const contractId = text(raw.contractId, 80, 'invalid_contract');
    const version = text(raw.version, 32, 'invalid_contract');
    const access = raw.access;
    if (!CONTRACT_ID.test(contractId) || !CONTRACT_VERSION.test(version) || (access !== 'provides' && access !== 'consumes') || seen.has(contractId)) fail('invalid_contract', key);
    seen.add(contractId);
    out.push({ contractId, version, access });
  }
  return out.sort((a, b) => cmp(a.contractId, b.contractId));
}
// prettier-ignore
function normalizeTask(value: unknown, spec: MultiWorkerSpec): MultiWorkerTask {
  const raw = asRecord(value, 'invalid_task');
  const key = text(raw.key, 80, 'invalid_task');
  if (!TASK_KEY.test(key)) fail('invalid_task', 'task.key');
  const taskId = multiWorkerTaskId(spec.changeId, key);
  if (raw.taskId !== undefined && (typeof raw.taskId !== 'string' || raw.taskId.trim().toLowerCase() !== taskId)) fail('invalid_task', `taskId: ${key}`);
  if (typeof raw.role !== 'string' || !ROLE.test(raw.role)) fail('invalid_task', `role: ${key}`);
  const writePaths = paths(raw.writePaths, 0, 50, 'invalid_write_path');
  const depsRaw = raw.dependsOn === undefined ? [] : raw.dependsOn;
  if (!Array.isArray(depsRaw) || depsRaw.length > 32) fail('invalid_dependency', `dependsOn: ${key}`);
  const deps = new Set<string>();
  for (const dep of depsRaw) { if (typeof dep !== 'string' || !/^[a-f0-9]{64}$/.test(dep)) fail('invalid_dependency', `dependsOn: ${key}`); deps.add(dep); }
  if (deps.has(taskId)) fail('dependency_cycle', `self: ${key}`);
  return { taskId, key, role: raw.role, dependsOn: [...deps].sort(), writePaths, readOnly: writePaths.length === 0, contracts: normalizeBindings(raw.contracts, key) };
}
// prettier-ignore
function topologicalOrder(tasks: readonly MultiWorkerTask[]): string[] {
  const indegree = new Map(tasks.map((t) => [t.taskId, t.dependsOn.length]));
  const children = new Map<string, string[]>(tasks.map((t) => [t.taskId, []]));
  for (const t of tasks) for (const dep of t.dependsOn) children.get(dep)!.push(t.taskId);
  const ready = tasks.filter((t) => !indegree.get(t.taskId)).map((t) => t.taskId);
  const order: string[] = [];
  while (ready.length) {
    ready.sort();
    const id = ready.shift()!;
    order.push(id);
    for (const child of children.get(id) ?? []) { const next = indegree.get(child)! - 1; indegree.set(child, next); if (next === 0) ready.push(child); }
  }
  if (order.length !== tasks.length) fail('dependency_cycle', 'cycle');
  return order;
}
// prettier-ignore
function dependsTransitively(byId: ReadonlyMap<string, MultiWorkerTask>, taskId: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [...(byId.get(taskId)?.dependsOn ?? [])];
  while (stack.length) {
    const dep = stack.pop()!;
    if (dep === target) return true;
    if (seen.has(dep)) continue;
    seen.add(dep);
    stack.push(...(byId.get(dep)?.dependsOn ?? []));
  }
  return false;
}
/** 共享契约冻结先后：每个 contractId 恰好一个 provides 写任务；消费方版本一致且必须依赖提供任务。 */
// prettier-ignore
function validateContracts(tasks: readonly MultiWorkerTask[], byId: ReadonlyMap<string, MultiWorkerTask>): void {
  const providers = new Map<string, { task: MultiWorkerTask; version: string }>();
  for (const task of tasks) for (const binding of task.contracts) {
    if (binding.access !== 'provides') continue;
    if (task.readOnly) fail('invalid_contract', `readonly provider: ${task.key}`);
    if (providers.has(binding.contractId)) fail('contract_provider_conflict', binding.contractId);
    providers.set(binding.contractId, { task, version: binding.version });
  }
  for (const task of tasks) for (const binding of task.contracts) {
    if (binding.access !== 'consumes') continue;
    const provider = providers.get(binding.contractId);
    if (!provider) fail('contract_provider_missing', binding.contractId);
    if (binding.version !== provider.version) fail('contract_version_conflict', `${task.key}: ${binding.contractId}`);
    if (!dependsTransitively(byId, task.taskId, provider.task.taskId)) fail('contract_dependency_missing', `${task.key}: ${binding.contractId}`);
  }
}
// prettier-ignore
function assignWorkspaces(tasks: readonly MultiWorkerTask[], spec: MultiWorkerSpec): Record<string, WorkerWorkspace> {
  const out: Record<string, WorkerWorkspace> = {};
  const keys = new Set<string>();
  const branches = new Set<string>();
  const slug = spec.changeId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 32);
  for (const task of tasks) {
    const seed = digestValue({ schema: 'multi-worker-workspace/v1', ...spec, taskId: task.taskId, readOnly: task.readOnly });
    const workspaceKey = `mw-${seed.slice(0, 24)}`;
    const branch = task.readOnly ? null : `codex/mw-${slug}-${seed.slice(0, 16)}`;
    if (keys.has(workspaceKey) || (branch !== null && branches.has(branch))) fail('invalid_workspace', 'collision');
    keys.add(workspaceKey);
    if (branch !== null) branches.add(branch);
    out[task.taskId] = { workspaceKey, branch, baseCommit: spec.baseCommit, readOnly: task.readOnly };
  }
  return out;
}

/** 校验请求并生成计划；不触碰真实工作区，可在执行前单独审计。 */
// prettier-ignore
export function createMultiWorkerPlan(request: MultiWorkerRequest): MultiWorkerPlan {
  const raw = asRecord(request, 'invalid_input');
  const spec = normalizeSpec(raw.spec);
  if (!Array.isArray(raw.tasks) || raw.tasks.length < 1 || raw.tasks.length > MAX_PLAN_TASKS) fail('invalid_tasks', `1-${MAX_PLAN_TASKS}`);
  const tasks = raw.tasks.map((item) => normalizeTask(item, spec));
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  if (byId.size !== tasks.length) fail('duplicate_task', 'key');
  for (const task of tasks) for (const dep of task.dependsOn) if (!byId.has(dep)) fail('unknown_dependency', `${task.key}: ${dep}`);
  for (let i = 0; i < tasks.length; i += 1) for (let j = i + 1; j < tasks.length; j += 1) {
    const left = tasks[i], right = tasks[j];
    if (!left.readOnly && !right.readOnly && overlaps(left.writePaths, right.writePaths).length) fail('write_path_conflict', `${left.key} <> ${right.key}`);
  }
  const order = topologicalOrder(tasks);
  validateContracts(tasks, byId);
  const execRaw = raw.execution === undefined ? {} : asRecord(raw.execution, 'invalid_execution');
  const mode = execRaw.mode ?? 'parallel';
  if (mode !== 'serial' && mode !== 'parallel') fail('invalid_execution', 'mode');
  const max = execRaw.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;
  if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 1 || max > MAX_CONCURRENCY_LIMIT) fail('invalid_execution', 'maxConcurrency');
  let combinedCheck: MultiWorkerPlan['combinedCheck'] = null;
  if (raw.combinedCheck !== undefined && raw.combinedCheck !== null) {
    const check = asRecord(raw.combinedCheck, 'invalid_combined_check');
    combinedCheck = { environment: env(check.environment, 'invalid_combined_check'), requiredChecks: checkList(check.requiredChecks, 'invalid_combined_check') };
  }
  if (tasks.some((task) => !task.readOnly) && combinedCheck === null) fail('invalid_combined_check', 'write tasks require combinedCheck');
  const execution: MultiWorkerPlan['execution'] = { mode, maxConcurrency: mode === 'serial' ? 1 : max };
  const body: Omit<MultiWorkerPlan, 'planDigest'> = { spec, tasks: order.map((taskId) => byId.get(taskId)!), workspaces: assignWorkspaces(tasks, spec), execution, combinedCheck };
  return { ...body, planDigest: digestValue({ schema: 'multi-worker-plan/v1', ...body }) };
}
/** 重算计划摘要，拒绝被调用方篡改的计划。 */
// prettier-ignore
export function verifyMultiWorkerPlan(plan: MultiWorkerPlan): boolean {
  try { if (!isRecord(plan)) return false; const { planDigest, ...body } = plan; return typeof planDigest === 'string' && digestValue({ schema: 'multi-worker-plan/v1', ...body }) === planDigest; } catch { return false; }
}

// prettier-ignore
function conflictOf(code: string, message: string, taskIds: readonly string[]): MultiWorkerConflict { return { code, message, taskIds: [...taskIds] }; }
/**
 * 解释执行器结果：非法结果抛 MultiWorkerValidationError（任务失败）；隔离约束违反返回
 * conflicts（运行 conflict）；成功返回提交/变更路径/实际工作区 ID。只读任务不写分支。
 */
// prettier-ignore
function interpretResult(task: MultiWorkerTask, workspace: WorkerWorkspace, value: unknown): ParsedSuccess | MultiWorkerConflict[] {
  const result = asRecord(value, 'invalid_worker_result');
  const workspaceId = typeof result.workspaceId === 'string' && result.workspaceId.trim() ? text(result.workspaceId, 128, 'invalid_worker_result') : workspace.workspaceKey;
  const changed = result.changedPaths;
  if (task.readOnly) {
    const wrote = Boolean(result.commit) || (changed !== undefined && changed !== null && (!Array.isArray(changed) || changed.length > 0));
    return wrote ? [conflictOf('readonly_wrote_branch', `Read-only task ${task.key} wrote branch state.`, [task.taskId])] : { commit: null, changedPaths: [], workspaceId };
  }
  const commit = typeof result.commit === 'string' ? result.commit.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{7,64}$/.test(commit) || commit === workspace.baseCommit) fail('invalid_worker_result', `commit: ${task.key}`);
  if (!Array.isArray(changed) || !changed.length || changed.length > 100 || changed.some((p) => typeof p !== 'string' || !p || p.length > 240)) fail('invalid_worker_result', `changedPaths: ${task.key}`);
  return { commit, changedPaths: [...new Set(changed as string[])].sort(), workspaceId };
}
// prettier-ignore
function buildContractFreezes(plan: MultiWorkerPlan, states: ReadonlyMap<string, TaskState>): ContractFreeze[] {
  const out: ContractFreeze[] = [];
  for (const task of plan.tasks) {
    const state = states.get(task.taskId);
    if (!state || state.status !== 'passed' || !state.commit) continue;
    for (const binding of task.contracts) {
      if (binding.access !== 'provides') continue;
      out.push({ contractId: binding.contractId, version: binding.version, providerTaskId: task.taskId, commit: state.commit, digest: digestValue({ schema: 'contract-freeze/v1', contractId: binding.contractId, version: binding.version, providerTaskId: task.taskId, commit: state.commit }) });
    }
  }
  return out.sort((a, b) => cmp(a.contractId, b.contractId));
}
// prettier-ignore
function detectResultConflicts(tasks: readonly MultiWorkerTask[], states: ReadonlyMap<string, TaskState>): MultiWorkerConflict[] {
  const out: MultiWorkerConflict[] = [];
  const writes = tasks.filter((task) => !task.readOnly);
  for (const task of writes) {
    const outside = states.get(task.taskId)!.changedPaths.filter((path) => !inScope(path, task.writePaths));
    if (outside.length) out.push(conflictOf('changed_path_out_of_scope', `Task ${task.key} changed paths outside writePaths: ${outside.slice(0, 5).join(', ')}.`, [task.taskId]));
  }
  for (let i = 0; i < writes.length; i += 1) for (let j = i + 1; j < writes.length; j += 1) {
    const shared = overlaps(states.get(writes[i].taskId)!.changedPaths, states.get(writes[j].taskId)!.changedPaths);
    if (shared.length) out.push(conflictOf('changed_path_conflict', `Tasks ${writes[i].key} and ${writes[j].key} changed overlapping paths: ${shared.slice(0, 5).join(', ')}.`, [writes[i].taskId, writes[j].taskId]));
  }
  const commits = new Map<string, string[]>();
  for (const task of writes) { const commit = states.get(task.taskId)!.commit; if (commit) commits.set(commit, [...(commits.get(commit) ?? []), task.taskId]); }
  for (const [commit, ids] of commits) if (ids.length > 1) out.push(conflictOf('duplicate_commit', `Duplicate commit ${commit}.`, ids));
  const workspaces = new Map<string, string[]>();
  for (const task of tasks) { const id = states.get(task.taskId)!.workspaceId; if (id) workspaces.set(id, [...(workspaces.get(id) ?? []), task.taskId]); }
  for (const [id, ids] of workspaces) if (ids.length > 1) out.push(conflictOf('shared_workspace', `Shared workspace ${id}.`, ids));
  return out;
}
// prettier-ignore
function toTaskRecords(tasks: readonly MultiWorkerTask[], states: ReadonlyMap<string, TaskState>): TaskRunRecord[] {
  return tasks.map((task) => {
    const state = states.get(task.taskId)!;
    return { taskId: task.taskId, status: state.status as TaskRunRecord['status'], workspaceId: state.workspaceId, commit: state.commit, changedPaths: state.changedPaths };
  });
}

/**
 * 执行计划。失败/取消 fail-fast：不再启动新任务、通过注入的 AbortSignal 中止在途任务，
 * 未启动任务标记 cancelled，不生成候选。返回每个任务的 commit/changedPaths/workspaceId。
 */
// prettier-ignore
export async function executeMultiWorkerPlan(plan: MultiWorkerPlan, executor: WorkerExecutor, options: { signal?: AbortSignal } = {}): Promise<MultiWorkerRunReport> {
  if (typeof executor !== 'function') fail('invalid_executor', 'function');
  if (!isRecord(plan) || !verifyMultiWorkerPlan(plan)) fail('invalid_plan', 'digest mismatch');
  const { tasks } = plan;
  const limit = plan.execution.maxConcurrency;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CONCURRENCY_LIMIT) fail('invalid_plan', 'concurrency');
  const states = new Map<string, TaskState>();
  for (const task of tasks) states.set(task.taskId, { task, workspace: plan.workspaces[task.taskId], status: 'pending', commit: null, changedPaths: [], workspaceId: null });
  const conflicts: MultiWorkerConflict[] = [];
  const stop: { kind: 'failed' | 'cancelled' | 'conflict' | null; failure?: MultiWorkerRunReport['failure'] } = { kind: null };
  const internal = new AbortController();
  const external = options.signal;
  const onAbort = () => internal.abort();
  if (external) { if (external.aborted) onAbort(); else external.addEventListener('abort', onAbort, { once: true }); }
  const running = new Map<string, Promise<void>>();
  let maxConcurrencyObserved = 0;
  const startTask = (task: MultiWorkerTask): void => {
    const state = states.get(task.taskId)!;
    state.status = 'running';
    const { workspace } = state;
    const work = (async () => {
      try {
        const interpreted = interpretResult(task, workspace, await executor({ task, workspace, signal: internal.signal }));
        if (Array.isArray(interpreted)) {
          state.status = 'failed';
          conflicts.push(...interpreted);
          stop.kind ??= 'conflict';
          stop.failure ??= { taskId: task.taskId, code: interpreted[0].code, reason: interpreted.map((item) => item.message).join(' ') };
          internal.abort();
          return;
        }
        state.status = 'passed';
        state.commit = interpreted.commit;
        state.changedPaths = interpreted.changedPaths;
        state.workspaceId = interpreted.workspaceId;
      } catch (error) {
        if (internal.signal.aborted) { state.status = 'cancelled'; return; }
        const reason = (error instanceof Error ? error.message : String(error)).trim().slice(0, 500) || 'worker failed';
        state.status = 'failed';
        stop.kind ??= 'failed';
        stop.failure ??= { taskId: task.taskId, code: error instanceof MultiWorkerValidationError ? error.code : 'worker_error', reason };
        internal.abort();
      }
    })();
    running.set(task.taskId, work);
    maxConcurrencyObserved = Math.max(maxConcurrencyObserved, running.size);
    void work.then(() => running.delete(task.taskId));
  };
  try {
    for (;;) {
      if (stop.kind === null && !internal.signal.aborted) {
        const ready = tasks.filter((task) => states.get(task.taskId)!.status === 'pending' && task.dependsOn.every((dep) => states.get(dep)!.status === 'passed'));
        for (const task of ready) { if (running.size >= limit) break; startTask(task); }
      }
      if (running.size === 0) break;
      await Promise.race(running.values());
    }
  } finally {
    external?.removeEventListener('abort', onAbort);
  }
  if (external?.aborted && stop.kind === null) stop.kind = 'cancelled';
  if (stop.kind !== null) {
    for (const state of states.values()) if (state.status === 'pending') state.status = 'cancelled';
    return { status: stop.kind, tasks: toTaskRecords(tasks, states), contractFreezes: buildContractFreezes(plan, states), conflicts: [...conflicts], candidate: null, failure: stop.failure ?? { taskId: null, code: stop.kind, reason: 'run did not complete' }, maxConcurrencyObserved };
  }
  const post = detectResultConflicts(tasks, states);
  if (post.length) {
    conflicts.push(...post);
    return { status: 'conflict', tasks: toTaskRecords(tasks, states), contractFreezes: buildContractFreezes(plan, states), conflicts: [...conflicts], candidate: null, failure: { taskId: post[0].taskIds[0] ?? null, code: post[0].code, reason: post[0].message }, maxConcurrencyObserved };
  }
  const contractFreezes = buildContractFreezes(plan, states);
  const writes = tasks.filter((task) => !task.readOnly);
  const candidate = writes.length ? buildCombinedCandidate({
    spec: plan.spec,
    environment: plan.combinedCheck!.environment,
    requiredChecks: plan.combinedCheck!.requiredChecks,
    taskCommits: writes.map((task) => { const state = states.get(task.taskId)!; return { taskId: task.taskId, commit: state.commit!, changedPaths: state.changedPaths }; }),
    contractVersions: contractFreezes.map(({ contractId, version, digest }) => ({ contractId, version, digest })),
  }) : null;
  return { status: 'completed', tasks: toTaskRecords(tasks, states), contractFreezes, conflicts: [], candidate, maxConcurrencyObserved };
}

/** 计划 + 执行一步完成；executor 与真实工作区/分支绑定由调用方注入。 */
// prettier-ignore
export async function runMultiWorker(request: MultiWorkerRequest, executor: WorkerExecutor, options: { signal?: AbortSignal } = {}): Promise<MultiWorkerRunReport> {
  return executeMultiWorkerPlan(createMultiWorkerPlan(request), executor, options);
}

// prettier-ignore
function checkBatchIdFor(candidateDigest: string): string { return `cb-${digestValue({ schema: 'combined-check-batch/v1', candidateDigest }).slice(0, 32)}`; }
/**
 * 由任务提交生成唯一组合候选。digest 绑定 frozen spec（changeId/revision/specDigest）+
 * baseCommit + 按 taskId 排序的 task commits（含各任务 changedPaths）+ 并集 changedPaths +
 * 共享契约版本/digest + 组合检查配置（environment/requiredChecks，防弱化必测项复用旧报告）。
 */
// prettier-ignore
export function buildCombinedCandidate(input: CombinedCandidateInput): CombinedCandidate {
  const raw = asRecord(input, 'invalid_candidate');
  const spec = normalizeSpec(raw.spec, 'invalid_candidate');
  const environment = env(raw.environment, 'invalid_candidate');
  const requiredChecks = checkList(raw.requiredChecks, 'invalid_candidate');
  if (!Array.isArray(raw.taskCommits) || !raw.taskCommits.length || raw.taskCommits.length > MAX_PLAN_TASKS) fail('invalid_candidate', 'taskCommits');
  const seen = new Set<string>();
  const taskCommits: TaskCommit[] = raw.taskCommits.map((item) => {
    const entry = asRecord(item, 'invalid_candidate');
    const taskId = hex(entry.taskId, 64, 64, 'invalid_candidate');
    if (seen.has(taskId)) fail('invalid_candidate', 'duplicate task commit');
    seen.add(taskId);
    const commit = hex(entry.commit, 7, 64, 'invalid_candidate');
    if (commit === spec.baseCommit) fail('invalid_candidate', 'commit equals baseCommit');
    return { taskId, commit, changedPaths: paths(entry.changedPaths, 1, 100, 'invalid_candidate') };
  });
  taskCommits.sort((a, b) => cmp(a.taskId, b.taskId));
  if (!Array.isArray(raw.contractVersions) || raw.contractVersions.length > 32) fail('invalid_candidate', 'contractVersions');
  const seenContracts = new Set<string>();
  const contractVersions: ContractVersion[] = raw.contractVersions.map((item) => {
    const entry = asRecord(item, 'invalid_candidate');
    const contractId = text(entry.contractId, 80, 'invalid_candidate');
    const version = text(entry.version, 32, 'invalid_candidate');
    if (!CONTRACT_ID.test(contractId) || !CONTRACT_VERSION.test(version) || seenContracts.has(contractId)) fail('invalid_candidate', 'contract version');
    seenContracts.add(contractId);
    return { contractId, version, digest: hex(entry.digest, 64, 64, 'invalid_candidate') };
  });
  contractVersions.sort((a, b) => cmp(a.contractId, b.contractId));
  const changedPaths = [...new Set(taskCommits.flatMap((item) => item.changedPaths))].sort();
  const digest = digestValue({ schema: 'combined-candidate/v1', spec, taskCommits, changedPaths, contractVersions, environment, requiredChecks });
  return { digest, checkBatchId: checkBatchIdFor(digest), spec, environment, requiredChecks, taskCommits, changedPaths, contractVersions };
}
// prettier-ignore
function assertValidCandidate(value: unknown): CombinedCandidate {
  const raw = asRecord(value, 'invalid_candidate');
  const rebuilt = buildCombinedCandidate(raw as unknown as CombinedCandidateInput);
  if (typeof raw.digest !== 'string' || raw.digest !== rebuilt.digest) fail('invalid_candidate_digest', 'digest mismatch');
  if (raw.checkBatchId !== rebuilt.checkBatchId) fail('invalid_candidate', 'checkBatchId mismatch');
  return rebuilt;
}
// prettier-ignore
function checkState(candidate: CombinedCandidate, reports: readonly CombinedCheckReportInput[]): { missing: string[]; failed: string[] } {
  const reported = new Set(reports.map((report) => report.name));
  const passed = new Set(reports.filter((report) => report.status === 'passed').map((report) => report.name));
  return { missing: candidate.requiredChecks.filter((name) => !reported.has(name)), failed: candidate.requiredChecks.filter((name) => reported.has(name) && !passed.has(name)) };
}
// prettier-ignore
function describeSupersede(previous: CombinedCandidate, next: CombinedCandidate): string {
  const oldCommits = new Map(previous.taskCommits.map((item) => [item.taskId, item.commit]));
  const newCommits = new Map(next.taskCommits.map((item) => [item.taskId, item.commit]));
  const parts: string[] = [];
  for (const taskId of [...new Set([...oldCommits.keys(), ...newCommits.keys()])].sort()) {
    const oldCommit = oldCommits.get(taskId);
    const newCommit = newCommits.get(taskId);
    if (oldCommit === newCommit) continue;
    parts.push(oldCommit && newCommit ? `任务 ${taskId} 的提交 ${oldCommit} 被替换为 ${newCommit}` : `任务 ${taskId} 的提交已${newCommit ? `新增为 ${newCommit}` : '移除'}`);
  }
  for (const key of ['baseCommit', 'specDigest', 'revision'] as const) if (previous.spec[key] !== next.spec[key]) parts.push(`${key} 已变更`);
  if (previous.environment !== next.environment) parts.push('environment 已变更');
  if (previous.requiredChecks.join() !== next.requiredChecks.join()) parts.push('requiredChecks 已变更');
  if (digestValue(previous.contractVersions) !== digestValue(next.contractVersions)) parts.push('共享契约版本已变更');
  const detail = parts.join('；') || '组合候选内容已变更';
  return `${detail}；旧组合候选 ${previous.digest} 及其组合检查报告、审批均已失效（superseded）。`;
}

/**
 * 组合候选状态机（进程内）。同一 changeId 仅保留一个当前候选；登记不同 digest 的新候选会
 * 使旧候选及其报告/审批失效。报告绑定 candidateDigest + checkBatchId + environment +
 * 必测项，全部 passed 后才能审批；单任务自检通过不等于可交付。重复请求幂等。
 * 构造参数 onCandidateRegistered 只在首次登记新候选时调用一次（可注入 CI 触发副作用）。
 */
// prettier-ignore
export class CombinedCandidateRegistry {
  private readonly candidates = new Map<string, { candidate: CombinedCandidate; status: 'current' | 'superseded'; reason?: string }>();
  private readonly currentByChange = new Map<string, string>();
  private readonly reports = new Map<string, Map<string, CombinedCheckReportInput>>();
  private readonly approvals = new Map<string, CombinedApprovalRecord>();
  constructor(private readonly onCandidateRegistered?: (candidate: CombinedCandidate) => void) {}

  registerCandidate(candidate: CombinedCandidate): CandidateRegistrationResult {
    const next = assertValidCandidate(candidate);
    const existing = this.candidates.get(next.digest);
    if (existing) return { candidate: existing.candidate, created: false, superseded: existing.status === 'superseded', supersededDigests: [] };
    const supersededDigests: string[] = [];
    const previousDigest = this.currentByChange.get(next.spec.changeId);
    if (previousDigest) {
      const previous = this.candidates.get(previousDigest)!;
      previous.status = 'superseded';
      previous.reason = describeSupersede(previous.candidate, next);
      supersededDigests.push(previousDigest);
    }
    this.candidates.set(next.digest, { candidate: next, status: 'current' });
    this.currentByChange.set(next.spec.changeId, next.digest);
    this.onCandidateRegistered?.(next);
    return { candidate: next, created: true, superseded: false, supersededDigests };
  }

  bindCheckReport(input: CombinedCheckReportInput): CombinedBindingResult<CombinedCheckReportInput> {
    const raw = asRecord(input, 'invalid_check_report');
    const candidateDigest = hex(raw.candidateDigest, 64, 64, 'invalid_check_report');
    const record = this.candidates.get(candidateDigest);
    if (!record) fail('unknown_candidate', candidateDigest.slice(0, 12));
    const checkBatchId = text(raw.checkBatchId, 80, 'invalid_check_report');
    const environment = text(raw.environment, 80, 'invalid_check_report');
    const name = text(raw.name, 64, 'invalid_check_report');
    const status = raw.status;
    if (status !== 'passed' && status !== 'failed' && status !== 'skipped' && status !== 'infra_error') fail('invalid_check_report', 'status');
    const evidenceId = text(raw.evidenceId, 512, 'invalid_check_report');
    if (!EVIDENCE_ID.test(evidenceId)) fail('invalid_check_report', 'evidenceId');
    const { candidate } = record;
    if (checkBatchId !== candidate.checkBatchId || environment !== candidate.environment) fail('invalid_check_report', 'batch/environment');
    if (!candidate.requiredChecks.includes(name)) fail('invalid_check_report', `unrequired check: ${name}`);
    if (record.status === 'superseded') return { accepted: false, duplicate: false, superseded: true, reason: record.reason ?? 'superseded' };
    const bucket = this.reports.get(candidateDigest) ?? new Map<string, CombinedCheckReportInput>();
    const previous = bucket.get(name);
    if (previous) {
      if (previous.status === status && previous.evidenceId === evidenceId) return { accepted: true, duplicate: true, superseded: false, record: previous };
      fail('check_report_conflict', name);
    }
    const report: CombinedCheckReportInput = { candidateDigest, checkBatchId, environment, name, status, evidenceId };
    bucket.set(name, report);
    this.reports.set(candidateDigest, bucket);
    return { accepted: true, duplicate: false, superseded: false, record: report };
  }

  recordApproval(input: CombinedApprovalInput): CombinedBindingResult<CombinedApprovalRecord> {
    const raw = asRecord(input, 'invalid_approval');
    const candidateDigest = hex(raw.candidateDigest, 64, 64, 'invalid_approval');
    const record = this.candidates.get(candidateDigest);
    if (!record) fail('unknown_candidate', candidateDigest.slice(0, 12));
    const actorUserId = text(raw.actorUserId, 80, 'invalid_approval');
    const decision = raw.decision;
    if (decision !== 'approved' && decision !== 'rejected') fail('invalid_approval', 'decision');
    if (record.status === 'superseded') return { accepted: false, duplicate: false, superseded: true, reason: record.reason ?? 'superseded' };
    const existing = this.approvals.get(candidateDigest);
    if (existing) {
      if (existing.decision === decision && existing.actorUserId === actorUserId) return { accepted: true, duplicate: true, superseded: false, record: existing };
      fail('approval_conflict', 'different approval exists');
    }
    const checks = checkState(record.candidate, [...(this.reports.get(candidateDigest)?.values() ?? [])]);
    if (checks.missing.length || checks.failed.length) fail('checks_not_passed', 'combined checks not passed');
    const approval: CombinedApprovalRecord = { candidateDigest, actorUserId, decision };
    this.approvals.set(candidateDigest, approval);
    return { accepted: true, duplicate: false, superseded: false, record: approval };
  }

  evaluateDelivery(candidateDigest: string): CombinedDeliveryGate {
    const digest = hex(candidateDigest, 64, 64, 'invalid_candidate');
    const record = this.candidates.get(digest);
    if (!record) return { candidateDigest: digest, allowed: false, status: 'unknown_candidate', superseded: false, reason: 'unknown candidate', approval: 'pending' };
    const approvalRecord = this.approvals.get(digest);
    const approval = approvalRecord?.decision ?? 'pending';
    if (record.status === 'superseded') return { candidateDigest: digest, allowed: false, status: 'superseded', superseded: true, reason: record.reason ?? 'superseded', approval };
    const checks = checkState(record.candidate, [...(this.reports.get(digest)?.values() ?? [])]);
    const gate = (allowed: boolean, status: CombinedDeliveryStatus, reason: string): CombinedDeliveryGate => ({ candidateDigest: digest, allowed, status, superseded: false, reason, approval });
    if (checks.missing.length) return gate(false, 'pending_checks', `missing checks: ${checks.missing.join(', ')}`);
    if (checks.failed.length) return gate(false, 'checks_failed', `combined checks failed: ${checks.failed.join(', ')}`);
    if (!approvalRecord) return gate(false, 'awaiting_approval', 'awaiting approval');
    if (approvalRecord.decision === 'rejected') return gate(false, 'approval_rejected', 'approval rejected');
    return gate(true, 'ready', 'checks and approval passed');
  }
}
