/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import {
  attributeFailure, triageFailure, computeRerunScope, buildRepairOrder, decideRepairStrategy,
  escalationReasonFor, repairBatchKey, failureSignature, createRepairState, applyCheckResult,
  LOCAL_FIX_CHECKS,
} from './failure-attribution';
import type {
  FailureInput, FailureReport, RepairTaskScope, RepairPolicy, RepairState,
} from './failure-attribution';

const runId = 'run-1';
const candidateDigest = 'a'.repeat(64);
const checkBatchId = 'ci:batch-1';

function r(name: string, status: FailureReport['status'], extra: Partial<FailureReport> = {}): FailureReport {
  return { name, status, evidenceId: `ev:${name}`, ...extra };
}

const baseTasks: RepairTaskScope[] = [
  { taskId: 'task-fe', role: 'frontend', writePaths: ['apps/admin-web/src'], acceptanceIds: ['AC-01'], checks: ['lint', 'test', 'build'] },
  { taskId: 'task-be', role: 'backend', writePaths: ['src/modules/payments'], acceptanceIds: ['AC-02'], checks: ['lint', 'test', 'build'] },
  { taskId: 'task-qa', role: 'qa', writePaths: ['test'], acceptanceIds: ['AC-03'], checks: ['unit', 'e2e'] },
  { taskId: 'task-unrelated', role: 'backend', writePaths: ['src/modules/auth'], acceptanceIds: ['AC-09'], checks: ['lint', 'test', 'build'] },
];

function input(reports: FailureReport[], extra: Partial<FailureInput> = {}): FailureInput {
  return {
    runId, candidateDigest, checkBatchId, specDigest: 'b'.repeat(64), commit: 'c'.repeat(40),
    environment: 'staging', reports, tasks: baseTasks, ...extra,
  };
}

const feReport = () => r('unit', 'failed', {
  path: 'apps/admin-web/src/pages/Home.tsx',
  output: 'FAIL apps/admin-web/src/pages/Home.test.tsx\nAssertionError: expected 1 to be 2',
  acceptanceIds: ['AC-01'],
});
const contractReports = () => [
  r('contract', 'failed', { path: 'apps/admin-web/src/types/order.ts', output: 'schema mismatch: response.totalAmount missing', acceptanceIds: ['AC-01'] }),
  r('api-contract', 'failed', { path: 'src/modules/payments/payments.dto.ts', output: 'contract validation failed: field totalAmount differs', acceptanceIds: ['AC-02'] }),
];
const conflictingReports = () => [
  r('frontend-build', 'failed', { path: 'apps/admin-web/src/App.tsx', output: 'build failed' }),
  r('smoke', 'infra_error', { output: 'ECONNREFUSED 127.0.0.1:3000' }),
];
const envReports = () => [r('e2e', 'infra_error', { output: 'ECONNREFUSED 127.0.0.1:3000' })];

function policy(overrides: Partial<RepairPolicy> = {}): RepairPolicy {
  return { maxRounds: 3, maxBatches: 5, stagnationLimit: 2, ...overrides };
}
function freshState(overrides: Partial<RepairPolicy> = {}): RepairState {
  return createRepairState({ runId, policy: policy(overrides) });
}
function passedReports(names = ['lint', 'test']): FailureReport[] {
  return names.map((name) => r(name, 'passed'));
}

