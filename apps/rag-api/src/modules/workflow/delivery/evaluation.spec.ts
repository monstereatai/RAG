/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { createHash } from 'node:crypto';
import {
  EVALUATION_EVIDENCE_KINDS,
  EVALUATION_SCENARIO_IDS,
  EVALUATION_SCENARIOS,
  EvaluationError,
  EvaluationLedger,
  buildEvaluationComparison,
  buildEvaluationReport,
  evaluationInputDigest,
  renderEvaluationMarkdown,
  summarizeComparison,
  summarizeComparisons,
  validateComparisonFairness,
  type BuildComparisonInput,
  type EvaluationComparison,
  type EvaluationErrorCode,
  type EvaluationInput,
  type EvaluationRun,
  type EvaluationRunInput,
} from './evaluation';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const BASE = 'b'.repeat(40);
const REPORT_AT = '2026-12-17T05:00:00.000Z';

function baseInput(overrides: Partial<EvaluationInput> = {}): EvaluationInput {
  return {
    requirement: '为活动页增加报名入口并校验名额',
    baselineCommit: BASE,
    acceptanceIds: ['acc-1', 'acc-2'],
    budget: { maxCostUsd: 5, maxDurationMs: 120_000, maxRetries: 2, maxTokens: 40_000 },
    ...overrides,
  };
}

function run(runId: string, patch: Partial<EvaluationRunInput> = {}): EvaluationRunInput {
  return { runId, success: true, durationMs: 10_000, costUsd: 0.2, reworkCount: 0, ...patch };
}

const SINGLE_RUNS: EvaluationRunInput[] = [
  run('run:single:1', {
    success: true, durationMs: 12_000, costUsd: 0.4, reworkCount: 1, retries: 1,
    candidateDigest: sha('single-1'), commit: '1'.repeat(40), evidenceRefs: ['evidence/single-1.json'],
  }),
  run('run:single:2', {
    success: false, durationMs: 18_000, costUsd: 0.5, reworkCount: 2, retries: 2, failureKind: 'test',
    candidateDigest: sha('single-2'), evidenceRefs: ['evidence/single-2.json'],
  }),
];
const MULTI_RUNS: EvaluationRunInput[] = [
  run('run:multi:1', {
    success: true, durationMs: 9000, costUsd: 0.35, reworkCount: 0,
    candidateDigest: sha('multi-1'), commit: '2'.repeat(40), evidenceRefs: ['evidence/multi-1.json'],
  }),
  run('run:multi:2', {
    success: true, durationMs: 11_000, costUsd: 0.4, reworkCount: 1, retries: 1,
    candidateDigest: sha('multi-2'), evidenceRefs: ['evidence/multi-2.json'],
  }),
];
const REAL_SINGLE: EvaluationRunInput[] = [
  run('real:single:1', { durationMs: 8000, costUsd: 0.15, candidateDigest: sha('real-single-1') }),
  run('real:single:2', { durationMs: 9000, costUsd: 0.15, candidateDigest: sha('real-single-2') }),
];
const REAL_MULTI: EvaluationRunInput[] = [
  run('real:multi:1', { durationMs: 7000, costUsd: 0.12, candidateDigest: sha('real-multi-1') }),
  run('real:multi:2', { durationMs: 8000, costUsd: 0.12, candidateDigest: sha('real-multi-2') }),
];

function build(patch: Partial<BuildComparisonInput> = {}): EvaluationComparison {
  return buildEvaluationComparison({
    scenarioId: 'small_change', input: baseInput(), evidenceKind: 'simulated',
    singleWorker: SINGLE_RUNS, multiWorker: MULTI_RUNS, ...patch,
  });
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function expectEvaluationError(fn: () => unknown, code: EvaluationErrorCode): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(EvaluationError);
    expect((error as EvaluationError).code).toBe(code);
    return;
  }
  throw new Error(`expected EvaluationError(${code}) but nothing was thrown`);
}

function violations(c: EvaluationComparison): string[] {
  return validateComparisonFairness(c).violations.map((violation) => violation.code);
}

