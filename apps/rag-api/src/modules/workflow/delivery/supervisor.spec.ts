/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import {
  shouldTriggerSupervisor, startSupervisor, planInvestigation, assertReadOnlyInvestigation,
  aggregateSupervisorFindings, applySupervisorRound, degradeToSingleExecutor, SUPERVISOR_READ_ONLY_TOOLS,
} from './supervisor';
import type {
  SupervisorFinding, SupervisorPolicy, SupervisorSignal, SupervisorTaskScope, SupervisorRoundDecision,
} from './supervisor';
import { attributeFailure } from './failure-attribution';
import type { RuntimeBudget } from './runtime-control';

const runId = 'run-1';
const budget: RuntimeBudget = { maxCalls: 10, maxTokens: 5000, maxDurationMs: 20_000, maxCostUsd: 5 };

function policy(overrides: Partial<SupervisorPolicy> = {}): SupervisorPolicy {
  return { maxRounds: 2, budget, ...overrides };
}
const taskFe: SupervisorTaskScope = {
  taskId: 'task-fe', role: 'frontend', writePaths: ['apps/admin-web/src'], acceptanceIds: ['AC-01'],
  checks: ['lint', 'test', 'build'], allowedTools: ['repo.read', 'repo.write'],
};
const taskBe: SupervisorTaskScope = {
  taskId: 'task-be', role: 'backend', writePaths: ['src/modules/payments'], acceptanceIds: ['AC-02'],
  checks: ['lint', 'test', 'build'], allowedTools: ['repo.read', 'repo.write'],
};
function finding(overrides: Partial<SupervisorFinding> = {}): SupervisorFinding {
  return {
    findingId: 'finding-1', track: 'ownership', claim: '归属 task-fe', conclusion: 'confirmed',
    evidenceIds: ['ev:1'], affectedTasks: ['task-fe'], affectedPaths: ['apps/admin-web/src/App.tsx'],
    acceptanceIds: ['AC-01'], checkNames: ['test'], ...overrides,
  };
}
function conflictSignal(): SupervisorSignal {
  return { attribution: { category: 'unknown', evidenceConflict: true, conflicts: ['环境异常与前端证据并存'], affectedTasks: [] } };
}
function roundInput(findings: SupervisorFinding[], extra: Partial<{ usage: { calls: number; tokens: number; durationMs: number; costUsd: number }; requirementClear: boolean; tasks: SupervisorTaskScope[] }> = {}) {
  return { findings, usage: { calls: 1, tokens: 100, durationMs: 50, costUsd: 0.1 }, tasks: [taskFe, taskBe], ...extra };
}
function expectOutcome<T extends SupervisorRoundDecision['outcome']>(decision: SupervisorRoundDecision, outcome: T): Extract<SupervisorRoundDecision, { outcome: T }> {
  if (decision.outcome !== outcome) throw new Error(`expected ${outcome}, got ${decision.outcome}`);
  return decision as Extract<SupervisorRoundDecision, { outcome: T }>;
}

