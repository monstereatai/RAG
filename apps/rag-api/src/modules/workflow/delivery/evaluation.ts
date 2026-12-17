/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, no-control-regex */
/**
 * P2.14 回归与对照评测（独立纯模块）。
 *
 * - 场景目录覆盖：小变更、复杂需求、跨前后端、契约冲突、组合失败、Worker 中断、回调重复、
 *   权限撤销、过期候选、重试上限、取消竞争。
 * - 单 Worker vs 多 Worker 对照只接受同一输入、基线提交、验收标准、预算、证据级别与 trial 数量；
 *   公平性校验不通过时拒绝汇总。汇总只做确定性计算（成功率/耗时/费用/返工次数），无时钟、无随机。
 * - 证据严格区分 simulated（模拟/测试数据）与 real（真实集成执行记录），分开聚合、分开出报告。
 * - Markdown 报告给出汇总、场景覆盖矩阵、分场景明细、复核步骤与明确未验证项。
 *
 * 边界：本模块只处理已记录的对照数据，不执行测试/Worker/CI/部署，也不能伪造 real 证据；
 * real 证据是否存在由调用方提供的 evidenceKind 与 evidenceRefs 决定。
 */
import { createHash } from 'node:crypto';

export const EVALUATION_SCENARIO_IDS = [
  'small_change', 'complex_requirement', 'cross_stack', 'contract_conflict', 'combined_failure',
  'worker_interruption', 'duplicate_callback', 'permission_revocation', 'expired_candidate',
  'retry_limit', 'cancellation_race',
] as const;
export type EvaluationScenarioId = (typeof EVALUATION_SCENARIO_IDS)[number];

export const EVALUATION_ARMS = ['single_worker', 'multi_worker'] as const;
export type EvaluationArm = (typeof EVALUATION_ARMS)[number];

export const EVALUATION_EVIDENCE_KINDS = ['simulated', 'real'] as const;
export type EvaluationEvidenceKind = (typeof EVALUATION_EVIDENCE_KINDS)[number];

export const EVALUATION_FAILURE_KINDS = [
  'none', 'code', 'test', 'contract', 'environment', 'permission', 'budget', 'timeout',
  'cancelled', 'conflict', 'unknown',
] as const;
export type EvaluationFailureKind = (typeof EVALUATION_FAILURE_KINDS)[number];

export interface EvaluationScenario {
  scenarioId: EvaluationScenarioId;
  title: string;
  category: 'change' | 'integration' | 'failure' | 'recovery' | 'security' | 'concurrency';
  description: string;
  risk: string;
  requiredAssertions: readonly string[];
  verificationSteps: readonly string[];
  realEvidenceRequirement: string;
}