describe('failure attribution classification', () => {
  it('classifies frontend, backend, contract and test failures from reports and paths', () => {
    const fe = attributeFailure(input([feReport()]));
    expect(fe.category).toBe('frontend');
    expect(fe.confidence).toBe('high');
    expect(fe.evidenceConflict).toBe(false);
    expect(fe.affectedTasks).toEqual(['task-fe']);
    expect(fe.affectedAcceptanceIds).toEqual(['AC-01']);
    expect(fe.affectedPaths).toEqual(expect.arrayContaining(['apps/admin-web/src/pages/Home.tsx', 'apps/admin-web/src/pages/Home.test.tsx']));
    expect(fe.failedChecks).toEqual(['unit']);
    expect(fe.evidenceRefs[0]).toMatchObject({ evidenceId: 'ev:unit', kind: 'report', source: 'unit', checkName: 'unit' });
    expect(fe.evidenceRefs[0].excerptDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(fe.attributionId).toBe(`attribution:${fe.digest.slice(0, 32)}`);
    expect(fe.evidenceRefs[0].excerpt?.length).toBeLessThanOrEqual(400);

    const be = attributeFailure(input([r('backend-api', 'failed', {
      path: 'src/modules/payments/payments.service.ts',
      output: 'TypeError: cannot read properties of undefined at src/modules/payments/payments.service.ts',
      acceptanceIds: ['AC-02'],
    })]));
    expect(be.category).toBe('backend');
    expect(be.affectedTasks).toEqual(['task-be']);

    const contract = attributeFailure(input(contractReports(), { tasks: baseTasks }));
    expect(contract.category).toBe('contract');
    expect(contract.evidenceConflict).toBe(false);
    expect(contract.affectedTasks).toEqual(['task-be', 'task-fe']);
    expect(contract.affectedAcceptanceIds).toEqual(['AC-01', 'AC-02']);
    expect(contract.conflicts).toEqual([]);

    const test = attributeFailure(input([r('unit', 'failed', {
      path: 'test/payments.spec.ts', output: 'AssertionError: expect(received).toEqual(expected)', acceptanceIds: ['AC-03'],
    })]));
    expect(test.category).toBe('test');
    expect(test.affectedTasks).toEqual(['task-qa']);
  });

  it('classifies environment failures from infra status, log patterns and logs', () => {
    const env = attributeFailure(input(envReports()));
    expect(env.category).toBe('environment');
    expect(env.affectedTasks).toEqual([]);
    expect(env.confidence).toBe('high');
    const logEnv = attributeFailure(input([r('lint', 'failed', { output: 'process exited with code 1' })], {
      logs: [{ evidenceId: 'log:runner', source: 'ci-runner', text: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock' }],
    }));
    expect(logEnv.category).toBe('environment');
    expect(logEnv.evidenceRefs.some((ref) => ref.kind === 'log' && ref.evidenceId === 'log:runner')).toBe(true);
    expect(env.evidenceRefs[0].evidenceId).toBe('ev:e2e');
  });

  it('marks conflicting evidence as unknown and routes to supervisor', () => {
    const conflict = attributeFailure(input(conflictingReports()));
    expect(conflict.evidenceConflict).toBe(true);
    expect(conflict.category).toBe('unknown');
    expect(conflict.confidence).toBe('low');
    expect(conflict.conflicts.join(' ')).toContain('environment');
    const { order } = triageFailure(input(conflictingReports()));
    expect(order.strategy).toBe('escalate_supervisor');
    expect(escalationReasonFor(conflict, order.strategy)).toBe('evidence_conflict');
    expect(order.requiresFullCi).toBe(false);
  });

  it('distinguishes unclear ownership and unknown attribution', () => {
    const unclear = attributeFailure(input([r('smoke', 'failed', { output: 'failed without details' })]));
    expect(unclear.category).toBe('test');
    expect(unclear.affectedTasks).toEqual([]);
    const unclearTriage = triageFailure(input([r('smoke', 'failed', { output: 'failed without details' })]));
    expect(unclearTriage.order.strategy).toBe('escalate_supervisor');
    expect(escalationReasonFor(unclear, unclearTriage.order.strategy)).toBe('ownership_unclear');
    const unknown = attributeFailure(input([r('build', 'failed', { output: 'error' })]));
    expect(unknown.category).toBe('unknown');
    const unknownTriage = triageFailure(input([r('build', 'failed', { output: 'error' })]));
    expect(unknownTriage.order.strategy).toBe('escalate_supervisor');
    expect(escalationReasonFor(unknown, unknownTriage.order.strategy)).toBe('attribution_unclear');
    expect(escalationReasonFor(attributeFailure(input([feReport()])), 'local_fix')).toBeNull();
  });

  it('is deterministic regardless of evidence order and emits evidence references', () => {
    const first = attributeFailure(input(contractReports()));
    const second = attributeFailure(input([...contractReports()].reverse()));
    expect(second.digest).toBe(first.digest);
    expect(second.evidenceRefs.map((ref) => ref.evidenceId)).toEqual([...second.evidenceRefs.map((ref) => ref.evidenceId)].sort());
    const longOutput = 'x'.repeat(1000);
    const truncated = attributeFailure(input([r('unit', 'failed', { output: longOutput })]));
    expect(truncated.evidenceRefs[0].excerpt).toHaveLength(400);
    expect(truncated.evidenceRefs[0].excerptDigest).not.toBe(truncated.evidenceRefs[0].excerpt);
    const again = triageFailure(input([feReport()]));
    const repeated = triageFailure(input([feReport()]));
    expect(repeated.digest).toBe(again.digest);
    expect(repeated.order.orderId).toBe(again.order.orderId);
  });

  it('rejects malformed failure input', () => {
    expect(() => attributeFailure(input([]))).toThrow('No failure evidence');
    expect(() => attributeFailure(input([r('lint', 'passed')]))).toThrow('No failure evidence');
    expect(() => attributeFailure(input([feReport(), feReport()]))).toThrow('Duplicate check report');
    expect(() => attributeFailure(input([r('unit', 'failed', { evidenceId: 'bad id' })]))).toThrow('evidenceId');
    expect(() => attributeFailure(input([feReport()], { candidateDigest: 'short' }))).toThrow('candidateDigest');
    expect(() => attributeFailure(input([feReport()], { reports: [{ ...feReport(), status: 'broken' as never }] }))).toThrow('Invalid report status');
    expect(() => attributeFailure(input([feReport()], { logs: [{ evidenceId: 'ev:unit', source: 's', text: 'x' }] }))).toThrow('Duplicate evidence id');
    const badTask: RepairTaskScope = { taskId: 't-bad', role: 'frontend', writePaths: ['src'], acceptanceIds: ['AC-01'], checks: [], dependsOn: ['missing'] };
    expect(() => attributeFailure(input([feReport()], { tasks: [badTask] }))).toThrow('Unknown task dependency');
  });
});

describe('minimal rerun scope', () => {
  it('reruns only the directly affected task and its dependents', () => {
    const tasks = baseTasks.map((task) => task.taskId === 'task-be' ? { ...task, dependsOn: ['task-fe'] } : task);
    const withDeps = computeRerunScope(tasks, { affectedPaths: ['apps/admin-web/src/pages/Home.tsx'], affectedAcceptanceIds: ['AC-01'], failedChecks: ['test'] });
    expect(withDeps.directTaskIds).toEqual(['task-fe']);
    expect(withDeps.taskIds).toEqual(['task-be', 'task-fe']);
    expect(withDeps.unmapped).toBe(false);
    expect(withDeps.taskIds).not.toContain('task-qa');
    expect(withDeps.taskIds).not.toContain('task-unrelated');
    expect(withDeps.checks).toEqual(['build', 'lint', 'test']);
    expect(withDeps.acceptanceIds).toEqual(['AC-01', 'AC-02']);
    const withoutDeps = computeRerunScope(baseTasks, { affectedPaths: ['apps/admin-web/src/pages/Home.tsx'], affectedAcceptanceIds: ['AC-01'], failedChecks: ['test'] });
    expect(withoutDeps.taskIds).toEqual(['task-fe']);
    expect(withoutDeps.acceptanceIds).toEqual(['AC-01']);
    const acceptanceOnly = computeRerunScope(baseTasks, { affectedPaths: [], affectedAcceptanceIds: ['AC-03'], failedChecks: [] });
    expect(acceptanceOnly.directTaskIds).toEqual(['task-qa']);
    expect(acceptanceOnly.unmapped).toBe(false);
  });

  it('does not match unrelated or prefix-colliding paths', () => {
    const unrelated = computeRerunScope(baseTasks, { affectedPaths: ['src/modules/auth/login.ts'], affectedAcceptanceIds: [], failedChecks: ['lint'] });
    expect(unrelated.directTaskIds).toEqual(['task-unrelated']);
    expect(unrelated.taskIds).toEqual(['task-unrelated']);
    const prefixCollision = computeRerunScope(baseTasks, { affectedPaths: ['apps/admin-web/src-other/App.tsx'], affectedAcceptanceIds: [] });
    expect(prefixCollision.unmapped).toBe(true);
    expect(prefixCollision.taskIds).toEqual([]);
    expect(prefixCollision.checks).toEqual([]);
    expect(computeRerunScope([], { affectedPaths: ['apps/admin-web/src/a.ts'], affectedAcceptanceIds: [] }).unmapped).toBe(true);
    expect(() => computeRerunScope([{ ...baseTasks[0], dependsOn: ['missing'] }], { affectedPaths: [], affectedAcceptanceIds: [] })).toThrow('Unknown task dependency');
    expect(() => computeRerunScope([baseTasks[0], baseTasks[0]], { affectedPaths: [], affectedAcceptanceIds: [] })).toThrow('Duplicate repair task');
  });
});

describe('repair order strategy and reproduction steps', () => {
  it('builds a local fix order with evidence and reproduction steps', () => {
    const triage = triageFailure(input([feReport()]));
    expect(triage.order.strategy).toBe('local_fix');
    expect(triage.order.requiresFullCi).toBe(true);
    expect(triage.order.rerun.directTaskIds).toEqual(['task-fe']);
    expect(triage.order.rerun.taskIds).toEqual(['task-fe']);
    expect(triage.order.rerun.checks).toEqual(['build', 'lint', 'test', 'unit']);
    expect(triage.order.orderId).toBe(`repair-order:${triage.order.digest.slice(0, 32)}`);
    expect(triage.order.summary).toContain('本地修复');
    expect(triage.order.reproductionSteps).toHaveLength(5);
    expect(triage.order.reproductionSteps[0]).toContain(checkBatchId);
    expect(triage.order.reproductionSteps[1]).toContain('unit');
    expect(triage.order.reproductionSteps[2]).toContain('ev:unit');
    expect(triage.order.evidenceRefs).toEqual(triage.attribution.evidenceRefs);
    expect(decideRepairStrategy(triage.attribution, triage.order.rerun)).toBe('local_fix');
    expect(triage.order.rerun.checks.every((check) => (LOCAL_FIX_CHECKS as readonly string[]).includes(check))).toBe(true);
  });

  it('chooses full CI rework for contract or non-local checks', () => {
    const contract = triageFailure(input(contractReports(), { requiredChecks: ['lint', 'test', 'build', 'contract'] }));
    expect(contract.order.strategy).toBe('full_ci_rework');
    expect(contract.order.rerun.checks).toEqual(['build', 'contract', 'lint', 'test']);
    expect(contract.order.rerun.directTaskIds).toEqual(['task-be', 'task-fe']);
    expect(contract.order.affectedTasks).toEqual(['task-be', 'task-fe']);
    expect(contract.order.requiresFullCi).toBe(true);
    const e2e = triageFailure(input([r('e2e', 'failed', { path: 'apps/admin-web/src/App.tsx', output: 'page crashed', acceptanceIds: ['AC-01'] })]));
    expect(e2e.attribution.category).toBe('frontend');
    expect(e2e.order.strategy).toBe('full_ci_rework');
    expect(e2e.order.rerun.checks).toEqual(['build', 'e2e', 'lint', 'test']);
  });

  it('routes environment failures to separate recovery without rerunning tasks', () => {
    const env = triageFailure(input(envReports(), { requiredChecks: ['lint', 'test', 'e2e'] }));
    expect(env.attribution.category).toBe('environment');
    expect(env.order.strategy).toBe('recover_environment');
    expect(env.order.rerun.taskIds).toEqual([]);
    expect(env.order.rerun.directTaskIds).toEqual([]);
    expect(env.order.rerun.checks).toEqual(['e2e', 'lint', 'test']);
    expect(env.order.affectedTasks).toEqual([]);
    expect(env.order.requiresFullCi).toBe(true);
    expect(env.order.summary).toContain('环境恢复');
    expect(env.order.reproductionSteps.join(' ')).toContain('环境');
    const noRequired = triageFailure(input(envReports()));
    expect(noRequired.order.rerun.checks).toEqual(['e2e']);
  });

  it('keeps escalation orders free of automatic rerun', () => {
    const conflict = triageFailure(input(conflictingReports()));
    expect(conflict.order.strategy).toBe('escalate_supervisor');
    expect(conflict.order.requiresFullCi).toBe(false);
    expect(conflict.order.summary).toContain('升级协调');
    expect(conflict.order.reproductionSteps.join(' ')).toContain('Supervisor');
    const built = buildRepairOrder(conflict.attribution, { tasks: [] });
    expect(built.strategy).toBe('escalate_supervisor');
  });
});

describe('idempotent repair batches, history, budget, rounds and stagnation', () => {
  const feObs = () => input([feReport()]);

  it('enters review when all required checks pass, even without a repair batch', () => {
    const state = freshState();
    const decision = applyCheckResult(state, input(passedReports(), { requiredChecks: ['lint', 'test'], tasks: [] }));
    expect(decision.outcome).toBe('enter_review');
    expect(decision.state.digest).toBe(state.digest);
    expect(decision.state.batches).toEqual([]);
    const allPassed = applyCheckResult(state, input(passedReports(['lint']), { tasks: [] }));
    expect(allPassed.outcome).toBe('enter_review');
  });

  it('creates one batch for repeated callbacks of the same run/candidate/checkBatch', () => {
    const state = freshState();
    const first = applyCheckResult(state, feObs());
    expect(first.outcome).toBe('repair_queued');
    if (first.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    expect(first.batch.round).toBe(1);
    expect(first.batch.strategy).toBe('local_fix');
    expect(first.batch.batchId).toMatch(/^repair:[a-f0-9]{32}$/);
    expect(first.batch.batchKey).toBe(repairBatchKey(runId, candidateDigest, checkBatchId));
    expect(first.state.batches).toHaveLength(1);
    expect(first.state.batches[0].order.digest).toBe(first.order.digest);
    const repeated = applyCheckResult(first.state, input([{ ...feReport(), output: 'different output, same batch' }]));
    expect(repeated.outcome).toBe('duplicate');
    if (repeated.outcome !== 'duplicate') throw new Error('unexpected outcome');
    expect(repeated.batch.batchId).toBe(first.batch.batchId);
    expect(repeated.state.digest).toBe(first.state.digest);
    expect(repeated.state.batches).toHaveLength(1);
    expect(repeated.state.batches[0].round).toBe(1);
    expect(failureSignature(attributeFailure(feObs()))).toBe(first.batch.failureSignature);
    expect(repairBatchKey(runId, 'b'.repeat(64), checkBatchId)).not.toBe(repairBatchKey(runId, candidateDigest, checkBatchId));
    expect(repairBatchKey(runId, candidateDigest, 'ci:batch-2')).not.toBe(repairBatchKey(runId, candidateDigest, checkBatchId));
    const nextCandidate = applyCheckResult(repeated.state, input([feReport()], { candidateDigest: 'b'.repeat(64) }));
    expect(nextCandidate.outcome).toBe('repair_queued');
    if (nextCandidate.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    expect(nextCandidate.batch.round).toBe(2);
    expect(nextCandidate.batch.batchKey).toBe(repairBatchKey(runId, 'b'.repeat(64), checkBatchId));
  });

  it('counts failure rounds and stops on stagnation after repeated identical failures', () => {
    const state = freshState({ maxRounds: 5, maxBatches: 10, stagnationLimit: 2 });
    const round1 = applyCheckResult(state, feObs());
    if (round1.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    const round2 = applyCheckResult(round1.state, input([feReport()], { checkBatchId: 'ci:batch-2' }));
    if (round2.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    expect(round2.batch.round).toBe(2);
    expect(round2.state.batches.map((batch) => batch.round)).toEqual([1, 2]);
    const round3 = applyCheckResult(round2.state, input([feReport()], { checkBatchId: 'ci:batch-3' }));
    expect(round3.outcome).toBe('escalated');
    if (round3.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(round3.escalation.reason).toBe('stagnation');
    expect(round3.escalation.message).toContain('stagnationLimit=2');
    expect(round3.state.batches).toHaveLength(2);
    expect(round3.state.escalations).toHaveLength(1);
    const duplicate = applyCheckResult(round3.state, input([feReport()], { checkBatchId: 'ci:batch-3' }));
    expect(duplicate.outcome).toBe('escalated');
    if (duplicate.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.state.digest).toBe(round3.state.digest);
    expect(duplicate.state.escalations).toHaveLength(1);
  });

  it('escalates on round limit and budget exhaustion without creating another batch', () => {
    const roundState = freshState({ maxRounds: 1, maxBatches: 5, stagnationLimit: 5 });
    const first = applyCheckResult(roundState, feObs());
    if (first.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    const limited = applyCheckResult(first.state, input([feReport()], { checkBatchId: 'ci:batch-2' }));
    expect(limited.outcome).toBe('escalated');
    if (limited.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(limited.escalation.reason).toBe('round_limit');
    expect(limited.state.batches).toHaveLength(1);

    const budgetState = freshState({ maxRounds: 5, maxBatches: 1, stagnationLimit: 5 });
    const queued = applyCheckResult(budgetState, feObs());
    if (queued.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    const exhausted = applyCheckResult(queued.state, input([feReport()], { checkBatchId: 'ci:batch-2' }));
    expect(exhausted.outcome).toBe('escalated');
    if (exhausted.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(exhausted.escalation.reason).toBe('budget_exhausted');
    expect(exhausted.state.batches).toHaveLength(1);
  });

  it('lets the final passing round enter review and resolves the queued batch', () => {
    const state = freshState({ maxRounds: 1, maxBatches: 1, stagnationLimit: 1 });
    const queued = applyCheckResult(state, feObs());
    if (queued.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    const passing = input(passedReports(), { candidateDigest: 'd'.repeat(64), checkBatchId: 'ci:batch-2', requiredChecks: ['lint', 'test'], tasks: [] });
    const passed = applyCheckResult(queued.state, passing);
    expect(passed.outcome).toBe('enter_review');
    if (passed.outcome !== 'enter_review') throw new Error('unexpected outcome');
    expect(passed.resolvedBatchIds).toEqual([queued.batch.batchId]);
    expect(passed.state.batches[0].status).toBe('resolved');
    const passedAgain = applyCheckResult(passed.state, passing);
    expect(passedAgain.outcome).toBe('enter_review');
    if (passedAgain.outcome !== 'enter_review') throw new Error('unexpected outcome');
    expect(passedAgain.resolvedBatchIds).toEqual([]);
    expect(passedAgain.state.digest).toBe(passed.state.digest);
    expect(passedAgain.state.batches).toHaveLength(1);
  });

  it('returns incomplete for missing or skipped required checks', () => {
    const state = freshState();
    const skipped = applyCheckResult(state, input([r('test', 'skipped')], { requiredChecks: ['lint', 'test'], tasks: [] }));
    expect(skipped.outcome).toBe('incomplete');
    if (skipped.outcome !== 'incomplete') throw new Error('unexpected outcome');
    expect(skipped.missingChecks).toEqual(['lint', 'test']);
    expect(skipped.state.digest).toBe(state.digest);
    const missing = applyCheckResult(state, input(passedReports(['lint']), { requiredChecks: ['lint', 'test'], tasks: [] }));
    expect(missing.outcome).toBe('incomplete');
    if (missing.outcome !== 'incomplete') throw new Error('unexpected outcome');
    expect(missing.missingChecks).toEqual(['test']);
  });

  it('registers environment recovery batches without task reruns', () => {
    const state = freshState();
    const queued = applyCheckResult(state, input(envReports(), { checkBatchId: 'ci:env-1' }));
    if (queued.outcome !== 'repair_queued') throw new Error('unexpected outcome');
    expect(queued.batch.category).toBe('environment');
    expect(queued.batch.strategy).toBe('recover_environment');
    expect(queued.order.rerun.taskIds).toEqual([]);
    expect(queued.order.rerun.checks).toEqual(['e2e']);
    expect(queued.order.requiresFullCi).toBe(true);
    const passed = applyCheckResult(queued.state, input(passedReports(['e2e']), { requiredChecks: ['e2e'], candidateDigest: 'e'.repeat(64), checkBatchId: 'ci:env-2', tasks: [] }));
    expect(passed.outcome).toBe('enter_review');
  });

  it('escalates evidence conflicts and unclear ownership idempotently', () => {
    const state = freshState();
    const conflict = applyCheckResult(state, input(conflictingReports()));
    expect(conflict.outcome).toBe('escalated');
    if (conflict.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(conflict.escalation.reason).toBe('evidence_conflict');
    expect(conflict.order?.strategy).toBe('escalate_supervisor');
    expect(conflict.state.batches).toHaveLength(0);
    expect(conflict.state.escalations).toHaveLength(1);
    const repeat = applyCheckResult(conflict.state, input(conflictingReports()));
    expect(repeat.outcome).toBe('escalated');
    if (repeat.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(repeat.duplicate).toBe(true);
    expect(repeat.state.digest).toBe(conflict.state.digest);
    expect(repeat.state.escalations).toHaveLength(1);

    const unclear = applyCheckResult(freshState(), input([r('smoke', 'failed', { output: 'failed' })]));
    expect(unclear.outcome).toBe('escalated');
    if (unclear.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(unclear.escalation.reason).toBe('ownership_unclear');
    expect(unclear.state.batches).toHaveLength(0);
    const unknown = applyCheckResult(freshState(), input([r('build', 'failed', { output: 'error' })]));
    expect(unknown.outcome).toBe('escalated');
    if (unknown.outcome !== 'escalated') throw new Error('unexpected outcome');
    expect(unknown.escalation.reason).toBe('attribution_unclear');
  });

  it('rejects invalid state, observations and malformed reports', () => {
    const state = freshState();
    expect(() => applyCheckResult(state, input([]))).toThrow('No check reports');
    expect(() => applyCheckResult(state, input(passedReports(), { runId: 'run-other' }))).toThrow('does not match repair state');
    const tampered: RepairState = { ...state, batches: [] };
    tampered.digest = '0'.repeat(64);
    expect(() => applyCheckResult(tampered, input(passedReports(), { tasks: [] }))).toThrow('Repair state digest mismatch');
    expect(() => createRepairState({ runId, policy: { ...policy(), maxRounds: 0 } })).toThrow('maxRounds');
    expect(() => createRepairState({ runId, policy: { ...policy(), stagnationLimit: -1 } })).toThrow('stagnationLimit');
    expect(() => applyCheckResult(state, input(passedReports(), { tasks: [] }))).not.toThrow();
  });
});