describe('supervisor trigger gating', () => {
  it('does not trigger for clear attribution or clear environment failures', () => {
    const clear = shouldTriggerSupervisor({ attribution: { category: 'frontend', affectedTasks: ['task-fe'], evidenceConflict: false } });
    expect(clear).toMatchObject({ required: false, reasons: [], requirementClear: true });
    expect(clear.digest).toMatch(/^[a-f0-9]{64}$/);
    const environment = shouldTriggerSupervisor({ attribution: { category: 'environment', affectedTasks: [] } });
    expect(environment.required).toBe(false);
    const contract = shouldTriggerSupervisor({ attribution: { category: 'contract', affectedTasks: ['task-fe', 'task-be'] } });
    expect(contract.required).toBe(false);
    const requirementOnly = shouldTriggerSupervisor({ attribution: { category: 'frontend', affectedTasks: ['task-fe'] }, requirementClear: false });
    expect(requirementOnly.required).toBe(false);
    expect(requirementOnly.requirementClear).toBe(false);
    const empty = shouldTriggerSupervisor({});
    expect(empty.required).toBe(false);
  });

  it('triggers only for evidence conflict, unclear attribution or dependency change', () => {
    const conflict = shouldTriggerSupervisor({ attribution: { category: 'frontend', affectedTasks: ['task-fe'], evidenceConflict: true, conflicts: ['two reports disagree'] } });
    expect(conflict.required).toBe(true);
    expect(conflict.reasons).toEqual(['evidence_conflict']);
    expect(conflict.details).toContain('two reports disagree');
    const explicitConflict = shouldTriggerSupervisor({ evidenceConflicts: ['report A vs report B'] });
    expect(explicitConflict.reasons).toEqual(['evidence_conflict']);
    const unknown = shouldTriggerSupervisor({ attribution: { category: 'unknown', affectedTasks: [] } });
    expect(unknown.required).toBe(true);
    expect(unknown.reasons).toEqual(['unclear_attribution']);
    const noOwner = shouldTriggerSupervisor({ attribution: { category: 'backend', affectedTasks: [] } });
    expect(noOwner.required).toBe(true);
    expect(noOwner.reasons).toEqual(['unclear_attribution']);
    const ownership = shouldTriggerSupervisor({ ownershipUnclear: true });
    expect(ownership.reasons).toEqual(['unclear_attribution']);
    const dependency = shouldTriggerSupervisor({
      dependencyChanges: [{ taskId: 'task-be', dependencyTaskId: 'task-fe', before: 'v1', after: 'v2' }],
    });
    expect(dependency.required).toBe(true);
    expect(dependency.reasons).toEqual(['dependency_change']);
    expect(dependency.details[0]).toContain('v1 -> v2');
    const combined = shouldTriggerSupervisor({
      ...conflictSignal(),
      dependencyChanges: [{ taskId: 'task-be', dependencyTaskId: 'task-fe', before: null, after: 'v1' }],
    });
    expect(combined.reasons).toEqual(['evidence_conflict', 'unclear_attribution', 'dependency_change']);
  });

  it('uses real failure attribution without triggering on clear ownership', () => {
    const clearAttribution = attributeFailure({
      runId, candidateDigest: 'a'.repeat(64), checkBatchId: 'ci:batch-1', tasks: [taskFe],
      reports: [{ name: 'unit', status: 'failed', evidenceId: 'ev:unit', path: 'apps/admin-web/src/App.tsx', output: 'AssertionError: expected 1 to be 2', acceptanceIds: ['AC-01'] }],
    });
    expect(clearAttribution.category).toBe('frontend');
    expect(clearAttribution.affectedTasks).toEqual(['task-fe']);
    expect(shouldTriggerSupervisor({ attribution: clearAttribution }).required).toBe(false);
    const conflictAttribution = attributeFailure({
      runId, candidateDigest: 'a'.repeat(64), checkBatchId: 'ci:batch-2', tasks: [taskFe],
      reports: [
        { name: 'frontend-build', status: 'failed', evidenceId: 'ev:fe', path: 'apps/admin-web/src/App.tsx', output: 'build failed' },
        { name: 'smoke', status: 'infra_error', evidenceId: 'ev:env', output: 'ECONNREFUSED 127.0.0.1:3000' },
      ],
    });
    expect(conflictAttribution.evidenceConflict).toBe(true);
    const triggered = shouldTriggerSupervisor({ attribution: conflictAttribution });
    expect(triggered.required).toBe(true);
    expect(triggered.reasons).toContain('evidence_conflict');
  });

  it('rejects malformed trigger input', () => {
    expect(() => shouldTriggerSupervisor(null as never)).toThrow('Invalid supervisor signal');
    expect(() => shouldTriggerSupervisor({ attribution: { category: 'bogus' as never } })).toThrow('category');
    expect(() => shouldTriggerSupervisor({ dependencyChanges: [{ taskId: 'task-be', dependencyTaskId: 'task-fe', before: 'v1', after: 'v1' }] })).toThrow('before/after');
    expect(() => shouldTriggerSupervisor({ dependencyChanges: [{ taskId: 'bad id', dependencyTaskId: 'task-fe', before: null, after: 'v1' }] })).toThrow('dependency taskId');
    expect(() => shouldTriggerSupervisor({ evidenceConflicts: [1 as never] })).toThrow('evidence conflicts');
  });
});