export const EVALUATION_SCENARIOS: readonly EvaluationScenario[] = Object.freeze([
  {
    scenarioId: 'small_change', title: '小变更', category: 'change',
    description: '单文件或低风险改动，默认单执行者，不强行拆分。',
    risk: '过度拆分、越界写入、把本地检查误当独立 CI。',
    requiredAssertions: ['默认单 Worker，不创建多余编码 Agent', '写入范围受控', '候选 digest 与独立 CI 报告一致'],
    verificationSteps: ['以基线提交创建小范围改动任务', '核对变更计划只有 1 个 Worker', '核对候选与 CI 报告绑定同一 digest'],
    realEvidenceRequirement: '真实仓库上的小范围改动 + 独立 CI 通过记录',
  },
  {
    scenarioId: 'complex_requirement', title: '复杂需求', category: 'change',
    description: '多验收项、多模块需求；拆分需有依据并列出依赖。',
    risk: '无依据拆分、依赖缺失或成环、验收项与测试用例漏映射。',
    requiredAssertions: ['拆分依据非空且可解释', '依赖为无环 DAG', '验收项、测试用例与证据映射齐全'],
    verificationSteps: ['准备含多个独立验收项的需求', '校验计划拆分依据与依赖', '逐项核对验收项到检查报告的映射'],
    realEvidenceRequirement: '真实需求从规划到业务验收的完整记录',
  },
  {
    scenarioId: 'cross_stack', title: '跨前后端', category: 'integration',
    description: '共享契约冻结后前后端并行，组合成唯一候选。',
    risk: '契约未冻结就并行、写入范围重叠、组合后重复候选。',
    requiredAssertions: ['契约先由单任务更新并冻结', '前后端在独立工作区并行', '仅生成一个组合候选并在组合版本跑独立 CI'],
    verificationSteps: ['先更新共享类型/契约并冻结', '并行派发前端与后端任务', '组合提交后核对唯一候选与 CI batch'],
    realEvidenceRequirement: '真实前后端分支 + 组合候选 + 组合 CI 报告',
  },
  {
    scenarioId: 'contract_conflict', title: '契约冲突', category: 'integration',
    description: '前后端字段或错误语义冲突时必须阻断交付并给出归属。',
    risk: '冲突被静默覆盖、错误放行候选、重复返工无责任方。',
    requiredAssertions: ['检测到契约冲突并阻断审批/交付', '冲突证据与责任归属可追溯', '冲突候选不得被标记为通过'],
    verificationSteps: ['构造前后端字段语义不一致的变更', '核对冲突识别、告警与阻断状态', '核对只重跑责任方任务'],
    realEvidenceRequirement: '真实冲突变更的阻断记录与责任归属证据',
  },
  {
    scenarioId: 'combined_failure', title: '组合失败', category: 'failure',
    description: '单任务各自通过，但组合版本失败时必须阻止交付。',
    risk: '用单任务通过替代组合通过、失败归因错误、修复范围失控。',
    requiredAssertions: ['组合候选执行独立 CI', '单任务通过不替代组合通过', '失败归因与局部修复定向到受影响任务'],
    verificationSteps: ['让两个单任务分别通过本地检查', '在组合候选执行独立 CI 触发失败', '核对阻止交付与定向修复记录'],
    realEvidenceRequirement: '真实组合失败 CI 日志、归因与局部返工记录',
  },
  {
    scenarioId: 'worker_interruption', title: 'Worker 中断', category: 'recovery',
    description: 'Worker 在租约/心跳窗口中断后恢复，不产生重复副作用。',
    risk: '迟到 Worker 覆盖新状态、恢复后跳过权限/版本校验、重复提交候选。',
    requiredAssertions: ['中断后任务可恢复', '旧 Worker 迟到回写被拒绝', '同一任务只产生一次有效副作用'],
    verificationSteps: ['在编码过程中终止 Worker', '重启/重新派发并核对租约与心跳', '核对候选与提交只产生一次'],
    realEvidenceRequirement: '真实进程中断与恢复后的状态、候选与证据记录',
  },
  {
    scenarioId: 'duplicate_callback', title: '回调重复', category: 'integration',
    description: 'CI 或部署回调重复、乱序、旧批次重放时只处理一次。',
    risk: '重复回调触发多次部署/修复、旧批次通过覆盖当前候选。',
    requiredAssertions: ['重复回调只处理一次', '旧批次与旧候选回调被拒绝', '重放不产生新的写操作'],
    verificationSteps: ['对同一回调重复投递并改变顺序', '混入旧批次/旧候选事件', '核对事件去重、过期拒绝与只读回放'],
    realEvidenceRequirement: '真实回调重复投递与去重结果记录',
  },
  {
    scenarioId: 'permission_revocation', title: '权限撤销', category: 'security',
    description: '运行中撤销权限后工具调用被拦截，且不能因恢复而扩大授权。',
    risk: '撤权后仍执行工具、恢复时重新获得初始未授权能力、误判任务完成。',
    requiredAssertions: ['撤权后工具调用被拒绝', '恢复不扩大初始授权', '无权限产物不得判定为验收通过'],
    verificationSteps: ['在任务执行中撤销工具/项目权限', '核对受控工具调用失败分类', '核对任务进入阻塞/人工而非完成'],
    realEvidenceRequirement: '真实权限变更、拦截日志与恢复后授权交集记录',
  },
  {
    scenarioId: 'expired_candidate', title: '过期候选', category: 'security',
    description: '基线、契约或候选变化后，旧检查与旧审批立即失效。',
    risk: '过期候选仍被部署/验收、旧检查报告被复用、审计历史丢失。',
    requiredAssertions: ['旧候选/旧检查/旧审批失效', '过期候选不能部署或验收', '保留旧版本供审计'],
    verificationSteps: ['候选通过后修改基线或契约', '核对旧候选与旧报告失效', '尝试对过期候选部署/验收并确认被拒绝'],
    realEvidenceRequirement: '真实基线/契约变更后的失效与拒绝记录',
  },
  {
    scenarioId: 'retry_limit', title: '重试上限', category: 'failure',
    description: '失败修复按轮次与预算限次，达到上限转人工；最后一轮通过仍应送审。',
    risk: '无限重试、重复失败生成多批修复、最后一轮通过被误判为阻塞。',
    requiredAssertions: ['达到最大轮次后停止自动修复', '重复失败只登记一个修复批次', '最后一轮通过仍进入审核'],
    verificationSteps: ['连续注入同类失败直至达到上限', '核对修复批次唯一与预算消耗', '让最后一轮通过并核对进入审核'],
    realEvidenceRequirement: '真实失败轮次、修复批次与人工接管记录',
  },
  {
    scenarioId: 'cancellation_race', title: '取消竞争', category: 'concurrency',
    description: '取消与完成/回调并发时终态唯一，迟到事件不能推进运行。',
    risk: '取消后被迟到成功回调覆盖、终态冲突无告警、重复副作用。',
    requiredAssertions: ['取消后迟到成功回调不改变终态', '取消与完成竞争得到唯一终态', '终态冲突被记录并可只读回放'],
    verificationSteps: ['在任务收口前触发取消并并发投递完成回调', '核对终态唯一且迟到事件被拒绝', '核对冲突告警与回放时间线'],
    realEvidenceRequirement: '真实并发取消场景的终态、告警与回放记录',
  },
] satisfies readonly EvaluationScenario[]);

export type EvaluationErrorCode =
  | 'INVALID_SCENARIO' | 'INVALID_INPUT' | 'INVALID_RUN' | 'INVALID_COMPARISON'
  | 'UNFAIR_COMPARISON' | 'DUPLICATE_COMPARISON' | 'COMPARISON_CONFLICT' | 'INVALID_REPORT';

export class EvaluationError extends Error {
  constructor(readonly code: EvaluationErrorCode, message: string) {
    super(message);
    this.name = 'EvaluationError';
  }
}

function fail(code: EvaluationErrorCode, message: string): never {
  throw new EvaluationError(code, message);
}

// --- 基础工具 ------------------------------------------------------------------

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

function canonicalJson(value: unknown): string {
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
const SAFE_COMMIT = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/;
const SAFE_HEX64 = /^[0-9a-f]{64}$/;
const CANONICAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

function text(value: unknown, field: string, max = 1000, code: EvaluationErrorCode = 'INVALID_INPUT'): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || CONTROL.test(value)) fail(code, `${field} must be a non-empty string up to ${max} chars`);
  return value;
}

function isKnownScenario(value: unknown): value is EvaluationScenarioId {
  return typeof value === 'string' && (EVALUATION_SCENARIO_IDS as readonly string[]).includes(value);
}

function scenarioOf(scenarioId: EvaluationScenarioId): EvaluationScenario {
  return EVALUATION_SCENARIOS.find((scenario) => scenario.scenarioId === scenarioId)!;
}

function timestampOf(value: unknown, field: string, code: EvaluationErrorCode): string {
  if (typeof value !== 'string' || value.length !== 24 || !CANONICAL_TIMESTAMP.test(value)) fail(code, `${field} must be a canonical UTC ISO-8601 timestamp`);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) fail(code, `${field} is not a valid timestamp`);
  return value;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// --- 输入、预算与对照数据结构 -----------------------------------------------------

export interface EvaluationBudget {
  maxCostUsd: number;
  maxDurationMs: number;
  maxRetries: number;
  maxTokens: number;
}

