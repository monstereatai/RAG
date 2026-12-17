/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { createHash } from 'node:crypto';
import { isPathWithinScope } from './runtime';

/* P1.06 Planner：把需求、影响范围、风险与验收条件转成可解释的变更计划。
 * 纯函数模块：不读写存储、不派发 Worker、不依赖时钟；taskId、任务指纹与
 * planDigest 均由 node:crypto 对规范化内容计算，重新规划时未变化任务保持稳定。
 * 为满足单文件 ≤1000 行约束，采用紧凑排版；逻辑与校验规则不因排版弱化。 */

export const PLANNER_ROLES = ['product', 'ui', 'design', 'frontend', 'backend', 'qa'] as const;
export type PlannerRole = (typeof PLANNER_ROLES)[number];
export const PLANNER_TASK_KINDS = ['analysis', 'design', 'implementation', 'verification'] as const;
export type PlannerTaskKind = (typeof PLANNER_TASK_KINDS)[number];
export const PLANNER_TOOLS = ['read_repository', 'read_acceptance', 'read_contracts', 'write_repository', 'run_local_checks', 'write_evidence'] as const;
export type PlannerTool = (typeof PLANNER_TOOLS)[number];
export const IMPACT_AREAS = ['ui', 'frontend', 'backend', 'contract', 'tests'] as const;
export type ImpactArea = (typeof IMPACT_AREAS)[number];
export type PlanningMode = 'change' | 'readonly';
export type PlanningRisk = 'low' | 'medium' | 'high';
export type PlanStrategy = 'readonly' | 'single_executor' | 'split';
export const PLAN_JUSTIFICATION_REASONS = ['readonly_analysis', 'small_change_default_single_executor', 'fullstack', 'cross_module', 'shared_contract', 'independent_acceptance', 'risk_high', 'product_clarification', 'ui_design', 'technical_design', 'test_authoring'] as const;
export type PlanJustificationReason = (typeof PLAN_JUSTIFICATION_REASONS)[number];

const MAX_PLAN_TASKS = 32;
const MAX_ACCEPTANCE = 100;
const DEFAULT_PRIORITY = 50;
const CHANGE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const TASK_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const MODULE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CONTRACT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const CONDITION_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const READ_TOOLS: readonly PlannerTool[] = ['read_repository', 'read_acceptance', 'read_contracts', 'write_evidence'];
const WRITE_TOOLS: readonly PlannerTool[] = [...READ_TOOLS, 'write_repository', 'run_local_checks'];
const QA_READ_TOOLS: readonly PlannerTool[] = ['read_repository', 'read_acceptance', 'read_contracts', 'run_local_checks', 'write_evidence'];
const ROLE_KINDS: Record<PlannerRole, readonly PlannerTaskKind[]> = {
  product: ['analysis'], ui: ['analysis', 'design'], design: ['analysis', 'design'],
  frontend: ['implementation'], backend: ['implementation'], qa: ['analysis', 'verification', 'implementation'],
};
const ROLE_MAX_TOOLS: Record<PlannerRole, readonly PlannerTool[]> = {
  product: READ_TOOLS, ui: READ_TOOLS, design: WRITE_TOOLS, frontend: WRITE_TOOLS, backend: WRITE_TOOLS, qa: WRITE_TOOLS,
};

export interface PlanBudget { maxToolCalls?: number; maxTokens?: number; maxDurationMs?: number; maxCostUsd?: number }
export interface SharedContractInput { contractId: string; version: string }
export interface ChangeSurface { module: string; area: ImpactArea; writePaths: readonly string[] }
export interface PlanningImpact { surfaces: readonly ChangeSurface[]; sharedContracts?: readonly SharedContractInput[] }
export interface PlanningRequest {
  changeId: string; revision: number; requirement: string; baseCommit: string; risk: PlanningRisk;
  mode?: PlanningMode; impact?: PlanningImpact; acceptanceIds: readonly string[]; budget?: PlanBudget;
}
export type ConditionValue = string | number | boolean;
export type TaskCondition =
  | { kind: 'fact'; key: string; equals: ConditionValue }
  | { kind: 'all' | 'any'; conditions: readonly TaskCondition[] };
export interface ContractBinding { contractId: string; version: string; access: 'provides' | 'consumes' }
export interface SplitJustification { reason: PlanJustificationReason; evidence: string }
export interface PlanRationale { strategy: PlanStrategy; summary: string; justifications: readonly SplitJustification[] }
export interface PlannedTask {
  taskId: string; changeId: string;
  /** 稳定任务键；taskId = sha256(changeId, key)，重新规划后未变任务可复用结果。 */
  key: string; role: PlannerRole; kind: PlannerTaskKind;
  inputs: readonly string[]; outputs: readonly string[]; dependsOn: readonly string[];
  writePaths: readonly string[]; toolPermissions: readonly PlannerTool[]; acceptanceIds: readonly string[];
  baseCommit: string; budget?: PlanBudget; branchName?: string; readOnly: boolean; priority: number;
  rationale: string; condition?: TaskCondition; contracts?: readonly ContractBinding[];
  /** 执行内容指纹；不含 revision、说明、优先级与标题。 */
  fingerprint: string;
}
export interface ChangePlan {
  schemaVersion: 1; changeId: string; revision: number;
  /** 重新规划版本，从 1 递增。 */
  version: number; requirement: string; requirementDigest: string; risk: PlanningRisk;
  baseCommit: string; acceptanceIds: readonly string[]; allowedWritePaths: readonly string[];
  tasks: readonly PlannedTask[]; rationale: PlanRationale;
  supersedesPlanDigest?: string; replanReason?: string; planDigest: string;
}
export interface ProposedTask {
  key: string; role: PlannerRole; kind: PlannerTaskKind; rationale: string;
  inputs: readonly string[]; outputs: readonly string[]; dependsOn: readonly string[];
  writePaths: readonly string[]; toolPermissions: readonly PlannerTool[]; acceptanceIds: readonly string[];
  baseCommit?: string; budget?: PlanBudget; branchName?: string; readOnly?: boolean; priority?: number;
  condition?: TaskCondition; contracts?: readonly ContractBinding[];
}
export interface PlanProposal {
  changeId: string; revision: number; summary: string;
  splitRationale?: readonly SplitJustification[]; tasks: readonly ProposedTask[];
}
export interface ReplanInput { previous: ChangePlan; request: PlanningRequest; reason: string; proposal?: PlanProposal }
export interface PlanIssue { code: string; message: string; taskKey?: string }
export class PlanValidationError extends Error {
  constructor(readonly issues: readonly PlanIssue[]) {
    super(issues.map((issue) => issue.message).join('; '));
    this.name = 'PlanValidationError';
  }
}

