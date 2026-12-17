/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import type { ProductionRole } from '../production-workflow.state';
import { canonicalJson, sha256Hex, stableDigest } from './runtime-control';

/**
 * P1.10 失败归因与局部修复：
 * 1) 从 check report / 日志归类前端、后端、契约、测试、环境；证据冲突退回 unknown 交由 Supervisor。
 * 2) 生成带证据引用与复现步骤的修复单，区分本地修复 / 完整 CI 返工 / 环境恢复。
 * 3) 按 run/candidate/checkBatch 幂等登记修复批次，维护历史、预算、轮次与停滞原因；
 *    任何一轮通过（包括最后一轮）都进入审核，而不是继续修复。
 */

export const FAILURE_CATEGORIES = ['frontend', 'backend', 'contract', 'test', 'environment', 'unknown'] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];
export type RepairStrategy = 'local_fix' | 'full_ci_rework' | 'recover_environment' | 'escalate_supervisor';
export const LOCAL_FIX_CHECKS = ['lint', 'test', 'build', 'typecheck', 'unit'] as const;
export const REPAIR_ESCALATION_REASONS = [
  'evidence_conflict', 'attribution_unclear', 'ownership_unclear', 'round_limit', 'budget_exhausted', 'stagnation',
] as const;
export type RepairEscalationReason = (typeof REPAIR_ESCALATION_REASONS)[number];

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const CHECK = /^[a-z][a-z0-9._-]{0,63}$/;
const ACCEPTANCE = /^[A-Za-z0-9_.:-]{1,80}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{7,64}$/i;
const ENVIRONMENT = /^[A-Za-z0-9_.:/@-]{1,256}$/;
const EVIDENCE = /^[A-Za-z0-9_.:/?#@!$&'()*+,;=%-]{1,512}$/;
const PRODUCTION_ROLES = ['product', 'design', 'frontend', 'backend', 'qa', 'operations'] as const;
type TaskRole = (typeof PRODUCTION_ROLES)[number];
const CATEGORY_LABEL: Record<FailureCategory, string> = {
  frontend: '前端', backend: '后端', contract: '契约', test: '测试', environment: '环境', unknown: '未知',
};
const STRATEGY_LABEL: Record<RepairStrategy, string> = {
  local_fix: '本地修复', full_ci_rework: '完整 CI 返工', recover_environment: '环境恢复', escalate_supervisor: '升级协调',
};
const CATEGORY_STEP: Record<FailureCategory, string> = {
  frontend: '复现前端页面/组件交互与构建结果，核对受影响路径的渲染、状态与样式。',
  backend: '调用对应接口或服务入口复现，核对日志、响应状态与依赖调用。',
  contract: '对比后端响应与接口/类型契约，确认双方字段与错误语义一致后同步修改。',
  test: '核对测试夹具、断言与当前候选行为，确认是测试期望过期还是实现缺陷。',
  environment: '检查 CI Runner、依赖服务、网络与存储状态；恢复环境后重跑同一检查批次，不改业务代码。',
  unknown: '证据不足或相互冲突，交由 Supervisor/人工确认归属后再生成修复任务。',
};
const STRATEGY_STEP: Record<RepairStrategy, string> = {
  local_fix: '在责任任务工作区本地修复，仅重跑受影响任务与下游检查，再重新集成并执行完整 CI 后进入审核。',
  full_ci_rework: '重新集成候选并重跑完整 CI 必测项；只重跑受影响任务，不重跑无关编码任务。',
  recover_environment: '执行环境恢复并重跑失败检查；环境恢复不产生代码改动。',
  escalate_supervisor: '暂停自动修复，交由限次 Supervisor/人工确认。',
};

const ENVIRONMENT_PATTERNS: readonly RegExp[] = [
  /\binfra[_-]?error\b/i, /\bECONN(?:REFUSED|RESET|ABORTED)\b/, /\bETIMEDOUT\b|\bENOTFOUND\b|\bEAI_AGAIN\b/,
  /\bENOSPC\b|no space left on device/i, /\bOOMKilled\b|out of memory/i, /Cannot connect to the Docker daemon|docker daemon/i,
  /503 Service Unavailable/i, /无法连接|连接超时|网络不可达|环境异常|基础设施故障|服务不可用/,
];
const CONTRACT_PATTERNS: readonly RegExp[] = [
  /contract|契约/i, /schema (?:mismatch|validation)|响应结构|字段缺失|接口不一致|接口字段|breaking change|openapi/i,
  /expected .* (?:response|payload) .* schema/i,
];
const ASSERTION_PATTERNS: readonly RegExp[] = [
  /\bAssertionError\b/i, /\bexpect\(.*\)\.(?:toBe|toEqual|toMatch|toHaveBeenCalled|toStrictEqual)/,
  /\bFAIL\s+.*\.(?:spec|test)\.[cm]?[jt]sx?/i, /测试断言|快照不匹配|snapshot/i,
];
const FRONTEND_TEXT = /\b(frontend|react|tsx|vue)\b|前端/i;
const BACKEND_TEXT = /\b(backend|nestjs|controller|service)\b|后端/i;
const ROLE_CATEGORY: Partial<Record<TaskRole, FailureCategory>> = { frontend: 'frontend', backend: 'backend', qa: 'test' };
const PATH_TOKEN = /(?:apps|packages|src|test|tests|e2e|contracts?)\/[A-Za-z0-9_./@*-]+/g;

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
  if (typeof value !== 'string' || !value || value.length > 300 || value.startsWith('/') || value.includes('\\') || value.includes('\0') || value.includes('*') || value.includes('?')) {
    throw new Error(`Invalid ${label}`);
  }
  if (value.split('/').some((segment) => !segment || segment === '.' || segment === '..')) throw new Error(`Invalid ${label}`);
  return value;
}
function safePaths(value: unknown, label: string, allowEmpty = true): readonly string[] {
  if (!Array.isArray(value) || value.length > 200) throw new Error(`Invalid ${label}`);
  const paths = value.map((item) => safePath(item, label));
  const unique = sorted(paths);
  if (!allowEmpty && !unique.length) throw new Error(`Invalid ${label}`);
  return unique;
}
function checkNames(value: unknown, label: string, allowEmpty = true): readonly string[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error(`Invalid ${label}`);
  const list = sorted(value.map((item) => str(item, CHECK, label)));
  if (!allowEmpty && !list.length) throw new Error(`Invalid ${label}`);
  return list;
}
function acceptanceIds(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error(`Invalid ${label}`);
  return sorted(value.map((item) => str(item, ACCEPTANCE, label)));
}
function extractPaths(textValue: string): string[] {
  const found: string[] = [];
  for (const match of textValue.match(PATH_TOKEN) ?? []) {
    const trimmed = match.replace(/[.,;:)\]'"`]+$/g, '').replace(/\/$/, '');
    try {
      found.push(safePath(trimmed, 'path'));
    } catch {
      // 日志中的通配或占位路径不作为可映射的受影响路径。
    }
  }
  return found;
}
function pathOverlaps(path: string, scope: string): boolean {
  return path === scope || path.startsWith(`${scope}/`) || scope.startsWith(`${path}/`);
}
function reportNameCategory(name: string): { category: FailureCategory; weight: number } | null {
  const value = name.toLowerCase();
  if (/(contract|openapi|schema)/.test(value)) return { category: 'contract', weight: 5 };
  if (/(environment|infra)/.test(value)) return { category: 'environment', weight: 4 };
  if (/(^|[-_.])(frontend|front-end|ui|web)([-_.]|$)/.test(value)) return { category: 'frontend', weight: 3 };
  if (/(^|[-_.])(backend|back-end|server)([-_.]|$)/.test(value)) return { category: 'backend', weight: 3 };
  if (/(^|[-_.])(unit|test|tests|e2e|smoke|integration)([-_.]|$)/.test(value)) return { category: 'test', weight: 2 };
  if (value === 'api' || /(^|[-_.])api([-_.]|$)/.test(value)) return { category: 'backend', weight: 2 };
  return null;
}
function pathCategory(path: string): FailureCategory | null {
  const value = path.toLowerCase();
  if (/(^|\/)(contracts?|openapi|schemas?)\//.test(value) || value.includes('api-contract')) return 'contract';
  if (/^apps\/(admin-web|user-web|[a-z0-9-]+-web)\//.test(value)) return 'frontend';
  if (/^apps\/(rag-api|admin-api|rag-cli|rag-mcp-server)\//.test(value) || /^src\/(modules|providers|common|config|rag|tools)\//.test(value)) return 'backend';
  if (/^(test|tests|e2e)\//.test(value) || /(^|\/)(__tests__|__mocks__)\//.test(value) || /\.(spec|test)\.[cm]?[jt]sx?$/.test(value)) return 'test';
  if (/^packages\/shared\//.test(value)) return 'contract';
  if (/\.(tsx|vue|css|scss)$/.test(value)) return 'frontend';
  return null;
}

export type FailureReport = {
  name: string; status: 'passed' | 'failed' | 'skipped' | 'infra_error'; evidenceId: string;
  output?: string; logUrl?: string; acceptanceIds?: readonly string[]; path?: string;
};
export type FailureLog = {
  evidenceId: string; source: string; text: string; checkName?: string;
  path?: string; acceptanceIds?: readonly string[];
};
export type RepairTaskScope = {
  taskId: string; role: ProductionRole; writePaths: readonly string[];
  acceptanceIds: readonly string[]; checks: readonly string[]; dependsOn?: readonly string[];
};
export type FailureInput = {
  runId: string; candidateDigest: string; checkBatchId: string;
  specDigest?: string; commit?: string; environment?: string;
  reports: readonly FailureReport[]; logs?: readonly FailureLog[];
  tasks?: readonly RepairTaskScope[]; requiredChecks?: readonly string[];
};
export type FailureEvidenceRef = {
  evidenceId: string; kind: 'report' | 'log'; source: string; checkName?: string;
  excerpt?: string; excerptDigest: string; acceptanceIds: readonly string[];
  logUrl?: string; path?: string;
};
export type FailureSignalSource = 'report_status' | 'report_name' | 'path' | 'task_role' | 'log_pattern' | 'log_text';
export type FailureSignal = {
  category: FailureCategory; source: FailureSignalSource;
  detail: string; evidenceIds: readonly string[]; weight: number;
};
export type FailureAttribution = {
  attributionId: string; runId: string; candidateDigest: string; checkBatchId: string;
  specDigest?: string; commit?: string; environment?: string;
  category: FailureCategory; confidence: 'high' | 'medium' | 'low';
  evidenceConflict: boolean; conflicts: readonly string[]; signals: readonly FailureSignal[];
  evidenceRefs: readonly FailureEvidenceRef[]; failedChecks: readonly string[];
  failedEvidenceIds: readonly string[]; affectedPaths: readonly string[];
  affectedAcceptanceIds: readonly string[]; affectedTasks: readonly string[]; digest: string;
};
export type RerunScope = {
  directTaskIds: readonly string[]; taskIds: readonly string[]; checks: readonly string[];
  acceptanceIds: readonly string[]; paths: readonly string[]; unmapped: boolean;
};
export type RepairOrder = {
  orderId: string; attributionId: string; runId: string; candidateDigest: string; checkBatchId: string;
  specDigest?: string; commit?: string; environment?: string;
  category: FailureCategory; strategy: RepairStrategy; summary: string;
  evidenceRefs: readonly FailureEvidenceRef[]; reproductionSteps: readonly string[];
  affectedPaths: readonly string[]; affectedAcceptanceIds: readonly string[];
  affectedTasks: readonly string[]; rerun: RerunScope; requiresFullCi: boolean; digest: string;
};
export type FailureTriage = { attribution: FailureAttribution; order: RepairOrder; digest: string };

function normalizeReports(value: unknown): readonly FailureReport[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error('Invalid failure reports');
  const names = new Set<string>();
  const reports: FailureReport[] = [];
  for (const item of value) {
    assertRecord(item, 'failure report');
    const name = str(item.name, CHECK, 'report name');
    if (names.has(name)) throw new Error(`Duplicate check report ${name}`);
    names.add(name);
    const status = item.status;
    if (status !== 'passed' && status !== 'failed' && status !== 'skipped' && status !== 'infra_error') throw new Error('Invalid report status');
    const report: FailureReport = { name, status, evidenceId: str(item.evidenceId, EVIDENCE, 'report evidenceId') };
    if (item.output !== undefined) report.output = text(item.output, 'report output', 20_000);
    if (item.logUrl !== undefined) {
      report.logUrl = text(item.logUrl, 'report logUrl', 512);
      if (!/^https?:\/\//.test(report.logUrl)) throw new Error('Invalid report logUrl');
    }
    if (item.acceptanceIds !== undefined) report.acceptanceIds = acceptanceIds(item.acceptanceIds, 'report acceptanceIds');
    if (item.path !== undefined) report.path = safePath(item.path, 'report path');
    reports.push(report);
  }
  return reports;
}

function normalizeLogs(value: unknown): readonly FailureLog[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new Error('Invalid failure logs');
  return value.map((item, index) => {
    assertRecord(item, `failure log ${index}`);
    const log: FailureLog = {
      evidenceId: str(item.evidenceId, EVIDENCE, 'log evidenceId'),
      source: text(item.source, 'log source', 160),
      text: text(item.text, 'log text', 20_000),
    };
    if (item.checkName !== undefined) log.checkName = str(item.checkName, CHECK, 'log checkName');
    if (item.path !== undefined) log.path = safePath(item.path, 'log path');
    if (item.acceptanceIds !== undefined) log.acceptanceIds = acceptanceIds(item.acceptanceIds, 'log acceptanceIds');
    return log;
  });
}

function normalizeTasks(value: unknown): readonly RepairTaskScope[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) throw new Error('Invalid repair tasks');
  const ids = new Set<string>();
  const tasks: RepairTaskScope[] = value.map((item, index) => {
    assertRecord(item, `repair task ${index}`);
    const taskId = str(item.taskId, ID, 'taskId');
    if (ids.has(taskId)) throw new Error('Duplicate repair task');
    ids.add(taskId);
    if (!(PRODUCTION_ROLES as readonly string[]).includes(item.role as string)) throw new Error('Invalid repair task role');
    if (item.dependsOn !== undefined && !Array.isArray(item.dependsOn)) throw new Error('Invalid task dependencies');
    return {
      taskId, role: item.role as TaskRole,
      writePaths: safePaths(item.writePaths ?? [], 'task writePaths'),
      acceptanceIds: acceptanceIds(item.acceptanceIds ?? [], 'task acceptanceIds'),
      checks: checkNames(item.checks ?? [], 'task checks'),
      dependsOn: (item.dependsOn ?? []).map((dep) => str(dep, ID, 'task dependency')),
    };
  });
  const known = new Set(tasks.map((task) => task.taskId));
  for (const task of tasks) {
    if (task.dependsOn?.some((dep) => !known.has(dep))) throw new Error('Unknown task dependency');
  }
  return tasks;
}

function normalizeFailureInput(input: FailureInput): FailureInput {
  assertRecord(input, 'failure input');
  const reports = normalizeReports(input.reports);
  const logs = normalizeLogs(input.logs);
  const evidenceIds = new Set<string>();
  for (const item of [...reports, ...logs]) {
    if (evidenceIds.has(item.evidenceId)) throw new Error('Duplicate evidence id');
    evidenceIds.add(item.evidenceId);
  }
  const normalized: FailureInput = {
    runId: str(input.runId, ID, 'runId'),
    candidateDigest: str(input.candidateDigest, HEX64, 'candidateDigest'),
    checkBatchId: str(input.checkBatchId, /^[A-Za-z0-9_.:-]{1,160}$/, 'checkBatchId'),
    reports, logs,
    tasks: normalizeTasks(input.tasks),
  };
  if (input.specDigest !== undefined) normalized.specDigest = str(input.specDigest, HEX64, 'specDigest');
  if (input.commit !== undefined) normalized.commit = str(input.commit, COMMIT, 'commit').toLowerCase();
  if (input.environment !== undefined) normalized.environment = str(input.environment, ENVIRONMENT, 'environment');
  if (input.requiredChecks !== undefined) normalized.requiredChecks = checkNames(input.requiredChecks, 'required checks', false);
  return normalized;
}

/** 只读归因：不做任何写操作，供修复单、Supervisor 与测试直接消费。 */
export function attributeFailure(input: FailureInput): FailureAttribution {
  const obs = normalizeFailureInput(input);
  const failedReports = obs.reports.filter((report) => report.status === 'failed' || report.status === 'infra_error');
  const logs = obs.logs ?? [];
  if (!failedReports.length && !logs.length) throw new Error('No failure evidence');
  const tasks = obs.tasks ?? [];
  const pathSources = new Map<string, Set<string>>();
  const addPath = (path: string, evidenceId: string) => {
    const set = pathSources.get(path) ?? new Set<string>();
    set.add(evidenceId);
    pathSources.set(path, set);
  };
  for (const report of failedReports) {
    if (report.path) addPath(report.path, report.evidenceId);
    for (const path of extractPaths(report.output ?? '')) addPath(path, report.evidenceId);
  }
  for (const log of logs) {
    if (log.path) addPath(log.path, log.evidenceId);
    for (const path of extractPaths(log.text)) addPath(path, log.evidenceId);
  }
  const affectedPaths = [...pathSources.keys()].sort().slice(0, 100);

  const directAcceptance = new Set<string>();
  for (const report of failedReports) for (const item of report.acceptanceIds ?? []) directAcceptance.add(item);
  for (const log of logs) for (const item of log.acceptanceIds ?? []) directAcceptance.add(item);

  const pathMatchedTasks = tasks.filter((task) => affectedPaths.some((path) => task.writePaths.some((scope) => pathOverlaps(path, scope))));
  const acceptanceMatchedTasks = tasks.filter((task) => task.acceptanceIds.some((item) => directAcceptance.has(item)));
  const signals: FailureSignal[] = [];
  const failedIds = failedReports.map((report) => report.evidenceId);

  for (const report of failedReports) {
    if (report.status === 'infra_error') {
      signals.push({ category: 'environment', source: 'report_status', detail: `report ${report.name} status=infra_error`, evidenceIds: [report.evidenceId], weight: 5 });
    }
    const byName = reportNameCategory(report.name);
    if (byName) signals.push({ category: byName.category, source: 'report_name', detail: `report ${report.name}`, evidenceIds: [report.evidenceId], weight: byName.weight });
  }
  for (const log of logs) {
    if (!log.checkName) continue;
    const byName = reportNameCategory(log.checkName);
    if (byName) signals.push({ category: byName.category, source: 'report_name', detail: `log check ${log.checkName}`, evidenceIds: [log.evidenceId], weight: byName.weight });
  }

  const pathCategories = new Map<FailureCategory, { paths: Set<string>; evidenceIds: Set<string> }>();
  for (const path of affectedPaths) {
    const category = pathCategory(path);
    if (!category) continue;
    const entry = pathCategories.get(category) ?? { paths: new Set<string>(), evidenceIds: new Set<string>() };
    entry.paths.add(path);
    for (const evidenceId of pathSources.get(path) ?? []) entry.evidenceIds.add(evidenceId);
    pathCategories.set(category, entry);
  }
  for (const [category, entry] of pathCategories) {
    signals.push({ category, source: 'path', detail: `paths: ${[...entry.paths].slice(0, 5).join(', ')}`, evidenceIds: sorted([...entry.evidenceIds]), weight: 4 });
  }

  const roleSignals = new Map<FailureCategory, { taskIds: Set<string>; evidenceIds: Set<string> }>();
  for (const task of pathMatchedTasks) {
    const category = ROLE_CATEGORY[task.role];
    if (!category) continue;
    const entry = roleSignals.get(category) ?? { taskIds: new Set<string>(), evidenceIds: new Set<string>() };
    entry.taskIds.add(task.taskId);
    for (const [path, sources] of pathSources) {
      if (task.writePaths.some((scope) => pathOverlaps(path, scope))) for (const source of sources) entry.evidenceIds.add(source);
    }
    roleSignals.set(category, entry);
  }
  for (const task of acceptanceMatchedTasks) {
    const category = ROLE_CATEGORY[task.role];
    if (!category) continue;
    const entry = roleSignals.get(category) ?? { taskIds: new Set<string>(), evidenceIds: new Set<string>() };
    entry.taskIds.add(task.taskId);
    for (const item of [...failedReports, ...logs]) {
      if (item.acceptanceIds?.some((id) => task.acceptanceIds.includes(id))) entry.evidenceIds.add(item.evidenceId);
    }
    roleSignals.set(category, entry);
  }
  for (const [category, entry] of roleSignals) {
    signals.push({ category, source: 'task_role', detail: `tasks: ${[...entry.taskIds].sort().join(', ')}`, evidenceIds: sorted([...entry.evidenceIds]), weight: 2 });
  }

  const detectPatterns = (evidenceId: string, content: string) => {
    const envMatch = ENVIRONMENT_PATTERNS.map((pattern) => pattern.exec(content)).find(Boolean);
    if (envMatch) signals.push({ category: 'environment', source: 'log_pattern', detail: `environment: ${envMatch[0].slice(0, 60)}`, evidenceIds: [evidenceId], weight: 4 });
    const contractMatch = CONTRACT_PATTERNS.map((pattern) => pattern.exec(content)).find(Boolean);
    if (contractMatch) signals.push({ category: 'contract', source: 'log_pattern', detail: `contract: ${contractMatch[0].slice(0, 60)}`, evidenceIds: [evidenceId], weight: 4 });
    const assertionMatch = ASSERTION_PATTERNS.map((pattern) => pattern.exec(content)).find(Boolean);
    if (assertionMatch) signals.push({ category: 'test', source: 'log_pattern', detail: `assertion: ${assertionMatch[0].slice(0, 60)}`, evidenceIds: [evidenceId], weight: 1 });
    const frontendMatch = FRONTEND_TEXT.exec(content);
    if (frontendMatch) signals.push({ category: 'frontend', source: 'log_text', detail: `text: ${frontendMatch[0].slice(0, 40)}`, evidenceIds: [evidenceId], weight: 2 });
    const backendMatch = BACKEND_TEXT.exec(content);
    if (backendMatch) signals.push({ category: 'backend', source: 'log_text', detail: `text: ${backendMatch[0].slice(0, 40)}`, evidenceIds: [evidenceId], weight: 2 });
  };
  for (const report of failedReports) detectPatterns(report.evidenceId, report.output ?? '');
  for (const log of logs) detectPatterns(log.evidenceId, log.text);

  const totals = new Map<FailureCategory, number>();
  for (const signal of signals) totals.set(signal.category, (totals.get(signal.category) ?? 0) + signal.weight);
  const strong = new Set(signals.filter((signal) => signal.weight >= 4).map((signal) => signal.category));
  const codeStrong = [...strong].filter((category) => category !== 'environment').sort();
  let category: FailureCategory = 'unknown';
  let confidence: 'high' | 'medium' | 'low' = 'low';
  let evidenceConflict = false;
  const conflicts: string[] = [];
  if (strong.has('contract') && !strong.has('environment')) {
    category = 'contract';
    confidence = 'high';
  } else if (strong.has('environment') && codeStrong.length) {
    evidenceConflict = true;
    conflicts.push(`环境异常与代码类证据并存：${['environment', ...codeStrong].join(' / ')}`);
  } else if (codeStrong.length > 1) {
    evidenceConflict = true;
    conflicts.push(`多个强归属信号冲突：${codeStrong.join(' / ')}`);
  } else {
    const ranked = [...totals.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
    if (ranked.length) {
      const [topCategory, topScore] = ranked[0];
      const second = ranked[1];
      if (second && second[1] === topScore) {
        evidenceConflict = true;
        conflicts.push(`归属证据得分相同：${topCategory} / ${second[0]}`);
      } else if (topScore >= 2) {
        category = topCategory;
        confidence = topScore >= 4 ? 'high' : 'medium';
      }
    }
  }

  // 受影响验收项与任务做闭包：共享验收项或依赖下游的任务一并纳入重跑范围。
  const affectedAcceptance = new Set<string>(directAcceptance);
  const affectedTasks = new Set<string>([...pathMatchedTasks, ...acceptanceMatchedTasks].map((task) => task.taskId));
  for (let round = 0; round <= tasks.length; round += 1) {
    let changed = false;
    for (const task of tasks) {
      if (!affectedTasks.has(task.taskId)) continue;
      for (const item of task.acceptanceIds) if (!affectedAcceptance.has(item)) { affectedAcceptance.add(item); changed = true; }
    }
    for (const task of tasks) {
      if (affectedTasks.has(task.taskId)) continue;
      if (task.acceptanceIds.some((item) => affectedAcceptance.has(item))) { affectedTasks.add(task.taskId); changed = true; }
    }
    if (!changed) break;
  }

  const failedChecks = sorted(failedReports.map((report) => report.name));
  const evidenceRefs: FailureEvidenceRef[] = [
    ...failedReports.map((report): FailureEvidenceRef => ({
      evidenceId: report.evidenceId, kind: 'report', source: report.name, checkName: report.name,
      ...(report.output !== undefined ? { excerpt: report.output.slice(0, 400), excerptDigest: sha256Hex(report.output) } : { excerptDigest: sha256Hex('') }),
      acceptanceIds: report.acceptanceIds ?? [],
      ...(report.logUrl ? { logUrl: report.logUrl } : {}), ...(report.path ? { path: report.path } : {}),
    })),
    ...logs.map((log): FailureEvidenceRef => ({
      evidenceId: log.evidenceId, kind: 'log', source: log.source,
      ...(log.checkName ? { checkName: log.checkName } : {}),
      excerpt: log.text.slice(0, 400), excerptDigest: sha256Hex(log.text),
      acceptanceIds: log.acceptanceIds ?? [], ...(log.path ? { path: log.path } : {}),
    })),
  ].sort((left, right) => left.evidenceId.localeCompare(right.evidenceId));
  const orderedSignals = [...signals].sort((left, right) =>
    left.category === right.category ? (left.source === right.source ? left.detail.localeCompare(right.detail) : left.source.localeCompare(right.source)) : left.category.localeCompare(right.category),
  );
  const body = {
    runId: obs.runId, candidateDigest: obs.candidateDigest, checkBatchId: obs.checkBatchId,
    ...(obs.specDigest ? { specDigest: obs.specDigest } : {}), ...(obs.commit ? { commit: obs.commit } : {}),
    ...(obs.environment ? { environment: obs.environment } : {}),
    category, confidence, evidenceConflict, conflicts: sorted(conflicts), signals: orderedSignals,
    evidenceRefs, failedChecks,
    failedEvidenceIds: sorted([...failedIds, ...logs.map((log) => log.evidenceId)]),
    affectedPaths, affectedAcceptanceIds: sorted([...affectedAcceptance]),
    affectedTasks: sorted([...affectedTasks]),
  };
  const digest = stableDigest('failure-attribution', body);
  return { attributionId: `attribution:${digest.slice(0, 32)}`, ...body, digest };
}

export type RerunScopeInput = {
  affectedPaths: readonly string[];
  affectedAcceptanceIds: readonly string[];
  failedChecks?: readonly string[];
};

/** 只重跑直接受影响任务 + 依赖其产物的下游任务；无关任务不进入范围。 */
export function computeRerunScope(tasksInput: readonly RepairTaskScope[], input: RerunScopeInput): RerunScope {
  const tasks = normalizeTasks(tasksInput);
  assertRecord(input, 'rerun scope input');
  const paths = safePaths(input.affectedPaths, 'affected paths');
  const acceptances = acceptanceIds(input.affectedAcceptanceIds, 'affected acceptanceIds');
  const failedChecks = checkNames(input.failedChecks ?? [], 'failed checks');
  const direct = tasks.filter((task) =>
    task.writePaths.some((scope) => paths.some((path) => pathOverlaps(path, scope))) || task.acceptanceIds.some((item) => acceptances.includes(item)),
  );
  if (!direct.length) {
    return { directTaskIds: [], taskIds: [], checks: failedChecks, acceptanceIds: acceptances, paths, unmapped: true };
  }
  const selected = new Set(direct.map((task) => task.taskId));
  for (let round = 0; round <= tasks.length; round += 1) {
    let changed = false;
    for (const task of tasks) {
      if (selected.has(task.taskId)) continue;
      if ((task.dependsOn ?? []).some((dep) => selected.has(dep))) { selected.add(task.taskId); changed = true; }
    }
    if (!changed) break;
  }
  const affected = tasks.filter((task) => selected.has(task.taskId));
  return {
    directTaskIds: direct.map((task) => task.taskId).sort(),
    taskIds: [...selected].sort(),
    checks: sorted([...failedChecks, ...affected.flatMap((task) => [...task.checks])]),
    acceptanceIds: sorted([...acceptances, ...affected.flatMap((task) => [...task.acceptanceIds])]),
    paths, unmapped: false,
  };
}

export function decideRepairStrategy(attribution: FailureAttribution, rerun: RerunScope): RepairStrategy {
  if (attribution.evidenceConflict || attribution.category === 'unknown') return 'escalate_supervisor';
  if (attribution.category === 'environment') return 'recover_environment';
  if (!attribution.affectedTasks.length || rerun.unmapped || !rerun.directTaskIds.length) return 'escalate_supervisor';
  if (attribution.category === 'contract') return 'full_ci_rework';
  const local = attribution.failedChecks.length > 0 && attribution.failedChecks.every((check) => (LOCAL_FIX_CHECKS as readonly string[]).includes(check));
  return local && rerun.directTaskIds.length === 1 ? 'local_fix' : 'full_ci_rework';
}

/** 仅当策略为 escalate_supervisor 时给出原因；明确归因不产生 Supervisor 触发。 */
export function escalationReasonFor(attribution: FailureAttribution, strategy: RepairStrategy): RepairEscalationReason | null {
  if (strategy !== 'escalate_supervisor') return null;
  if (attribution.evidenceConflict) return 'evidence_conflict';
  if (attribution.category === 'unknown') return 'attribution_unclear';
  return 'ownership_unclear';
}

export type BuildRepairOrderOptions = { tasks?: readonly RepairTaskScope[]; requiredChecks?: readonly string[] };

/** 生成带复现步骤的修复单；rerun 为最小范围，requiresFullCi 表示最终仍需完整 CI 放行。 */
export function buildRepairOrder(attribution: FailureAttribution, options: BuildRepairOrderOptions = {}): RepairOrder {
  assertRecord(attribution, 'failure attribution');
  assertRecord(options, 'repair order options');
  const tasks = normalizeTasks(options.tasks);
  const requiredChecks = options.requiredChecks === undefined ? undefined : checkNames(options.requiredChecks, 'required checks', false);
  const computed = computeRerunScope(tasks, {
    affectedPaths: attribution.affectedPaths, affectedAcceptanceIds: attribution.affectedAcceptanceIds, failedChecks: attribution.failedChecks,
  });
  const strategy = decideRepairStrategy(attribution, computed);
  let rerun = computed;
  if (strategy === 'recover_environment') {
    rerun = { directTaskIds: [], taskIds: [], checks: requiredChecks ?? attribution.failedChecks, acceptanceIds: attribution.affectedAcceptanceIds, paths: attribution.affectedPaths, unmapped: false };
  } else if (strategy === 'full_ci_rework' && requiredChecks) {
    rerun = { ...computed, checks: requiredChecks };
  }
  const checksLabel = attribution.failedChecks.length ? attribution.failedChecks.join('、') : '未知';
  const tasksLabel = attribution.affectedTasks.length ? attribution.affectedTasks.join('、') : '未映射';
  const summary = `${CATEGORY_LABEL[attribution.category]}失败：检查 ${checksLabel}；归属任务 ${tasksLabel}；处理：${STRATEGY_LABEL[strategy]}。`;
  const evidenceIds = attribution.evidenceRefs.map((ref) => ref.evidenceId);
  const steps = [
    `检出候选 ${attribution.commit ?? attribution.candidateDigest.slice(0, 12)}，核对检查批次 ${attribution.checkBatchId}${attribution.environment ? `（环境 ${attribution.environment}）` : ''}。`,
    attribution.failedChecks.length ? `在相同环境重跑失败检查：${attribution.failedChecks.join('、')}。` : '按失败日志重放对应步骤。',
    `查看证据：${evidenceIds.slice(0, 5).join('、')}${evidenceIds.length > 5 ? ` 等 ${evidenceIds.length} 项` : ''}。`,
    CATEGORY_STEP[attribution.category],
    STRATEGY_STEP[strategy],
  ];
  const body = {
    attributionId: attribution.attributionId, runId: attribution.runId, candidateDigest: attribution.candidateDigest, checkBatchId: attribution.checkBatchId,
    ...(attribution.specDigest ? { specDigest: attribution.specDigest } : {}),
    ...(attribution.commit ? { commit: attribution.commit } : {}),
    ...(attribution.environment ? { environment: attribution.environment } : {}),
    category: attribution.category, strategy, summary, evidenceRefs: attribution.evidenceRefs, reproductionSteps: steps,
    affectedPaths: attribution.affectedPaths, affectedAcceptanceIds: attribution.affectedAcceptanceIds,
    affectedTasks: attribution.affectedTasks, rerun, requiresFullCi: strategy !== 'escalate_supervisor',
  };
  const digest = stableDigest('repair-order', body);
  return { orderId: `repair-order:${digest.slice(0, 32)}`, ...body, digest };
}

export function triageFailure(input: FailureInput): FailureTriage {
  const attribution = attributeFailure(input);
  const order = buildRepairOrder(attribution, { tasks: input.tasks, requiredChecks: input.requiredChecks });
  return { attribution, order, digest: stableDigest('failure-triage', { attribution: attribution.digest, order: order.digest }) };
}

// ---------------------------------------------------------------------------
// 幂等修复批次、历史、预算、轮次与停滞
// ---------------------------------------------------------------------------

export type RepairPolicy = { maxRounds: number; maxBatches: number; stagnationLimit: number };
export type RepairBatch = {
  batchId: string; batchKey: string; runId: string; candidateDigest: string; checkBatchId: string;
  round: number; sequence: number; category: FailureCategory; strategy: RepairStrategy;
  failureSignature: string; status: 'queued' | 'resolved'; order: RepairOrder; digest: string;
};
export type RepairEscalation = {
  escalationId: string; batchKey: string; reason: RepairEscalationReason; message: string;
  failureSignature?: string; sequence: number; digest: string;
};
export type RepairState = {
  version: 1; runId: string; policy: RepairPolicy;
  batches: readonly RepairBatch[]; escalations: readonly RepairEscalation[]; digest: string;
};
export type RepairDecision =
  | { outcome: 'enter_review'; state: RepairState; resolvedBatchIds: readonly string[]; decisionId: string }
  | { outcome: 'repair_queued'; state: RepairState; batch: RepairBatch; order: RepairOrder; decisionId: string }
  | { outcome: 'duplicate'; state: RepairState; batch: RepairBatch; decisionId: string }
  | { outcome: 'escalated'; state: RepairState; escalation: RepairEscalation; order?: RepairOrder; duplicate: boolean; decisionId: string }
  | { outcome: 'incomplete'; state: RepairState; missingChecks: readonly string[]; decisionId: string };

function normalizePolicy(policy: RepairPolicy): RepairPolicy {
  assertRecord(policy, 'repair policy');
  const keys = ['maxRounds', 'maxBatches', 'stagnationLimit'];
  if (Object.keys(policy).some((key) => !keys.includes(key))) throw new Error('Invalid repair policy');
  for (const key of keys) {
    const value = policy[key as keyof RepairPolicy];
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`Invalid repair policy ${key}`);
  }
  return { maxRounds: policy.maxRounds, maxBatches: policy.maxBatches, stagnationLimit: policy.stagnationLimit };
}

function stateBody(state: Pick<RepairState, 'runId' | 'policy' | 'batches' | 'escalations'>) {
  return { version: 1 as const, runId: state.runId, policy: state.policy, batches: state.batches, escalations: state.escalations };
}
function withRepairState(state: RepairState, patch: Partial<Pick<RepairState, 'batches' | 'escalations'>>): RepairState {
  const body = stateBody({ ...state, ...patch });
  return { ...body, digest: stableDigest('repair-state', body) };
}
function assertRepairState(state: RepairState): void {
  assertRecord(state, 'repair state');
  if (state.version !== 1 || typeof state.runId !== 'string' || !Array.isArray(state.batches) || !Array.isArray(state.escalations)) throw new Error('Invalid repair state');
  const policy = normalizePolicy(state.policy);
  if (stableDigest('repair-state', stateBody({ ...state, policy })) !== state.digest) throw new Error('Repair state digest mismatch');
}

export function createRepairState(input: { runId: string; policy: RepairPolicy }): RepairState {
  assertRecord(input, 'repair state input');
  const runId = str(input.runId, ID, 'runId');
  const body = { version: 1 as const, runId, policy: normalizePolicy(input.policy), batches: [], escalations: [] };
  return { ...body, digest: stableDigest('repair-state', body) };
}

/** 幂等键只由 run/candidate/checkBatch 决定；重复失败回调命中同一批，不会重复排队。 */
export function repairBatchKey(runId: string, candidateDigest: string, checkBatchId: string): string {
  return sha256Hex(`repair-batch-key\n${canonicalJson({ runId, candidateDigest, checkBatchId })}`);
}

export function failureSignature(attribution: FailureAttribution): string {
  return stableDigest('failure-signature', {
    category: attribution.category, evidenceConflict: attribution.evidenceConflict, failedChecks: attribution.failedChecks,
    affectedTasks: attribution.affectedTasks, affectedPaths: attribution.affectedPaths, affectedAcceptanceIds: attribution.affectedAcceptanceIds,
  });
}

function sealBatch(body: Omit<RepairBatch, 'digest'>): RepairBatch {
  const clean: Omit<RepairBatch, 'digest'> = {
    batchId: body.batchId, batchKey: body.batchKey, runId: body.runId, candidateDigest: body.candidateDigest,
    checkBatchId: body.checkBatchId, round: body.round, sequence: body.sequence, category: body.category,
    strategy: body.strategy, failureSignature: body.failureSignature, status: body.status, order: body.order,
  };
  return { ...clean, digest: stableDigest('repair-batch', clean) };
}
function sealEscalation(body: Omit<RepairEscalation, 'digest'>): RepairEscalation {
  return { ...body, digest: stableDigest('repair-escalation', body) };
}
function makeDecisionId(outcome: RepairDecision['outcome'], state: RepairState, extra: string): string {
  return `repair-decision:${stableDigest('repair-decision', { outcome, state: state.digest, extra }).slice(0, 32)}`;
}
function escalationRecord(batchKey: string, reason: RepairEscalationReason, message: string, signature: string, sequence: number): RepairEscalation {
  const idPart = stableDigest('repair-escalation-id', { batchKey, reason, sequence }).slice(0, 24);
  return sealEscalation({ escalationId: `escalation:${idPart}`, batchKey, reason, message, failureSignature: signature, sequence });
}

/**
 * 应用一次 check 结果：
 * - 全部通过（含最后一轮）→ enter_review，并关闭 queued 批次；不受轮次/预算上限影响。
 * - 有失败 → 按 run/candidate/checkBatch 幂等登记；重复回调返回 duplicate。
 * - 归属冲突/不清 → 升级 Supervisor；超出预算/轮次/停滞 → 升级人工，不生成新批次。
 */
export function applyCheckResult(state: RepairState, observation: FailureInput): RepairDecision {
  assertRepairState(state);
  const obs = normalizeFailureInput(observation);
  if (!obs.reports.length) throw new Error('No check reports');
  if (obs.runId !== state.runId) throw new Error('Check observation runId does not match repair state');
  const failedReports = obs.reports.filter((report) => report.status === 'failed' || report.status === 'infra_error');
  const skipped = obs.reports.filter((report) => report.status === 'skipped');
  const logs = obs.logs ?? [];
  if (!failedReports.length && !logs.length) {
    const missingChecks = sorted([
      ...(obs.requiredChecks ?? []).filter((name) => !obs.reports.some((report) => report.name === name)),
      ...skipped.map((report) => report.name),
    ]);
    if (missingChecks.length) {
      return { outcome: 'incomplete', state, missingChecks, decisionId: makeDecisionId('incomplete', state, missingChecks.join(',')) };
    }
    const open = state.batches.filter((batch) => batch.status === 'queued');
    const batches = open.length ? state.batches.map((batch) => batch.status === 'queued' ? sealBatch({ ...batch, status: 'resolved' }) : batch) : state.batches;
    const next = open.length ? withRepairState(state, { batches }) : state;
    const resolvedBatchIds = open.map((batch) => batch.batchId).sort();
    return { outcome: 'enter_review', state: next, resolvedBatchIds, decisionId: makeDecisionId('enter_review', next, resolvedBatchIds.join(',')) };
  }

  const batchKey = repairBatchKey(obs.runId, obs.candidateDigest, obs.checkBatchId);
  const existing = state.batches.find((batch) => batch.batchKey === batchKey);
  if (existing) return { outcome: 'duplicate', state, batch: existing, decisionId: makeDecisionId('duplicate', state, existing.batchId) };
  const previousEscalation = state.escalations.find((item) => item.batchKey === batchKey);
  if (previousEscalation) {
    return { outcome: 'escalated', state, escalation: previousEscalation, duplicate: true, decisionId: makeDecisionId('escalated', state, previousEscalation.escalationId) };
  }

  const attribution = attributeFailure(obs);
  const order = buildRepairOrder(attribution, { tasks: obs.tasks, requiredChecks: obs.requiredChecks });
  const signature = failureSignature(attribution);
  const escalate = (reason: RepairEscalationReason, message: string): RepairDecision => {
    const escalation = escalationRecord(batchKey, reason, message, signature, state.escalations.length + 1);
    const next = withRepairState(state, { escalations: [...state.escalations, escalation] });
    return { outcome: 'escalated', state: next, escalation, order, duplicate: false, decisionId: makeDecisionId('escalated', next, escalation.escalationId) };
  };
  const conflictReason = escalationReasonFor(attribution, order.strategy);
  if (conflictReason) {
    const detail = attribution.conflicts.length ? ` 冲突：${attribution.conflicts.join('；')}` : '';
    return escalate(conflictReason, `${order.summary}${detail}`);
  }

  const nextRound = state.batches.length + 1;
  if (state.batches.length >= state.policy.maxBatches) {
    return escalate('budget_exhausted', `修复批次预算耗尽：已生成 ${state.batches.length}/${state.policy.maxBatches} 批。`);
  }
  if (nextRound > state.policy.maxRounds) {
    return escalate('round_limit', `修复轮次耗尽：下一轮 ${nextRound} 超过 maxRounds=${state.policy.maxRounds}。`);
  }
  let trailing = 0;
  for (let index = state.batches.length - 1; index >= 0; index -= 1) {
    if (state.batches[index].failureSignature !== signature) break;
    trailing += 1;
  }
  if (trailing >= state.policy.stagnationLimit) {
    return escalate('stagnation', `连续 ${trailing} 轮失败签名相同（stagnationLimit=${state.policy.stagnationLimit}），判定停滞。`);
  }

  const batch = sealBatch({
    batchId: `repair:${batchKey.slice(0, 32)}`, batchKey, runId: obs.runId, candidateDigest: obs.candidateDigest,
    checkBatchId: obs.checkBatchId, round: nextRound, sequence: state.batches.length + 1,
    category: attribution.category, strategy: order.strategy, failureSignature: signature, status: 'queued', order,
  });
  const next = withRepairState(state, { batches: [...state.batches, batch] });
  return { outcome: 'repair_queued', state: next, batch, order, decisionId: makeDecisionId('repair_queued', next, batch.batchId) };
}