export interface EvaluationInput {
  requirement: string;
  baselineCommit: string;
  acceptanceIds: readonly string[];
  budget: EvaluationBudget;
}

export interface EvaluationRunInput {
  runId: string;
  success: boolean;
  durationMs: number;
  costUsd: number;
  reworkCount: number;
  retries?: number;
  failureKind?: EvaluationFailureKind;
  candidateDigest?: string;
  commit?: string;
  evidenceRefs?: readonly string[];
  notes?: string;
}

export interface EvaluationRun extends EvaluationRunInput {
  trialIndex: number;
  arm: EvaluationArm;
  scenarioId: EvaluationScenarioId;
  inputDigest: string;
  baselineCommit: string;
  evidenceKind: EvaluationEvidenceKind;
}

export interface EvaluationArmSpec {
  arm: EvaluationArm;
  input: EvaluationInput;
  evidenceKind: EvaluationEvidenceKind;
  runs: readonly EvaluationRun[];
}

export interface EvaluationComparison {
  comparisonId: string;
  scenarioId: EvaluationScenarioId;
  singleWorker: EvaluationArmSpec;
  multiWorker: EvaluationArmSpec;
}

export interface BuildComparisonInput {
  scenarioId: EvaluationScenarioId;
  input: EvaluationInput;
  evidenceKind: EvaluationEvidenceKind;
  singleWorker: readonly EvaluationRunInput[];
  multiWorker: readonly EvaluationRunInput[];
  comparisonId?: string;
}

function nonNegative(value: unknown, field: string, integer: boolean): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e12 || (integer && !Number.isSafeInteger(value))) {
    fail('INVALID_INPUT', `${field} must be a ${integer ? 'safe integer' : 'finite number'} >= 0`);
  }
  return value;
}

function normalizeInput(raw: unknown): EvaluationInput {
  if (!isRecord(raw)) fail('INVALID_INPUT', 'input must be an object');
  const requirement = text(raw.requirement, 'input.requirement', 4000);
  const baselineCommit = text(raw.baselineCommit, 'input.baselineCommit', 160);
  if (!SAFE_COMMIT.test(baselineCommit)) fail('INVALID_INPUT', 'input.baselineCommit is not a valid commit/ref');
  if (!Array.isArray(raw.acceptanceIds) || raw.acceptanceIds.length === 0 || raw.acceptanceIds.length > 128) fail('INVALID_INPUT', 'input.acceptanceIds must be non-empty');
  const acceptanceIds = raw.acceptanceIds.map((item, index) => text(item, `input.acceptanceIds[${index}]`, 128));
  if (new Set(acceptanceIds).size !== acceptanceIds.length) fail('INVALID_INPUT', 'input.acceptanceIds must be unique');
  if (!isRecord(raw.budget)) fail('INVALID_INPUT', 'input.budget must be an object');
  const b = raw.budget;
  return {
    requirement, baselineCommit, acceptanceIds: [...acceptanceIds].sort(),
    budget: {
      maxCostUsd: nonNegative(b.maxCostUsd, 'input.budget.maxCostUsd', false),
      maxDurationMs: nonNegative(b.maxDurationMs, 'input.budget.maxDurationMs', true),
      maxRetries: nonNegative(b.maxRetries, 'input.budget.maxRetries', true),
      maxTokens: nonNegative(b.maxTokens, 'input.budget.maxTokens', true),
    },
  };
}

function inputDigestOf(scenarioId: EvaluationScenarioId, input: EvaluationInput): string {
  return sha256(canonicalJson({ scenarioId, ...input, acceptanceIds: [...input.acceptanceIds].sort() }));
}

/** 场景 + 输入 + 基线 + 验收项 + 预算的稳定指纹；排序消除验收项顺序差异。 */
export function evaluationInputDigest(scenarioId: EvaluationScenarioId, input: EvaluationInput): string {
  if (!isKnownScenario(scenarioId)) fail('INVALID_SCENARIO', `unknown scenario: ${String(scenarioId)}`);
  return inputDigestOf(scenarioId, normalizeInput(input));
}

function runProblem(run: unknown): string | null {
  if (!isRecord(run)) return 'run must be an object';
  if (typeof run.runId !== 'string' || !SAFE_ID.test(run.runId)) return 'runId invalid';
  if (!Number.isSafeInteger(run.trialIndex) || (run.trialIndex as number) < 0) return 'trialIndex invalid';
  if (typeof run.success !== 'boolean') return 'success must be boolean';
  if (!Number.isSafeInteger(run.durationMs) || (run.durationMs as number) < 0 || (run.durationMs as number) > 86_400_000) return 'durationMs invalid';
  if (typeof run.costUsd !== 'number' || !Number.isFinite(run.costUsd) || run.costUsd < 0 || run.costUsd > 1_000_000) return 'costUsd invalid';
  if (!Number.isSafeInteger(run.reworkCount) || (run.reworkCount as number) < 0) return 'reworkCount invalid';
  if (run.retries !== undefined && (!Number.isSafeInteger(run.retries) || (run.retries as number) < 0)) return 'retries invalid';
  if (run.failureKind !== undefined && (typeof run.failureKind !== 'string' || !(EVALUATION_FAILURE_KINDS as readonly string[]).includes(run.failureKind))) return 'failureKind invalid';
  if (run.candidateDigest !== undefined && (typeof run.candidateDigest !== 'string' || !SAFE_HEX64.test(run.candidateDigest))) return 'candidateDigest invalid';
  if (run.commit !== undefined && (typeof run.commit !== 'string' || !SAFE_COMMIT.test(run.commit))) return 'commit invalid';
  if (run.evidenceRefs !== undefined && (!Array.isArray(run.evidenceRefs) || run.evidenceRefs.length > 64 || run.evidenceRefs.some((ref) => typeof ref !== 'string' || !ref.trim() || ref.length > 512))) return 'evidenceRefs invalid';
  if (run.notes !== undefined && (typeof run.notes !== 'string' || run.notes.length > 1000)) return 'notes invalid';
  return null;
}

// --- 公平性校验 ------------------------------------------------------------------

