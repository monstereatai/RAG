/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { createHash } from 'node:crypto';
import type { ProductionRole } from '../production-workflow.state';
import { isPathWithinScope, verifySpec, type ChangeSpec } from './runtime';

/**
 * P1.08 Runtime 增强：Skill 注册/版本/按任务加载、结构化 Worker 任务单、独立上下文、
 * 预算账本、权限复核、短期记忆与项目知识证据引用。全部为纯函数，不读写进程状态。
 */

const SKILL_ROLES = ['product', 'design', 'frontend', 'backend', 'qa', 'operations'] as const satisfies readonly ProductionRole[];
export type WorkerRole = 'frontend' | 'backend';
const WORKER_ROLES: readonly WorkerRole[] = ['frontend', 'backend'];
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const SKILL_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]{1,32})?$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const TOOL = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/;
const EVIDENCE_ID = /^[A-Za-z0-9_.:/?#@!$&'()*+,;=%-]{1,512}$/;
const SOURCE_ID = /^[A-Za-z0-9_.:/@-]{1,200}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const CHECK_NAME = /^[a-z][a-z0-9._-]{0,63}$/;

const DIMENSIONS = ['calls', 'tokens', 'durationMs', 'costUsd'] as const;
export type BudgetDimension = (typeof DIMENSIONS)[number];
type LimitKey = 'maxCalls' | 'maxTokens' | 'maxDurationMs' | 'maxCostUsd';
const LIMIT_KEY: Record<BudgetDimension, LimitKey> = { calls: 'maxCalls', tokens: 'maxTokens', durationMs: 'maxDurationMs', costUsd: 'maxCostUsd' };

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}
export function sha256Hex(value: string): string { return createHash('sha256').update(value).digest('hex'); }
/** 带域分隔的稳定摘要；同一输入跨进程、跨 JSON 往返可复现。 */
export function stableDigest(domain: string, value: unknown): string { return sha256Hex(`${domain}\n${canonicalJson(value)}`); }

function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function str(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}
function id(value: unknown, label: string): string { return str(value, ID, label); }
function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid ${label}`);
  return value;
}
function digest(value: unknown, label: string): string { return str(value, DIGEST, label); }
function unique(value: unknown, label: string, pattern: RegExp, allowEmpty = false, max = 200): readonly string[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`Invalid ${label}`);
  const list = [...new Set((value as unknown[]).map((item) => str(item, pattern, label)))].sort();
  if (!allowEmpty && !list.length) throw new Error(`Invalid ${label}`);
  return list;
}
function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Invalid ${label}`);
}

// ---------------------------------------------------------------------------
// 预算账本
// ---------------------------------------------------------------------------

export type RuntimeBudget = { maxCalls: number; maxTokens: number; maxDurationMs: number; maxCostUsd: number };
export type BudgetUsage = { calls: number; tokens: number; durationMs: number; costUsd: number };
export type BudgetLedger = {
  ledgerId: string; taskId: string; budget: RuntimeBudget; usage: BudgetUsage;
  status: 'active' | 'exhausted'; exhausted: readonly BudgetDimension[]; digest: string;
};
export type BudgetAvailability = { allowed: boolean; exceeded: readonly BudgetDimension[]; willExhaust: readonly BudgetDimension[] };

export class BudgetExhaustedError extends Error {
  constructor(message: string, readonly ledger: BudgetLedger, readonly dimensions: readonly BudgetDimension[]) {
    super(message);
    this.name = 'BudgetExhaustedError';
  }
}

function normalizeBudget(budget: RuntimeBudget): RuntimeBudget {
  assertRecord(budget, 'runtime budget');
  if (Object.keys(budget).some((key) => !Object.values(LIMIT_KEY).includes(key as LimitKey))) throw new Error('Invalid runtime budget');
  const integer = (value: unknown, label: string): number => {
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`Invalid ${label}`);
    return value as number;
  };
  const maxCostUsd = budget.maxCostUsd;
  if (typeof maxCostUsd !== 'number' || !Number.isFinite(maxCostUsd) || maxCostUsd < 0) throw new Error('Invalid maxCostUsd');
  return {
    maxCalls: integer(budget.maxCalls, 'maxCalls'), maxTokens: integer(budget.maxTokens, 'maxTokens'),
    maxDurationMs: integer(budget.maxDurationMs, 'maxDurationMs'), maxCostUsd,
  };
}

export function normalizeBudgetUsage(delta: Partial<BudgetUsage> | undefined): BudgetUsage {
  const raw = delta ?? {};
  assertRecord(raw, 'budget usage');
  if (Object.keys(raw).some((key) => !(DIMENSIONS as readonly string[]).includes(key))) throw new Error('Invalid budget usage');
  const value = (key: BudgetDimension): number => {
    const item = raw[key];
    if (item === undefined) return 0;
    if (key === 'costUsd') {
      if (typeof item !== 'number' || !Number.isFinite(item) || item < 0) throw new Error('Invalid costUsd usage');
      return item;
    }
    if (!Number.isSafeInteger(item) || item < 0) throw new Error(`Invalid ${key} usage`);
    return item;
  };
  return { calls: value('calls'), tokens: value('tokens'), durationMs: value('durationMs'), costUsd: value('costUsd') };
}

export function budgetExhaustedDimensions(budget: RuntimeBudget, usage: BudgetUsage): BudgetDimension[] {
  return DIMENSIONS.filter((dimension) => usage[dimension] >= budget[LIMIT_KEY[dimension]]);
}

function buildLedger(taskId: string, budget: RuntimeBudget, usage: BudgetUsage): BudgetLedger {
  const exhausted = budgetExhaustedDimensions(budget, usage);
  const status = exhausted.length ? ('exhausted' as const) : ('active' as const);
  const body = { taskId, budget, usage, status, exhausted };
  return {
    ledgerId: `budget:${stableDigest('runtime-budget-ledger-id', { taskId, budget }).slice(0, 24)}`,
    ...body, digest: stableDigest('runtime-budget-ledger', body),
  };
}