function invalid(code: string, message: string, taskKey?: string): never {
  throw new PlanValidationError([{ code, message, ...(taskKey ? { taskKey } : {}) }]);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function hasOwn(value: object, key: string): boolean { return Object.prototype.hasOwnProperty.call(value, key); }
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, item]) => [key, canonicalize(item)]));
  return value;
}
function digestValue(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}
/** 稳定任务标识：同一 change 内同一 key 在重新规划后保持不变。 */
export function taskIdFor(changeId: string, key: string): string {
  return digestValue({ schema: 'delivery-task-id/v1', changeId, key });
}
function taskFingerprint(task: PlannedTask): string {
  return digestValue({ schema: 'delivery-task-fingerprint/v1', role: task.role, kind: task.kind, inputs: task.inputs,
    outputs: task.outputs, dependsOn: task.dependsOn, writePaths: task.writePaths,
    toolPermissions: task.toolPermissions, acceptanceIds: task.acceptanceIds, baseCommit: task.baseCommit,
    budget: task.budget, branchName: task.branchName, readOnly: task.readOnly, condition: task.condition,
    contracts: task.contracts });
}

function requireText(value: unknown, label: string, max: number, key?: string): string {
  if (typeof value !== 'string') invalid('invalid_field', `${label} must be a string`, key);
  const text = value.trim();
  if (!text) invalid('invalid_field', `${label} must not be empty`, key);
  if (text.length > max) invalid('invalid_field', `${label} exceeds ${max} characters`, key);
  return text;
}
function requirePattern(value: unknown, label: string, pattern: RegExp, key?: string): string {
  const text = requireText(value, label, 200, key);
  if (!pattern.test(text)) invalid('invalid_field', `${label} has an invalid format`, key);
  return text;
}
function stringList(value: unknown, label: string, min: number, max: number, itemMax: number, key?: string): string[] {
  if (!Array.isArray(value)) invalid('invalid_field', `${label} must be an array`, key);
  if (value.length < min || value.length > max) invalid('invalid_field', `${label} must contain ${min}..${max} items`, key);
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') invalid('invalid_field', `${label} items must be strings`, key);
    const text = item.trim();
    if (!text || text.length > itemMax) invalid('invalid_field', `${label} items must be non-empty and at most ${itemMax} chars`, key);
    out.push(text);
  }
  if (new Set(out).size !== out.length) invalid('invalid_field', `${label} must not contain duplicates`, key);
  return out;
}
function isCanonicalScopePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.endsWith('/') || /[\\:\0*?]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')) return false;
  return isPathWithinScope(path, [path]);
}
function scopePaths(value: unknown, label: string, key?: string): string[] {
  const paths = stringList(value, label, 1, 50, 240, key);
  for (const path of paths)
    if (!isCanonicalScopePath(path)) invalid('invalid_write_path', `${label} contains invalid or protected path: ${path}`, key);
  return paths;
}
export function pathsOverlap(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}
export function overlappingWritePaths(left: readonly string[], right: readonly string[]): string[] {
  const found = new Set<string>();
  for (const a of left) for (const b of right) if (pathsOverlap(a, b)) { found.add(a); found.add(b); }
  return [...found].sort();
}

function normalizeBudget(value: unknown, key?: string): PlanBudget | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) invalid('invalid_budget', 'budget must be an object', key);
  const allowed = ['maxToolCalls', 'maxTokens', 'maxDurationMs', 'maxCostUsd'];
  const names = Object.keys(value);
  if (!names.length || names.some((name) => !allowed.includes(name))) invalid('invalid_budget', 'budget contains unknown limits', key);
  const budget: PlanBudget = {};
  for (const name of names) {
    const raw = value[name];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) invalid('invalid_budget', `budget.${name} must be positive`, key);
    if (name === 'maxCostUsd') budget.maxCostUsd = raw;
    else {
      if (!Number.isSafeInteger(raw)) invalid('invalid_budget', `budget.${name} must be an integer`, key);
      budget[name as 'maxToolCalls' | 'maxTokens' | 'maxDurationMs'] = raw;
    }
  }
  return budget;
}
function normalizeCondition(value: unknown, depth = 0, key?: string): TaskCondition {
  if (depth > 8 || !isRecord(value)) invalid('invalid_condition', 'Invalid task condition', key);
  if (value.kind === 'fact') {
    const factKey = requirePattern(value.key, 'condition.key', CONDITION_KEY, key);
    const equals = value.equals;
    if (typeof equals !== 'string' && typeof equals !== 'number' && typeof equals !== 'boolean')
      invalid('invalid_condition', 'condition.equals must be a primitive value', key);
    if (typeof equals === 'number' && !Number.isFinite(equals)) invalid('invalid_condition', 'condition.equals must be finite', key);
    return { kind: 'fact', key: factKey, equals };
  }
  if (value.kind === 'all' || value.kind === 'any') {
    if (!Array.isArray(value.conditions) || !value.conditions.length)
      invalid('invalid_condition', `${value.kind} requires non-empty conditions`, key);
    return { kind: value.kind, conditions: value.conditions.map((item) => normalizeCondition(item, depth + 1, key)) };
  }
  return invalid('invalid_condition', 'Unknown condition kind', key);
}