export type FairnessViolationCode =
  | 'invalid_comparison' | 'unknown_scenario' | 'invalid_input' | 'invalid_run' | 'arm_mismatch'
  | 'evidence_kind_mismatch' | 'input_mismatch' | 'baseline_mismatch' | 'acceptance_mismatch'
  | 'budget_mismatch' | 'empty_runs' | 'trial_count_mismatch' | 'trial_index_mismatch'
  | 'duplicate_run_id' | 'duplicate_trial' | 'run_mismatch';

export interface FairnessViolation { code: FairnessViolationCode; message: string }
export interface FairnessCheck {
  fair: boolean;
  inputDigest: string | null;
  violations: readonly FairnessViolation[];
  checks: readonly string[];
}

const FAIRNESS_CHECKS = ['scenario', 'arm_labels', 'evidence_kind', 'input', 'baseline', 'acceptance', 'budget',
  'trial_count', 'trial_index', 'unique_run_ids', 'run_bindings'] as const;

/**
 * 两臂必须来自同一场景、同一输入/基线/验收项/预算、同一证据级别、相同 trial 数，
 * 且每个 run 绑定该臂输入 digest 与基线。返回违规列表而不是抛错，方便调用方展示原因。
 */
export function validateComparisonFairness(comparison: EvaluationComparison): FairnessCheck {
  const violations: FairnessViolation[] = [];
  const add = (code: FairnessViolationCode, message: string): void => { violations.push({ code, message }); };
  const finish = (inputDigest: string | null): FairnessCheck =>
    deepFreeze({ fair: violations.length === 0, inputDigest, violations, checks: [...FAIRNESS_CHECKS] });
  if (!isRecord(comparison)) { add('invalid_comparison', 'comparison must be an object'); return finish(null); }
  const scenarioId = comparison.scenarioId;
  const scenarioOk = isKnownScenario(scenarioId);
  if (!scenarioOk) add('unknown_scenario', `unknown scenario: ${String(scenarioId)}`);
  if (typeof comparison.comparisonId !== 'string' || !comparison.comparisonId.trim()) add('invalid_comparison', 'comparisonId is required');
  const single = comparison.singleWorker;
  const multi = comparison.multiWorker;
  if (!isRecord(single) || !isRecord(multi)) { add('invalid_comparison', 'both arms are required'); return finish(null); }
  if (single.arm !== 'single_worker') add('arm_mismatch', 'singleWorker.arm must be single_worker');
  if (multi.arm !== 'multi_worker') add('arm_mismatch', 'multiWorker.arm must be multi_worker');
  const singleKind = single.evidenceKind;
  const multiKind = multi.evidenceKind;
  if (!(EVALUATION_EVIDENCE_KINDS as readonly string[]).includes(singleKind)) add('invalid_comparison', 'singleWorker.evidenceKind is invalid');
  if (!(EVALUATION_EVIDENCE_KINDS as readonly string[]).includes(multiKind)) add('invalid_comparison', 'multiWorker.evidenceKind is invalid');
  if (singleKind !== multiKind) add('evidence_kind_mismatch', 'arms must use the same evidence kind');

  let singleInput: EvaluationInput | null = null;
  let multiInput: EvaluationInput | null = null;
  try { singleInput = normalizeInput(single.input); } catch (error) { add('invalid_input', `singleWorker.input: ${(error as Error).message}`); }
  try { multiInput = normalizeInput(multi.input); } catch (error) { add('invalid_input', `multiWorker.input: ${(error as Error).message}`); }
  let digest: string | null = null;
  if (singleInput && multiInput && scenarioOk) {
    digest = inputDigestOf(scenarioId, singleInput);
    if (singleInput.requirement !== multiInput.requirement) add('input_mismatch', 'requirement differs between arms');
    if (singleInput.baselineCommit !== multiInput.baselineCommit) add('baseline_mismatch', 'baselineCommit differs between arms');
    if (canonicalJson(singleInput.acceptanceIds) !== canonicalJson(multiInput.acceptanceIds)) add('acceptance_mismatch', 'acceptanceIds differ between arms');
    if (canonicalJson(singleInput.budget) !== canonicalJson(multiInput.budget)) add('budget_mismatch', 'budget differs between arms');
  }
  const singleRuns = Array.isArray(single.runs) ? single.runs : [];
  const multiRuns = Array.isArray(multi.runs) ? multi.runs : [];
  if (!Array.isArray(single.runs) || !Array.isArray(multi.runs)) add('invalid_comparison', 'runs must be arrays');
  if (singleRuns.length === 0 || multiRuns.length === 0) add('empty_runs', 'each arm needs at least one run');
  if (singleRuns.length !== multiRuns.length) add('trial_count_mismatch', `single=${singleRuns.length}, multi=${multiRuns.length}`);
  const seenRunIds = new Set<string>();
  const checkArm = (arm: EvaluationArm, runs: readonly EvaluationRun[], input: EvaluationInput | null, kind: unknown): void => {
    const indices = new Set<number>();
    for (const run of runs) {
      const problem = runProblem(run);
      if (problem) { add('invalid_run', `${arm}: ${problem}`); continue; }
      const typed = run;
      if (seenRunIds.has(typed.runId)) add('duplicate_run_id', `duplicate runId: ${typed.runId}`);
      seenRunIds.add(typed.runId);
      if (indices.has(typed.trialIndex)) add('duplicate_trial', `${arm} trialIndex duplicated: ${typed.trialIndex}`);
      indices.add(typed.trialIndex);
      if (typed.arm !== arm) add('arm_mismatch', `${arm} run ${typed.runId} has arm ${String(typed.arm)}`);
      if (typed.scenarioId !== scenarioId) add('run_mismatch', `${arm} run ${typed.runId} scenarioId mismatch`);
      if (input && digest) {
        if (typed.inputDigest !== digest) add('run_mismatch', `${arm} run ${typed.runId} inputDigest mismatch`);
        if (typed.baselineCommit !== input.baselineCommit) add('run_mismatch', `${arm} run ${typed.runId} baselineCommit mismatch`);
      }
      if (typed.evidenceKind !== kind) add('evidence_kind_mismatch', `${arm} run ${typed.runId} evidenceKind mismatch`);
    }
    if (runs.length > 0) {
      const actual = [...indices].sort((a, b) => a - b);
      const expected = Array.from({ length: runs.length }, (_, index) => index);
      if (canonicalJson(actual) !== canonicalJson(expected)) add('trial_index_mismatch', `${arm} trialIndex must cover 0..${runs.length - 1}`);
    }
  };
  checkArm('single_worker', singleRuns, singleInput, singleKind);
  checkArm('multi_worker', multiRuns, multiInput, multiKind);
  return finish(digest);
}