describe('P2.14 evaluation: scenario catalog', () => {
  it('covers the 11 required scenarios with assertions, steps and real-evidence requirements', () => {
    expect(EVALUATION_SCENARIOS.map((scenario) => scenario.scenarioId)).toEqual([...EVALUATION_SCENARIO_IDS]);
    expect(new Set(EVALUATION_SCENARIO_IDS).size).toBe(11);
    expect(EVALUATION_EVIDENCE_KINDS).toEqual(['simulated', 'real']);
    expect(EVALUATION_SCENARIOS.map((scenario) => scenario.title)).toEqual(
      expect.arrayContaining(['小变更', '复杂需求', '跨前后端', '契约冲突', '组合失败', 'Worker 中断',
        '回调重复', '权限撤销', '过期候选', '重试上限', '取消竞争']),
    );
    for (const scenario of EVALUATION_SCENARIOS) {
      expect(scenario.title.trim().length).toBeGreaterThan(0);
      expect(scenario.description.trim().length).toBeGreaterThan(0);
      expect(scenario.risk.trim().length).toBeGreaterThan(0);
      expect(scenario.requiredAssertions.length).toBeGreaterThan(0);
      expect(scenario.verificationSteps.length).toBeGreaterThan(0);
      expect(scenario.realEvidenceRequirement.trim().length).toBeGreaterThan(0);
    }
    const byId = new Map(EVALUATION_SCENARIOS.map((scenario) => [scenario.scenarioId, scenario]));
    expect(byId.get('small_change')!.requiredAssertions.join(' ')).toContain('单 Worker');
    expect(byId.get('contract_conflict')!.risk).toContain('冲突');
    expect(byId.get('worker_interruption')!.requiredAssertions.join(' ')).toContain('迟到');
    expect(byId.get('permission_revocation')!.requiredAssertions.join(' ')).toContain('授权');
    expect(byId.get('expired_candidate')!.requiredAssertions.join(' ')).toContain('失效');
    expect(byId.get('retry_limit')!.requiredAssertions.join(' ')).toContain('最大轮次');
    expect(byId.get('cancellation_race')!.requiredAssertions.join(' ')).toContain('终态');
  });

  it('derives a stable scenario+input+baseline+acceptance+budget digest', () => {
    const digest = evaluationInputDigest('small_change', baseInput());
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    // 验收项顺序不影响 digest；基线、预算、需求或场景变化都会改变 digest
    expect(evaluationInputDigest('small_change', baseInput({ acceptanceIds: ['acc-2', 'acc-1'] }))).toBe(digest);
    expect(evaluationInputDigest('complex_requirement', baseInput())).not.toBe(digest);
    expect(evaluationInputDigest('small_change', baseInput({ baselineCommit: 'c'.repeat(40) }))).not.toBe(digest);
    expect(evaluationInputDigest('small_change', baseInput({
      budget: { maxCostUsd: 6, maxDurationMs: 120_000, maxRetries: 2, maxTokens: 40_000 },
    }))).not.toBe(digest);
    expect(evaluationInputDigest('small_change', baseInput({ requirement: '另一个需求' }))).not.toBe(digest);
    expectEvaluationError(() => evaluationInputDigest('unknown' as never, baseInput()), 'INVALID_SCENARIO');
    expectEvaluationError(
      () => evaluationInputDigest('small_change', baseInput({ baselineCommit: 'bad commit' })),
      'INVALID_INPUT',
    );
    expectEvaluationError(
      () => evaluationInputDigest('small_change', baseInput({
        budget: { maxCostUsd: -1, maxDurationMs: 1, maxRetries: 0, maxTokens: 0 },
      })),
      'INVALID_INPUT',
    );
  });
});