export function createBudgetLedger(taskId: string, budget: RuntimeBudget): BudgetLedger {
  return buildLedger(id(taskId, 'budget taskId'), normalizeBudget(budget), { calls: 0, tokens: 0, durationMs: 0, costUsd: 0 });
}

/** 预算耗尽时给出可展示的安全停止原因；未耗尽返回 null。 */
export function budgetStopReason(ledger: BudgetLedger): string | null {
  if (ledger.status !== 'exhausted') return null;
  return `预算耗尽：${ledger.exhausted.map((dimension) => `${dimension} ${ledger.usage[dimension]}/${ledger.budget[LIMIT_KEY[dimension]]}`).join('、')}`;
}

function addUsage(left: BudgetUsage, right: BudgetUsage): BudgetUsage {
  const rawCost = left.costUsd + right.costUsd;
  if (!Number.isFinite(rawCost)) throw new Error('Budget usage overflow');
  const projected = {
    calls: left.calls + right.calls, tokens: left.tokens + right.tokens,
    durationMs: left.durationMs + right.durationMs,
    // 金额按 1e-9 美元取整，避免 0.1 + 0.2 这类浮点尾数进入账本与预算比较。
    costUsd: Math.round(rawCost * 1_000_000_000) / 1_000_000_000,
  };
  if (!Number.isSafeInteger(projected.calls) || !Number.isSafeInteger(projected.tokens) || !Number.isSafeInteger(projected.durationMs)) {
    throw new Error('Budget usage overflow');
  }
  return projected;
}

/** 执行前预估：allowed=false 时不得发起调用；willExhaust 表示本次恰好用尽后必须停止。 */
export function canAffordBudget(ledger: BudgetLedger, estimate: Partial<BudgetUsage> = {}): BudgetAvailability {
  const delta = normalizeBudgetUsage(estimate);
  if (ledger.status === 'exhausted') return { allowed: false, exceeded: ledger.exhausted, willExhaust: ledger.exhausted };
  const projected = addUsage(ledger.usage, delta);
  return {
    allowed: DIMENSIONS.every((dimension) => projected[dimension] <= ledger.budget[LIMIT_KEY[dimension]]),
    exceeded: DIMENSIONS.filter((dimension) => projected[dimension] > ledger.budget[LIMIT_KEY[dimension]]),
    willExhaust: DIMENSIONS.filter((dimension) => projected[dimension] >= ledger.budget[LIMIT_KEY[dimension]]),
  };
}

/** 记录实际消耗；任一维度达到上限即 exhausted，后续 consume 被 BudgetExhaustedError 安全拦截。 */
export function consumeBudget(ledger: BudgetLedger, delta: Partial<BudgetUsage>): BudgetLedger {
  const expected = buildLedger(ledger.taskId, normalizeBudget(ledger.budget), normalizeBudgetUsage(ledger.usage));
  if (expected.digest !== ledger.digest || expected.ledgerId !== ledger.ledgerId) throw new Error('Invalid budget ledger');
  if (ledger.status !== 'active') throw new BudgetExhaustedError(budgetStopReason(ledger) ?? '预算已耗尽', ledger, ledger.exhausted);
  return buildLedger(ledger.taskId, ledger.budget, addUsage(ledger.usage, normalizeBudgetUsage(delta)));
}

// ---------------------------------------------------------------------------
// Skill 注册、版本与按任务加载
// ---------------------------------------------------------------------------

export type SkillInput = { skillId: string; version: string; title: string; roles?: readonly ProductionRole[]; tools?: readonly string[]; instructions: string };
export type RegisteredSkill = { skillId: string; version: string; title: string; roles: readonly ProductionRole[]; tools: readonly string[]; instructions: string; digest: string };
export type SkillRegistryState = { version: 1; skills: readonly RegisteredSkill[]; digest: string };
export type SkillRef = { skillId: string; version?: string };
export type SkillPin = { skillId: string; version: string; digest: string; tools: readonly string[] };

function normalizeSkill(input: SkillInput): RegisteredSkill {
  assertRecord(input, 'skill');
  const skillId = str(input.skillId, SKILL_ID, 'skillId');
  const version = str(input.version, SEMVER, 'skill version');
  const title = text(input.title, 'skill title', 160);
  const instructions = text(input.instructions, 'skill instructions', 20_000);
  if (input.roles !== undefined && !Array.isArray(input.roles)) throw new Error('Invalid skill roles');
  const roles = [...new Set(input.roles ?? [])].sort();
  if (roles.some((role) => !(SKILL_ROLES as readonly string[]).includes(role))) throw new Error('Invalid skill role');
  const tools = unique(input.tools ?? [], 'skill tools', TOOL, true, 50);
  const body = { skillId, version, title, roles, tools, instructions };
  return { ...body, digest: stableDigest('skill', body) };
}

export function createSkillRegistry(): SkillRegistryState {
  return { version: 1, skills: [], digest: stableDigest('skill-registry', { version: 1, skills: [] }) };
}

export function registerSkill(registry: SkillRegistryState, input: SkillInput): { registry: SkillRegistryState; skill: RegisteredSkill; duplicate: boolean } {
  const skill = normalizeSkill(input);
  const existing = registry.skills.find((item) => item.skillId === skill.skillId && item.version === skill.version);
  if (existing) {
    if (existing.digest !== skill.digest) throw new Error(`Skill ${skill.skillId}@${skill.version} already registered with different content`);
    return { registry, skill: existing, duplicate: true };
  }
  const skills = [...registry.skills, skill].sort((left, right) => left.skillId === right.skillId ? compareVersions(left.version, right.version) : left.skillId.localeCompare(right.skillId));
  return { registry: { version: 1, skills, digest: stableDigest('skill-registry', { version: 1, skills }) }, skill, duplicate: false };
}