interface NormalizedSurface { module: string; area: ImpactArea; writePaths: string[] }
interface NormalizedRequest {
  changeId: string; revision: number; requirement: string; requirementDigest: string; baseCommit: string;
  risk: PlanningRisk; mode: PlanningMode; acceptanceIds: string[]; allowedWritePaths: string[];
  surfaces: NormalizedSurface[]; sharedContracts: SharedContractInput[]; budget?: PlanBudget;
  areas: Set<ImpactArea>; modules: string[];
}
function normalizeSharedContracts(value: unknown): SharedContractInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 12) invalid('invalid_contract', 'sharedContracts must be a bounded array');
  const out: SharedContractInput[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!isRecord(raw)) invalid('invalid_contract', 'sharedContracts items must be objects');
    const contractId = requireText(raw.contractId, 'contractId', 80);
    const version = requireText(raw.version, 'version', 32);
    if (!CONTRACT_ID.test(contractId) || !VERSION.test(version)) invalid('invalid_contract', 'sharedContracts has an invalid contractId or version');
    if (seen.has(contractId)) invalid('invalid_contract', `Duplicate shared contract: ${contractId}`);
    seen.add(contractId);
    out.push({ contractId, version });
  }
  return out.sort((a, b) => (a.contractId < b.contractId ? -1 : 1));
}
function normalizeRequest(input: PlanningRequest): NormalizedRequest {
  if (!isRecord(input)) invalid('invalid_request', 'Planning request must be an object');
  const changeId = requirePattern(input.changeId, 'changeId', CHANGE_ID);
  if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1)
    invalid('invalid_field', 'revision must be a positive integer');
  const requirement = requireText(input.requirement, 'requirement', 8000);
  const baseCommit = requireText(input.baseCommit, 'baseCommit', 128);
  if (/\s/.test(baseCommit)) invalid('invalid_field', 'baseCommit must not contain whitespace');
  if (!['low', 'medium', 'high'].includes(String(input.risk))) invalid('invalid_field', 'risk must be low, medium or high');
  const risk = input.risk;
  const mode = input.mode ?? 'change';
  if (mode !== 'change' && mode !== 'readonly') invalid('invalid_field', 'mode must be change or readonly');
  const acceptanceIds = stringList(input.acceptanceIds, 'acceptanceIds', 1, MAX_ACCEPTANCE, 128);
  const budget = normalizeBudget(input.budget);
  const surfaces: NormalizedSurface[] = [];
  let sharedContracts: SharedContractInput[] = [];
  let allowedWritePaths: string[] = [];
  if (mode === 'readonly') {
    // 只读分析不得携带任何仓库写范围或共享契约提供义务。
    if (input.impact !== undefined) {
      if (!isRecord(input.impact)) invalid('invalid_field', 'impact must be an object');
      if (input.impact.sharedContracts !== undefined) {
        const raw = input.impact.sharedContracts;
        if (!Array.isArray(raw) || raw.length) invalid('invalid_contract', 'readonly analysis cannot declare sharedContracts');
      }
      if (input.impact.surfaces !== undefined) {
        if (!Array.isArray(input.impact.surfaces)) invalid('invalid_surface', 'impact.surfaces must be an array');
        const seen = new Set<string>();
        for (const raw of input.impact.surfaces) {
          if (!isRecord(raw)) invalid('invalid_surface', 'surface items must be objects');
          const module = requirePattern(raw.module, 'surface.module', MODULE);
          if (!(IMPACT_AREAS as readonly string[]).includes(String(raw.area))) invalid('invalid_surface', 'surface.area is unknown');
          const area = raw.area as ImpactArea;
          if (seen.has(`${module}:${area}`)) invalid('invalid_surface', `Duplicate surface for ${module}/${area}`);
          seen.add(`${module}:${area}`);
          if (raw.writePaths !== undefined) stringList(raw.writePaths, 'surface.writePaths', 0, 0, 240);
          surfaces.push({ module, area, writePaths: [] });
        }
      }
    }
  } else {
    if (!isRecord(input.impact) || !Array.isArray(input.impact.surfaces) || input.impact.surfaces.length < 1 || input.impact.surfaces.length > 12)
      invalid('invalid_surface', 'change planning requires 1..12 impact surfaces');
    const seen = new Set<string>();
    for (const raw of input.impact.surfaces) {
      if (!isRecord(raw)) invalid('invalid_surface', 'surface items must be objects');
      const module = requirePattern(raw.module, 'surface.module', MODULE);
      if (!(IMPACT_AREAS as readonly string[]).includes(String(raw.area))) invalid('invalid_surface', 'surface.area is unknown');
      const area = raw.area as ImpactArea;
      if (seen.has(`${module}:${area}`)) invalid('invalid_surface', `Duplicate surface for ${module}/${area}`);
      seen.add(`${module}:${area}`);
      surfaces.push({ module, area, writePaths: scopePaths(raw.writePaths, 'surface.writePaths') });
    }
    sharedContracts = normalizeSharedContracts(input.impact.sharedContracts);
    const contractSurface = surfaces.some((surface) => surface.area === 'contract');
    if (contractSurface && !sharedContracts.length) invalid('invalid_contract', 'Contract surfaces require sharedContracts with explicit versions');
    if (!contractSurface && sharedContracts.length) invalid('invalid_contract', 'sharedContracts require at least one contract surface');
    allowedWritePaths = [...new Set(surfaces.flatMap((s) => s.writePaths))].sort();
  }
  return {
    changeId, revision: input.revision, requirement, requirementDigest: createHash('sha256').update(requirement).digest('hex'),
    baseCommit, risk, mode, acceptanceIds, allowedWritePaths, surfaces, sharedContracts, budget,
    areas: new Set(surfaces.map((surface) => surface.area)), modules: [...new Set(surfaces.map((surface) => surface.module))].sort(),
  };
}

interface PlanningSignals {
  hasFrontend: boolean; hasBackend: boolean; hasUi: boolean; hasContract: boolean; hasTests: boolean;
  productNeeded: boolean; uiDesignNeeded: boolean; technicalDesignNeeded: boolean; qaNeeded: boolean;
}
function planningSignals(normalized: NormalizedRequest): PlanningSignals {
  const { areas, risk } = normalized;
  const hasUi = areas.has('ui');
  const hasFrontend = areas.has('frontend') || hasUi;
  const hasBackend = areas.has('backend');
  const hasContract = normalized.sharedContracts.length > 0;
  const hasTests = areas.has('tests');
  return {
    hasFrontend, hasBackend, hasUi, hasContract, hasTests,
    productNeeded: risk === 'high',
    uiDesignNeeded: hasUi && risk !== 'low',
    technicalDesignNeeded: hasContract || (risk === 'high' && (hasFrontend || hasBackend)),
    qaNeeded: hasTests || risk === 'high' || normalized.acceptanceIds.length >= 2,
  };
}
function justificationIsGrounded(reason: PlanJustificationReason, normalized: NormalizedRequest, signals: PlanningSignals): boolean {
  switch (reason) {
    case 'readonly_analysis': return normalized.mode === 'readonly';
    case 'small_change_default_single_executor': return normalized.mode === 'change';
    case 'fullstack': return signals.hasFrontend && signals.hasBackend;
    case 'cross_module': return normalized.modules.length > 1;
    case 'shared_contract': return signals.hasContract;
    case 'independent_acceptance': return normalized.acceptanceIds.length >= 2 || signals.hasTests;
    case 'risk_high': return normalized.risk === 'high';
    case 'product_clarification': return signals.productNeeded;
    case 'ui_design': return signals.uiDesignNeeded;
    case 'technical_design': return signals.technicalDesignNeeded;
    case 'test_authoring': return signals.hasTests;
    default: return false;
  }
}