describe('read-only investigation plan', () => {
  it('starts an investigation with parallel read-only tracks for conflict or unclear attribution', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy() });
    expect(started.started).toBe(true);
    expect(started.trigger.required).toBe(true);
    expect(started.session?.status).toBe('investigating');
    expect(started.session?.sessionId).toMatch(/^supervisor:/);
    expect(started.session?.budget.usage).toEqual({ calls: 0, tokens: 0, durationMs: 0, costUsd: 0 });
    expect(started.session?.rounds).toEqual([]);
    const investigation = started.investigation!;
    expect(investigation.writeAllowed).toBe(false);
    expect(investigation.readOnly).toBe(true);
    expect(investigation.tasks.map((task) => task.track)).toEqual(['evidence', 'ownership']);
    expect(investigation.waves).toHaveLength(1);
    expect(investigation.waves[0]).toHaveLength(2);
    expect(investigation.tasks.every((task) => task.readOnly && task.allowedTools.every((tool) => (SUPERVISOR_READ_ONLY_TOOLS as readonly string[]).includes(tool)))).toBe(true);
    expect(() => assertReadOnlyInvestigation(investigation)).not.toThrow();
    const dependent = startSupervisor({ runId, signal: { dependencyChanges: [{ taskId: 'task-be', dependencyTaskId: 'task-fe', before: 'v1', after: 'v2' }] }, policy: policy() });
    expect(dependent.investigation?.tasks.map((task) => task.track)).toEqual(['dependency']);
    expect(dependent.investigation?.tasks[0].allowedTools).toContain('dependency.read');
  });

  it('does not create a session, budget or investigation for clear attribution', () => {
    const started = startSupervisor({ runId, signal: { attribution: { category: 'frontend', affectedTasks: ['task-fe'] } }, policy: policy() });
    expect(started.started).toBe(false);
    expect(started.session).toBeNull();
    expect(started.investigation).toBeNull();
    expect(started.decisionId).toMatch(/^supervisor-start:/);
  });

  it('rejects any write-capable or tampered investigation plan', () => {
    const plan = planInvestigation(startSupervisor({ runId, signal: conflictSignal(), policy: policy() }).session!);
    const writeTool = { ...plan, tasks: plan.tasks.map((task, index) => index === 0 ? { ...task, allowedTools: ['repo.read', 'repo.write'] } : task) };
    expect(() => assertReadOnlyInvestigation(writeTool)).toThrow('Read-only investigation violated');
    expect(() => assertReadOnlyInvestigation({ ...plan, writeAllowed: true as never })).toThrow('forbid writes');
    expect(() => assertReadOnlyInvestigation({ ...plan, readOnly: false as never })).toThrow('must be readOnly');
    expect(() => assertReadOnlyInvestigation({ ...plan, tasks: plan.tasks.map((task) => ({ ...task, readOnly: false as never })) })).toThrow('is not readOnly');
    expect(() => assertReadOnlyInvestigation({ ...plan, waves: [plan.waves[0].slice(1)] })).toThrow('waves do not match');
    const tamperedWaves = { ...plan, waves: [['investigation:evidence']] };
    expect(() => assertReadOnlyInvestigation(tamperedWaves)).toThrow('Read-only investigation violated');
  });

  it('turns zero budget or unclear requirement into human handoff at start', () => {
    const noBudget = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ budget: { ...budget, maxCalls: 0 } }) });
    expect(noBudget.started).toBe(true);
    expect(noBudget.session?.status).toBe('human_required');
    expect(noBudget.session?.humanReasons).toEqual(['budget_exhausted']);
    expect(noBudget.investigation).toBeNull();
    const unclear = startSupervisor({ runId, signal: { ...conflictSignal(), requirementClear: false }, policy: policy() });
    expect(unclear.session?.status).toBe('human_required');
    expect(unclear.session?.humanReasons).toEqual(['requirement_unclear']);
    expect(unclear.investigation).toBeNull();
    expect(() => startSupervisor({ runId, signal: conflictSignal(), policy: policy({ maxRounds: 0 }) })).toThrow('maxRounds');
    expect(() => startSupervisor({ runId, signal: conflictSignal(), policy: policy({ executionMode: 'parallel' as never }) })).toThrow('executionMode');
    expect(() => startSupervisor({ runId: 'bad id', signal: conflictSignal(), policy: policy() })).toThrow('runId');
  });
});