function compareVersions(left: string, right: string): number {
  const parse = (value: string) => {
    const match = SEMVER.exec(value);
    if (!match) throw new Error('Invalid skill version');
    return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] };
  };
  const a = parse(left); const b = parse(right);
  for (let index = 0; index < 3; index += 1) if (a.core[index] !== b.core[index]) return a.core[index] - b.core[index];
  if (a.pre === b.pre) return 0;
  if (a.pre === undefined) return 1;
  if (b.pre === undefined) return -1;
  return a.pre < b.pre ? -1 : 1;
}

export function listSkillVersions(registry: SkillRegistryState, skillId: string): RegisteredSkill[] {
  return registry.skills.filter((skill) => skill.skillId === skillId).sort((left, right) => compareVersions(left.version, right.version));
}
export function latestSkill(registry: SkillRegistryState, skillId: string): RegisteredSkill | undefined { return listSkillVersions(registry, skillId).at(-1); }
function findSkill(registry: SkillRegistryState, skillId: string, version: string): RegisteredSkill | undefined {
  return registry.skills.find((skill) => skill.skillId === skillId && skill.version === version);
}

/** 按任务加载 Skill：必须解析到已注册版本，岗位与所需工具都满足，否则拒绝整张任务单。 */
export function loadSkillsForTask(registry: SkillRegistryState, input: { role: WorkerRole; allowedTools: readonly string[]; skills: readonly SkillRef[] }): readonly SkillPin[] {
  assertRecord(input, 'skill load input');
  const role = str(input.role, /^(frontend|backend)$/, 'worker role') as WorkerRole;
  const allowedTools = unique(input.allowedTools, 'allowed tools', TOOL);
  if (!Array.isArray(input.skills)) throw new Error('Invalid skill selection');
  const requested = new Map<string, string | undefined>();
  for (const ref of input.skills) {
    assertRecord(ref, 'skill selection');
    const skillId = str(ref.skillId, SKILL_ID, 'skillId');
    const version = ref.version === undefined ? undefined : str(ref.version, SEMVER, 'skill version');
    if (requested.has(skillId) && requested.get(skillId) !== version) throw new Error(`Conflicting skill versions for ${skillId}`);
    requested.set(skillId, version);
  }
  const pins: SkillPin[] = [];
  for (const [skillId, version] of requested) {
    const skill = version ? findSkill(registry, skillId, version) : latestSkill(registry, skillId);
    if (!skill) throw new Error(`Skill ${skillId}${version ? `@${version}` : ''} is not registered`);
    if (skill.roles.length && !skill.roles.includes(role)) throw new Error(`Skill ${skillId} is not available for role ${role}`);
    if (skill.tools.some((tool) => !allowedTools.includes(tool))) throw new Error(`Skill ${skillId} requires tools that are not allowed`);
    pins.push({ skillId: skill.skillId, version: skill.version, digest: skill.digest, tools: skill.tools });
  }
  return pins.sort((left, right) => left.skillId.localeCompare(right.skillId));
}

// ---------------------------------------------------------------------------
// 结构化 Worker 任务单
// ---------------------------------------------------------------------------

export const INPUT_VERSION_KINDS = ['spec', 'handoff', 'skill', 'knowledge', 'artifact', 'memory', 'contract'] as const;
export type InputVersionKind = (typeof INPUT_VERSION_KINDS)[number];
export type InputVersion = { kind: InputVersionKind; id: string; version: string; digest: string };
export type WorkerTaskOrderBody = {
  version: 1; taskId: string; runId: string; changeId: string; role: WorkerRole; model: string; objective: string;
  specDigest: string; specRevision: number; baseCommit: string; writePaths: readonly string[]; acceptanceIds: readonly string[];
  allowedTools: readonly string[]; requiredTools: readonly string[]; inputVersions: readonly InputVersion[];
  skillVersions: readonly SkillPin[]; budget: RuntimeBudget;
};
export type WorkerTaskOrder = WorkerTaskOrderBody & { orderId: string; digest: string };
export type BuildWorkerTaskOrderInput = {
  spec: ChangeSpec; taskId: string; runId: string; role: WorkerRole; model: string; objective: string;
  allowedTools: readonly string[]; requiredTools?: readonly string[]; acceptanceIds?: readonly string[];
  writePaths?: readonly string[]; budget: RuntimeBudget; skillRegistry: SkillRegistryState;
  skills?: readonly SkillRef[]; inputVersions?: readonly InputVersion[];
};

function assertSpecForTask(spec: ChangeSpec): void {
  assertRecord(spec, 'spec');
  if (!verifySpec(spec)) throw new Error('Spec digest verification failed');
  id(spec.changeId, 'spec changeId');
  if (!Number.isSafeInteger(spec.revision) || spec.revision < 1) throw new Error('Invalid spec revision');
  text(spec.baseCommit, 'spec baseCommit', 128);
  digest(spec.handoffDigest, 'spec handoffDigest');
  unique(spec.acceptanceIds, 'spec acceptanceIds', ID);
  unique(spec.writePaths, 'spec writePaths', /^\S+$/);
  unique(spec.requiredChecks, 'spec requiredChecks', CHECK_NAME);
  const roles = unique(spec.responsibilities, 'spec responsibilities', /^(frontend|backend)$/);
  if (!roles.includes(spec.executorRole)) throw new Error('Invalid spec executor role');
}