describe('P2.14 evaluation: fair single vs multi Worker comparison', () => {
  it('builds both arms from the same input and deterministically summarizes success/duration/cost/rework', () => {
    const comparison = build();
    expect(comparison.comparisonId).toMatch(/^cmp_[0-9a-f]{32}$/);
    expect(comparison.singleWorker.arm).toBe('single_worker');
    expect(comparison.multiWorker.arm).toBe('multi_worker');
    for (const arm of [comparison.singleWorker, comparison.multiWorker]) {
      expect(arm.input).toEqual(baseInput());
      expect(arm.evidenceKind).toBe('simulated');
      expect(arm.runs.map((item) => item.trialIndex)).toEqual([0, 1]);
      for (const item of arm.runs) {
        expect(item.baselineCommit).toBe(BASE);
        expect(item.scenarioId).toBe('small_change');
        expect(item.evidenceKind).toBe('simulated');
        expect(item.inputDigest).toBe(evaluationInputDigest('small_change', arm.input));
      }
    }
    expect(Object.isFrozen(comparison)).toBe(true);

    const fairness = validateComparisonFairness(comparison);
    expect(fairness.fair).toBe(true);
    expect(fairness.violations).toEqual([]);
    expect(fairness.inputDigest).toBe(evaluationInputDigest('small_change', baseInput()));
    expect(fairness.checks).toEqual(expect.arrayContaining(['input', 'baseline', 'acceptance', 'budget', 'trial_count']));

    const summary = summarizeComparison(comparison);
    expect(summary).toMatchObject({
      comparisonId: comparison.comparisonId,
      scenarioId: 'small_change',
      evidenceKind: 'simulated',
      baselineCommit: BASE,
      trialsPerArm: 2,
      arms: {
        singleWorker: {
          arm: 'single_worker', trials: 2, successCount: 1, successRate: 0.5,
          totalDurationMs: 30_000, meanDurationMs: 15_000, medianDurationMs: 15_000, maxDurationMs: 18_000,
          totalCostUsd: 0.9, meanCostUsd: 0.45, maxCostUsd: 0.5,
          totalReworkCount: 3, meanReworkCount: 1.5, totalRetries: 3, failureKinds: { test: 1 },
        },
        multiWorker: {
          arm: 'multi_worker', trials: 2, successCount: 2, successRate: 1,
          totalDurationMs: 20_000, meanDurationMs: 10_000, medianDurationMs: 10_000, maxDurationMs: 11_000,
          totalCostUsd: 0.75, meanCostUsd: 0.375, maxCostUsd: 0.4,
          totalReworkCount: 1, meanReworkCount: 0.5, totalRetries: 1, failureKinds: {},
        },
      },
      deltas: { successRate: 0.5, meanDurationMs: -5000, meanCostUsd: -0.075, meanReworkCount: -1 },
    });
    expect(summary.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(summary)).toBe(true);
    // 相同输入重复汇总结果一致
    expect(summarizeComparison(comparison)).toEqual(summary);
    expect(JSON.stringify(summarizeComparison(comparison))).toBe(JSON.stringify(summary));
    // 重排对照内的 runs 不改变汇总与 digest
    const reordered = clone(comparison);
    (reordered.singleWorker as unknown as { runs: EvaluationRun[] }).runs.reverse();
    (reordered.multiWorker as unknown as { runs: EvaluationRun[] }).runs.reverse();
    expect(validateComparisonFairness(reordered).fair).toBe(true);
    expect(summarizeComparison(reordered)).toEqual(summary);
    // 重排构造输入时 builder 仍得到相同对照与 comparisonId
    const rebuilt = build({ singleWorker: [...SINGLE_RUNS].reverse(), multiWorker: [...MULTI_RUNS].reverse() });
    expect(rebuilt).toEqual(comparison);
    expect(rebuilt.comparisonId).toBe(comparison.comparisonId);
    // 显式 comparisonId 可用
    expect(build({ comparisonId: 'cmp:fixed' }).comparisonId).toBe('cmp:fixed');
  });

  it('rejects unfair comparisons and refuses to summarize them', () => {
    const base = build();
    const scenarios: Array<[string, (c: EvaluationComparison) => void, string]> = [
      ['baseline', (c) => { c.multiWorker.input.baselineCommit = 'c'.repeat(40); }, 'baseline_mismatch'],
      ['budget', (c) => { c.multiWorker.input.budget.maxCostUsd = 6; }, 'budget_mismatch'],
      ['acceptance', (c) => { (c.multiWorker.input as unknown as { acceptanceIds: string[] }).acceptanceIds.push('acc-3'); }, 'acceptance_mismatch'],
      ['requirement', (c) => { c.multiWorker.input.requirement = '不同需求'; }, 'input_mismatch'],
      ['evidenceKind', (c) => { c.multiWorker.evidenceKind = 'real'; }, 'evidence_kind_mismatch'],
      ['trialCount', (c) => { (c.multiWorker as unknown as { runs: EvaluationRun[] }).runs.pop(); }, 'trial_count_mismatch'],
      ['trialIndex', (c) => { (c.multiWorker.runs[1] as { trialIndex: number }).trialIndex = 0; }, 'duplicate_trial'],
      ['duplicateRunId', (c) => { (c.multiWorker.runs[0] as { runId: string }).runId = c.singleWorker.runs[0].runId; }, 'duplicate_run_id'],
      ['arm', (c) => { (c.singleWorker as { arm: string }).arm = 'multi_worker'; }, 'arm_mismatch'],
      ['negativeCost', (c) => { (c.multiWorker.runs[0] as { costUsd: number }).costUsd = -1; }, 'invalid_run'],
      ['runDigest', (c) => { (c.multiWorker.runs[0] as { inputDigest: string }).inputDigest = sha('other'); }, 'run_mismatch'],
    ];
    for (const [label, mutate, expectedCode] of scenarios) {
      const candidate = clone(base);
      mutate(candidate);
      const check = validateComparisonFairness(candidate);
      expect([label, check.fair]).toEqual([label, false]);
      expect(check.violations.map((violation) => violation.code)).toContain(expectedCode);
      expectEvaluationError(() => summarizeComparison(candidate), 'UNFAIR_COMPARISON');
    }
    const unknown = clone(base) as unknown as { scenarioId: string };
    unknown.scenarioId = 'not-a-scenario';
    expect(violations(unknown as unknown as EvaluationComparison)).toContain('unknown_scenario');
    expect(validateComparisonFairness(null as unknown as EvaluationComparison).fair).toBe(false);

    // builder 自身也拒绝缺 run、重复 runId、负费用、未知场景与非法输入
    expectEvaluationError(() => build({ scenarioId: 'nope' as never }), 'INVALID_SCENARIO');
    expectEvaluationError(() => build({ input: baseInput({ baselineCommit: 'bad commit' }) }), 'INVALID_INPUT');
    expectEvaluationError(() => build({ evidenceKind: 'mixed' as never }), 'INVALID_COMPARISON');
    expectEvaluationError(() => build({ singleWorker: [], multiWorker: [] }), 'INVALID_COMPARISON');
    expectEvaluationError(() => build({ singleWorker: SINGLE_RUNS, multiWorker: [MULTI_RUNS[0]] }), 'INVALID_COMPARISON');
    expectEvaluationError(
      () => build({ multiWorker: [run('x', { costUsd: -1 }), MULTI_RUNS[1]] }),
      'INVALID_COMPARISON',
    );
    expectEvaluationError(
      () => build({ multiWorker: [run(SINGLE_RUNS[0].runId), MULTI_RUNS[1]] }),
      'INVALID_COMPARISON',
    );
  });
});

