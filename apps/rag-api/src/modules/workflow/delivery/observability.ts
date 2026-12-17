/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unused-vars, no-control-regex */
/**
 * P2.12 监控与执行回放（独立纯模块）。
 *
 * - run/task/candidate/batch/event ID 串联；规划选择、拆分依据、依赖与状态变化均落事件。
 * - Agent/Skill/Tool/模型/用量/费用/耗时/失败分类；Diff/CI/部署/审批/验收 evidence 关联。
 * - eventId 由规范化内容派生（稳定、幂等）；digest 串 prevDigest 形成哈希链（篡改可检测）。
 * - 脱敏在入账前完成：敏感键整值替换，字符串内 Bearer/JWT/常见 key/URL 凭据也替换。
 * - 回放只接收已记录快照做纯投影：不接收执行器、不读当前时钟、不调用任何写接口。
 * - 统计与告警阈值是纯函数；金额按微美元整数累加，避免浮点求和漂移。
 *
 * 边界：不持久化、不通知、不调用模型/Git/CI/部署接口；哈希链可检测篡改但不是带密钥签名；
 * 鉴权依赖调用方传入可信 access（tenantId + permissions）。
 */
import { createHash } from 'node:crypto';

export const OBSERVATION_KINDS = ['run.started', 'plan.decided', 'task.created', 'status.changed', 'invocation.completed',
  'retry.scheduled', 'evidence.linked', 'conflict.detected', 'run.completed', 'run.failed', 'run.cancelled'] as const;
export type ObservationKind = (typeof OBSERVATION_KINDS)[number];

export const FAILURE_KINDS = ['none', 'code', 'test', 'contract', 'environment', 'permission', 'budget', 'timeout',
  'cancelled', 'conflict', 'unknown'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];
export const EVIDENCE_KINDS = ['diff', 'ci', 'deployment', 'approval', 'acceptance'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const STATUS_RESOURCES = ['run', 'task', 'candidate', 'batch'] as const;
export type StatusResource = (typeof STATUS_RESOURCES)[number];
export const PLANNING_STRATEGIES = ['single_worker', 'multi_worker', 'read_only', 'degraded_single'] as const;
export type PlanningStrategy = (typeof PLANNING_STRATEGIES)[number];
export const OBSERVABILITY_PERMISSIONS = ['observability:read', 'observability:replay'] as const;
export type ObservabilityPermission = (typeof OBSERVABILITY_PERMISSIONS)[number];
export const OBSERVABILITY_ALERT_CODES = ['cost_exceeded', 'retry_limit_exceeded', 'stalled', 'failure_rate_exceeded',
  'conflicts_detected'] as const;
export type ObservabilityAlertCode = (typeof OBSERVABILITY_ALERT_CODES)[number];
export type ObservabilityErrorCode =
  | 'INVALID_RUN' | 'INVALID_EVENT' | 'INVALID_OPTIONS' | 'INVALID_THRESHOLDS'
  | 'INVALID_ACCESS' | 'ACCESS_DENIED' | 'DUPLICATE_CONFLICT' | 'TRACE_INTEGRITY';
export class ObservabilityError extends Error {
  constructor(readonly code: ObservabilityErrorCode, message: string) {
    super(message);
    this.name = 'ObservabilityError';
  }
}
function invalid(code: ObservabilityErrorCode, message: string): never {
  throw new ObservabilityError(code, message);
}

// --- 规范化、哈希与脱敏 ------------------------------------------------------

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

/** 稳定 key 排序；对象里的 undefined 丢弃（与 JSON 一致）。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? 'null';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._:/@?&=#%+,-]{0,511}$/;
const SAFE_HEX64 = /^[0-9a-f]{64}$/;
const SAFE_TOKEN = /^[a-z][a-z0-9_-]{0,47}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const CANONICAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function text(value: unknown, field: string, max = 1000, code: ObservabilityErrorCode = 'INVALID_EVENT'): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || CONTROL.test(value)) invalid(code, `${field} must be a non-empty string up to ${max} chars`);
  return value;
}

function id(value: unknown, field: string, code: ObservabilityErrorCode = 'INVALID_EVENT'): string {
  if (typeof value !== 'string' || !SAFE_ID.test(value)) invalid(code, `${field} is not a valid identifier`);
  return value;
}

function timestamp(value: unknown, field: string, code: ObservabilityErrorCode = 'INVALID_EVENT'): string {
  if (typeof value !== 'string' || value.length !== 24 || !CANONICAL_TIMESTAMP.test(value)) invalid(code, `${field} must be a canonical UTC ISO-8601 timestamp`);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) invalid(code, `${field} is not a valid timestamp`);
  return value;
}

function num(value: unknown, field: string, min: number, max: number, integer: boolean, code: ObservabilityErrorCode = 'INVALID_EVENT'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) invalid(code, `${field} must be a ${integer ? 'safe integer' : 'finite number'} in [${min}, ${max}]`);
  return value;
}

function hex64(value: unknown, field: string, code: ObservabilityErrorCode = 'INVALID_EVENT'): string {
  if (typeof value !== 'string' || !SAFE_HEX64.test(value)) invalid(code, `${field} must be a lowercase sha256 hex digest`);
  return value;
}

function token(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_TOKEN.test(value)) invalid('INVALID_EVENT', `${field} is not a valid token`);
  return value;
}

// --- 脱敏 --------------------------------------------------------------------

const REDACTED = '[REDACTED]';
const SENSITIVE_SUFFIXES = ['password', 'passwd', 'secret', 'token', 'apikey', 'accesskey', 'privatekey',
  'authorization', 'cookie', 'credential', 'credentials', 'sessionid', 'jwt'];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return !!normalized && !normalized.endsWith('tokens') && SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function redactString(value: string): string {
  return value
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED_JWT]')
    .replace(/\b(?:sk|pk|rk)-(?:live-|test-)?[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_KEY]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_KEY]')
    .replace(/([?&](?:access_token|refresh_token|id_token|token|api_key|apikey|secret|password|signature|sig|key)=)[^&#\s]*/gi, '$1[REDACTED]')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/\b(authorization|proxy-authorization|x-api-key)\s*[:=]\s*(?!Bearer|Basic)[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;&]+)/gi, (_m: string, key: string) => `${key}=[REDACTED]`);
}

/** 递归脱敏并复制出可安全写入审计日志的普通 JSON 值（不修改入参）。 */
export function redactAuditValue<T>(value: T): T {
  return redactValue(value, undefined, new WeakSet<object>()) as T;
}

function redactValue(value: unknown, key: string | undefined, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return key && isSensitiveKey(key) ? REDACTED : redactString(value);
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (key && isSensitiveKey(key)) return REDACTED;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, undefined, seen));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v, k, seen)]));
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) if (item !== undefined) output[key] = stripUndefined(item);
  return output;
}

function assertJsonSafe(value: unknown, label: string, depth = 0, seen: WeakSet<object> = new WeakSet()): void {
  if (depth > 12) invalid('INVALID_EVENT', `${label} is nested too deeply`);
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') { if (value.length > 16_384) invalid('INVALID_EVENT', `${label} string longer than 16384 chars`); return; }
  if (typeof value === 'number') { if (!Number.isFinite(value)) invalid('INVALID_EVENT', `${label} contains a non-finite number`); return; }
  if (typeof value !== 'object') invalid('INVALID_EVENT', `${label} contains a non-JSON value`);
  if (seen.has(value)) invalid('INVALID_EVENT', `${label} contains a cycle`);
  seen.add(value);
  if (Array.isArray(value)) {
    if (value.length > 256) invalid('INVALID_EVENT', `${label} array longer than 256`);
    value.forEach((item, index) => assertJsonSafe(item, `${label}[${index}]`, depth + 1, seen));
    return;
  }
  if (!isRecord(value)) invalid('INVALID_EVENT', `${label} must contain only plain JSON objects`);
  const entries = Object.entries(value);
  if (entries.length > 128) invalid('INVALID_EVENT', `${label} contains an object with too many keys`);
  for (const [key, item] of entries) {
    if (!key || key.length > 128 || CONTROL.test(key)) invalid('INVALID_EVENT', `${label} contains an invalid key`);
    assertJsonSafe(item, `${label}.${key}`, depth + 1, seen);
  }
}