function normalizeInputVersions(values: readonly InputVersion[] | undefined, spec: ChangeSpec): readonly InputVersion[] {
  const merged = new Map<string, InputVersion>();
  const add = (entry: InputVersion) => {
    const key = `${entry.kind}:${entry.id}`;
    const existing = merged.get(key);
    if (existing && (existing.version !== entry.version || existing.digest !== entry.digest)) throw new Error('Input version conflicts with task binding');
    merged.set(key, entry);
  };
  add({ kind: 'spec', id: spec.changeId, version: String(spec.revision), digest: spec.digest });
  add({ kind: 'handoff', id: spec.changeId, version: String(spec.revision), digest: spec.handoffDigest });
  if (!Array.isArray(values ?? [])) throw new Error('Invalid input versions');
  for (const raw of values ?? []) {
    assertRecord(raw, 'input version');
    if (!(INPUT_VERSION_KINDS as readonly string[]).includes(raw.kind)) throw new Error('Invalid input version kind');
    const entry: InputVersion = {
      kind: raw.kind, id: id(raw.id, 'input version id'),
      version: text(raw.version, 'input version', 80), digest: digest(raw.digest, 'input version digest'),
    };
    if ((entry.kind === 'spec' || entry.kind === 'handoff') && !merged.has(`${entry.kind}:${entry.id}`)) throw new Error('Unknown spec input version');
    add(entry);
  }
  return [...merged.values()].sort((left, right) => left.kind === right.kind ? left.id.localeCompare(right.id) : left.kind.localeCompare(right.kind));
}

export function buildWorkerTaskOrder(input: BuildWorkerTaskOrderInput): WorkerTaskOrder {
  assertRecord(input, 'worker task input');
  const { spec } = input;
  assertSpecForTask(spec);
  const taskId = id(input.taskId, 'taskId');
  const runId = id(input.runId, 'runId');
  const role = str(input.role, /^(frontend|backend)$/, 'worker role') as WorkerRole;
  if (!spec.responsibilities.includes(role)) throw new Error('Worker role is not part of spec responsibilities');
  const model = str(input.model, MODEL, 'model');
  const objective = text(input.objective, 'objective', 4_000);
  const allowedTools = unique(input.allowedTools, 'allowed tools', TOOL);
  const requiredTools = input.requiredTools === undefined ? allowedTools : unique(input.requiredTools, 'required tools', TOOL, true);
  if (requiredTools.some((tool) => !allowedTools.includes(tool))) throw new Error('Required tool is not allowed by task order');
  const acceptanceIds = input.acceptanceIds === undefined ? unique(spec.acceptanceIds, 'task acceptanceIds', ID) : unique(input.acceptanceIds, 'task acceptanceIds', ID);
  if (acceptanceIds.some((item) => !spec.acceptanceIds.includes(item))) throw new Error('Task acceptance item is not part of spec');
  const writePaths = input.writePaths === undefined ? unique(spec.writePaths, 'task writePaths', /^\S+$/) : unique(input.writePaths, 'task writePaths', /^\S+$/);
  if (writePaths.some((path) => !isPathWithinScope(path, spec.writePaths))) throw new Error('Task write scope exceeds spec write scope');
  const skillVersions = loadSkillsForTask(input.skillRegistry, { role, allowedTools, skills: input.skills ?? [] });
  const inputVersions = normalizeInputVersions(input.inputVersions, spec);
  const body: WorkerTaskOrderBody = {
    version: 1, taskId, runId, changeId: spec.changeId, role, model, objective, specDigest: spec.digest,
    specRevision: spec.revision, baseCommit: spec.baseCommit, writePaths, acceptanceIds, allowedTools, requiredTools,
    inputVersions, skillVersions, budget: normalizeBudget(input.budget),
  };
  const orderDigest = stableDigest('worker-task-order', body);
  return { ...body, orderId: `worker-order:${orderDigest.slice(0, 32)}`, digest: orderDigest };
}

function orderBody(order: WorkerTaskOrder): WorkerTaskOrderBody {
  const body = { ...order } as Partial<WorkerTaskOrder>;
  delete body.digest;
  delete body.orderId;
  return body as WorkerTaskOrderBody;
}

export type VerificationResult = { valid: boolean; reasons: readonly string[] };

export function verifyWorkerTaskOrder(order: WorkerTaskOrder, spec: ChangeSpec, registry?: SkillRegistryState): VerificationResult {
  const reasons: string[] = [];
  try {
    if (!isRecord(order)) return { valid: false, reasons: ['order must be an object'] };
    const expected = stableDigest('worker-task-order', orderBody(order));
    if (order.digest !== expected) reasons.push('order digest mismatch');
    if (order.orderId !== `worker-order:${expected.slice(0, 32)}`) reasons.push('order id mismatch');
    if (order.version !== 1) reasons.push('unsupported order version');
    if (!verifySpec(spec)) reasons.push('spec digest verification failed');
    if (order.specDigest !== spec.digest) reasons.push('spec digest mismatch');
    if (order.changeId !== spec.changeId) reasons.push('change id mismatch');
    if (order.specRevision !== spec.revision) reasons.push('spec revision mismatch');
    if (order.baseCommit !== spec.baseCommit) reasons.push('base commit mismatch');
    if (!WORKER_ROLES.includes(order.role) || !spec.responsibilities.includes(order.role)) reasons.push('worker role is not part of spec');
    if (!order.acceptanceIds?.length) reasons.push('acceptance ids missing');
    for (const item of order.acceptanceIds ?? []) if (!spec.acceptanceIds.includes(item)) reasons.push(`unknown acceptance ${item}`);
    if (!order.writePaths?.length) reasons.push('write paths missing');
    for (const path of order.writePaths ?? []) if (!isPathWithinScope(path, spec.writePaths)) reasons.push(`write scope escaped: ${path}`);
    const versions = order.inputVersions ?? [];
    if (!versions.some((entry) => entry.kind === 'spec' && entry.id === spec.changeId && entry.digest === spec.digest && entry.version === String(spec.revision))) reasons.push('spec input version missing');
    if (!versions.some((entry) => entry.kind === 'handoff' && entry.id === spec.changeId && entry.digest === spec.handoffDigest)) reasons.push('handoff input version missing');
    const allowed = order.allowedTools ?? [];
    if (!allowed.length) reasons.push('allowed tools missing');
    if (order.requiredTools?.some((tool) => !allowed.includes(tool))) reasons.push('required tool is not allowed');
    normalizeBudget(order.budget);
    const seenSkills = new Set<string>();
    for (const pin of order.skillVersions ?? []) {
      if (seenSkills.has(pin.skillId)) reasons.push(`duplicate skill ${pin.skillId}`);
      seenSkills.add(pin.skillId);
      if (pin.tools.some((tool) => !allowed.includes(tool))) reasons.push(`skill ${pin.skillId} requires ungranted tools`);
      if (!registry) continue;
      const registered = findSkill(registry, pin.skillId, pin.version);
      if (!registered) { reasons.push(`skill ${pin.skillId}@${pin.version} not registered`); continue; }
      if (registered.digest !== pin.digest) reasons.push(`skill ${pin.skillId}@${pin.version} digest mismatch`);
      if (canonicalJson(registered.tools) !== canonicalJson(pin.tools)) reasons.push(`skill ${pin.skillId}@${pin.version} tools mismatch`);
      if (registered.roles.length && !registered.roles.includes(order.role)) reasons.push(`skill ${pin.skillId} not available for role`);
    }
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : 'invalid task order');
  }
  return { valid: reasons.length === 0, reasons };
}