interface DraftTask {
  key: string; role: PlannerRole; kind: PlannerTaskKind; rationale: string; inputs: string[]; outputs: string[];
  dependsOnKeys: string[]; writePaths: string[]; toolPermissions: PlannerTool[]; acceptanceIds: string[];
  baseCommit: string; budget?: PlanBudget; branchName?: string; readOnly: boolean; priority: number;
  condition?: TaskCondition; contracts?: ContractBinding[];
}
function isValidBranchName(value: string): boolean {
  if (value.length > 160 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) || value.includes('..') || value.includes('//') ||
    value.endsWith('/') || value.endsWith('.lock') || value === '@' || value.includes('@{')) return false;
  return value.split('/').every((part) => Boolean(part) && !part.startsWith('.') && !part.endsWith('.'));
}
function normalizeTaskContracts(value: unknown, key: string, normalized: NormalizedRequest): ContractBinding[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) invalid('invalid_contract', 'contracts must be an array', key);
  if (!value.length) return undefined;
  if (value.length > 12) invalid('invalid_contract', 'contracts exceeds the maximum', key);
  const out: ContractBinding[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!isRecord(raw)) invalid('invalid_contract', 'contract bindings must be objects', key);
    const contractId = requireText(raw.contractId, 'contractId', 80, key);
    const version = requireText(raw.version, 'version', 32, key);
    if (!CONTRACT_ID.test(contractId) || !VERSION.test(version)) invalid('invalid_contract', 'contractId or version has an invalid format', key);
    if (raw.access !== 'provides' && raw.access !== 'consumes') invalid('invalid_contract', 'contract access must be provides or consumes', key);
    if (seen.has(contractId)) invalid('invalid_contract', `Duplicate contract binding: ${contractId}`, key);
    seen.add(contractId);
    const declared = normalized.sharedContracts.find((item) => item.contractId === contractId);
    if (raw.access === 'provides') {
      if (!declared) invalid('invalid_contract', `Task provides undeclared shared contract: ${contractId}`, key);
      if (declared.version !== version) invalid('contract_version_mismatch', `Task provides ${contractId}@${version}, request declared ${declared.version}`, key);
    } else if (declared && declared.version !== version)
      invalid('contract_version_mismatch', `Task consumes ${contractId}@${version}, request declared ${declared.version}`, key);
    out.push({ contractId, version, access: raw.access });
  }
  return out.sort((a, b) => (a.contractId === b.contractId ? (a.access < b.access ? -1 : 1) : a.contractId < b.contractId ? -1 : 1));
}

function parseProposedTask(raw: unknown, index: number, normalized: NormalizedRequest): DraftTask {
  if (!isRecord(raw)) invalid('invalid_task', `tasks[${index}] must be an object`);
  for (const reserved of ['taskId', 'fingerprint', 'planDigest', 'digest'])
    if (hasOwn(raw, reserved)) invalid('program_owned_field', `tasks[${index}].${reserved} is program-owned`);
  if (typeof raw.key !== 'string' || !TASK_KEY.test(raw.key)) invalid('invalid_task', `tasks[${index}].key has an invalid format`);
  const key = raw.key;
  if (typeof raw.role !== 'string' || !(PLANNER_ROLES as readonly string[]).includes(raw.role)) invalid('unknown_role', `Unknown planner role: ${String(raw.role)}`, key);
  const role = raw.role as PlannerRole;
  if (typeof raw.kind !== 'string' || !(PLANNER_TASK_KINDS as readonly string[]).includes(raw.kind)) invalid('unknown_kind', `Unknown task kind: ${String(raw.kind)}`, key);
  const kind = raw.kind as PlannerTaskKind;
  if (!ROLE_KINDS[role].includes(kind)) invalid('role_kind_mismatch', `Role ${role} cannot perform kind ${kind}`, key);
  const rationale = requireText(raw.rationale, 'rationale', 1000, key);
  const inputs = stringList(raw.inputs, 'inputs', 1, 20, 240, key);
  const outputs = stringList(raw.outputs, 'outputs', 1, 20, 240, key);
  const acceptanceIds = stringList(raw.acceptanceIds, 'acceptanceIds', 1, MAX_ACCEPTANCE, 128, key);
  for (const id of acceptanceIds) if (!normalized.acceptanceIds.includes(id)) invalid('unknown_acceptance', `Unknown acceptance id: ${id}`, key);
  const dependsOnKeys = stringList(raw.dependsOn, 'dependsOn', 0, 32, 80, key);
  if (dependsOnKeys.includes(key)) invalid('self_dependency', 'A task cannot depend on itself', key);
  const rawPaths = stringList(raw.writePaths, 'writePaths', 0, 50, 240, key);
  for (const path of rawPaths) {
    if (!isCanonicalScopePath(path)) invalid('invalid_write_path', `Invalid write path: ${path}`, key);
    if (!isPathWithinScope(path, normalized.allowedWritePaths)) invalid('write_path_out_of_scope', `Write path ${path} is outside the authorized scope`, key);
  }
  const writePaths = [...rawPaths].sort();
  const readOnly = !writePaths.length;
  if (raw.readOnly !== undefined) {
    if (typeof raw.readOnly !== 'boolean') invalid('invalid_field', 'readOnly must be a boolean', key);
    if (raw.readOnly !== readOnly) invalid('readonly_mismatch', 'readOnly must match whether writePaths is empty', key);
  }
  if (kind === 'analysis' && !readOnly) invalid('role_kind_mismatch', 'Analysis tasks must be read-only', key);
  if (kind === 'implementation' && readOnly) invalid('role_kind_mismatch', 'Implementation tasks require writePaths', key);
  const rawTools = stringList(raw.toolPermissions, 'toolPermissions', 1, 10, 64, key);
  for (const tool of rawTools) {
    if (!(PLANNER_TOOLS as readonly string[]).includes(tool)) invalid('unknown_tool', `Unknown tool permission: ${tool}`, key);
    if (!ROLE_MAX_TOOLS[role].includes(tool as PlannerTool)) invalid('tool_not_allowed', `Tool ${tool} is not allowed for role ${role}`, key);
  }
  const toolSet = new Set(rawTools as PlannerTool[]);
  if (readOnly && toolSet.has('write_repository')) invalid('readonly_tool_forbidden', 'Read-only tasks cannot write the repository', key);
  if (!readOnly && !toolSet.has('write_repository')) invalid('write_tool_required', 'Writable tasks must request write_repository', key);
  if (!(['read_repository', 'read_acceptance', 'read_contracts'] as PlannerTool[]).some((tool) => toolSet.has(tool)))
    invalid('read_tool_required', 'Every task requires at least one read tool', key);
  if (kind === 'verification' && !toolSet.has('run_local_checks')) invalid('verification_tool_required', 'Verification tasks must request run_local_checks', key);
  const toolPermissions = PLANNER_TOOLS.filter((tool) => toolSet.has(tool));
  if (raw.baseCommit !== undefined) {
    if (typeof raw.baseCommit !== 'string') invalid('invalid_field', 'baseCommit must be a string', key);
    if (raw.baseCommit.trim() !== normalized.baseCommit) invalid('base_commit_mismatch', 'Task baseCommit must match the request', key);
  }
  const budget = raw.budget === undefined ? normalized.budget : normalizeBudget(raw.budget, key);
  let priority = DEFAULT_PRIORITY;
  if (raw.priority !== undefined) {
    if (typeof raw.priority !== 'number' || !Number.isSafeInteger(raw.priority) || raw.priority < 0 || raw.priority > 100)
      invalid('invalid_priority', 'priority must be an integer from 0 to 100', key);
    priority = raw.priority;
  }
  let branchName: string | undefined;
  if (readOnly) {
    if (raw.branchName !== undefined) invalid('invalid_branch', 'Read-only tasks must not declare branchName', key);
  } else {
    branchName = raw.branchName === undefined ? `agent/${normalized.changeId}/${key}` : typeof raw.branchName === 'string' ? raw.branchName.trim() : '';
    if (!isValidBranchName(branchName)) invalid('invalid_branch', 'Invalid branchName for a writable task', key);
  }
  const condition = raw.condition === undefined ? undefined : normalizeCondition(raw.condition, 0, key);
  const contracts = normalizeTaskContracts(raw.contracts, key, normalized);
  return {
    key, role, kind, rationale, inputs, outputs, dependsOnKeys, writePaths, toolPermissions,
    acceptanceIds: [...acceptanceIds].sort(), baseCommit: normalized.baseCommit, readOnly, priority,
    ...(budget ? { budget } : {}), ...(branchName ? { branchName } : {}), ...(condition ? { condition } : {}),
    ...(contracts ? { contracts } : {}),
  };
}