// --- 领域类型 ------------------------------------------------------------------

export interface PlannedTaskTrace { taskId: string; role: string; dependsOn: readonly string[]; readOnly?: boolean }
export interface PlanningRecord {
  strategy: PlanningStrategy; selectedCapabilities: readonly string[]; splitRationale: string;
  workerCount: number; tasks: readonly PlannedTaskTrace[]; plannerVersion?: string; revision?: number;
}
export interface StatusChangeRecord { resource: StatusResource; from: string | null; to: string; reason?: string }
export interface InvocationRecord {
  invocationId: string; agent: { id: string; role?: string }; skill?: { name: string; version: string };
  tool?: { name: string; callId?: string }; model?: { provider: string; name: string; version?: string };
  usage: { inputTokens: number; outputTokens: number; calls?: number };
  costUsd: number; durationMs: number; failureKind: FailureKind;
  status: 'completed' | 'failed' | 'cancelled' | 'blocked'; attempt?: number; error?: string;
}
export interface RetryRecord { attempt: number; reason: string; maxAttempts?: number }
export interface ConflictRecord {
  resource: 'run' | 'task' | 'candidate' | 'batch' | 'evidence' | 'plan'; key: string;
  values: readonly string[]; resolution?: string;
}
export interface EvidenceRef {
  kind: EvidenceKind; evidenceId: string; digest: string; candidateDigest?: string; batchId?: string;
  taskId?: string; status?: string; url?: string; summary?: string; recordedAt?: string;
}
export interface ObservationDraft {
  kind: ObservationKind; occurredAt: string; sourceEventId?: string; taskId?: string; candidateId?: string;
  candidateDigest?: string; batchId?: string; planning?: PlanningRecord; statusChange?: StatusChangeRecord;
  invocation?: InvocationRecord; retry?: RetryRecord; conflict?: ConflictRecord; evidence?: readonly EvidenceRef[];
  failureKind?: FailureKind; error?: string; payload?: Record<string, unknown>;
}
export interface ObservationInput extends ObservationDraft { runId: string }
export interface ObservationBody extends Omit<ObservationDraft, 'evidence'> { runId: string; evidence?: readonly EvidenceRef[] }
export interface ObservabilityEvent extends ObservationBody { eventId: string; sequence: number; prevDigest: string | null; digest: string }
export interface CreateObservedRunInput {
  runId: string; tenantId: string; ownerUserId: string; threadId: string;
  revisionNumber: number; baseCommit: string; specDigest: string; createdAt: string;
}
export interface ObservedRun extends CreateObservedRunInput { version: 1; digest: string }
export interface ObservabilityTraceSnapshot { version: 1; run: ObservedRun; events: readonly ObservabilityEvent[]; digest: string }
export interface ObservabilityAccess { actorUserId: string; tenantId: string; permissions: readonly ObservabilityPermission[] }
export interface ObservabilityThresholds { maxCostUsd: number; maxRetries: number; maxStalledMs: number; maxFailureRate: number; maxConflicts: number }
export const DEFAULT_OBSERVABILITY_THRESHOLDS: ObservabilityThresholds = Object.freeze({
  maxCostUsd: 5, maxRetries: 3, maxStalledMs: 15 * 60 * 1000, maxFailureRate: 0.5, maxConflicts: 0,
});
export interface ObservabilityAlert { code: ObservabilityAlertCode; severity: 'warning' | 'critical'; value: number; threshold: number; message: string }
export interface RunStats {
  runId: string; eventCount: number; firstEventAt: string | null; lastEventAt: string | null; spanMs: number;
  terminal: 'completed' | 'failed' | 'cancelled' | null; invocationCount: number;
  inputTokens: number; outputTokens: number; totalTokens: number; costUsd: number; invocationDurationMs: number;
  retryCount: number; failureCount: number; failureRate: number; failureKinds: Readonly<Record<string, number>>;
  stalledMs: number; stalledAt: string | null; conflicts: number; evidenceCount: number;
  evidenceByKind: Readonly<Record<EvidenceKind, number>>; taskCount: number; candidateCount: number; batchCount: number;
}

// --- 字段校验 ------------------------------------------------------------------

const OBSERVATION_KEYS = new Set([
  'runId', 'kind', 'occurredAt', 'sourceEventId', 'taskId', 'candidateId', 'candidateDigest', 'batchId',
  'planning', 'statusChange', 'invocation', 'retry', 'conflict', 'evidence', 'failureKind', 'error', 'payload',
]);

function failureKindOf(value: unknown, field: string): FailureKind {
  if (typeof value !== 'string' || !(FAILURE_KINDS as readonly string[]).includes(value)) invalid('INVALID_EVENT', `${field} is not a supported failure kind`);
  return value as FailureKind;
}

function planningOf(raw: unknown): PlanningRecord {
  if (!isRecord(raw)) invalid('INVALID_EVENT', 'planning must be an object');
  const strategy = raw.strategy as PlanningStrategy;
  if (!PLANNING_STRATEGIES.includes(strategy)) invalid('INVALID_EVENT', 'planning.strategy is invalid');
  const capsRaw = raw.selectedCapabilities;
  if (!Array.isArray(capsRaw) || capsRaw.length === 0 || capsRaw.length > 32) invalid('INVALID_EVENT', 'planning.selectedCapabilities must be non-empty');
  const caps = capsRaw.map((item, i) => token(item, `planning.selectedCapabilities[${i}]`));
  if (new Set(caps).size !== caps.length) invalid('INVALID_EVENT', 'planning.selectedCapabilities must be unique');
  const splitRationale = text(raw.splitRationale, 'planning.splitRationale', 1000);
  const workerCount = num(raw.workerCount, 'planning.workerCount', 0, 64, true);
  if (!Array.isArray(raw.tasks) || raw.tasks.length === 0 || raw.tasks.length > 128) invalid('INVALID_EVENT', 'planning.tasks must contain 1..128 tasks');
  const tasks: PlannedTaskTrace[] = raw.tasks.map((item, i) => {
    if (!isRecord(item)) invalid('INVALID_EVENT', `planning.tasks[${i}] must be an object`);
    if (!Array.isArray(item.dependsOn) || item.dependsOn.length > 32) invalid('INVALID_EVENT', `planning.tasks[${i}].dependsOn is invalid`);
    const dependsOn = item.dependsOn.map((dep, j) => id(dep, `planning.tasks[${i}].dependsOn[${j}]`));
    if (new Set(dependsOn).size !== dependsOn.length) invalid('INVALID_EVENT', `planning.tasks[${i}].dependsOn is duplicated`);
    if (item.readOnly !== undefined && typeof item.readOnly !== 'boolean') invalid('INVALID_EVENT', `planning.tasks[${i}].readOnly must be boolean`);
    return { taskId: id(item.taskId, `planning.tasks[${i}].taskId`), role: token(item.role, `planning.tasks[${i}].role`), dependsOn,
      ...(item.readOnly === true ? { readOnly: true } : {}) };
  });
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  if (byId.size !== tasks.length) invalid('INVALID_EVENT', 'planning.tasks contains duplicate taskId');
  for (const task of tasks) for (const dep of task.dependsOn) {
    if (dep === task.taskId) invalid('INVALID_EVENT', `planning task ${task.taskId} depends on itself`);
    if (!byId.has(dep)) invalid('INVALID_EVENT', `planning task ${task.taskId} has unknown dependency ${dep}`);
  }
  const visiting = new Set<string>(); const done = new Set<string>();
  const walk = (taskId: string): void => {
    if (done.has(taskId)) return;
    if (visiting.has(taskId)) invalid('INVALID_EVENT', 'planning.tasks dependency graph contains a cycle');
    visiting.add(taskId); for (const dep of byId.get(taskId)!.dependsOn) walk(dep); visiting.delete(taskId); done.add(taskId);
  };
  for (const task of tasks) walk(task.taskId);
  const codingTasks = tasks.filter((task) => task.readOnly !== true);
  if (strategy === 'read_only') {
    if (workerCount !== 0 || codingTasks.length > 0) invalid('INVALID_EVENT', 'read_only plan must not allocate coding workers');
  } else if (strategy === 'multi_worker') {
    if (workerCount < 2 || codingTasks.length < 2) invalid('INVALID_EVENT', 'multi_worker plan requires >= 2 coding workers and tasks');
  } else if (workerCount !== 1 || codingTasks.length < 1) invalid('INVALID_EVENT', `${strategy} plan requires exactly one coding worker`);
  return { strategy, selectedCapabilities: caps, splitRationale, workerCount, tasks,
    ...(raw.plannerVersion !== undefined ? { plannerVersion: text(raw.plannerVersion, 'planning.plannerVersion', 64) } : {}),
    ...(raw.revision !== undefined ? { revision: num(raw.revision, 'planning.revision', 1, 1e9, true) } : {}) };
}