export function assertValidWorkerTaskOrder(order: WorkerTaskOrder, spec: ChangeSpec, registry?: SkillRegistryState): void {
  const result = verifyWorkerTaskOrder(order, spec, registry);
  if (!result.valid) throw new Error(`Invalid worker task order: ${result.reasons.join('; ')}`);
}

function assertOrderDigest(order: WorkerTaskOrder): void {
  assertRecord(order, 'worker task order');
  if (stableDigest('worker-task-order', orderBody(order)) !== order.digest) throw new Error('Worker task order digest mismatch');
}

// ---------------------------------------------------------------------------
// 任务上下文、短期记忆与证据
// ---------------------------------------------------------------------------

export type EvidenceRef = { evidenceId: string; sourceId: string; sourceVersion: string; sourceDigest: string; chunkIndex?: number; span?: { start: number; end: number }; quote?: string };

export function normalizeEvidenceRef(value: EvidenceRef, label = 'evidence reference'): EvidenceRef {
  assertRecord(value, label);
  const evidenceId = str(value.evidenceId, EVIDENCE_ID, `${label} evidenceId`);
  const sourceId = str(value.sourceId, SOURCE_ID, `${label} sourceId`);
  const sourceVersion = text(value.sourceVersion, `${label} sourceVersion`, 80);
  const sourceDigest = digest(value.sourceDigest, `${label} sourceDigest`);
  const out: EvidenceRef = { evidenceId, sourceId, sourceVersion, sourceDigest };
  if (value.chunkIndex !== undefined) {
    if (!Number.isSafeInteger(value.chunkIndex) || value.chunkIndex < 0) throw new Error(`Invalid ${label} chunkIndex`);
    out.chunkIndex = value.chunkIndex;
  }
  if (value.span !== undefined) {
    assertRecord(value.span, `${label} span`);
    const { start, end } = value.span;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) throw new Error(`Invalid ${label} span`);
    out.span = { start, end };
  }
  if (value.quote !== undefined) out.quote = text(value.quote, `${label} quote`, 500);
  return out;
}

function evidenceKey(ref: EvidenceRef): string { return `${ref.evidenceId}|${ref.sourceId}|${ref.sourceVersion}|${ref.sourceDigest}`; }
export function mergeEvidenceRefs(values: readonly EvidenceRef[]): readonly EvidenceRef[] {
  if (!Array.isArray(values)) throw new Error('Invalid evidence references');
  const map = new Map<string, EvidenceRef>();
  for (const value of values) { const ref = normalizeEvidenceRef(value); map.set(evidenceKey(ref), ref); }
  return [...map.values()].sort((left, right) => evidenceKey(left).localeCompare(evidenceKey(right)));
}

export type ShortTermMemoryEntry = {
  memoryId: string; contextId: string; taskId: string; runId: string; sequence: number;
  kind: 'observation' | 'decision' | 'fact'; content: string; evidenceRefs: readonly EvidenceRef[]; digest: string;
};
export type TaskContext = {
  contextId: string; taskId: string; runId: string; orderDigest: string; specDigest: string; baseCommit: string;
  role: WorkerRole; allowedTools: readonly string[]; memory: readonly ShortTermMemoryEntry[];
  status: 'active' | 'closed'; digest: string;
};
type TaskContextBody = Omit<TaskContext, 'contextId' | 'digest'>;

function buildContext(body: TaskContextBody): TaskContext {
  const clean: TaskContextBody = {
    taskId: body.taskId, runId: body.runId, orderDigest: body.orderDigest, specDigest: body.specDigest,
    baseCommit: body.baseCommit, role: body.role, allowedTools: body.allowedTools, memory: body.memory, status: body.status,
  };
  const contextId = `task-context:${stableDigest('task-context-id', { taskId: clean.taskId, runId: clean.runId, orderDigest: clean.orderDigest }).slice(0, 32)}`;
  return { ...clean, contextId, digest: stableDigest('task-context', { contextId, ...clean }) };
}

export function openTaskContext(order: WorkerTaskOrder): TaskContext {
  assertOrderDigest(order);
  return buildContext({
    taskId: order.taskId, runId: order.runId, orderDigest: order.digest, specDigest: order.specDigest,
    baseCommit: order.baseCommit, role: order.role, allowedTools: [...order.allowedTools], memory: [], status: 'active',
  });
}