describe('evidence summary', () => {
  it('deduplicates evidence and resolves only with confirmed, non-conflicting ownership', () => {
    const summary = aggregateSupervisorFindings([
      finding(),
      finding({ findingId: 'finding-2', track: 'evidence', claim: '前端构建日志一致', evidenceIds: ['ev:1', 'ev:2'], affectedTasks: undefined, affectedPaths: undefined, acceptanceIds: undefined, checkNames: undefined, strategy: 'local_fix' }),
    ]);
    expect(summary.summaryId).toMatch(/^evidence-summary:/);
    expect(summary.evidence.map((item) => item.evidenceId)).toEqual(['ev:1', 'ev:2']);
    expect(summary.evidence[0]).toMatchObject({ evidenceId: 'ev:1', tracks: ['evidence', 'ownership'], findingIds: ['finding-1', 'finding-2'] });
    expect(summary.affectedTasks).toEqual(['task-fe']);
    expect(summary.affectedPaths).toEqual(['apps/admin-web/src/App.tsx']);
    expect(summary.acceptanceIds).toEqual(['AC-01']);
    expect(summary.checkNames).toEqual(['test']);
    expect(summary.strategies).toEqual(['local_fix']);
    expect(summary.resolved).toBe(true);
    expect(summary.conflicts).toEqual([]);
    const conflicting = aggregateSupervisorFindings([finding({ conclusion: 'conflict' })]);
    expect(conflicting.resolved).toBe(false);
    expect(conflicting.conflicts).toEqual(['归属 task-fe']);
    const unresolved = aggregateSupervisorFindings([finding({ conclusion: 'unresolved' })]);
    expect(unresolved.resolved).toBe(false);
    expect(unresolved.unresolved).toEqual(['归属 task-fe']);
    const noOwner = aggregateSupervisorFindings([finding({ affectedTasks: [] })]);
    expect(noOwner.resolved).toBe(false);
    const env = aggregateSupervisorFindings([finding({ affectedTasks: [], affectedPaths: [], acceptanceIds: [], checkNames: [], strategy: 'recover_environment' })]);
    expect(env.resolved).toBe(true);
  });

  it('rejects malformed findings', () => {
    expect(() => aggregateSupervisorFindings([])).toThrow('Invalid supervisor findings');
    expect(() => aggregateSupervisorFindings([finding({ evidenceIds: [] })])).toThrow('requires evidence');
    expect(() => aggregateSupervisorFindings([finding(), finding()])).toThrow('Duplicate supervisor finding');
    expect(() => aggregateSupervisorFindings([finding({ conclusion: 'maybe' as never })])).toThrow('conclusion');
    expect(() => aggregateSupervisorFindings([finding({ strategy: 'auto' as never })])).toThrow('strategy');
    expect(() => aggregateSupervisorFindings([finding({ evidenceIds: ['bad id'] })])).toThrow('evidenceId');
  });
});