describe('P2.14 evaluation: deterministic aggregation and evidence separation', () => {
  it('keeps simulated and real evidence in separate aggregates and sorts deterministically', () => {
    const simulated = build();
    const real = build({
      scenarioId: 'cross_stack', evidenceKind: 'real',
      singleWorker: REAL_SINGLE, multiWorker: REAL_MULTI,
    });
    const aggregates = summarizeComparisons([real, simulated]);
    expect(aggregates.map((aggregate) => aggregate.evidenceKind)).toEqual(['simulated', 'real']);
    expect(aggregates[0]).toMatchObject({
      evidenceKind: 'simulated', comparisonCount: 1, scenarioIds: ['small_change'],
      arms: {
        singleWorker: { trials: 2, successRate: 0.5, totalCostUsd: 0.9, meanCostUsd: 0.45, meanReworkCount: 1.5 },
        multiWorker: { trials: 2, successRate: 1, meanCostUsd: 0.375, meanReworkCount: 0.5 },
      },
      deltas: { successRate: 0.5, meanCostUsd: -0.075, meanReworkCount: -1 },
    });
    expect(aggregates[1]).toMatchObject({
      evidenceKind: 'real', comparisonCount: 1, scenarioIds: ['cross_stack'],
      arms: {
        singleWorker: { trials: 2, successRate: 1, totalCostUsd: 0.3, meanCostUsd: 0.15, meanDurationMs: 8500 },
        multiWorker: { trials: 2, successRate: 1, totalCostUsd: 0.24, meanCostUsd: 0.12, meanDurationMs: 7500 },
      },
      deltas: { successRate: 0, meanDurationMs: -1000, meanCostUsd: -0.03, meanReworkCount: 0 },
    });
    expect(aggregates[0].digest).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(summarizeComparisons([simulated, real]))).toBe(JSON.stringify(aggregates));
    expect(summarizeComparisons([])).toEqual([]);

    // 同一 scenarioId 的 simulated/real 也分开聚合
    const simSame = build();
    const realSame = build({ evidenceKind: 'real', singleWorker: REAL_SINGLE, multiWorker: REAL_MULTI });
    const both = summarizeComparisons([simSame, realSame]);
    expect(both).toHaveLength(2);
    expect(both[0].scenarioIds).toEqual(['small_change']);
    expect(both[0].arms.singleWorker.trials).toBe(2);
    expect(both[1].arms.singleWorker.trials).toBe(2);

    // 重复 comparisonId 拒绝，避免重复计数
    const duplicateId = clone(simulated);
    duplicateId.multiWorker.runs[0].costUsd = 0.5;
    expectEvaluationError(() => summarizeComparisons([simulated, duplicateId]), 'DUPLICATE_COMPARISON');
  });
});