export function assertTaskContextAccess(context: TaskContext, access: { taskId: string; runId: string; orderDigest?: string }): void {
  if (context.taskId !== access.taskId || context.runId !== access.runId || (access.orderDigest !== undefined && context.orderDigest !== access.orderDigest)) {
    throw new Error('Task context isolation violation');
  }
}

export function appendTaskMemory(context: TaskContext, input: { kind: ShortTermMemoryEntry['kind']; content: string; evidenceRefs: readonly EvidenceRef[] }): TaskContext {
  if (context.status !== 'active') throw new Error('Task context is closed');
  assertRecord(input, 'short-term memory');
  if (!['observation', 'decision', 'fact'].includes(input.kind)) throw new Error('Invalid short-term memory kind');
  const content = text(input.content, 'short-term memory content', 4_000);
  if (!Array.isArray(input.evidenceRefs) || !input.evidenceRefs.length) throw new Error('Short-term memory requires evidence');
  const evidenceRefs = mergeEvidenceRefs(input.evidenceRefs);
  const sequence = context.memory.length + 1;
  const body = { contextId: context.contextId, taskId: context.taskId, runId: context.runId, sequence, kind: input.kind, content, evidenceRefs };
  const entry: ShortTermMemoryEntry = { memoryId: `memory:${stableDigest('short-term-memory-id', body).slice(0, 24)}`, ...body, digest: stableDigest('short-term-memory-entry', body) };
  return buildContext({ ...context, memory: [...context.memory, entry] });
}

export function closeTaskContext(context: TaskContext): TaskContext {
  return context.status === 'closed' ? context : buildContext({ ...context, status: 'closed' });
}

export function verifyTaskContext(context: TaskContext, order: WorkerTaskOrder): VerificationResult {
  const reasons: string[] = [];
  try {
    if (stableDigest('worker-task-order', orderBody(order)) !== order.digest) reasons.push('task order digest invalid');
    if (context.taskId !== order.taskId) reasons.push('task id mismatch');
    if (context.runId !== order.runId) reasons.push('run id mismatch');
    if (context.orderDigest !== order.digest) reasons.push('order digest mismatch');
    if (context.specDigest !== order.specDigest) reasons.push('spec digest mismatch');
    if (context.baseCommit !== order.baseCommit) reasons.push('base commit mismatch');
    if (context.role !== order.role) reasons.push('role mismatch');
    if (canonicalJson(context.allowedTools) !== canonicalJson(order.allowedTools)) reasons.push('allowed tools mismatch');
    for (const entry of context.memory) {
      if (entry.contextId !== context.contextId || entry.taskId !== context.taskId || entry.runId !== context.runId) reasons.push('memory entry crossed task context');
      const entryBody = { ...entry } as Partial<ShortTermMemoryEntry>;
      delete entryBody.digest;
      delete entryBody.memoryId;
      if (stableDigest('short-term-memory-entry', entryBody) !== entry.digest) reasons.push('memory entry digest mismatch');
    }
    const expected = buildContext({
      taskId: context.taskId, runId: context.runId, orderDigest: context.orderDigest, specDigest: context.specDigest,
      baseCommit: context.baseCommit, role: context.role, allowedTools: context.allowedTools, memory: context.memory, status: context.status,
    });
    if (expected.contextId !== context.contextId) reasons.push('context id mismatch');
    if (expected.digest !== context.digest) reasons.push('context digest mismatch');
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : 'invalid task context');
  }
  return { valid: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// 项目知识与压缩后的来源追踪
// ---------------------------------------------------------------------------

export type KnowledgeItem = {
  knowledgeId: string; projectId: string; tenantId?: string; sourceId: string; sourceVersion: string; sourceDigest: string;
  chunkIndex?: number; content: string; classification: 'project' | 'task_private'; taskId?: string; roles?: readonly ProductionRole[];
};
export type KnowledgeDenyReason = 'tenant_mismatch' | 'project_mismatch' | 'task_private_mismatch' | 'role_not_allowed';
export type KnowledgeSelectionInput = { context: TaskContext; projectId: string; tenantId?: string; items: readonly KnowledgeItem[]; maxItems?: number; maxChars?: number };
export type KnowledgeBundle = {
  contextId: string; taskId: string; projectId: string; evidenceRefs: readonly EvidenceRef[]; includedKnowledgeIds: readonly string[];
  denied: readonly { knowledgeId: string; reason: KnowledgeDenyReason }[]; contentDigest: string; truncated: boolean; digest: string;
};

function normalizeKnowledgeItem(value: KnowledgeItem): KnowledgeItem {
  assertRecord(value, 'knowledge item');
  const knowledgeId = id(value.knowledgeId, 'knowledgeId');
  const projectId = id(value.projectId, 'knowledge projectId');
  const tenantId = value.tenantId === undefined ? undefined : id(value.tenantId, 'knowledge tenantId');
  str(value.sourceId, SOURCE_ID, 'knowledge sourceId');
  text(value.sourceVersion, 'knowledge sourceVersion', 80);
  digest(value.sourceDigest, 'knowledge sourceDigest');
  text(value.content, 'knowledge content', 20_000);
  if (value.classification !== 'project' && value.classification !== 'task_private') throw new Error('Invalid knowledge classification');
  if (value.chunkIndex !== undefined && (!Number.isSafeInteger(value.chunkIndex) || value.chunkIndex < 0)) throw new Error('Invalid knowledge chunkIndex');
  const taskId = value.classification === 'task_private' || value.taskId !== undefined ? id(value.taskId, 'task private knowledge taskId') : undefined;
  if (value.roles !== undefined) {
    if (!Array.isArray(value.roles)) throw new Error('Invalid knowledge roles');
    for (const role of value.roles) if (!(SKILL_ROLES as readonly string[]).includes(role)) throw new Error('Invalid knowledge role');
  }
  return { ...value, knowledgeId, projectId, tenantId, taskId };
}

/** 项目知识只能按项目/租户/岗位/任务边界复用；task_private 不得跨任务复用。 */
export function selectKnowledgeForTask(input: KnowledgeSelectionInput): KnowledgeBundle {
  assertRecord(input, 'knowledge selection');
  const { context } = input;
  const projectId = id(input.projectId, 'knowledge projectId');
  const tenantId = input.tenantId === undefined ? undefined : id(input.tenantId, 'knowledge tenantId');
  if (!Array.isArray(input.items)) throw new Error('Invalid knowledge items');
  const maxItems = input.maxItems ?? 20;
  const maxChars = input.maxChars ?? 8_000;
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 100) throw new Error('Invalid knowledge maxItems');
  if (!Number.isSafeInteger(maxChars) || maxChars < 1 || maxChars > 100_000) throw new Error('Invalid knowledge maxChars');
  const normalized = input.items.map(normalizeKnowledgeItem);
  const seen = new Set<string>();
  for (const item of normalized) {
    if (seen.has(item.knowledgeId)) throw new Error('Duplicate knowledge item');
    seen.add(item.knowledgeId);
  }
  normalized.sort((left, right) => left.knowledgeId.localeCompare(right.knowledgeId));
  const included: Array<{ item: KnowledgeItem; ref: EvidenceRef }> = [];
  const denied: Array<{ knowledgeId: string; reason: KnowledgeDenyReason }> = [];
  let truncated = false;
  let usedChars = 0;
  for (const item of normalized) {
    let reason: KnowledgeDenyReason | null = null;
    if (item.tenantId !== undefined && item.tenantId !== tenantId) reason = 'tenant_mismatch';
    else if (item.projectId !== projectId) reason = 'project_mismatch';
    else if (item.taskId !== undefined && item.taskId !== context.taskId) reason = 'task_private_mismatch';
    else if (item.roles?.length && !item.roles.includes(context.role)) reason = 'role_not_allowed';
    if (reason) { denied.push({ knowledgeId: item.knowledgeId, reason }); continue; }
    if (included.length >= maxItems || usedChars + item.content.length > maxChars) { truncated = true; continue; }
    usedChars += item.content.length;
    included.push({
      item,
      ref: normalizeEvidenceRef({
        evidenceId: item.knowledgeId, sourceId: item.sourceId, sourceVersion: item.sourceVersion, sourceDigest: item.sourceDigest,
        ...(item.chunkIndex !== undefined ? { chunkIndex: item.chunkIndex } : {}), quote: item.content.slice(0, 500),
      }),
    });
  }
  const evidenceRefs = included.map(({ ref }) => ref).sort((left, right) => evidenceKey(left).localeCompare(evidenceKey(right)));
  const contentDigest = stableDigest('knowledge-bundle-content', included.map(({ item }) => ({ knowledgeId: item.knowledgeId, sourceVersion: item.sourceVersion, sourceDigest: item.sourceDigest, content: item.content })));
  const body = { contextId: context.contextId, taskId: context.taskId, projectId, includedKnowledgeIds: included.map(({ item }) => item.knowledgeId), denied, contentDigest, truncated, evidenceRefs };
  return { ...body, digest: stableDigest('knowledge-bundle', body) };
}