describe('supervisor rounds, budgets and local plans', () => {
  it('continues after unresolved evidence, then proposes a scoped local plan', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ maxRounds: 2 }) });
    let session = started.session!;
    const first = applySupervisorRound(session, roundInput([finding({ conclusion: 'unresolved' })]));
    const continued = expectOutcome(first, 'continue');
    session = continued.session;
    expect(session.status).toBe('investigating');
    expect(session.rounds).toHaveLength(1);
    expect(session.budget.usage).toEqual({ calls: 1, tokens: 100, durationMs: 50, costUsd: 0.1 });
    expect(continued.investigation.writeAllowed).toBe(false);
    expect(continued.investigation.waves[0].length).toBe(2);
    expect(continued.round.outcome).toBe('continue');
    const second = applySupervisorRound(session, roundInput([
      finding(),
      finding({ findingId: 'finding-2', track: 'evidence', claim: '前端日志确认归属', evidenceIds: ['ev:1', 'ev:2'], affectedTasks: undefined, affectedPaths: undefined, acceptanceIds: undefined, checkNames: ['test'], strategy: 'local_fix' }),
    ], { usage: { calls: 2, tokens: 300, durationMs: 70, costUsd: 0.2 } }));
    const ready = expectOutcome(second, 'plan_ready');
    expect(ready.session.status).toBe('plan_ready');
    expect(ready.session.rounds).toHaveLength(2);
    expect(ready.summary.resolved).toBe(true);
    expect(ready.session.budget.usage).toEqual({ calls: 3, tokens: 400, durationMs: 120, costUsd: 0.3 });
    expect(ready.plan.strategy).toBe('local_fix');
    expect(ready.plan.mode).toBe('coordinated');
    expect(ready.plan.affectedTasks).toEqual(['task-fe']);
    expect(ready.plan.affectedTasks).not.toContain('task-be');
    expect(ready.plan.affectedPaths).toEqual(expect.arrayContaining(['apps/admin-web/src', 'apps/admin-web/src/App.tsx']));
    const fixStep = ready.plan.steps.find((step) => step.kind === 'local_fix')!;
    expect(fixStep).toMatchObject({ taskId: 'task-fe', role: 'frontend', writePaths: ['apps/admin-web/src'], allowedTools: ['repo.read', 'repo.write'] });
    expect(fixStep.writePaths).toEqual(taskFe.writePaths);
    expect(fixStep.allowedTools).toEqual(taskFe.allowedTools);
    expect(ready.plan.steps.map((step) => step.kind)).toEqual(['local_fix', 'rerun_checks']);
    expect(ready.plan.waves).toEqual([['step:fix:task-fe'], ['step:rerun_checks']]);
    expect(ready.plan.requiresFullCi).toBe(true);
    expect(ready.plan.evidenceIds).toEqual(['ev:1', 'ev:2']);
    expect(ready.plan.planId).toBe(`supervisor-plan:${ready.plan.digest.slice(0, 32)}`);
    expect(() => applySupervisorRound(ready.session, roundInput([finding()]))).toThrow('not investigating');
  });

  it('turns persistent conflict into human handoff at maxRounds and refuses further rounds', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ maxRounds: 1 }) });
    const decision = expectOutcome(applySupervisorRound(started.session!, roundInput([finding({ conclusion: 'conflict' })])), 'human_required');
    expect(decision.reasons).toEqual(['conflict_unresolved', 'max_rounds']);
    expect(decision.session.status).toBe('human_required');
    expect(decision.message).toContain('转人工');
    expect(decision.session.localPlan).toBeUndefined();
    expect(() => applySupervisorRound(decision.session, roundInput([finding()]))).toThrow('not investigating');
    const ownership = startSupervisor({ runId, signal: { attribution: { category: 'backend', affectedTasks: [] } }, policy: policy({ maxRounds: 1 }) });
    const unresolved = expectOutcome(applySupervisorRound(ownership.session!, roundInput([finding({ conclusion: 'unresolved' })])), 'human_required');
    expect(unresolved.reasons).toEqual(['ownership_unresolved', 'max_rounds']);
  });

  it('hands requirement ambiguity and budget exhaustion to a human', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ maxRounds: 3 }) });
    const unclear = expectOutcome(applySupervisorRound(started.session!, roundInput([finding()], { requirementClear: false })), 'human_required');
    expect(unclear.reasons).toEqual(['requirement_unclear']);
    expect(unclear.session.status).toBe('human_required');
    const tight = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ maxRounds: 3, budget: { ...budget, maxCalls: 1 } }) });
    const exhausted = expectOutcome(applySupervisorRound(tight.session!, roundInput([finding({ conclusion: 'unresolved' })])), 'human_required');
    expect(exhausted.reasons).toEqual(['ownership_unresolved', 'budget_exhausted']);
    expect(exhausted.session.budget.status).toBe('exhausted');
    expect(exhausted.message).toContain('协调预算耗尽');
    const finalBudget = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ maxRounds: 3, budget: { ...budget, maxCalls: 1 } }) });
    const resolvedAtLimit = expectOutcome(applySupervisorRound(finalBudget.session!, roundInput([finding()])), 'plan_ready');
    expect(resolvedAtLimit.session.budget.status).toBe('exhausted');
  });

  it('rejects malformed round input and unknown affected tasks', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy() });
    expect(() => applySupervisorRound(started.session!, { findings: [] })).toThrow('Invalid supervisor findings');
    expect(() => applySupervisorRound(started.session!, { findings: [finding()], usage: { calls: -1 } })).toThrow('Invalid calls usage');
    expect(() => applySupervisorRound(started.session!, { findings: [finding()], requirementClear: 'yes' as never })).toThrow('requirementClear');
    expect(() => applySupervisorRound(started.session!, { findings: [finding({ affectedTasks: ['task-ghost'] })], tasks: [taskFe] })).toThrow('Unknown affected task scope');
  });
});