function statusChangeOf(raw: unknown): StatusChangeRecord {
  if (!isRecord(raw)) invalid('INVALID_EVENT', 'statusChange must be an object');
  const resource = raw.resource as StatusResource;
  if (!STATUS_RESOURCES.includes(resource)) invalid('INVALID_EVENT', 'statusChange.resource is invalid');
  const from = raw.from === null ? null : token(raw.from, 'statusChange.from');
  const to = token(raw.to, 'statusChange.to');
  if (from === to) invalid('INVALID_EVENT', 'statusChange.from and to must differ');
  return { resource, from, to, ...(raw.reason !== undefined ? { reason: text(raw.reason, 'statusChange.reason', 512) } : {}) };
}

function invocationOf(raw: unknown): InvocationRecord {
  if (!isRecord(raw) || !isRecord(raw.agent)) invalid('INVALID_EVENT', 'invocation and invocation.agent must be objects');
  const agent = { id: id(raw.agent.id, 'invocation.agent.id'), ...(raw.agent.role !== undefined ? { role: text(raw.agent.role, 'invocation.agent.role', 64) } : {}) };
  let skill: InvocationRecord['skill'];
  if (raw.skill !== undefined) {
    if (!isRecord(raw.skill)) invalid('INVALID_EVENT', 'invocation.skill must be an object');
    skill = { name: text(raw.skill.name, 'invocation.skill.name', 128), version: text(raw.skill.version, 'invocation.skill.version', 64) };
  }
  let tool: InvocationRecord['tool'];
  if (raw.tool !== undefined) {
    if (!isRecord(raw.tool)) invalid('INVALID_EVENT', 'invocation.tool must be an object');
    tool = { name: text(raw.tool.name, 'invocation.tool.name', 128), ...(raw.tool.callId !== undefined ? { callId: id(raw.tool.callId, 'invocation.tool.callId') } : {}) };
  }
  let model: InvocationRecord['model'];
  if (raw.model !== undefined) {
    if (!isRecord(raw.model)) invalid('INVALID_EVENT', 'invocation.model must be an object');
    model = { provider: text(raw.model.provider, 'invocation.model.provider', 64), name: text(raw.model.name, 'invocation.model.name', 128),
      ...(raw.model.version !== undefined ? { version: text(raw.model.version, 'invocation.model.version', 64) } : {}) };
  }
  if (!isRecord(raw.usage)) invalid('INVALID_EVENT', 'invocation.usage must be an object');
  const usage = { inputTokens: num(raw.usage.inputTokens, 'invocation.usage.inputTokens', 0, 1e9, true),
    outputTokens: num(raw.usage.outputTokens, 'invocation.usage.outputTokens', 0, 1e9, true),
    ...(raw.usage.calls !== undefined ? { calls: num(raw.usage.calls, 'invocation.usage.calls', 1, 10_000, true) } : {}) };
  const status = raw.status;
  if (status !== 'completed' && status !== 'failed' && status !== 'cancelled' && status !== 'blocked') invalid('INVALID_EVENT', 'invocation.status is invalid');
  const failureKind = failureKindOf(raw.failureKind, 'invocation.failureKind');
  if (status === 'completed' && failureKind !== 'none') invalid('INVALID_EVENT', 'completed invocation must use failureKind=none');
  if (status === 'failed' && failureKind === 'none') invalid('INVALID_EVENT', 'failed invocation requires a concrete failureKind');
  return { invocationId: id(raw.invocationId, 'invocation.invocationId'), agent,
    ...(skill ? { skill } : {}), ...(tool ? { tool } : {}), ...(model ? { model } : {}), usage,
    costUsd: num(raw.costUsd, 'invocation.costUsd', 0, 10_000, false),
    durationMs: num(raw.durationMs, 'invocation.durationMs', 0, 86_400_000, true), failureKind, status,
    ...(raw.attempt !== undefined ? { attempt: num(raw.attempt, 'invocation.attempt', 1, 1000, true) } : {}),
    ...(raw.error !== undefined ? { error: text(raw.error, 'invocation.error', 4000) } : {}) };
}

function retryOf(raw: unknown): RetryRecord {
  if (!isRecord(raw)) invalid('INVALID_EVENT', 'retry must be an object');
  const attempt = num(raw.attempt, 'retry.attempt', 2, 1000, true);
  let maxAttempts: number | undefined;
  if (raw.maxAttempts !== undefined) {
    maxAttempts = num(raw.maxAttempts, 'retry.maxAttempts', 2, 1000, true);
    if (maxAttempts < attempt) invalid('INVALID_EVENT', 'retry.maxAttempts must be >= retry.attempt');
  }
  return { attempt, reason: text(raw.reason, 'retry.reason', 512), ...(maxAttempts !== undefined ? { maxAttempts } : {}) };
}

function conflictOf(raw: unknown): ConflictRecord {
  if (!isRecord(raw)) invalid('INVALID_EVENT', 'conflict must be an object');
  const resource = raw.resource;
  if (resource !== 'run' && resource !== 'task' && resource !== 'candidate' && resource !== 'batch' && resource !== 'evidence' && resource !== 'plan') {
    invalid('INVALID_EVENT', 'conflict.resource is invalid');
  }
  if (!Array.isArray(raw.values) || raw.values.length < 2 || raw.values.length > 16) invalid('INVALID_EVENT', 'conflict.values must have 2..16 entries');
  const values = raw.values.map((item, i) => text(item, `conflict.values[${i}]`, 256));
  if (new Set(values).size !== values.length) invalid('INVALID_EVENT', 'conflict.values must be distinct');
  return { resource, key: text(raw.key, 'conflict.key', 256), values,
    ...(raw.resolution !== undefined ? { resolution: text(raw.resolution, 'conflict.resolution', 512) } : {}) };
}