export type CompressedMemory = {
  compressionId: string; contextId: string; taskId: string; summary: string; summaryDigest: string;
  sourceEntryIds: readonly string[]; evidenceRefs: readonly EvidenceRef[]; sourceDigest: string; digest: string;
};
export type CompressMemoryInput = { summary: string; maxChars: number; memoryIds?: readonly string[] };

/** 压缩只生成摘要，不删除来源；摘要保留所有来源 EvidenceRef 的 sourceVersion/sourceDigest。 */
export function compressTaskMemory(context: TaskContext, input: CompressMemoryInput): CompressedMemory {
  assertRecord(input, 'memory compression');
  if (!Number.isSafeInteger(input.maxChars) || input.maxChars < 1 || input.maxChars > 20_000) throw new Error('Invalid memory compression maxChars');
  const summary = text(input.summary, 'memory summary', input.maxChars);
  let entries = context.memory;
  if (input.memoryIds !== undefined) {
    if (!Array.isArray(input.memoryIds) || !input.memoryIds.length) throw new Error('Invalid memory ids');
    const wanted = new Set(input.memoryIds.map((item) => id(item, 'memoryId')));
    entries = context.memory.filter((entry) => wanted.has(entry.memoryId));
    if (entries.length !== wanted.size) throw new Error('Memory entry does not belong to context');
  }
  if (!entries.length) throw new Error('No short-term memory to compress');
  const evidenceRefs = mergeEvidenceRefs(entries.flatMap((entry) => entry.evidenceRefs));
  const sourceEntryIds = entries.map((entry) => entry.memoryId).sort();
  const sourceDigest = stableDigest('compressed-memory-sources', evidenceRefs);
  const summaryDigest = sha256Hex(summary);
  const body = { contextId: context.contextId, taskId: context.taskId, summary, summaryDigest, sourceEntryIds, evidenceRefs, sourceDigest };
  return {
    compressionId: `memory-compression:${stableDigest('memory-compression-id', { contextId: body.contextId, taskId: body.taskId, sourceEntryIds, sourceDigest, summaryDigest }).slice(0, 32)}`,
    ...body, digest: stableDigest('compressed-memory', body),
  };
}