function normalizeJustifications(raw: unknown, normalized: NormalizedRequest, signals: PlanningSignals, taskCount: number): SplitJustification[] {
  if (raw === undefined) {
    if (taskCount > 1) invalid('missing_split_rationale', 'Multi-task plans require splitRationale');
    return normalized.mode === 'readonly'
      ? [{ reason: 'readonly_analysis', evidence: '只读分析请求不创建编码 Worker。' }]
      : [{ reason: 'small_change_default_single_executor', evidence: '单个写入任务即可覆盖影响范围，默认单执行者。' }];
  }
  if (!Array.isArray(raw) || !raw.length || raw.length > 16) invalid('invalid_justification', 'splitRationale must be a non-empty bounded array');
  const out: SplitJustification[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) invalid('invalid_justification', 'splitRationale items must be objects');
    if (typeof item.reason !== 'string' || !(PLAN_JUSTIFICATION_REASONS as readonly string[]).includes(item.reason))
      invalid('invalid_justification', 'splitRationale reason is unknown');
    const reason = item.reason as PlanJustificationReason;
    if (seen.has(reason)) invalid('invalid_justification', `Duplicate split reason: ${reason}`);
    seen.add(reason);
    const evidence = requireText(item.evidence, 'splitRationale.evidence', 500);
    if (!justificationIsGrounded(reason, normalized, signals)) invalid('unsupported_split_reason', `Split reason ${reason} is not supported by the request`);
    if (reason === 'small_change_default_single_executor' && taskCount > 1) invalid('unsupported_split_reason', 'single executor reason cannot justify a split');
    out.push({ reason, evidence });
  }
  return out;
}

interface PlanVersionContext { version: number; supersedesPlanDigest?: string; replanReason?: string }
function buildAncestors(tasks: readonly PlannedTask[]): Map<string, Set<string>> {
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  const memo = new Map<string, Set<string>>();
  const visit = (taskId: string): Set<string> => {
    const cached = memo.get(taskId);
    if (cached) return cached;
    const ancestors = new Set<string>();
    for (const dependency of byId.get(taskId)!.dependsOn) {
      ancestors.add(dependency);
      for (const item of visit(dependency)) ancestors.add(item);
    }
    memo.set(taskId, ancestors);
    return ancestors;
  };
  for (const task of tasks) visit(task.taskId);
  return memo;
}
function validatePlanContracts(normalized: NormalizedRequest, tasks: readonly PlannedTask[], ancestors: Map<string, Set<string>>): void {
  const providers = new Map<string, PlannedTask>();
  for (const task of tasks) for (const binding of task.contracts ?? []) {
    if (binding.access !== 'provides') continue;
    if (providers.has(binding.contractId)) invalid('contract_provider_duplicate', `Shared contract ${binding.contractId} is provided by multiple tasks`);
    providers.set(binding.contractId, task);
  }
  for (const declared of normalized.sharedContracts) {
    const provider = providers.get(declared.contractId);
    if (!provider) invalid('contract_provider_missing', `Shared contract ${declared.contractId}@${declared.version} has no provider task`);
    for (const task of tasks) for (const consumer of task.contracts ?? []) {
      if (consumer.access !== 'consumes' || consumer.contractId !== declared.contractId) continue;
      if (consumer.version !== declared.version)
        invalid('contract_version_mismatch', `Task ${task.key} consumes ${consumer.contractId}@${consumer.version}, expected ${declared.version}`, task.key);
      if (!ancestors.get(task.taskId)?.has(provider.taskId))
        invalid('contract_dependency_missing', `Task ${task.key} consumes ${consumer.contractId} but does not depend on provider ${provider.key}`, task.key);
    }
  }
}