describe('P2.14 evaluation: ledger idempotency and Markdown report', () => {
  it('records the same comparison idempotently and rejects conflicting or unfair records', () => {
    const simulated = build();
    const ledger = new EvaluationLedger();
    const first = ledger.record(simulated);
    expect(first).toMatchObject({ added: true, duplicate: false });
    const second = ledger.record(build());
    expect(second).toMatchObject({ added: false, duplicate: true });
    expect(second.comparison).toEqual(simulated);
    expect(ledger.list()).toHaveLength(1);
    const summaryBefore = JSON.stringify(ledger.summary());
    expect(ledger.record(clone(simulated)).duplicate).toBe(true);
    expect(JSON.stringify(ledger.summary())).toBe(summaryBefore);

    const changed = clone(simulated);
    changed.multiWorker.runs[0].costUsd = 0.5;
    expectEvaluationError(() => ledger.record(changed), 'COMPARISON_CONFLICT');
    const unfair = clone(simulated);
    unfair.multiWorker.input.budget.maxCostUsd = 6;
    expectEvaluationError(() => ledger.record(unfair), 'INVALID_COMPARISON');
    expect(ledger.list()).toHaveLength(1);
    expect(ledger.summary()).toEqual(summarizeComparisons([simulated]));

    const real = build({ scenarioId: 'cross_stack', evidenceKind: 'real', singleWorker: REAL_SINGLE, multiWorker: REAL_MULTI });
    ledger.record(real);
    expect(ledger.list()).toHaveLength(2);
    expect(ledger.summary().map((aggregate) => aggregate.evidenceKind)).toEqual(['simulated', 'real']);
    const report = ledger.report({ generatedAt: REPORT_AT, unverified: ['真实集成环境尚未执行。'] });
    expect(report.aggregates).toEqual(ledger.summary());
    expect(report.markdown).toContain('真实集成环境尚未执行。');
  });

  it('renders a deterministic Markdown report that separates evidence and lists unverified items', () => {
    const simulated = build();
    const real = build({
      scenarioId: 'cross_stack', evidenceKind: 'real', singleWorker: REAL_SINGLE, multiWorker: REAL_MULTI,
    });
    const input = {
      comparisons: [simulated, real],
      generatedAt: REPORT_AT,
      title: 'P2.14 自测评测报告',
      unverified: ['真实 Jenkins 回调、真实 Worker 进程中断与真实部署尚未在本环境执行。'],
      notes: ['本报告中的 simulated 数据来自单元测试 fixture，不是真实环境结论。'],
    };
    const report = buildEvaluationReport(input);
    expect(report.evidenceKinds).toEqual(['simulated', 'real']);
    expect(report.aggregates).toHaveLength(2);
    expect(report.unverifiedItems).toHaveLength(11);
    expect(report.unverifiedItems).toEqual(expect.arrayContaining([
      '真实 Jenkins 回调、真实 Worker 进程中断与真实部署尚未在本环境执行。',
    ]));
    expect(report.unverifiedItems.some((item) => item.includes('小变更') && item.includes('仅有 simulated'))).toBe(true);
    expect(report.unverifiedItems.some((item) => item.includes('复杂需求') && item.includes('尚未验证'))).toBe(true);
    expect(report.unverifiedItems.some((item) => item.includes('跨前后端'))).toBe(false);
    expect(report.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(report)).toBe(true);

    const markdown = report.markdown;
    for (const scenarioId of EVALUATION_SCENARIO_IDS) expect(markdown).toContain(scenarioId);
    for (const heading of ['# P2.14 自测评测报告', '## 汇总对照', '### simulated（模拟证据）', '### real（真实集成证据）',
      '## 场景覆盖矩阵', '## 分场景对照明细', '## 复核步骤（场景目录）', '## 未验证项', '## 限制']) {
      expect(markdown).toContain(heading);
    }
    expect(markdown).toContain(`\`${report.digest}\``);
    expect(markdown).toContain(BASE);
    expect(markdown).toContain(evaluationInputDigest('small_change', baseInput()));
    expect(markdown).toContain(sha('single-1'));
    expect(markdown).toContain('evidence/single-1.json');
    expect(markdown).toContain('本报告中的 simulated 数据来自单元测试 fixture');
    expect(markdown).toContain('真实 Jenkins 回调、真实 Worker 进程中断与真实部署尚未在本环境执行。');
    expect(markdown).toContain('| 小变更（small_change） | change |');
    expect(markdown).toContain('仅 simulated');
    expect(markdown).toContain('| 跨前后端（cross_stack） | integration |');
    expect(markdown).toContain('real 已验证');
    expect(markdown.split('\n').find((line) => line.includes('（duplicate_callback）'))).toContain('未验证');
    expect(markdown).toContain('## 复核步骤（场景目录）');
    expect(markdown).toContain('真实仓库上的小范围改动 + 独立 CI 通过记录');

    // 确定性：同输入同报告；对照顺序变化不改变报告；未验证项变化会改变 digest
    const again = buildEvaluationReport(input);
    expect(again).toEqual(report);
    expect(renderEvaluationMarkdown(input)).toBe(markdown);
    const reordered = buildEvaluationReport({ ...input, comparisons: [real, simulated] });
    expect(reordered.markdown).toBe(markdown);
    expect(reordered.digest).toBe(report.digest);
    const changedUnverified = buildEvaluationReport({ ...input, unverified: ['另一条未验证项。'] });
    expect(changedUnverified.digest).not.toBe(report.digest);
    expect(changedUnverified.markdown).toContain('另一条未验证项。');
    expect(changedUnverified.markdown).not.toContain('真实 Jenkins 回调、真实 Worker 进程中断与真实部署尚未在本环境执行。');

    // 无对照数据时仍输出完整覆盖矩阵与全部未验证项
    const empty = buildEvaluationReport({ comparisons: [], generatedAt: REPORT_AT });
    expect(empty.aggregates).toEqual([]);
    expect(empty.evidenceKinds).toEqual([]);
    expect(empty.unverifiedItems).toHaveLength(11);
    expect(empty.markdown).toContain('（尚无对照数据）');
    expect(empty.unverifiedItems.every((item) => item.includes('尚未验证'))).toBe(true);

    // 报告入参校验
    expectEvaluationError(() => buildEvaluationReport({ comparisons: [], generatedAt: 'not-a-time' }), 'INVALID_REPORT');
    expectEvaluationError(
      () => buildEvaluationReport({ comparisons: [], generatedAt: REPORT_AT, unverified: [123 as never] }),
      'INVALID_REPORT',
    );
    expectEvaluationError(
      () => buildEvaluationReport({ comparisons: [null as never], generatedAt: REPORT_AT }),
      'UNFAIR_COMPARISON',
    );
    const unfair = clone(simulated);
    unfair.multiWorker.input.baselineCommit = 'c'.repeat(40);
    expectEvaluationError(
      () => buildEvaluationReport({ comparisons: [unfair], generatedAt: REPORT_AT }),
      'UNFAIR_COMPARISON',
    );
    const duplicateId = clone(simulated);
    duplicateId.multiWorker.runs[0].costUsd = 0.5;
    expectEvaluationError(
      () => buildEvaluationReport({ comparisons: [simulated, duplicateId], generatedAt: REPORT_AT }),
      'DUPLICATE_COMPARISON',
    );
  });
});