function evidenceOf(raw: unknown): EvidenceRef[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 64) invalid('INVALID_EVENT', 'evidence must contain 1..64 references');
  return raw.map((item, i) => {
    const label = `evidence[${i}]`;
    if (!isRecord(item)) invalid('INVALID_EVENT', `${label} must be an object`);
    const kind = item.kind as EvidenceKind;
    if (!EVIDENCE_KINDS.includes(kind)) invalid('INVALID_EVENT', `${label}.kind is invalid`);
    if (typeof item.evidenceId !== 'string' || !SAFE_REF.test(item.evidenceId)) invalid('INVALID_EVENT', `${label}.evidenceId is invalid`);
    const digest = hex64(item.digest, `${label}.digest`);
    const candidateDigest = item.candidateDigest !== undefined ? hex64(item.candidateDigest, `${label}.candidateDigest`) : undefined;
    const batchId = item.batchId !== undefined ? id(item.batchId, `${label}.batchId`) : undefined;
    if ((kind === 'diff' || kind === 'ci' || kind === 'deployment' || kind === 'acceptance') && !candidateDigest) invalid('INVALID_EVENT', `${kind} evidence requires candidateDigest`);
    if (kind === 'ci' && !batchId) invalid('INVALID_EVENT', 'ci evidence requires batchId');
    let url: string | undefined;
    if (item.url !== undefined) {
      url = text(item.url, `${label}.url`, 1024);
      if (/\s/.test(url)) invalid('INVALID_EVENT', `${label}.url must not contain whitespace`);
    }
    return { kind, evidenceId: item.evidenceId, digest,
      ...(candidateDigest ? { candidateDigest } : {}), ...(batchId ? { batchId } : {}),
      ...(item.taskId !== undefined ? { taskId: id(item.taskId, `${label}.taskId`) } : {}),
      ...(item.status !== undefined ? { status: token(item.status, `${label}.status`) } : {}),
      ...(url ? { url } : {}),
      ...(item.summary !== undefined ? { summary: text(item.summary, `${label}.summary`, 512) } : {}),
      ...(item.recordedAt !== undefined ? { recordedAt: timestamp(item.recordedAt, `${label}.recordedAt`) } : {}) };
  });
}

function observationOf(raw: unknown): ObservationBody {
  if (!isRecord(raw)) invalid('INVALID_EVENT', 'observation input must be an object');
  for (const key of Object.keys(raw)) if (!OBSERVATION_KEYS.has(key)) invalid('INVALID_EVENT', `unknown observation field: ${key}`);
  const safe = redactAuditValue(raw);
  const runId = id(safe.runId, 'runId');
  const kindRaw = safe.kind;
  if (typeof kindRaw !== 'string' || !(OBSERVATION_KINDS as readonly string[]).includes(kindRaw)) invalid('INVALID_EVENT', 'observation kind is invalid');
  const kind = kindRaw as ObservationKind;
  const body: ObservationBody = { runId, kind, occurredAt: timestamp(safe.occurredAt, 'occurredAt') };
  if (safe.sourceEventId !== undefined) body.sourceEventId = id(safe.sourceEventId, 'sourceEventId');
  if (safe.taskId !== undefined) body.taskId = id(safe.taskId, 'taskId');
  if (safe.candidateId !== undefined) body.candidateId = id(safe.candidateId, 'candidateId');
  if (safe.candidateDigest !== undefined) body.candidateDigest = hex64(safe.candidateDigest, 'candidateDigest');
  if (safe.batchId !== undefined) body.batchId = id(safe.batchId, 'batchId');
  if (safe.planning !== undefined) body.planning = planningOf(safe.planning);
  if (safe.statusChange !== undefined) body.statusChange = statusChangeOf(safe.statusChange);
  if (safe.invocation !== undefined) body.invocation = invocationOf(safe.invocation);
  if (safe.retry !== undefined) body.retry = retryOf(safe.retry);
  if (safe.conflict !== undefined) body.conflict = conflictOf(safe.conflict);
  if (safe.evidence !== undefined) body.evidence = evidenceOf(safe.evidence);
  if (safe.failureKind !== undefined) body.failureKind = failureKindOf(safe.failureKind, 'failureKind');
  if (safe.error !== undefined) body.error = text(safe.error, 'error', 4000);
  if (safe.payload !== undefined) {
    if (!isRecord(safe.payload)) invalid('INVALID_EVENT', 'payload must be an object');
    const payload = stripUndefined(safe.payload) as Record<string, unknown>;
    assertJsonSafe(payload, 'payload');
    if (canonicalJson(payload).length > 32_768) invalid('INVALID_EVENT', 'payload exceeds 32768 bytes');
    body.payload = payload;
  }
  if (body.evidence) {
    const seen = new Set<string>();
    for (const ref of body.evidence) {
      const label = `${ref.kind}:${ref.evidenceId}`;
      if (seen.has(label)) invalid('INVALID_EVENT', `evidence ${label} is duplicated in one event`);
      seen.add(label);
      if (ref.candidateDigest && body.candidateDigest && ref.candidateDigest !== body.candidateDigest) invalid('INVALID_EVENT', `evidence ${label} candidateDigest does not match event`);
      if (ref.batchId && body.batchId && ref.batchId !== body.batchId) invalid('INVALID_EVENT', `evidence ${label} batchId does not match event`);
    }
  }
  if (kind === 'plan.decided' && !body.planning) invalid('INVALID_EVENT', 'plan.decided requires planning');
  if (kind === 'task.created' && !body.taskId) invalid('INVALID_EVENT', 'task.created requires taskId');
  if (kind === 'status.changed' && !body.statusChange) invalid('INVALID_EVENT', 'status.changed requires statusChange');
  if (kind === 'invocation.completed' && !body.invocation) invalid('INVALID_EVENT', 'invocation.completed requires invocation');
  if (kind === 'retry.scheduled' && !body.retry) invalid('INVALID_EVENT', 'retry.scheduled requires retry');
  if (kind === 'evidence.linked' && !body.evidence?.length) invalid('INVALID_EVENT', 'evidence.linked requires evidence');
  if (kind === 'conflict.detected' && !body.conflict) invalid('INVALID_EVENT', 'conflict.detected requires conflict');
  if (kind === 'run.failed' && (!body.failureKind || body.failureKind === 'none')) invalid('INVALID_EVENT', 'run.failed requires a non-none failureKind');
  if (body.statusChange) {
    const { resource } = body.statusChange;
    if (resource === 'task' && !body.taskId) invalid('INVALID_EVENT', 'task status change requires taskId');
    if (resource === 'candidate' && !body.candidateId) invalid('INVALID_EVENT', 'candidate status change requires candidateId');
    if (resource === 'batch' && !body.batchId) invalid('INVALID_EVENT', 'batch status change requires batchId');
  }
  return body;
}

// --- run manifest 与事件链 --------------------------------------------------------

const RUN_KEYS = new Set(['version', 'digest', 'runId', 'tenantId', 'ownerUserId', 'threadId', 'revisionNumber', 'baseCommit', 'specDigest', 'createdAt']);

function runFields(raw: unknown): CreateObservedRunInput {
  if (!isRecord(raw)) invalid('INVALID_RUN', 'run manifest must be an object');
  for (const key of Object.keys(raw)) if (!RUN_KEYS.has(key)) invalid('INVALID_RUN', `unknown run field: ${key}`);
  const baseCommit = text(raw.baseCommit, 'baseCommit', 160, 'INVALID_RUN');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(baseCommit)) invalid('INVALID_RUN', 'baseCommit is not a valid commit/ref');
  return { runId: id(raw.runId, 'runId', 'INVALID_RUN'), tenantId: id(raw.tenantId, 'tenantId', 'INVALID_RUN'),
    ownerUserId: id(raw.ownerUserId, 'ownerUserId', 'INVALID_RUN'), threadId: id(raw.threadId, 'threadId', 'INVALID_RUN'),
    revisionNumber: num(raw.revisionNumber, 'revisionNumber', 1, 1e9, true, 'INVALID_RUN'), baseCommit,
    specDigest: hex64(raw.specDigest, 'specDigest', 'INVALID_RUN'), createdAt: timestamp(raw.createdAt, 'createdAt', 'INVALID_RUN') };
}