/**
 * 建立公平对照：两臂共享同一 input；输入 digest/基线由构建器写入每个 run；
 * trialIndex 按 runId 排序分配（同一数据集重复构建/重排数组得到相同对比与 comparisonId）。
 */
export function buildEvaluationComparison(raw: BuildComparisonInput): EvaluationComparison {
  if (!isRecord(raw)) fail('INVALID_COMPARISON', 'comparison input must be an object');
  if (!isKnownScenario(raw.scenarioId)) fail('INVALID_SCENARIO', `unknown scenario: ${String(raw.scenarioId)}`);
  const scenarioId = raw.scenarioId;
  const evidenceKind = raw.evidenceKind;
  if (evidenceKind !== 'simulated' && evidenceKind !== 'real') fail('INVALID_COMPARISON', 'evidenceKind must be simulated or real');
  const input = normalizeInput(raw.input);
  const inputDigest = inputDigestOf(scenarioId, input);
  if (!Array.isArray(raw.singleWorker) || !Array.isArray(raw.multiWorker)) fail('INVALID_COMPARISON', 'both arms must provide run arrays');
  const buildArm = (arm: EvaluationArm, runs: readonly EvaluationRunInput[]): EvaluationArmSpec => {
    for (const run of runs) {
      if (!isRecord(run) || typeof run.runId !== 'string') fail('INVALID_RUN', `${arm} runs must be objects with runId`);
    }
    const sorted = [...runs].sort((a, b) => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
    const normalized = sorted.map((run, trialIndex): EvaluationRun => ({
      runId: run.runId, trialIndex, arm, scenarioId, inputDigest, baselineCommit: input.baselineCommit, evidenceKind,
      success: run.success, durationMs: run.durationMs, costUsd: run.costUsd, reworkCount: run.reworkCount,
      ...(run.retries !== undefined ? { retries: run.retries } : {}),
      ...(run.failureKind !== undefined ? { failureKind: run.failureKind } : {}),
      ...(run.candidateDigest !== undefined ? { candidateDigest: run.candidateDigest } : {}),
      ...(run.commit !== undefined ? { commit: run.commit } : {}),
      ...(run.evidenceRefs !== undefined ? { evidenceRefs: [...run.evidenceRefs] } : {}),
      ...(run.notes !== undefined ? { notes: run.notes } : {}),
    }));
    return { arm, input, evidenceKind, runs: normalized };
  };
  const singleWorker = buildArm('single_worker', raw.singleWorker);
  const multiWorker = buildArm('multi_worker', raw.multiWorker);
  const comparisonId = raw.comparisonId !== undefined
    ? text(raw.comparisonId, 'comparisonId', 128, 'INVALID_COMPARISON')
    : `cmp_${sha256(canonicalJson({ scenarioId, evidenceKind, inputDigest, singleWorker: singleWorker.runs, multiWorker: multiWorker.runs })).slice(0, 32)}`;
  const comparison: EvaluationComparison = { comparisonId, scenarioId, singleWorker, multiWorker };
  const fairness = validateComparisonFairness(comparison);
  if (!fairness.fair) fail('INVALID_COMPARISON', `invalid comparison: ${fairness.violations.map((v) => `${v.code}: ${v.message}`).join('; ')}`);
  return deepFreeze(comparison);
}

// --- 确定性汇总 ------------------------------------------------------------------

export interface ArmMetrics {
  trials: number;
  successCount: number;
  successRate: number;
  totalDurationMs: number;
  meanDurationMs: number;
  medianDurationMs: number;
  maxDurationMs: number;
  totalCostUsd: number;
  meanCostUsd: number;
  maxCostUsd: number;
  totalReworkCount: number;
  meanReworkCount: number;
  totalRetries: number;
  failureKinds: Readonly<Record<string, number>>;
}
export interface ArmSummary extends ArmMetrics { arm: EvaluationArm }

export interface ComparisonDeltas {
  successRate: number;
  meanDurationMs: number;
  meanCostUsd: number;
  meanReworkCount: number;
}

export interface ComparisonSummary {
  comparisonId: string;
  scenarioId: EvaluationScenarioId;
  evidenceKind: EvaluationEvidenceKind;
  inputDigest: string;
  baselineCommit: string;
  trialsPerArm: number;
  arms: { singleWorker: ArmSummary; multiWorker: ArmSummary };
  deltas: ComparisonDeltas;
  digest: string;
}

export interface EvaluationAggregate {
  evidenceKind: EvaluationEvidenceKind;
  comparisonCount: number;
  scenarioIds: readonly EvaluationScenarioId[];
  arms: { singleWorker: ArmMetrics; multiWorker: ArmMetrics };
  deltas: ComparisonDeltas;
  digest: string;
}

function metricsOf(runs: readonly EvaluationRun[]): ArmMetrics {
  const ordered = [...runs].sort((a, b) => a.trialIndex - b.trialIndex);
  const trials = ordered.length;
  const successCount = ordered.filter((run) => run.success).length;
  const durations = ordered.map((run) => run.durationMs).sort((a, b) => a - b);
  const totalDurationMs = durations.reduce((sum, value) => sum + value, 0);
  const medianDurationMs = trials === 0 ? 0 : trials % 2 === 1
    ? durations[(trials - 1) / 2]
    : (durations[trials / 2 - 1] + durations[trials / 2]) / 2;
  const costMicro = ordered.reduce((sum, run) => sum + Math.round(run.costUsd * 1_000_000), 0);
  const totalCostUsd = costMicro / 1_000_000;
  const totalReworkCount = ordered.reduce((sum, run) => sum + run.reworkCount, 0);
  const failureKinds: Record<string, number> = {};
  let totalRetries = 0;
  for (const run of ordered) {
    totalRetries += run.retries ?? 0;
    if (run.failureKind && run.failureKind !== 'none') failureKinds[run.failureKind] = (failureKinds[run.failureKind] ?? 0) + 1;
  }
  return {
    trials, successCount, successRate: trials ? round(successCount / trials, 6) : 0,
    totalDurationMs, meanDurationMs: trials ? round(totalDurationMs / trials, 2) : 0,
    medianDurationMs, maxDurationMs: durations.length ? durations[durations.length - 1] : 0,
    totalCostUsd, meanCostUsd: trials ? round(totalCostUsd / trials, 6) : 0,
    maxCostUsd: trials ? Math.max(...ordered.map((run) => Math.round(run.costUsd * 1_000_000))) / 1_000_000 : 0,
    totalReworkCount, meanReworkCount: trials ? round(totalReworkCount / trials, 2) : 0,
    totalRetries,
    failureKinds: Object.fromEntries(Object.keys(failureKinds).sort().map((key) => [key, failureKinds[key]])),
  };
}

function deltasOf(single: ArmMetrics, multi: ArmMetrics): ComparisonDeltas {
  return {
    successRate: round(multi.successRate - single.successRate, 6),
    meanDurationMs: round(multi.meanDurationMs - single.meanDurationMs, 2),
    meanCostUsd: round(multi.meanCostUsd - single.meanCostUsd, 6),
    meanReworkCount: round(multi.meanReworkCount - single.meanReworkCount, 2),
  };
}

/** 仅对通过公平性校验的对照做确定性汇总；输入、基线、验收、预算不一致时拒绝。 */
export function summarizeComparison(comparison: EvaluationComparison): ComparisonSummary {
  const fairness = validateComparisonFairness(comparison);
  if (!fairness.fair) fail('UNFAIR_COMPARISON', `unfair comparison rejected: ${fairness.violations.map((v) => v.code).join(', ')}`);
  const input = normalizeInput(comparison.singleWorker.input);
  const single = metricsOf(comparison.singleWorker.runs);
  const multi = metricsOf(comparison.multiWorker.runs);
  const base = {
    comparisonId: comparison.comparisonId,
    scenarioId: comparison.scenarioId,
    evidenceKind: comparison.singleWorker.evidenceKind,
    inputDigest: inputDigestOf(comparison.scenarioId, input),
    baselineCommit: input.baselineCommit,
    trialsPerArm: single.trials,
    arms: {
      singleWorker: { arm: 'single_worker' as const, ...single },
      multiWorker: { arm: 'multi_worker' as const, ...multi },
    },
    deltas: deltasOf(single, multi),
  };
  return deepFreeze({ ...base, digest: sha256(canonicalJson(base)) });
}

function compareSummaries(a: ComparisonSummary, b: ComparisonSummary): number {
  const kind = EVALUATION_EVIDENCE_KINDS.indexOf(a.evidenceKind) - EVALUATION_EVIDENCE_KINDS.indexOf(b.evidenceKind);
  if (kind !== 0) return kind;
  const scenario = EVALUATION_SCENARIO_IDS.indexOf(a.scenarioId) - EVALUATION_SCENARIO_IDS.indexOf(b.scenarioId);
  if (scenario !== 0) return scenario;
  return a.comparisonId < b.comparisonId ? -1 : a.comparisonId > b.comparisonId ? 1 : 0;
}

/** 按证据级别分别聚合，绝不把 simulated 与 real 混算；重复 comparisonId 会拒绝以避免重复计数。 */
export function summarizeComparisons(comparisons: readonly EvaluationComparison[]): readonly EvaluationAggregate[] {
  if (!Array.isArray(comparisons)) fail('INVALID_COMPARISON', 'comparisons must be an array');
  const summaries: ComparisonSummary[] = [];
  const seen = new Set<string>();
  for (const comparison of comparisons) {
    const summary = summarizeComparison(comparison);
    if (seen.has(summary.comparisonId)) fail('DUPLICATE_COMPARISON', `duplicate comparisonId: ${summary.comparisonId}`);
    seen.add(summary.comparisonId);
    summaries.push(summary);
  }
  const aggregates: EvaluationAggregate[] = [];
  for (const evidenceKind of EVALUATION_EVIDENCE_KINDS) {
    const matching = summaries.filter((summary) => summary.evidenceKind === evidenceKind);
    if (matching.length === 0) continue;
    const relevant = comparisons.filter((comparison) => comparison.singleWorker.evidenceKind === evidenceKind);
    const single = metricsOf(relevant.flatMap((comparison) => [...comparison.singleWorker.runs]));
    const multi = metricsOf(relevant.flatMap((comparison) => [...comparison.multiWorker.runs]));
    const scenarioIds = [...new Set(matching.map((summary) => summary.scenarioId))]
      .sort((a, b) => EVALUATION_SCENARIO_IDS.indexOf(a) - EVALUATION_SCENARIO_IDS.indexOf(b));
    const base = {
      evidenceKind, comparisonCount: matching.length, scenarioIds,
      arms: { singleWorker: single, multiWorker: multi }, deltas: deltasOf(single, multi),
    };
    aggregates.push(deepFreeze({ ...base, digest: sha256(canonicalJson(base)) }));
  }
  return deepFreeze(aggregates);
}

// --- Markdown 报告 ----------------------------------------------------------------

export interface EvaluationReportInput {
  comparisons: readonly EvaluationComparison[];
  generatedAt: string;
  title?: string;
  unverified?: readonly string[];
  notes?: readonly string[];
}
export interface EvaluationReport {
  markdown: string;
  digest: string;
  evidenceKinds: readonly EvaluationEvidenceKind[];
  unverifiedItems: readonly string[];
  aggregates: readonly EvaluationAggregate[];
}

function mdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatRate(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`;
}

function formatUsd(value: number): string {
  return `$${value.toFixed(6)}`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function signed(value: number, digits: number, suffix = ''): string {
  const rendered = value.toFixed(digits);
  return `${value > 0 ? '+' : ''}${rendered}${suffix}`;
}

function formatPp(delta: number): string {
  return `${signed(delta * 100, 2)} pp`;
}

/**
 * 生成确定性 Markdown 摘要 + 未验证项。
 * 场景目录中没有 real 对照的场景会被自动列为未验证；调用方还可追加明确未验证项。
 */
export function buildEvaluationReport(input: EvaluationReportInput): EvaluationReport {
  if (!isRecord(input)) fail('INVALID_REPORT', 'report input must be an object');
  if (!Array.isArray(input.comparisons)) fail('INVALID_REPORT', 'comparisons must be an array');
  const reportComparisons = input.comparisons as readonly EvaluationComparison[];
  const generatedAt = timestampOf(input.generatedAt, 'generatedAt', 'INVALID_REPORT');
  const title = input.title !== undefined
    ? text(input.title, 'title', 200, 'INVALID_REPORT')
    : 'V1 产研工作流回归与单/多 Worker 对照评测摘要';
  const extraUnverified = (input.unverified ?? []).map((item, index) => text(item, `unverified[${index}]`, 1000, 'INVALID_REPORT'));
  const notes = (input.notes ?? []).map((item, index) => text(item, `notes[${index}]`, 1000, 'INVALID_REPORT'));

  const aggregates = summarizeComparisons(reportComparisons);
  const summaries = reportComparisons.map(summarizeComparison);
  const summaryById = new Map(summaries.map((summary) => [summary.comparisonId, summary]));
  const orderedComparisons = [...reportComparisons].sort((a, b) => compareSummaries(summaryById.get(a.comparisonId)!, summaryById.get(b.comparisonId)!));
  const orderedSummaries = orderedComparisons.map((comparison) => summaryById.get(comparison.comparisonId)!);
  const evidenceKinds = EVALUATION_EVIDENCE_KINDS.filter((kind) => orderedSummaries.some((summary) => summary.evidenceKind === kind));
  const realScenarios = new Set(orderedSummaries.filter((summary) => summary.evidenceKind === 'real').map((summary) => summary.scenarioId));
  const simulatedScenarios = new Set(orderedSummaries.filter((summary) => summary.evidenceKind === 'simulated').map((summary) => summary.scenarioId));
  const derivedUnverified: string[] = [];
  for (const scenario of EVALUATION_SCENARIOS) {
    if (realScenarios.has(scenario.scenarioId)) continue;
    if (simulatedScenarios.has(scenario.scenarioId)) {
      derivedUnverified.push(`${scenario.title}（${scenario.scenarioId}）：仅有 simulated 证据，缺少 real 集成证据。`);
    } else {
      derivedUnverified.push(`${scenario.title}（${scenario.scenarioId}）：无对照证据，尚未验证。`);
    }
  }
  const unverifiedItems = [...derivedUnverified, ...extraUnverified];
  const digest = sha256(canonicalJson({
    generatedAt, title,
    comparisonDigests: orderedSummaries.map((summary) => summary.digest),
    aggregateDigests: aggregates.map((aggregate) => aggregate.digest),
    unverifiedItems, notes,
  }));

  const lines: string[] = [];
  lines.push(`# ${title}`, '');
  lines.push(`- 生成时间（UTC）：${generatedAt}`);
  lines.push(`- 报告摘要 digest：\`${digest}\``);
  lines.push(`- 纳入 ${orderedSummaries.length} 组单 Worker / 多 Worker 对照，覆盖 ${new Set(orderedSummaries.map((summary) => summary.scenarioId)).size} 个场景。`);
  lines.push('- 证据口径：`real` 仅表示真实集成执行记录；`simulated` 为模拟/测试数据；两者分开汇总，不能互相替代。');
  lines.push('- 公平性前提：同一对照的两臂必须输入、基线提交、验收项、预算、证据级别与试验次数一致；未通过公平性校验的数据不会进入本报告。');
  if (notes.length > 0) {
    lines.push('', '## 说明');
    for (const note of notes) lines.push(`- ${note}`);
  }
  lines.push('', '## 汇总对照');
  if (aggregates.length === 0) lines.push('', '（尚无对照数据）');
  for (const aggregate of aggregates) {
    const single = aggregate.arms.singleWorker;
    const multi = aggregate.arms.multiWorker;
    lines.push('', `### ${aggregate.evidenceKind === 'real' ? 'real（真实集成证据）' : 'simulated（模拟证据）'}`, '');
    lines.push(`场景 ${aggregate.scenarioIds.length} 个，对照 ${aggregate.comparisonCount} 组。`, '');
    lines.push('| 指标 | 单 Worker | 多 Worker | 差值（多 - 单） |', '|---|---:|---:|---:|');
    lines.push(`| 试验次数 | ${single.trials} | ${multi.trials} | ${multi.trials - single.trials} |`);
    lines.push(`| 成功率 | ${formatRate(single.successRate)} | ${formatRate(multi.successRate)} | ${formatPp(aggregate.deltas.successRate)} |`);
    lines.push(`| 平均耗时（ms） | ${formatNumber(single.meanDurationMs)} | ${formatNumber(multi.meanDurationMs)} | ${signed(aggregate.deltas.meanDurationMs, 2, ' ms')} |`);
    lines.push(`| 平均费用（USD） | ${formatUsd(single.meanCostUsd)} | ${formatUsd(multi.meanCostUsd)} | ${signed(aggregate.deltas.meanCostUsd, 6)} |`);
    lines.push(`| 平均返工次数 | ${formatNumber(single.meanReworkCount)} | ${formatNumber(multi.meanReworkCount)} | ${signed(aggregate.deltas.meanReworkCount, 2)} |`);
    lines.push(`| 累计重试次数 | ${single.totalRetries} | ${multi.totalRetries} | ${multi.totalRetries - single.totalRetries} |`);
  }
  lines.push('', '## 场景覆盖矩阵', '');
  lines.push('| 场景 | 类别 | 覆盖目标 | simulated | real | 状态 |', '|---|---|---|---:|---:|---|');
  for (const scenario of EVALUATION_SCENARIOS) {
    const simulatedCount = orderedSummaries.filter((summary) => summary.scenarioId === scenario.scenarioId && summary.evidenceKind === 'simulated').length;
    const realCount = orderedSummaries.filter((summary) => summary.scenarioId === scenario.scenarioId && summary.evidenceKind === 'real').length;
    const status = realCount > 0 ? 'real 已验证' : simulatedCount > 0 ? '仅 simulated' : '未验证';
    lines.push(`| ${mdCell(scenario.title)}（${scenario.scenarioId}） | ${scenario.category} | ${mdCell(scenario.risk)} | ${simulatedCount} | ${realCount} | ${status} |`);
  }
  lines.push('', '## 分场景对照明细');
  if (orderedComparisons.length === 0) lines.push('', '（尚无对照数据）');
  for (const comparison of orderedComparisons) {
    const summary = summaryById.get(comparison.comparisonId)!;
    const scenario = scenarioOf(summary.scenarioId);
    const budget = comparison.singleWorker.input.budget;
    lines.push('', `### ${scenario.title}（${summary.scenarioId}） · ${summary.evidenceKind}`, '');
    lines.push(`- 对照 ID：\`${summary.comparisonId}\`；对照摘要 digest：\`${summary.digest}\``);
    lines.push(`- 基线提交：\`${summary.baselineCommit}\`；输入 digest：\`${summary.inputDigest}\``);
    lines.push(`- 验收项：${comparison.singleWorker.input.acceptanceIds.map((acceptanceId) => `\`${acceptanceId}\``).join('、')}`);
    lines.push(`- 预算：费用 ≤ ${formatUsd(budget.maxCostUsd)}，时长 ≤ ${budget.maxDurationMs} ms，重试 ≤ ${budget.maxRetries}，Token ≤ ${budget.maxTokens}`);
    for (const arm of [summary.arms.singleWorker, summary.arms.multiWorker]) {
      const runs = arm.arm === 'single_worker' ? comparison.singleWorker.runs : comparison.multiWorker.runs;
      const candidates = [...new Set(runs.map((run) => run.candidateDigest ?? run.commit ?? '—'))].join('、');
      const evidence = [...new Set(runs.flatMap((run) => run.evidenceRefs ?? []))].join('、');
      const label = arm.arm === 'single_worker' ? '单 Worker' : '多 Worker';
      lines.push(`- ${label}：${arm.trials} 次，成功率 ${formatRate(arm.successRate)}，均耗时 ${formatNumber(arm.meanDurationMs)} ms，均费用 ${formatUsd(arm.meanCostUsd)}，均返工 ${formatNumber(arm.meanReworkCount)}；候选：${mdCell(candidates)}${evidence ? `；证据：${mdCell(evidence)}` : ''}`);
    }
    lines.push(`- 差值（多 - 单）：成功率 ${formatPp(summary.deltas.successRate)}，均耗时 ${signed(summary.deltas.meanDurationMs, 2, ' ms')}，均费用 ${signed(summary.deltas.meanCostUsd, 6)}，均返工 ${signed(summary.deltas.meanReworkCount, 2)}`);
  }
  lines.push('', '## 复核步骤（场景目录）', '');
  for (const scenario of EVALUATION_SCENARIOS) {
    lines.push(`- **${scenario.title}（${scenario.scenarioId}）**：${scenario.verificationSteps.join('；')}。真实证据要求：${scenario.realEvidenceRequirement}`);
  }
  lines.push('', '## 未验证项', '');
  if (unverifiedItems.length === 0) lines.push('- 无（场景目录均有 real 对照证据；仍应由审核人复核环境与版本）。');
  for (const item of unverifiedItems) lines.push(`- ${item}`);
  lines.push('', '## 限制', '');
  lines.push('- 本报告只汇总 evaluation.ts 接收到的对照数据，不自行执行测试或调用模型/CI/部署。');
  lines.push('- simulated 与 real 分开统计；simulated 成功不代表真实环境通过。');
  lines.push('- 汇总只描述本次记录的输入/基线/预算下的结果，不能外推到其他场景或未列出的环境。');
  return deepFreeze({ markdown: `${lines.join('\n')}\n`, digest, evidenceKinds, unverifiedItems, aggregates });
}

export function renderEvaluationMarkdown(input: EvaluationReportInput): string {
  return buildEvaluationReport(input).markdown;
}

// --- 对照台账（重复登记幂等） --------------------------------------------------------

/**
 * 记录对照数据：同一 comparison 重复登记返回 duplicate 且不重复计数；
 * 同一 comparisonId 内容不同视为冲突；记录前先做公平性校验。
 */
export class EvaluationLedger {
  private readonly comparisons = new Map<string, EvaluationComparison>();
  private readonly order: string[] = [];

  record(comparison: EvaluationComparison): { comparisonId: string; added: boolean; duplicate: boolean; comparison: EvaluationComparison } {
    const fairness = validateComparisonFairness(comparison);
    if (!fairness.fair) fail('INVALID_COMPARISON', `unfair comparison rejected: ${fairness.violations.map((v) => v.code).join(', ')}`);
    const comparisonId = comparison.comparisonId;
    const existing = this.comparisons.get(comparisonId);
    if (existing) {
      if (canonicalJson(existing) === canonicalJson(comparison)) {
        return { comparisonId, added: false, duplicate: true, comparison: existing };
      }
      fail('COMPARISON_CONFLICT', `comparison ${comparisonId} already recorded with different content`);
    }
    const frozen = deepFreeze(comparison);
    this.comparisons.set(comparisonId, frozen);
    this.order.push(comparisonId);
    return { comparisonId, added: true, duplicate: false, comparison: frozen };
  }

  list(): readonly EvaluationComparison[] {
    return this.order.map((comparisonId) => this.comparisons.get(comparisonId)!);
  }

  summary(): readonly EvaluationAggregate[] {
    return summarizeComparisons(this.list());
  }

  report(options: Omit<EvaluationReportInput, 'comparisons'>): EvaluationReport {
    return buildEvaluationReport({ ...options, comparisons: this.list() });
  }
}