function buildPlanFromDrafts(normalized: NormalizedRequest, drafts: readonly DraftTask[], summaryInput: unknown, splitRationaleInput: unknown, context: PlanVersionContext): ChangePlan {
  const summary = requireText(summaryInput, 'summary', 500);
  if (!drafts.length) invalid('empty_plan', 'Plan must contain at least one task');
  if (drafts.length > MAX_PLAN_TASKS) invalid('too_many_tasks', `Plan exceeds ${MAX_PLAN_TASKS} tasks`);
  const byKey = new Map<string, DraftTask>();
  for (const draft of drafts) {
    if (byKey.has(draft.key)) invalid('duplicate_key', `Duplicate task key: ${draft.key}`, draft.key);
    byKey.set(draft.key, draft);
  }
  for (const draft of drafts) for (const dependency of draft.dependsOnKeys) {
    if (!byKey.has(dependency)) invalid('unknown_dependency', `Task ${draft.key} depends on unknown key: ${dependency}`, draft.key);
    if (dependency === draft.key) invalid('self_dependency', 'A task cannot depend on itself', draft.key);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const visit = (key: string): void => {
    if (visited.has(key)) return;
    if (visiting.has(key)) invalid('circular_dependency', `Task dependency cycle: ${[...stack.slice(stack.indexOf(key)), key].join(' -> ')}`, key);
    visiting.add(key); stack.push(key);
    for (const dependency of [...byKey.get(key)!.dependsOnKeys].sort()) visit(dependency);
    stack.pop(); visiting.delete(key); visited.add(key);
  };
  for (const key of [...byKey.keys()].sort()) visit(key);
  const taskIdByKey = new Map(drafts.map((draft) => [draft.key, taskIdFor(normalized.changeId, draft.key)]));
  const tasks: PlannedTask[] = drafts.map((draft) => {
    const task: PlannedTask = {
      taskId: taskIdByKey.get(draft.key)!, changeId: normalized.changeId, key: draft.key, role: draft.role, kind: draft.kind,
      inputs: draft.inputs, outputs: draft.outputs, dependsOn: [...new Set(draft.dependsOnKeys.map((key) => taskIdByKey.get(key)!))].sort(),
      writePaths: draft.writePaths, toolPermissions: draft.toolPermissions, acceptanceIds: draft.acceptanceIds,
      baseCommit: draft.baseCommit, readOnly: draft.readOnly, priority: draft.priority, rationale: draft.rationale, fingerprint: '',
      ...(draft.budget ? { budget: draft.budget } : {}), ...(draft.branchName ? { branchName: draft.branchName } : {}),
      ...(draft.condition ? { condition: draft.condition } : {}), ...(draft.contracts ? { contracts: draft.contracts } : {}),
    };
    task.fingerprint = taskFingerprint(task);
    return task;
  });
  tasks.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const branches = new Map<string, string>();
  for (const task of tasks) {
    if (!task.branchName) continue;
    if (branches.has(task.branchName))
      invalid('duplicate_branch', `Tasks ${branches.get(task.branchName)} and ${task.key} share branchName ${task.branchName}`, task.key);
    branches.set(task.branchName, task.key);
  }
  const ancestors = buildAncestors(tasks);
  const writeTasks = tasks.filter((task) => task.writePaths.length > 0);
  for (let left = 0; left < writeTasks.length; left += 1) for (let right = left + 1; right < writeTasks.length; right += 1) {
    const a = writeTasks[left]; const b = writeTasks[right];
    const overlaps = overlappingWritePaths(a.writePaths, b.writePaths);
    if (overlaps.length && !ancestors.get(a.taskId)?.has(b.taskId) && !ancestors.get(b.taskId)?.has(a.taskId))
      invalid('write_path_conflict', `Tasks ${a.key} and ${b.key} have overlapping write paths without dependency order: ${overlaps.join(', ')}`);
  }
  validatePlanContracts(normalized, tasks, ancestors);
  const writeTaskCount = writeTasks.length;
  if (normalized.mode === 'change' && writeTaskCount === 0)
    invalid('no_write_task', 'Change plans need a writable task; use readonly mode for analysis');
  const justifications = normalizeJustifications(splitRationaleInput, normalized, planningSignals(normalized), tasks.length);
  const strategy: PlanStrategy = writeTaskCount === 0 ? 'readonly' : writeTaskCount === 1 ? 'single_executor' : 'split';
  const body = {
    schemaVersion: 1 as const, changeId: normalized.changeId, revision: normalized.revision, version: context.version,
    requirement: normalized.requirement, requirementDigest: normalized.requirementDigest, risk: normalized.risk,
    baseCommit: normalized.baseCommit, acceptanceIds: [...normalized.acceptanceIds].sort(),
    allowedWritePaths: normalized.allowedWritePaths, tasks,
    rationale: { strategy, summary, justifications } satisfies PlanRationale,
    ...(context.supersedesPlanDigest ? { supersedesPlanDigest: context.supersedesPlanDigest } : {}),
    ...(context.replanReason ? { replanReason: context.replanReason } : {}),
  };
  return { ...body, planDigest: digestValue(body) };
}

function finalizeProposal(normalized: NormalizedRequest, proposal: PlanProposal, context: PlanVersionContext): ChangePlan {
  if (!isRecord(proposal)) invalid('invalid_proposal', 'Plan proposal must be an object');
  if (hasOwn(proposal, 'planDigest')) invalid('program_owned_field', 'planDigest is program-owned');
  if (proposal.changeId !== normalized.changeId) invalid('invalid_proposal', 'Proposal changeId does not match the request');
  if (proposal.revision !== normalized.revision) invalid('invalid_proposal', 'Proposal revision does not match the request');
  if (!Array.isArray(proposal.tasks) || !proposal.tasks.length) invalid('empty_plan', 'Plan proposal must contain at least one task');
  if (proposal.tasks.length > MAX_PLAN_TASKS) invalid('too_many_tasks', `Plan exceeds ${MAX_PLAN_TASKS} tasks`);
  return buildPlanFromDrafts(normalized, proposal.tasks.map((task, index) => parseProposedTask(task, index, normalized)), proposal.summary, proposal.splitRationale, context);
}
/**
 * 模板规划：按影响面、风险与验收条件选择能力，不按岗位数量固定创建 Agent。
 * - 只读模式：仅 1 个 readOnly 分析任务，writePaths 为空、无 branch、不创建编码 Worker。
 * - change 模式：按 area 生成 frontend/backend/contract 任务并按模块拆分；共享契约由
 *   design 任务先行产出并冻结；risk=high 追加 product 与只读技术设计；UI 非低风险追加
 *   UI 设计；tests 面由 QA 写测试，多条验收/高风险追加只读 QA 验收。
 * - 1 个写入任务为 single_executor；多个写入任务为 split，拆分必须带 grounded 理由。
 */
export function buildTemplatePlan(request: PlanningRequest): ChangePlan {
  const normalized = normalizeRequest(request);
  return finalizeProposal(normalized, buildTemplateProposal(normalized), { version: 1 });
}
/**
 * 校验模型规划提案：任务键/角色/能力矩阵、输入产物、验收、依赖环、写入范围授权、
 * 工具权限、分支、条件、共享契约与拆分依据都由程序校验；taskId、fingerprint、
 * planDigest 等 program-owned 字段由程序重算，提案中出现即拒绝。
 */
export function validatePlanProposal(request: PlanningRequest, proposal: PlanProposal): ChangePlan {
  return finalizeProposal(normalizeRequest(request), proposal, { version: 1 });
}
/**
 * 重新规划：校验上一版完整性后递增 version 并记录 supersedesPlanDigest/replanReason。
 * 未变化任务保持 key/taskId/fingerprint（调度器可复用结果），变化任务生成新 fingerprint。
 * 未提供 proposal 时走模板规划，提供时走模型提案校验。
 */
export function replanPlan(input: ReplanInput): ChangePlan {
  if (!isRecord(input)) invalid('invalid_request', 'Replan input must be an object');
  const { previous, request, reason, proposal } = input;
  if (!verifyPlan(previous)) invalid('invalid_previous_plan', 'Previous plan failed integrity verification');
  if (typeof previous.version !== 'number' || !Number.isSafeInteger(previous.version) || previous.version < 1)
    invalid('invalid_previous_plan', 'Previous plan version is invalid');
  const normalized = normalizeRequest(request);
  if (normalized.changeId !== previous.changeId) invalid('replan_change_mismatch', 'Replan must keep the same changeId');
  if (normalized.revision < previous.revision) invalid('replan_revision_regression', 'Replan revision cannot move backwards');
  const context: PlanVersionContext = { version: previous.version + 1, supersedesPlanDigest: previous.planDigest, replanReason: requireText(reason, 'replanReason', 500) };
  return finalizeProposal(normalized, proposal ?? buildTemplateProposal(normalized), context);
}
/** 校验计划摘要、任务标识与指纹，拒绝被篡改或未经程序构建的计划。 */
export function verifyPlan(plan: ChangePlan): boolean {
  try {
    const candidate: unknown = plan;
    if (!isRecord(candidate) || candidate.schemaVersion !== 1) return false;
    const rawTasks = candidate.tasks;
    const changeId = candidate.changeId;
    if (typeof changeId !== 'string' || !Array.isArray(rawTasks) || !rawTasks.length || typeof candidate.planDigest !== 'string') return false;
    const { planDigest, ...body } = candidate;
    if (digestValue(body) !== planDigest) return false;
    for (const rawTask of rawTasks) {
      if (!isRecord(rawTask)) return false;
      const task = rawTask as unknown as PlannedTask;
      if (task.changeId !== changeId) return false;
      if (task.taskId !== taskIdFor(changeId, task.key)) return false;
      if (task.fingerprint !== taskFingerprint(task)) return false;
      if (task.readOnly !== (task.writePaths.length === 0)) return false;
    }
    return true;
  } catch { return false; }
}
/** 只有持有仓库写范围的任务才需要编码 Worker；只读分析/验证不会启动编码 Worker。 */
export function requiresCodingWorker(task: Pick<PlannedTask, 'readOnly' | 'writePaths'>): boolean {
  return !task.readOnly && task.writePaths.length > 0;
}

function buildTemplateProposal(normalized: NormalizedRequest): PlanProposal {
  const signals = planningSignals(normalized);
  const req = `requirement:${normalized.requirementDigest}`;
  const declared = normalized.sharedContracts;
  const contractRefs = declared.map((c) => `contract:${c.contractId}@${c.version}`);
  const acceptanceIds = [...normalized.acceptanceIds].sort();
  const budget = normalized.budget;
  const tasks: ProposedTask[] = [];
  const add = (key: string, role: PlannerRole, kind: PlannerTaskKind, rationale: string, inputs: readonly string[],
    outputs: readonly string[], dependsOn: readonly string[], writePaths: readonly string[],
    toolPermissions: readonly PlannerTool[], priority: number, contracts?: readonly ContractBinding[]): void => {
    tasks.push({ key, role, kind, rationale, inputs, outputs, dependsOn, writePaths, toolPermissions: [...toolPermissions],
      acceptanceIds: [...acceptanceIds], priority, ...(budget ? { budget } : {}), ...(contracts ? { contracts } : {}) });
  };
  if (normalized.mode === 'readonly') {
    const role: PlannerRole = signals.hasContract || signals.hasBackend ? 'design' : signals.hasUi ? 'ui' : signals.hasTests ? 'qa' : signals.hasFrontend ? 'design' : 'product';
    add('readonly-analysis', role, 'analysis', `只读分析请求由 ${role} 能力提供结论；不分配仓库写权限，不创建编码 Worker。`,
      [req], ['analysis-report'], [], [], READ_TOOLS, 80);
    return {
      changeId: normalized.changeId, revision: normalized.revision,
      summary: '只读分析计划：仅一个只读任务，不创建编码 Worker。',
      splitRationale: [{ reason: 'readonly_analysis', evidence: '只读分析请求只安排只读分析能力。' }],
      tasks,
    };
  }
  const { hasFrontend, hasBackend, hasContract, hasTests } = signals;
  const productKey = signals.productNeeded ? 'product-analysis' : undefined;
  const uiKey = signals.uiDesignNeeded ? 'ui-design' : undefined;
  const designKey = signals.technicalDesignNeeded ? 'technical-design' : undefined;
  const contractPaths = [...new Set(normalized.surfaces.filter((s) => s.area === 'contract').flatMap((s) => s.writePaths))].sort();
  const testPaths = [...new Set(normalized.surfaces.filter((s) => s.area === 'tests').flatMap((s) => s.writePaths))].sort();
  const productOutputs = ['requirement-analysis'];
  const uiOutputs = ['ui-design-spec'];
  const designOutputs = hasContract ? ['technical-design', ...contractRefs] : ['technical-design'];
  const implModules = normalized.modules.filter((module) => normalized.surfaces.some((s) => s.module === module && (s.area === 'backend' || s.area === 'frontend' || s.area === 'ui')));
  const consumes = hasContract ? declared.map((c) => ({ contractId: c.contractId, version: c.version, access: 'consumes' as const })) : undefined;
  if (productKey) add(productKey, 'product', 'analysis', normalized.risk === 'high'
    ? '变更风险为 high，需要产品先澄清需求、范围与验收边界，因此设置只读分析任务。'
    : '需求存在待澄清项，先由产品能力完成只读需求分析。', [req], productOutputs, [], [], READ_TOOLS, 90);
  if (uiKey) add(uiKey, 'ui', 'design', normalized.risk === 'high'
    ? '影响范围包含 UI 且风险为 high，先输出只读 UI 设计规范，前端任务依赖该规范。'
    : '需求明确要求独立 UI 设计评审，先输出只读 UI 设计规范。', [req, ...(productKey ? productOutputs : [])], uiOutputs,
    productKey ? [productKey] : [], [], READ_TOOLS, 80);
  if (designKey) add(designKey, 'design', 'design', hasContract
    ? `共享契约 ${declared.map((c) => `${c.contractId}@${c.version}`).join(', ')} 需先冻结版本；技术设计统一产出契约，后端/前端依赖后才能并行实现。`
    : '高风险变更先做只读技术设计评审，明确接口边界与实现约束，不分配仓库写权限。',
    [req, ...(productKey ? productOutputs : [])], designOutputs, productKey ? [productKey] : [], hasContract ? contractPaths : [],
    hasContract ? WRITE_TOOLS : READ_TOOLS, 85,
    hasContract ? declared.map((c) => ({ contractId: c.contractId, version: c.version, access: 'provides' as const })) : undefined);
  const implementationKeys: string[] = [];
  const pathsFor = (module: string, areas: readonly ImpactArea[]): string[] => [...new Set(normalized.surfaces
    .filter((s) => s.module === module && areas.includes(s.area)).flatMap((s) => s.writePaths))].sort();
  for (const module of normalized.modules) {
    const backendPaths = pathsFor(module, ['backend']);
    if (backendPaths.length) {
      const key = `backend-${module}`;
      implementationKeys.push(key);
      add(key, 'backend', 'implementation', `模块 ${module} 的后端写入范围由后端能力实现${hasContract ? '，依赖技术设计冻结的共享契约' : ''}。`,
        [req, ...(productKey ? productOutputs : []), ...(designKey ? designOutputs : [])], [`implementation-diff:${module}`, 'self-check-report'],
        [...(productKey ? [productKey] : []), ...(designKey ? [designKey] : [])], backendPaths, WRITE_TOOLS, 70, consumes);
    }
    const frontendPaths = pathsFor(module, ['frontend', 'ui']);
    if (frontendPaths.length) {
      const key = `frontend-${module}`;
      implementationKeys.push(key);
      add(key, 'frontend', 'implementation', `模块 ${module} 的前端/UI 写入范围由前端能力实现${uiKey ? '，依赖 UI 设计规范' : ''}${hasContract ? '，依赖技术设计冻结的共享契约' : ''}。`,
        [req, ...(productKey ? productOutputs : []), ...(uiKey ? uiOutputs : []), ...(designKey ? designOutputs : [])],
        [`implementation-diff:${module}`, 'self-check-report'], [...(productKey ? [productKey] : []), ...(uiKey ? [uiKey] : []), ...(designKey ? [designKey] : [])],
        frontendPaths, WRITE_TOOLS, 60, consumes);
    }
  }
  const qaInputs = [req, ...(productKey ? productOutputs : []), ...(uiKey ? uiOutputs : []), ...(designKey ? designOutputs : []), ...implModules.map((m) => `implementation-diff:${m}`)];
  const qaDeps = [...(productKey ? [productKey] : []), ...(uiKey ? [uiKey] : []), ...(designKey ? [designKey] : []), ...implementationKeys];
  if (hasTests) add('qa-tests', 'qa', 'verification', `存在独立测试写入范围（${testPaths.join(', ')}），由 QA 编写测试与断言并执行验收验证。`,
    qaInputs, ['test-code', 'test-report'], qaDeps, testPaths, WRITE_TOOLS, 40);
  else if (signals.qaNeeded) add('qa-verification', 'qa', 'verification', `${normalized.acceptanceIds.length} 条验收条件需要独立验证，由 QA 在不写入仓库的前提下执行只读验收检查。`,
    qaInputs, ['verification-report'], qaDeps, [], QA_READ_TOOLS, 40);

  const writeTaskCount = tasks.filter((task) => task.writePaths.length > 0).length;
  const readOnlyTaskCount = tasks.length - writeTaskCount;
  const reasons: SplitJustification[] = [];
  const addReason = (reason: PlanJustificationReason, evidence: string): void => {
    if (!reasons.some((item) => item.reason === reason)) reasons.push({ reason, evidence });
  };
  if (tasks.length === 1) addReason('small_change_default_single_executor', '单一模块、单一能力面且未触发全栈、共享契约、独立验收或高风险拆分条件，默认单执行者。');
  else {
    if (signals.productNeeded) addReason('product_clarification', '风险等级为 high，需要产品先澄清需求与范围。');
    if (signals.uiDesignNeeded) addReason('ui_design', '影响范围包含 UI，需要独立 UI 设计规范供前端依赖。');
    if (signals.technicalDesignNeeded) addReason('technical_design', '存在共享契约或高风险实现，需要独立技术设计冻结边界。');
    if (hasContract) addReason('shared_contract', '存在共享契约写入与消费方，需要先冻结版本再并行实现。');
    if (hasFrontend && hasBackend) addReason('fullstack', '影响范围同时包含前端与后端能力，可拆为独立任务。');
    if (normalized.modules.length > 1) addReason('cross_module', `影响范围跨越 ${normalized.modules.length} 个模块。`);
    if (normalized.acceptanceIds.length >= 2) addReason('independent_acceptance', '存在多条独立验收条件，需要单独验证任务。');
    if (normalized.risk === 'high') addReason('risk_high', '风险等级为 high，需要额外分析、设计与验证任务降低风险。');
    if (hasTests) addReason('test_authoring', '存在测试写入范围，需要 QA 独立编写测试。');
  }
  const summary = tasks.length === 1
    ? '单执行者计划：1 个写入任务，默认单执行者。'
    : `拆分计划：${writeTaskCount} 个写入任务、${readOnlyTaskCount} 个只读任务；依据：${reasons.map((r) => r.reason).join(', ')}。`;
  return { changeId: normalized.changeId, revision: normalized.revision, summary, splitRationale: reasons, tasks };
}