export function createObservedRun(input: CreateObservedRunInput): ObservedRun {
  const fields = runFields(input);
  return deepFreeze({ version: 1 as const, ...fields, digest: sha256(canonicalJson(fields)) });
}

export function verifyObservedRun(run: ObservedRun): boolean {
  try { return isRecord(run) && run.version === 1 && sha256(canonicalJson(runFields(run))) === run.digest; } catch { return false; }
}

export interface AppendedObservation { events: readonly ObservabilityEvent[]; event: ObservabilityEvent; appended: boolean }

/** 追加事件：相同内容/相同 sourceEventId 幂等；同一 sourceEventId 不同内容视为冲突。 */
export function appendObservation(events: readonly ObservabilityEvent[], input: ObservationInput): AppendedObservation {
  if (!Array.isArray(events)) invalid('INVALID_EVENT', 'events must be an array');
  if (!isRecord(input)) invalid('INVALID_EVENT', 'observation input must be an object');
  const body = observationOf(input);
  if (events.length > 0 && events.some((event) => event.runId !== body.runId)) invalid('INVALID_EVENT', 'event runId does not match the existing trace');
  const identity = canonicalJson(body);
  const eventId = `evt_${sha256(identity).slice(0, 32)}`;
  const duplicate = events.find((event) => event.eventId === eventId);
  if (duplicate) {
    const { eventId: _eventId, sequence: _sequence, prevDigest: _prevDigest, digest: _digest, ...existing } = duplicate;
    if (canonicalJson(existing) !== identity) invalid('DUPLICATE_CONFLICT', 'duplicate eventId with different content');
    return { events: [...events], event: duplicate, appended: false };
  }
  if (body.sourceEventId && events.some((event) => event.sourceEventId === body.sourceEventId)) invalid('DUPLICATE_CONFLICT', `sourceEventId ${body.sourceEventId} was already recorded with different content`);
  const unsigned = { ...body, eventId, sequence: (events.at(-1)?.sequence ?? 0) + 1, prevDigest: events.at(-1)?.digest ?? null };
  const event = deepFreeze({ ...unsigned, digest: sha256(canonicalJson(unsigned)) });
  return { events: [...events, event], event, appended: true };
}

function snapshotDigest(runDigest: string, events: readonly ObservabilityEvent[]): string {
  return sha256(canonicalJson({ version: 1, runDigest, eventCount: events.length, headDigest: events.at(-1)?.digest ?? null }));
}

export function createTraceSnapshot(run: ObservedRun, events: readonly ObservabilityEvent[]): ObservabilityTraceSnapshot {
  const snapshot: ObservabilityTraceSnapshot = { version: 1, run, events: [...events], digest: snapshotDigest(run.digest, events) };
  const verification = verifyTrace(snapshot);
  if (!verification.ok) invalid('TRACE_INTEGRITY', `cannot snapshot trace: ${verification.issues[0]}`);
  return deepFreeze(snapshot);
}

export interface TraceVerification { ok: boolean; issues: readonly string[] }