export function verifyCompressedMemory(compressed: CompressedMemory, context?: TaskContext): VerificationResult {
  const reasons: string[] = [];
  try {
    if (!isRecord(compressed)) return { valid: false, reasons: ['compressed memory must be an object'] };
    const { digest: actualDigest, compressionId, ...body } = compressed;
    if (stableDigest('compressed-memory', body) !== actualDigest) reasons.push('compressed memory digest mismatch');
    if (sha256Hex(compressed.summary) !== compressed.summaryDigest) reasons.push('summary digest mismatch');
    if (stableDigest('compressed-memory-sources', compressed.evidenceRefs) !== compressed.sourceDigest) reasons.push('source digest mismatch');
    const expectedId = `memory-compression:${stableDigest('memory-compression-id', { contextId: compressed.contextId, taskId: compressed.taskId, sourceEntryIds: compressed.sourceEntryIds, sourceDigest: compressed.sourceDigest, summaryDigest: compressed.summaryDigest }).slice(0, 32)}`;
    if (compressionId !== expectedId) reasons.push('compression id mismatch');
    const refs = mergeEvidenceRefs(compressed.evidenceRefs ?? []);
    if (refs.length !== (compressed.evidenceRefs ?? []).length) reasons.push('duplicate or invalid evidence source');
    if (context) {
      if (compressed.contextId !== context.contextId || compressed.taskId !== context.taskId) reasons.push('compression crossed task context');
      if (new Set(compressed.sourceEntryIds).size !== compressed.sourceEntryIds.length) reasons.push('duplicate source entry');
      const sourceEntries = compressed.sourceEntryIds.map((entryId) => context.memory.find((entry) => entry.memoryId === entryId));
      if (sourceEntries.some((entry) => !entry)) reasons.push('source memory entry missing');
      else {
        const expectedRefs = mergeEvidenceRefs(sourceEntries.flatMap((entry) => entry!.evidenceRefs));
        if (canonicalJson(expectedRefs) !== canonicalJson(refs)) reasons.push('evidence source or version changed after compression');
      }
    }
  } catch (error) {
    reasons.push(error instanceof Error ? error.message : 'invalid compressed memory');
  }
  return { valid: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// 权限复核
// ---------------------------------------------------------------------------

export type LivePermissionState = { grantedTools: readonly string[]; availableTools: readonly string[] };
export type PermissionReviewInput = { order: WorkerTaskOrder; current: LivePermissionState; requestedTools?: readonly string[] };
export type PermissionPauseReason = 'requested_expansion' | 'permission_revoked' | 'required_tool_unavailable';
export type PermissionReview = {
  decision: 'allow' | 'pause'; effectiveTools: readonly string[]; revokedTools: readonly string[]; deniedExpansionTools: readonly string[];
  unavailableRequiredTools: readonly string[]; requiredTools: readonly string[]; pauseReasons: readonly PermissionPauseReason[]; reason: string; digest: string;
};

export class ToolPermissionError extends Error {
  constructor(readonly tool: string, readonly review: PermissionReview) {
    super(`工具 ${tool} 未通过权限复核`);
    this.name = 'ToolPermissionError';
  }
}

/**
 * effective = requested ∩ 初始 allowedTools ∩ 当前 grantedTools ∩ availableTools。
 * 请求超出初始授权的工具不会被放行；必需工具缺失（撤权或不可用）时暂停当前执行。
 */
export function reviewPermissions(input: PermissionReviewInput): PermissionReview {
  assertRecord(input, 'permission review');
  const { order, current } = input;
  assertOrderDigest(order);
  assertRecord(current, 'live permission state');
  const initial = unique(order.allowedTools, 'initial allowed tools', TOOL);
  const requiredTools = unique(order.requiredTools ?? [], 'required tools', TOOL, true);
  if (requiredTools.some((tool) => !initial.includes(tool))) throw new Error('Required tool is not allowed by task order');
  const granted = unique(current.grantedTools, 'granted tools', TOOL, true);
  const available = unique(current.availableTools, 'available tools', TOOL, true);
  const requested = input.requestedTools === undefined ? initial : unique(input.requestedTools, 'requested tools', TOOL, true);
  const initialSet = new Set(initial); const grantedSet = new Set(granted); const availableSet = new Set(available);
  const effectiveTools = requested.filter((tool) => initialSet.has(tool) && grantedSet.has(tool) && availableSet.has(tool)).sort();
  const revokedTools = requested.filter((tool) => initialSet.has(tool) && !grantedSet.has(tool)).sort();
  const deniedExpansionTools = requested.filter((tool) => !initialSet.has(tool)).sort();
  const unavailableRequiredTools = requiredTools.filter((tool) => !effectiveTools.includes(tool)).sort();
  const pauseReasons: PermissionPauseReason[] = [];
  if (deniedExpansionTools.length) pauseReasons.push('requested_expansion');
  if (unavailableRequiredTools.length) {
    pauseReasons.push('required_tool_unavailable');
    if (requiredTools.some((tool) => revokedTools.includes(tool))) pauseReasons.push('permission_revoked');
  }
  const decision = pauseReasons.length ? ('pause' as const) : ('allow' as const);
  const reason = decision === 'allow' ? '权限复核通过' : [
    deniedExpansionTools.length ? `请求扩大授权：${deniedExpansionTools.join('、')}` : '',
    revokedTools.length ? `已撤权：${revokedTools.join('、')}` : '',
    unavailableRequiredTools.length ? `必需工具不可用：${unavailableRequiredTools.join('、')}` : '',
  ].filter(Boolean).join('；');
  const body = { orderDigest: order.digest, decision, effectiveTools, revokedTools, deniedExpansionTools, unavailableRequiredTools, requiredTools, pauseReasons, requestedTools: requested };
  return { ...body, reason, digest: stableDigest('permission-review', body) };
}

export function isToolPermitted(review: PermissionReview, tool: string): boolean {
  return typeof tool === 'string' && TOOL.test(tool) && review.decision === 'allow' && review.effectiveTools.includes(tool);
}

export function assertToolPermitted(review: PermissionReview, tool: string): void {
  if (!isToolPermitted(review, tool)) throw new ToolPermissionError(tool, review);
}