describe('single executor fallback and parallel safety', () => {
  it('serializes a coordinated multi-task plan into a single executor without expanding scope or tools', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy() });
    const ready = expectOutcome(applySupervisorRound(started.session!, roundInput([
      finding({ affectedTasks: ['task-fe', 'task-be'], affectedPaths: ['apps/admin-web/src/App.tsx', 'src/modules/payments/pay.ts'], acceptanceIds: ['AC-01', 'AC-02'] }),
    ])), 'plan_ready');
    expect(ready.plan.strategy).toBe('full_ci_rework');
    expect(ready.plan.mode).toBe('coordinated');
    expect(ready.plan.waves).toHaveLength(2);
    expect([...ready.plan.waves[0]].sort()).toEqual(['step:fix:task-be', 'step:fix:task-fe']);
    expect(ready.plan.waves[1]).toEqual(['step:rerun_checks']);
    const single = degradeToSingleExecutor(ready.plan);
    expect(ready.plan.mode).toBe('coordinated');
    expect(single.mode).toBe('single_executor');
    expect(single.sessionId).toBe(ready.plan.sessionId);
    expect(single.strategy).toBe(ready.plan.strategy);
    expect(single.steps).toEqual(ready.plan.steps);
    expect(single.waves).toEqual([['step:fix:task-be'], ['step:fix:task-fe'], ['step:rerun_checks']]);
    expect(single.digest).not.toBe(ready.plan.digest);
    expect(single.planId).not.toBe(ready.plan.planId);
    for (const step of single.steps.filter((item) => item.kind === 'local_fix')) {
      const scope = step.taskId === 'task-be' ? taskBe : taskFe;
      expect(step.writePaths).toEqual(scope.writePaths);
      expect(step.allowedTools).toEqual(scope.allowedTools);
    }
  });

  it('honours executionMode single_executor and keeps overlapping writes out of the same wave', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy({ executionMode: 'single_executor' }) });
    const ready = expectOutcome(applySupervisorRound(started.session!, roundInput([finding()])), 'plan_ready');
    expect(ready.plan.mode).toBe('single_executor');
    expect(ready.plan.waves).toEqual([['step:fix:task-fe'], ['step:rerun_checks']]);
    const overlapStarted = startSupervisor({ runId, signal: conflictSignal(), policy: policy() });
    const overlapping = {
      ...taskBe, taskId: 'task-fe2', writePaths: ['apps/admin-web/src/pages'], acceptanceIds: ['AC-04'], allowedTools: ['repo.read', 'repo.write'],
    };
    const overlapped = expectOutcome(applySupervisorRound(overlapStarted.session!, roundInput([
      finding({ affectedTasks: ['task-fe', 'task-fe2'], affectedPaths: ['apps/admin-web/src/App.tsx'], acceptanceIds: ['AC-01'] }),
    ], { tasks: [taskFe, overlapping] })), 'plan_ready');
    expect(overlapped.plan.waves).toHaveLength(3);
    expect(overlapped.plan.waves[0]).toHaveLength(1);
    expect(overlapped.plan.waves[1]).toHaveLength(1);
    expect(overlapped.plan.waves[2]).toEqual(['step:rerun_checks']);
  });

  it('plans separate environment recovery without code tasks', () => {
    const started = startSupervisor({ runId, signal: conflictSignal(), policy: policy() });
    const ready = expectOutcome(applySupervisorRound(started.session!, roundInput([
      finding({ affectedTasks: [], affectedPaths: [], acceptanceIds: ['AC-01'], checkNames: ['e2e'], strategy: 'recover_environment', evidenceIds: ['ev:env'] }),
    ])), 'plan_ready');
    expect(ready.plan.strategy).toBe('recover_environment');
    expect(ready.plan.affectedTasks).toEqual([]);
    expect(ready.plan.steps).toHaveLength(1);
    expect(ready.plan.steps[0]).toMatchObject({ kind: 'recover_environment', allowedTools: [], writePaths: [], readOnly: false });
    expect(ready.plan.waves).toEqual([['step:recover_environment']]);
    expect(ready.plan.requiresFullCi).toBe(true);
    expect(ready.plan.evidenceIds).toEqual(['ev:env']);
  });
});