/** 校验 run digest、逐事件 digest/eventId、prevDigest 链、序号与快照 digest。 */
export function verifyTrace(snapshot: ObservabilityTraceSnapshot): TraceVerification {
  const issues: string[] = [];
  try {
    if (!isRecord(snapshot)) return { ok: false, issues: ['snapshot must be an object'] };
    if (snapshot.version !== 1) issues.push('unsupported snapshot version');
    const rawRun = snapshot.run as unknown;
    if (!isRecord(rawRun) || !verifyObservedRun(rawRun as unknown as ObservedRun)) issues.push('run manifest is missing or has an invalid digest');
    const rawEvents = snapshot.events as unknown;
    if (!Array.isArray(rawEvents)) return { ok: false, issues: [...issues, 'events must be an array'] };
    let previous: string | null = null;
    for (let index = 0; index < rawEvents.length; index += 1) {
      const rawEvent = rawEvents[index];
      if (!isRecord(rawEvent)) { issues.push(`event[${index}] must be an object`); previous = null; continue; }
      const event = rawEvent as unknown as ObservabilityEvent;
      if (event.sequence !== index + 1) issues.push(`event[${index}] sequence mismatch`);
      if (event.prevDigest !== previous) issues.push(`event[${index}] prevDigest mismatch`);
      if (isRecord(rawRun) && event.runId !== rawRun.runId) issues.push(`event[${index}] runId mismatch`);
      const { eventId, sequence, prevDigest, digest, ...body } = rawEvent;
      if (eventId !== `evt_${sha256(canonicalJson(body)).slice(0, 32)}`) issues.push(`event[${index}] eventId mismatch`);
      if (digest !== sha256(canonicalJson({ ...body, eventId, sequence, prevDigest }))) issues.push(`event[${index}] digest mismatch`);
      previous = typeof digest === 'string' ? digest : null;
    }
    if (isRecord(rawRun) && typeof rawRun.digest === 'string') {
      if (snapshot.digest !== snapshotDigest(rawRun.digest, rawEvents)) issues.push('snapshot digest mismatch');
    }
  } catch (error) {
    issues.push(`malformed snapshot: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { ok: issues.length === 0, issues };
}

export function assertTraceIntegrity(snapshot: ObservabilityTraceSnapshot): void {
  const verification = verifyTrace(snapshot);
  if (!verification.ok) invalid('TRACE_INTEGRITY', `trace integrity check failed: ${verification.issues[0]}`);
}

// --- 访问控制 ------------------------------------------------------------------

export function assertTraceAccess(run: ObservedRun, access: ObservabilityAccess, required: readonly ObservabilityPermission[] | ObservabilityPermission): void {
  if (!isRecord(access) || typeof access.actorUserId !== 'string' || !access.actorUserId.trim() || typeof access.tenantId !== 'string' || !access.tenantId.trim() || !Array.isArray(access.permissions)) invalid('INVALID_ACCESS', 'observability access context is invalid');
  const requiredList = Array.isArray(required) ? required : [required];
  if (access.tenantId !== run.tenantId) invalid('ACCESS_DENIED', 'observability access denied: tenant mismatch');
  for (const permission of requiredList) if (!access.permissions.includes(permission)) invalid('ACCESS_DENIED', `observability access denied: missing ${permission}`);
}

// --- 时间线 --------------------------------------------------------------------

function statusTarget(event: ObservabilityEvent): string | null {
  const change = event.statusChange;
  if (!change) return null;
  if (change.resource === 'run') return event.runId;
  if (change.resource === 'task') return event.taskId ?? null;
  if (change.resource === 'candidate') return event.candidateId ?? null;
  return event.batchId ?? null;
}

/** 按 occurredAt 升序，其次追加序号、eventId；不改变事件链与 digest。 */
export function orderTimeline(events: readonly ObservabilityEvent[]): ObservabilityEvent[] {
  return [...events].sort((left, right) => {
    const delta = Date.parse(left.occurredAt) - Date.parse(right.occurredAt);
    if (delta !== 0 && Number.isFinite(delta)) return delta;
    if (left.sequence !== right.sequence) return left.sequence - right.sequence;
    return left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0;
  });
}

export interface TimelineEntry {
  eventId: string; sequence: number; occurredAt: string; kind: ObservationKind; summary: string;
  taskId?: string; candidateId?: string; candidateDigest?: string; batchId?: string; failureKind?: FailureKind; evidenceCount: number;
}
export interface TraceTimeline { runId: string; traceDigest: string; total: number; entries: readonly TimelineEntry[] }

function summarizeObservation(event: ObservabilityEvent): string {
  switch (event.kind) {
    case 'run.started': return '运行开始';
    case 'plan.decided': {
      const plan = event.planning!;
      const deps = plan.tasks.filter((task) => task.dependsOn.length > 0).map((task) => `${task.taskId}<-${task.dependsOn.join('|')}`).join(', ');
      return `规划[${plan.strategy}] ${plan.workerCount} Worker：${plan.splitRationale}${deps ? `；依赖 ${deps}` : ''}`;
    }
    case 'task.created': return `任务 ${event.taskId} 已创建`;
    case 'status.changed': {
      const change = event.statusChange!;
      const target = statusTarget(event) ?? '';
      return `状态 ${change.resource}${target ? `:${target}` : ''} ${change.from ?? '∅'} → ${change.to}${change.reason ? `（${change.reason}）` : ''}`;
    }
    case 'invocation.completed': {
      const inv = event.invocation!;
      return `${inv.agent.id}${inv.skill ? ` + ${inv.skill.name}@${inv.skill.version}` : ''}${inv.tool ? ` / tool ${inv.tool.name}` : ''}${inv.model ? ` / ${inv.model.name}` : ''} ${inv.status}(${inv.failureKind}) $${inv.costUsd} ${inv.durationMs}ms`;
    }
    case 'retry.scheduled': return `重试 #${event.retry!.attempt}：${event.retry!.reason}`;
    case 'evidence.linked': return `证据 ${(event.evidence ?? []).map((ref) => `${ref.kind}:${ref.evidenceId}`).join(', ')}`;
    case 'conflict.detected': return `冲突 ${event.conflict!.resource}:${event.conflict!.key}（${event.conflict!.values.join(' | ')}）`;
    case 'run.completed': return '运行完成';
    case 'run.failed': return `运行失败 ${event.failureKind ?? 'unknown'}${event.error ? `：${event.error}` : ''}`;
    case 'run.cancelled': return '运行取消';
    default: return event.kind;
  }
}

function timelineEntry(event: ObservabilityEvent): TimelineEntry {
  return {
    eventId: event.eventId, sequence: event.sequence, occurredAt: event.occurredAt, kind: event.kind,
    summary: summarizeObservation(event),
    ...(event.taskId ? { taskId: event.taskId } : {}),
    ...(event.candidateId ? { candidateId: event.candidateId } : {}),
    ...(event.candidateDigest ? { candidateDigest: event.candidateDigest } : {}),
    ...(event.batchId ? { batchId: event.batchId } : {}),
    ...(event.failureKind ? { failureKind: event.failureKind } : {}),
    evidenceCount: event.evidence?.length ?? 0,
  };
}

export function readTimeline(snapshot: ObservabilityTraceSnapshot, access: ObservabilityAccess): TraceTimeline {
  assertTraceIntegrity(snapshot);
  assertTraceAccess(snapshot.run, access, 'observability:read');
  const entries = orderTimeline(snapshot.events).map(timelineEntry);
  return deepFreeze({ runId: snapshot.run.runId, traceDigest: snapshot.digest, total: entries.length, entries });
}

// --- 冲突、统计与告警 -------------------------------------------------------------

const TERMINAL_KINDS = new Set<string>(['run.completed', 'run.failed', 'run.cancelled']);

export interface ReplayTransition {
  eventId: string; occurredAt: string; resource: StatusResource; targetId: string;
  from: string | null; to: string; reason?: string;
}
export interface ReplayFinalStates {
  run: string | null; tasks: Readonly<Record<string, string>>; candidates: Readonly<Record<string, string>>;
  batches: Readonly<Record<string, string>>;
}
export interface TraceConflict {
  eventId: string; occurredAt: string; source: 'recorded' | 'state_transition' | 'evidence_digest' | 'terminal_state';
  resource: ConflictRecord['resource']; key: string; values: readonly string[]; resolution?: string;
}

interface StateStepConflict {
  eventId: string; occurredAt: string; resource: StatusResource; targetId: string;
  current: string; expected: string | null; to: string;
}

function simulateStates(ordered: readonly ObservabilityEvent[], runId: string): { transitions: ReplayTransition[]; finalStates: ReplayFinalStates; conflicts: StateStepConflict[] } {
  const state = new Map<string, string>();
  const transitions: ReplayTransition[] = [];
  const conflicts: StateStepConflict[] = [];
  const tasks: Record<string, string> = {}; const candidates: Record<string, string> = {}; const batches: Record<string, string> = {};
  for (const event of ordered) {
    const change = event.statusChange;
    if (!change) continue;
    const targetId = statusTarget(event) ?? runId;
    const stateKey = change.resource === 'run' ? 'run' : `${change.resource}:${targetId}`;
    const current = state.get(stateKey);
    if (current !== undefined && change.from !== current) conflicts.push({ eventId: event.eventId, occurredAt: event.occurredAt, resource: change.resource, targetId, current, expected: change.from, to: change.to });
    state.set(stateKey, change.to);
    if (change.resource === 'task') tasks[targetId] = change.to;
    if (change.resource === 'candidate') candidates[targetId] = change.to;
    if (change.resource === 'batch') batches[targetId] = change.to;
    transitions.push({ eventId: event.eventId, occurredAt: event.occurredAt, resource: change.resource, targetId,
      from: change.from, to: change.to, ...(change.reason ? { reason: change.reason } : {}) });
  }
  const sortRecord = (record: Record<string, string>): Record<string, string> => Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  return { transitions, finalStates: { run: state.get('run') ?? null, tasks: sortRecord(tasks), candidates: sortRecord(candidates), batches: sortRecord(batches) }, conflicts };
}

/** 冲突来源：显式 conflict 事件、状态迁移不连续、同 evidence digest 不一致、多次终态事件。 */
export function detectTraceConflicts(events: readonly ObservabilityEvent[]): readonly TraceConflict[] {
  const ordered = orderTimeline(events);
  const runId = ordered[0]?.runId ?? '';
  const simulated = simulateStates(ordered, runId);
  const stateConflictByEvent = new Map<string, TraceConflict>();
  for (const conflict of simulated.conflicts) {
    stateConflictByEvent.set(conflict.eventId, {
      eventId: conflict.eventId, occurredAt: conflict.occurredAt, source: 'state_transition', resource: conflict.resource,
      key: conflict.targetId, values: [conflict.current, conflict.expected ?? '∅', conflict.to],
    });
  }
  const conflicts: TraceConflict[] = [];
  const evidenceDigests = new Map<string, string>();
  const terminals: ObservabilityEvent[] = [];
  for (const event of ordered) {
    if (event.conflict) conflicts.push({ eventId: event.eventId, occurredAt: event.occurredAt, source: 'recorded', resource: event.conflict.resource, key: event.conflict.key, values: [...event.conflict.values], ...(event.conflict.resolution ? { resolution: event.conflict.resolution } : {}) });
    const stateConflict = stateConflictByEvent.get(event.eventId);
    if (stateConflict) conflicts.push(stateConflict);
    for (const ref of event.evidence ?? []) {
      const key = `${ref.kind}:${ref.evidenceId}`;
      const previous = evidenceDigests.get(key);
      if (previous !== undefined && previous !== ref.digest) conflicts.push({ eventId: event.eventId, occurredAt: event.occurredAt, source: 'evidence_digest', resource: 'evidence', key, values: [previous, ref.digest] });
      evidenceDigests.set(key, ref.digest);
    }
    if (TERMINAL_KINDS.has(event.kind)) terminals.push(event);
  }
  if (terminals.length > 1) {
    const last = terminals[terminals.length - 1];
    conflicts.push({ eventId: last.eventId, occurredAt: last.occurredAt, source: 'terminal_state', resource: 'run', key: 'terminal', values: terminals.map((event) => event.kind) });
  }
  return deepFreeze(conflicts);
}

function collectLinks(events: readonly ObservabilityEvent[], runId: string) {
  const taskIds = new Set<string>();
  const candidateIds = new Set<string>();
  const candidateDigests = new Set<string>();
  const batchIds = new Set<string>();
  for (const event of events) {
    if (event.taskId) taskIds.add(event.taskId);
    if (event.candidateId) candidateIds.add(event.candidateId);
    if (event.candidateDigest) candidateDigests.add(event.candidateDigest);
    if (event.batchId) batchIds.add(event.batchId);
    for (const task of event.planning?.tasks ?? []) taskIds.add(task.taskId);
    for (const ref of event.evidence ?? []) {
      if (ref.taskId) taskIds.add(ref.taskId);
      if (ref.candidateDigest) candidateDigests.add(ref.candidateDigest);
      if (ref.batchId) batchIds.add(ref.batchId);
    }
  }
  return {
    runId, taskIds: [...taskIds].sort(), candidateIds: [...candidateIds].sort(),
    candidateDigests: [...candidateDigests].sort(), batchIds: [...batchIds].sort(),
    eventIds: events.map((event) => event.eventId),
  };
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export interface StatisticsOptions { now?: string; runId?: string }

export function computeRunStats(events: readonly ObservabilityEvent[], options: StatisticsOptions = {}): RunStats {
  if (!Array.isArray(events)) invalid('INVALID_EVENT', 'events must be an array');
  const now = options.now === undefined ? undefined : timestamp(options.now, 'options.now', 'INVALID_OPTIONS');
  const ordered = orderTimeline(events);
  let runId: string;
  if (ordered.length > 0) {
    runId = ordered[0].runId;
    if (ordered.some((event) => event.runId !== runId)) invalid('INVALID_EVENT', 'events from multiple runs cannot share statistics');
  } else {
    if (options.runId === undefined) invalid('INVALID_OPTIONS', 'runId is required for an empty trace');
    runId = id(options.runId, 'runId');
  }
  const invocations = ordered.flatMap((event) => (event.invocation ? [event.invocation] : []));
  const links = collectLinks(ordered, runId);
  let inputTokens = 0; let outputTokens = 0; let costMicroUsd = 0; let invocationDurationMs = 0;
  let failureCount = 0; let retryCount = 0;
  const failureKinds: Record<string, number> = {};
  for (const invocation of invocations) {
    inputTokens += invocation.usage.inputTokens;
    outputTokens += invocation.usage.outputTokens;
    costMicroUsd += Math.round(invocation.costUsd * 1_000_000);
    invocationDurationMs += invocation.durationMs;
    if (invocation.failureKind !== 'none') {
      failureCount += 1;
      failureKinds[invocation.failureKind] = (failureKinds[invocation.failureKind] ?? 0) + 1;
    }
  }
  const evidenceByKind: Record<EvidenceKind, number> = { diff: 0, ci: 0, deployment: 0, approval: 0, acceptance: 0 };
  let evidenceCount = 0;
  let terminal: RunStats['terminal'] = null;
  for (const event of ordered) {
    for (const ref of event.evidence ?? []) { evidenceByKind[ref.kind] += 1; evidenceCount += 1; }
    if (event.kind === 'retry.scheduled') retryCount += 1;
    if (event.kind === 'run.completed') terminal = 'completed';
    else if (event.kind === 'run.failed') terminal = 'failed';
    else if (event.kind === 'run.cancelled') terminal = 'cancelled';
  }
  let stalledMs = 0; let stalledAt: string | null = null;
  for (let i = 1; i < ordered.length; i += 1) {
    const gap = Date.parse(ordered[i].occurredAt) - Date.parse(ordered[i - 1].occurredAt);
    if (gap > stalledMs) { stalledMs = gap; stalledAt = ordered[i - 1].occurredAt; }
  }
  if (now !== undefined && terminal === null && ordered.length > 0) {
    const tail = Date.parse(now) - Date.parse(ordered[ordered.length - 1].occurredAt);
    if (tail > stalledMs) { stalledMs = tail; stalledAt = ordered[ordered.length - 1].occurredAt; }
  }
  const firstEventAt = ordered[0]?.occurredAt ?? null;
  const lastEventAt = ordered.at(-1)?.occurredAt ?? null;
  const stats: RunStats = {
    runId, eventCount: ordered.length, firstEventAt, lastEventAt,
    spanMs: firstEventAt && lastEventAt ? Date.parse(lastEventAt) - Date.parse(firstEventAt) : 0,
    terminal, invocationCount: invocations.length, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    costUsd: costMicroUsd / 1_000_000, invocationDurationMs, retryCount, failureCount,
    failureRate: invocations.length > 0 ? round(failureCount / invocations.length, 6) : 0,
    failureKinds: Object.fromEntries(Object.keys(failureKinds).sort().map((key) => [key, failureKinds[key]])),
    stalledMs, stalledAt, conflicts: detectTraceConflicts(ordered).length,
    evidenceCount, evidenceByKind, taskCount: links.taskIds.length,
    candidateCount: links.candidateIds.length, batchCount: links.batchIds.length,
  };
  return deepFreeze(stats);
}

const THRESHOLD_KEYS = ['maxCostUsd', 'maxRetries', 'maxStalledMs', 'maxFailureRate', 'maxConflicts'] as const;

export function evaluateAlerts(stats: RunStats, overrides: Partial<ObservabilityThresholds> = {}): readonly ObservabilityAlert[] {
  if (overrides !== undefined && !isRecord(overrides)) invalid('INVALID_THRESHOLDS', 'thresholds must be an object');
  const thresholds: ObservabilityThresholds = { ...DEFAULT_OBSERVABILITY_THRESHOLDS };
  for (const key of THRESHOLD_KEYS) {
    const raw = (overrides as Record<string, unknown> | undefined)?.[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) invalid('INVALID_THRESHOLDS', `${key} must be a non-negative finite number`);
    if ((key === 'maxRetries' || key === 'maxConflicts') && !Number.isSafeInteger(raw)) invalid('INVALID_THRESHOLDS', `${key} must be an integer`);
    if (key === 'maxFailureRate' && raw > 1) invalid('INVALID_THRESHOLDS', 'maxFailureRate must be in [0, 1]');
    thresholds[key] = raw;
  }
  if (!isRecord(stats)) invalid('INVALID_OPTIONS', 'stats must be computed before evaluating alerts');
  const alerts: ObservabilityAlert[] = [];
  if (stats.costUsd > thresholds.maxCostUsd) alerts.push({ code: 'cost_exceeded', severity: 'critical', value: stats.costUsd, threshold: thresholds.maxCostUsd, message: `运行费用 $${stats.costUsd} 超过阈值 $${thresholds.maxCostUsd}。` });
  if (stats.retryCount > thresholds.maxRetries) alerts.push({ code: 'retry_limit_exceeded', severity: 'warning', value: stats.retryCount, threshold: thresholds.maxRetries, message: `重试次数 ${stats.retryCount} 超过阈值 ${thresholds.maxRetries}。` });
  if (stats.stalledMs > thresholds.maxStalledMs) alerts.push({ code: 'stalled', severity: 'warning', value: stats.stalledMs, threshold: thresholds.maxStalledMs, message: `最长停滞 ${stats.stalledMs}ms 超过阈值 ${thresholds.maxStalledMs}ms。` });
  if (stats.failureRate > thresholds.maxFailureRate) alerts.push({ code: 'failure_rate_exceeded', severity: 'critical', value: stats.failureRate, threshold: thresholds.maxFailureRate, message: `失败率 ${(stats.failureRate * 100).toFixed(2)}% 超过阈值 ${(thresholds.maxFailureRate * 100).toFixed(2)}%。` });
  if (stats.conflicts > thresholds.maxConflicts) alerts.push({ code: 'conflicts_detected', severity: 'critical', value: stats.conflicts, threshold: thresholds.maxConflicts, message: `检测到 ${stats.conflicts} 个冲突，超过阈值 ${thresholds.maxConflicts}。` });
  return deepFreeze(alerts);
}

export function readStatistics(snapshot: ObservabilityTraceSnapshot, access: ObservabilityAccess, options: StatisticsOptions = {}): RunStats {
  assertTraceIntegrity(snapshot);
  assertTraceAccess(snapshot.run, access, 'observability:read');
  return computeRunStats(snapshot.events, { ...(options.now !== undefined ? { now: options.now } : {}), runId: snapshot.run.runId });
}

// --- 只读回放 ------------------------------------------------------------------

export interface ObservabilityReplayOptions extends StatisticsOptions { thresholds?: Partial<ObservabilityThresholds> }
export interface ReplayPlanningEntry { eventId: string; occurredAt: string; planning: PlanningRecord }
export interface ReplayInvocation { eventId: string; occurredAt: string; taskId?: string; invocation: InvocationRecord }
export interface ReplayFailure { eventId: string; occurredAt: string; taskId?: string; failureKind: FailureKind; error?: string }
export interface ReplayRetry { eventId: string; occurredAt: string; taskId?: string; attempt: number; reason: string; maxAttempts?: number }
export interface ReplayEvidenceGroup { eventId: string; occurredAt: string; refs: readonly EvidenceRef[] }
export type IndexedEvidenceRef = EvidenceRef & { eventId: string; occurredAt: string };

export interface ReplayReport {
  runId: string; mode: 'read_only'; readOnly: true; writeOperations: 0; traceDigest: string; replayDigest: string;
  eventCount: number; range: { from: string; to: string } | null; orderedEventIds: readonly string[];
  planning: readonly ReplayPlanningEntry[]; transitions: readonly ReplayTransition[]; finalStates: ReplayFinalStates;
  invocations: readonly ReplayInvocation[]; failures: readonly ReplayFailure[]; retries: readonly ReplayRetry[];
  conflicts: readonly TraceConflict[]; evidence: readonly ReplayEvidenceGroup[];
  evidenceIndex: Readonly<Record<EvidenceKind, readonly IndexedEvidenceRef[]>>;
  links: { runId: string; taskIds: readonly string[]; candidateIds: readonly string[]; candidateDigests: readonly string[];
    batchIds: readonly string[]; eventIds: readonly string[] };
  stats: RunStats; alerts: readonly ObservabilityAlert[]; issues: readonly string[];
}

/**
 * 只读回放：只消费已落库的 run + events 快照，不接收回调/执行器，不读取当前时钟，
 * 不触发任何外部写操作；输出只含引用与推导结果。
 */
export function replayTrace(snapshot: ObservabilityTraceSnapshot, access: ObservabilityAccess, options: ObservabilityReplayOptions = {}): ReplayReport {
  assertTraceIntegrity(snapshot);
  assertTraceAccess(snapshot.run, access, ['observability:read', 'observability:replay']);
  const run = snapshot.run;
  const ordered = orderTimeline(snapshot.events);
  const stats = computeRunStats(snapshot.events, { ...(options.now !== undefined ? { now: options.now } : {}), runId: run.runId });
  const alertsList = evaluateAlerts(stats, options.thresholds ?? {});
  const simulated = simulateStates(ordered, run.runId);
  const conflicts = detectTraceConflicts(ordered);
  const planning = ordered.flatMap((event) => (event.planning ? [{ eventId: event.eventId, occurredAt: event.occurredAt, planning: event.planning }] : []));
  const invocations = ordered.flatMap((event) => (event.invocation
    ? [{ eventId: event.eventId, occurredAt: event.occurredAt, ...(event.taskId ? { taskId: event.taskId } : {}), invocation: event.invocation }] : []));
  const failures: ReplayFailure[] = [];
  for (const event of ordered) {
    if (event.invocation && event.invocation.failureKind !== 'none') {
      failures.push({ eventId: event.eventId, occurredAt: event.occurredAt, ...(event.taskId ? { taskId: event.taskId } : {}),
        failureKind: event.invocation.failureKind, ...(event.invocation.error ? { error: event.invocation.error } : {}) });
    } else if (event.kind === 'run.failed') {
      failures.push({ eventId: event.eventId, occurredAt: event.occurredAt, ...(event.taskId ? { taskId: event.taskId } : {}),
        failureKind: event.failureKind ?? 'unknown', ...(event.error ? { error: event.error } : {}) });
    }
  }
  const retries = ordered.flatMap((event) => (event.retry
    ? [{ eventId: event.eventId, occurredAt: event.occurredAt, ...(event.taskId ? { taskId: event.taskId } : {}),
        attempt: event.retry.attempt, reason: event.retry.reason, ...(event.retry.maxAttempts !== undefined ? { maxAttempts: event.retry.maxAttempts } : {}) }] : []));
  const evidence = ordered.flatMap((event) => (event.evidence?.length ? [{ eventId: event.eventId, occurredAt: event.occurredAt, refs: event.evidence }] : []));
  const evidenceIndex: Record<EvidenceKind, IndexedEvidenceRef[]> = { diff: [], ci: [], deployment: [], approval: [], acceptance: [] };
  for (const event of ordered) {
    for (const ref of event.evidence ?? []) evidenceIndex[ref.kind].push({ ...ref, eventId: event.eventId, occurredAt: event.occurredAt });
  }
  const issues = conflicts.map((conflict) => `${conflict.source}: ${conflict.resource}:${conflict.key} (${conflict.values.join(' | ')})`);
  const base = {
    runId: run.runId, mode: 'read_only' as const, readOnly: true as const, writeOperations: 0 as const,
    traceDigest: snapshot.digest, eventCount: ordered.length,
    range: ordered.length > 0 ? { from: ordered[0].occurredAt, to: ordered[ordered.length - 1].occurredAt } : null,
    orderedEventIds: ordered.map((event) => event.eventId),
    planning, transitions: simulated.transitions,
    finalStates: { ...simulated.finalStates, run: simulated.finalStates.run ?? stats.terminal },
    invocations, failures, retries, conflicts, evidence, evidenceIndex,
    links: collectLinks(ordered, run.runId), stats, alerts: alertsList, issues,
  };
  return deepFreeze({ ...base, replayDigest: sha256(canonicalJson(base)) });
}

// --- 内存账本 ------------------------------------------------------------------

/** 按顺序记录事件的内存账本；持久化/查询脱敏由调用方负责。 */
export class ObservabilityLedger {
  private events: ObservabilityEvent[];
  private constructor(private readonly run: ObservedRun, events: readonly ObservabilityEvent[] = []) { this.events = [...events]; }
  static start(input: CreateObservedRunInput): ObservabilityLedger { return new ObservabilityLedger(createObservedRun(input)); }
  static restore(snapshot: ObservabilityTraceSnapshot): ObservabilityLedger {
    assertTraceIntegrity(snapshot);
    return new ObservabilityLedger(snapshot.run, snapshot.events);
  }
  get eventCount(): number { return this.events.length; }
  record(draft: ObservationDraft): { event: ObservabilityEvent; appended: boolean } {
    const result = appendObservation(this.events, { ...(isRecord(draft) ? draft : {}), runId: this.run.runId } as ObservationInput);
    this.events = [...result.events];
    return { event: result.event, appended: result.appended };
  }
  snapshot(): ObservabilityTraceSnapshot { return createTraceSnapshot(this.run, this.events); }
  timeline(access: ObservabilityAccess): TraceTimeline { return readTimeline(this.snapshot(), access); }
  statistics(access: ObservabilityAccess, options: StatisticsOptions = {}): RunStats { return readStatistics(this.snapshot(), access, options); }
  replay(access: ObservabilityAccess, options: ObservabilityReplayOptions = {}): ReplayReport { return replayTrace(this.snapshot(), access, options); }
}
