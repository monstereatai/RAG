/* eslint-disable @typescript-eslint/require-await */
import { createHash } from 'node:crypto';
import {
  CombinedCandidateRegistry,
  DEFAULT_MAX_CONCURRENCY,
  MAX_CONCURRENCY_LIMIT,
  MultiWorkerValidationError,
  buildCombinedCandidate,
  createMultiWorkerPlan,
  executeMultiWorkerPlan,
  multiWorkerTaskId,
  runMultiWorker,
  verifyMultiWorkerPlan,
  type CombinedCandidate,
  type CombinedCandidateInput,
  type CombinedCheckReportInput,
  type MultiWorkerRequest,
  type MultiWorkerRunReport,
  type MultiWorkerTaskInput,
  type WorkerExecutionResult,
  type WorkerExecutor,
  type WorkerExecutorContext,
} from './multi-worker';

// prettier-ignore
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const CHANGE_ID = 'change-multi-1';
// prettier-ignore
const SPEC = { changeId: CHANGE_ID, revision: 1, specDigest: sha('frozen-spec-v1'), baseCommit: sha('base-commit') };
const CHECKS = ['integration', 'lint', 'unit'];
const ENVIRONMENT = 'ci-preview';
// prettier-ignore
const taskId = (key: string): string => multiWorkerTaskId(CHANGE_ID, key);
// prettier-ignore
const commitOf = (label: string): string => sha(`commit:${label}`);
// prettier-ignore
const sortedTaskIds = (keys: string[]): string[] => keys.map(taskId).sort();

// prettier-ignore
function writeTask(key: string, overrides: Partial<MultiWorkerTaskInput> = {}): MultiWorkerTaskInput { return { key, role: 'frontend', writePaths: [`src/${key}`], ...overrides }; }
// prettier-ignore
function readTask(key: string, overrides: Partial<MultiWorkerTaskInput> = {}): MultiWorkerTaskInput { return { key, role: 'qa', writePaths: [], ...overrides }; }
// prettier-ignore
function requestOf(tasks: MultiWorkerTaskInput[], overrides: Partial<MultiWorkerRequest> = {}): MultiWorkerRequest {
  return { spec: SPEC, tasks, execution: { mode: 'parallel', maxConcurrency: 4 }, combinedCheck: { environment: ENVIRONMENT, requiredChecks: CHECKS }, ...overrides };
}
// prettier-ignore
function defaultResult(context: WorkerExecutorContext): WorkerExecutionResult {
  if (context.task.readOnly) return { workspaceId: `ws-${context.task.key}` };
  return { commit: commitOf(context.task.key), changedPaths: [`${context.task.writePaths[0]}/index.ts`], workspaceId: `ws-${context.task.key}` };
}
// prettier-ignore
function recordOf(report: MultiWorkerRunReport, key: string) { return report.tasks.find((task) => task.taskId === taskId(key))!; }
// prettier-ignore
function codeOf(action: () => unknown): string | undefined { try { action(); return undefined; } catch (error) { if (error instanceof MultiWorkerValidationError) return error.code; throw error; } }
// prettier-ignore
async function asyncCode(promise: Promise<unknown>): Promise<string | undefined> { try { await promise; return undefined; } catch (error) { if (error instanceof MultiWorkerValidationError) return error.code; throw error; } }
// prettier-ignore
const planError = (tasks: MultiWorkerTaskInput[], overrides: Partial<MultiWorkerRequest> = {}): string | undefined => codeOf(() => createMultiWorkerPlan(requestOf(tasks, overrides)));

// prettier-ignore
interface Gate<T> { promise: Promise<T>; resolve: (value: T) => void; }
// prettier-ignore
function deferred<T>(): Gate<T> { let resolve!: (value: T) => void; const promise = new Promise<T>((res) => { resolve = res; }); return { promise, resolve }; }
// prettier-ignore
const tick = (ms = 15): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
// prettier-ignore
async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) { if (Date.now() > deadline) throw new Error('waitUntil timed out'); await tick(2); }
}
// prettier-ignore
function reportOf(candidate: CombinedCandidate, name: string, status: CombinedCheckReportInput['status'], evidenceId = `evidence:${name}`): CombinedCheckReportInput {
  return { candidateDigest: candidate.digest, checkBatchId: candidate.checkBatchId, environment: candidate.environment, name, status, evidenceId };
}
// prettier-ignore
async function candidateFor(label = 'alpha'): Promise<CombinedCandidate> {
  const report = await runMultiWorker(requestOf([writeTask('alpha')]), async () => ({ commit: commitOf(label), changedPaths: ['src/alpha/index.ts'], workspaceId: 'ws-alpha' }));
  expect(report.status).toBe('completed');
  return report.candidate!;
}
// prettier-ignore
async function prepareCandidate(label = 'alpha') {
  const report = await runMultiWorker(requestOf([writeTask('alpha')]), async () => ({ commit: commitOf(label), changedPaths: ['src/alpha/index.ts'], workspaceId: 'ws-alpha' }));
  const candidate = report.candidate!;
  const registry = new CombinedCandidateRegistry();
  registry.registerCandidate(candidate);
  return { report, candidate, registry };
}

// prettier-ignore
describe('multi-worker identity and combined candidate digest', () => {
  it('derives taskIds and the combined digest with real node:crypto', () => {
    const expectedTaskId = createHash('sha256').update(JSON.stringify({ changeId: CHANGE_ID, key: 'alpha', schema: 'delivery-task-id/v1' })).digest('hex');
    expect(taskId('alpha')).toBe(expectedTaskId);
    expect(taskId('alpha')).toMatch(/^[a-f0-9]{64}$/);
    const commit = commitOf('alpha');
    const candidate = buildCombinedCandidate({ spec: SPEC, environment: ENVIRONMENT, requiredChecks: ['unit', 'lint'], taskCommits: [{ taskId: expectedTaskId, commit, changedPaths: ['src/alpha/index.ts'] }], contractVersions: [] });
    const expectedDigest = createHash('sha256').update(JSON.stringify({ schema: 'combined-candidate/v1', spec: SPEC, taskCommits: [{ taskId: expectedTaskId, commit, changedPaths: ['src/alpha/index.ts'] }], changedPaths: ['src/alpha/index.ts'], contractVersions: [], environment: ENVIRONMENT, requiredChecks: ['lint', 'unit'] })).digest('hex');
    expect(candidate.digest).toBe(expectedDigest);
    expect(candidate.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(candidate.changedPaths).toEqual(['src/alpha/index.ts']);
    expect(candidate.requiredChecks).toEqual(['lint', 'unit']);
    expect(candidate.checkBatchId).toBe(`cb-${sha(JSON.stringify({ schema: 'combined-check-batch/v1', candidateDigest: expectedDigest })).slice(0, 32)}`);
  });

  it('keeps the digest stable for reordered input and changes when any bound field changes', () => {
    const base: CombinedCandidateInput = {
      spec: SPEC, environment: ENVIRONMENT, requiredChecks: ['lint', 'unit'],
      taskCommits: [{ taskId: taskId('a'), commit: commitOf('a'), changedPaths: ['src/a/index.ts'] }, { taskId: taskId('b'), commit: commitOf('b'), changedPaths: ['src/b/index.ts'] }],
      contractVersions: [{ contractId: 'order-api', version: 'v1', digest: sha('contract') }],
    };
    const first = buildCombinedCandidate(base);
    expect(buildCombinedCandidate(base).digest).toBe(first.digest);
    const reordered = buildCombinedCandidate({ ...base, requiredChecks: ['unit', 'lint'], taskCommits: [...base.taskCommits].reverse() });
    expect(reordered.digest).toBe(first.digest);
    expect(reordered.taskCommits.map((item) => item.taskId)).toEqual(sortedTaskIds(['a', 'b']));
    const variants: CombinedCandidateInput[] = [
      { ...base, taskCommits: [{ ...base.taskCommits[0], commit: commitOf('a-v2') }, base.taskCommits[1]] },
      { ...base, spec: { ...SPEC, baseCommit: commitOf('other-base') } },
      { ...base, spec: { ...SPEC, specDigest: sha('other-spec') } },
      { ...base, spec: { ...SPEC, revision: 2 } },
      { ...base, taskCommits: [{ ...base.taskCommits[0], changedPaths: ['src/a/other.ts'] }, base.taskCommits[1]] },
      { ...base, contractVersions: [{ contractId: 'order-api', version: 'v2', digest: sha('contract') }] },
      { ...base, requiredChecks: ['lint'] },
      { ...base, environment: 'other-env' },
    ];
    const digests = new Set([first.digest]);
    for (const variant of variants) { const next = buildCombinedCandidate(variant); expect(digests.has(next.digest)).toBe(false); digests.add(next.digest); }
  });
});

// prettier-ignore
describe('multi-worker plan and DAG execution', () => {
  it('runs a single write task with defaults and builds one combined candidate', async () => {
    const request: MultiWorkerRequest = { spec: SPEC, tasks: [writeTask('alpha')], combinedCheck: { environment: ENVIRONMENT, requiredChecks: CHECKS } };
    const plan = createMultiWorkerPlan(request);
    expect(verifyMultiWorkerPlan(plan)).toBe(true);
    expect(plan.execution).toEqual({ mode: 'parallel', maxConcurrency: DEFAULT_MAX_CONCURRENCY });
    expect(plan.tasks).toHaveLength(1);
    expect(plan.tasks[0]).toMatchObject({ taskId: taskId('alpha'), readOnly: false });
    const workspace = plan.workspaces[taskId('alpha')];
    expect(workspace).toMatchObject({ baseCommit: SPEC.baseCommit, readOnly: false });
    expect(workspace.branch).toMatch(/^codex\/mw-change-multi-1-[a-f0-9]{16}$/);
    expect(workspace.workspaceKey).toMatch(/^mw-[a-f0-9]{24}$/);
    const contexts: WorkerExecutorContext[] = [];
    const report = await executeMultiWorkerPlan(plan, async (context) => { contexts.push(context); return { commit: commitOf('alpha'), changedPaths: ['src/alpha/index.ts'], workspaceId: 'ws-alpha' }; });
    expect(contexts).toHaveLength(1);
    expect(contexts[0].task.taskId).toBe(taskId('alpha'));
    expect(contexts[0].workspace).toEqual(workspace);
    expect(contexts[0].workspace.baseCommit).toBe(SPEC.baseCommit);
    expect(contexts[0].signal).toBeInstanceOf(AbortSignal);
    expect(report).toMatchObject({ status: 'completed', conflicts: [], contractFreezes: [], maxConcurrencyObserved: 1 });
    expect(report.failure).toBeUndefined();
    expect(report.tasks).toEqual([{ taskId: taskId('alpha'), status: 'passed', workspaceId: 'ws-alpha', commit: commitOf('alpha'), changedPaths: ['src/alpha/index.ts'] }]);
    const candidate = report.candidate!;
    expect(candidate).toMatchObject({ spec: SPEC, environment: ENVIRONMENT, requiredChecks: [...CHECKS].sort(), changedPaths: ['src/alpha/index.ts'], contractVersions: [] });
    expect(candidate.taskCommits).toEqual([{ taskId: taskId('alpha'), commit: commitOf('alpha'), changedPaths: ['src/alpha/index.ts'] }]);
    expect(candidate.digest).toBe(buildCombinedCandidate({ spec: SPEC, environment: ENVIRONMENT, requiredChecks: CHECKS, taskCommits: candidate.taskCommits, contractVersions: [] }).digest);
  });

  it('runs independent tasks in parallel with unique workspace and branch bindings', async () => {
    const tasks = [writeTask('fe', { role: 'frontend' }), writeTask('be', { role: 'backend' })];
    const gates = new Map<string, Gate<WorkerExecutionResult>>();
    const started: string[] = [];
    const contexts: WorkerExecutorContext[] = [];
    const run = runMultiWorker(requestOf(tasks), (context) => { contexts.push(context); started.push(context.task.key); const gate = deferred<WorkerExecutionResult>(); gates.set(context.task.key, gate); return gate.promise; });
    await waitUntil(() => started.length === 2);
    expect(new Set(started)).toEqual(new Set(['fe', 'be']));
    const byKey = new Map(contexts.map((item) => [item.task.key, item.workspace]));
    expect(byKey.get('fe')!.workspaceKey).not.toBe(byKey.get('be')!.workspaceKey);
    expect(byKey.get('fe')!.branch).not.toBe(byKey.get('be')!.branch);
    expect(byKey.get('fe')!.readOnly).toBe(false);
    for (const workspace of byKey.values()) { expect(workspace.baseCommit).toBe(SPEC.baseCommit); expect(workspace.branch).toMatch(/^codex\/mw-/); }
    gates.get('fe')!.resolve({ commit: commitOf('fe'), changedPaths: ['src/fe/app.ts'], workspaceId: 'ws-fe' });
    gates.get('be')!.resolve({ commit: commitOf('be'), changedPaths: ['src/be/server.ts'], workspaceId: 'ws-be' });
    const report = await run;
    expect(report.status).toBe('completed');
    expect(report.maxConcurrencyObserved).toBe(2);
    expect(report.tasks.map((task) => task.status)).toEqual(['passed', 'passed']);
    const candidate = report.candidate!;
    expect(candidate.taskCommits.map((item) => item.taskId)).toEqual(sortedTaskIds(['fe', 'be']));
    expect(candidate.changedPaths).toEqual(['src/be/server.ts', 'src/fe/app.ts']);
  });

  it('honours serial mode and the parallel concurrency cap', async () => {
    const serialGates = new Map<string, Gate<WorkerExecutionResult>>();
    const serialStarted: string[] = [];
    const serialRun = runMultiWorker(requestOf([writeTask('one'), writeTask('two')], { execution: { mode: 'serial' } }), (context) => { serialStarted.push(context.task.key); const gate = deferred<WorkerExecutionResult>(); serialGates.set(context.task.key, gate); return gate.promise; });
    await waitUntil(() => serialStarted.length === 1);
    await tick();
    expect(serialStarted).toHaveLength(1);
    for (const key of serialStarted) serialGates.get(key)!.resolve({ commit: commitOf(key), changedPaths: [`src/${key}/index.ts`], workspaceId: `ws-${key}` });
    await waitUntil(() => serialStarted.length === 2);
    const second = serialStarted[1];
    serialGates.get(second)!.resolve({ commit: commitOf(second), changedPaths: [`src/${second}/index.ts`], workspaceId: `ws-${second}` });
    const serialReport = await serialRun;
    expect(serialReport.status).toBe('completed');
    expect(serialReport.maxConcurrencyObserved).toBe(1);
    expect(serialReport.tasks.every((task) => task.status === 'passed')).toBe(true);

    const tasks = ['t1', 't2', 't3', 't4'].map((key) => writeTask(key));
    const gates = new Map<string, Gate<WorkerExecutionResult>>();
    const started: string[] = [];
    let active = 0;
    let maxActive = 0;
    const run = runMultiWorker(requestOf(tasks, { execution: { mode: 'parallel', maxConcurrency: 2 } }), (context) => { started.push(context.task.key); active += 1; maxActive = Math.max(maxActive, active); const gate = deferred<WorkerExecutionResult>(); gates.set(context.task.key, gate); return gate.promise; });
    const finish = (key: string): void => { active -= 1; gates.get(key)!.resolve({ commit: commitOf(key), changedPaths: [`src/${key}/index.ts`], workspaceId: `ws-${key}` }); };
    await waitUntil(() => started.length === 2);
    await tick();
    expect(started).toHaveLength(2);
    expect(active).toBe(2);
    expect(maxActive).toBe(2);
    finish(started[0]);
    await waitUntil(() => started.length === 3);
    await tick();
    expect(started).toHaveLength(3);
    expect(maxActive).toBe(2);
    finish(started[1]);
    await waitUntil(() => started.length === 4);
    await tick();
    finish(started[2]);
    finish(started[3]);
    const report = await run;
    expect(report.status).toBe('completed');
    expect(started).toHaveLength(4);
    expect(new Set(started).size).toBe(4);
    expect(maxActive).toBe(2);
    expect(report.maxConcurrencyObserved).toBe(2);
    expect(report.tasks.every((task) => task.status === 'passed')).toBe(true);
    expect(report.candidate!.taskCommits).toHaveLength(4);
  });

  it('rejects invalid concurrency limits before running any executor', async () => {
    const called: string[] = [];
    const executor: WorkerExecutor = async (context) => { called.push(context.task.key); return defaultResult(context); };
    const single = [writeTask('alpha')];
    expect(planError(single, { execution: { mode: 'parallel', maxConcurrency: 0 } })).toBe('invalid_execution');
    expect(planError(single, { execution: { maxConcurrency: 1.5 } })).toBe('invalid_execution');
    expect(planError(single, { execution: { maxConcurrency: MAX_CONCURRENCY_LIMIT + 1 } })).toBe('invalid_execution');
    expect(planError(single, { execution: { mode: 'chaos' as unknown as 'serial' } })).toBe('invalid_execution');
    expect(await asyncCode(runMultiWorker(requestOf(single, { execution: { maxConcurrency: 99 } }), executor))).toBe('invalid_execution');
    expect(called).toEqual([]);
  });

  it('rejects overlapping declared writePaths before invoking any executor', async () => {
    const overlapping = [writeTask('a', { writePaths: ['src/shared'] }), writeTask('b', { writePaths: ['src/shared/api.ts'] })];
    expect(planError(overlapping)).toBe('write_path_conflict');
    const called: string[] = [];
    expect(await asyncCode(runMultiWorker(requestOf(overlapping), async (context) => { called.push(context.task.key); return defaultResult(context); }))).toBe('write_path_conflict');
    expect(called).toEqual([]);
    expect(planError([writeTask('a', { writePaths: ['src/a'] }), writeTask('b', { writePaths: ['src/ab'] })])).toBeUndefined();
  });

  it('detects actual changedPaths conflicts and out-of-scope writes', async () => {
    const tasks = [writeTask('a'), writeTask('b')];
    const report = await runMultiWorker(requestOf(tasks), async (context) => {
      if (context.task.key === 'a') return { commit: commitOf('a'), changedPaths: ['src/a/index.ts', 'src/shared/spec.ts'], workspaceId: 'ws-a' };
      return { commit: commitOf('b'), changedPaths: ['src/b/index.ts', 'src/shared/spec.ts'], workspaceId: 'ws-b' };
    });
    expect(report.status).toBe('conflict');
    expect(report.candidate).toBeNull();
    expect(report.tasks.map((task) => task.status)).toEqual(['passed', 'passed']);
    const codes = report.conflicts.map((conflict) => conflict.code);
    expect(codes).toContain('changed_path_conflict');
    expect(codes.filter((code) => code === 'changed_path_out_of_scope')).toHaveLength(2);
    const overlap = report.conflicts.find((conflict) => conflict.code === 'changed_path_conflict')!;
    expect(overlap.taskIds).toEqual(expect.arrayContaining([taskId('a'), taskId('b')]));
    expect(report.failure?.code).toBe('changed_path_out_of_scope');
    expect([taskId('a'), taskId('b')]).toContain(report.failure?.taskId);
  });

  it('rejects a shared mutable workspace and a duplicate commit across tasks', async () => {
    const report = await runMultiWorker(requestOf([writeTask('a'), writeTask('b')]), async (context) => ({ commit: commitOf('same'), changedPaths: [`src/${context.task.key}/index.ts`], workspaceId: 'ws-shared' }));
    expect(report.status).toBe('conflict');
    expect(report.candidate).toBeNull();
    expect(report.conflicts.map((conflict) => conflict.code)).toEqual(expect.arrayContaining(['shared_workspace', 'duplicate_commit']));
    const shared = report.conflicts.find((conflict) => conflict.code === 'shared_workspace')!;
    expect(shared.taskIds).toEqual(expect.arrayContaining([taskId('a'), taskId('b')]));
  });

  it('keeps read-only tasks off branches and rejects branch writes', async () => {
    const contexts: WorkerExecutorContext[] = [];
    const report = await runMultiWorker(requestOf([readTask('analysis'), writeTask('alpha')], { execution: { mode: 'serial' } }), async (context) => { contexts.push(context); return defaultResult(context); });
    expect(report.status).toBe('completed');
    const analysisContext = contexts.find((context) => context.task.key === 'analysis')!;
    expect(analysisContext.workspace).toMatchObject({ branch: null, readOnly: true, baseCommit: SPEC.baseCommit });
    expect(recordOf(report, 'analysis')).toMatchObject({ status: 'passed', workspaceId: 'ws-analysis', commit: null, changedPaths: [] });
    expect(report.candidate!.taskCommits.map((item) => item.taskId)).toEqual([taskId('alpha')]);
    const bad = await runMultiWorker(requestOf([readTask('analysis')], { combinedCheck: undefined }), async () => ({ commit: commitOf('x') }));
    expect(bad.status).toBe('conflict');
    expect(bad.candidate).toBeNull();
    expect(bad.conflicts[0].code).toBe('readonly_wrote_branch');
  });

  it('runs an all-read-only plan without a combined candidate or branches', async () => {
    const contexts: WorkerExecutorContext[] = [];
    const report = await runMultiWorker({ spec: SPEC, tasks: [readTask('analysis'), readTask('qa')] }, async (context) => { contexts.push(context); return defaultResult(context); });
    expect(report.status).toBe('completed');
    expect(report.candidate).toBeNull();
    expect(report.tasks.every((task) => task.status === 'passed' && task.commit === null && task.changedPaths.length === 0)).toBe(true);
    expect(contexts.every((context) => context.workspace.branch === null && context.workspace.readOnly)).toBe(true);
    expect(new Set(contexts.map((context) => context.workspace.workspaceKey)).size).toBe(2);
  });

  it('freezes shared contracts before parallel frontend, backend, QA and script work', async () => {
    const provider: MultiWorkerTaskInput = { key: 'contract', role: 'contract', writePaths: ['src/contracts'], contracts: [{ contractId: 'order-api', version: 'v1', access: 'provides' }] };
    const binding = { contractId: 'order-api', version: 'v1', access: 'consumes' as const };
    const tasks = [
      provider,
      writeTask('fe', { dependsOn: [taskId('contract')], contracts: [binding] }),
      writeTask('be', { role: 'backend', dependsOn: [taskId('contract')], contracts: [binding] }),
      readTask('qa', { dependsOn: [taskId('contract')], contracts: [binding] }),
      writeTask('seed', { role: 'script', writePaths: ['scripts/seed'], dependsOn: [taskId('contract')], contracts: [binding] }),
    ];
    const gates = new Map<string, Gate<WorkerExecutionResult>>();
    const started: string[] = [];
    const contexts: WorkerExecutorContext[] = [];
    const frozenAtStart = new Map<string, boolean>();
    let frozen = false;
    const run = runMultiWorker(requestOf(tasks), (context) => { contexts.push(context); started.push(context.task.key); frozenAtStart.set(context.task.key, frozen); const gate = deferred<WorkerExecutionResult>(); gates.set(context.task.key, gate); return gate.promise; });
    await waitUntil(() => started.length === 1);
    await tick();
    expect(started).toEqual(['contract']);
    frozen = true;
    gates.get('contract')!.resolve({ commit: commitOf('contract'), changedPaths: ['src/contracts/order.ts'], workspaceId: 'ws-contract' });
    await waitUntil(() => started.length === 5);
    expect(new Set(started.slice(1))).toEqual(new Set(['fe', 'be', 'qa', 'seed']));
    expect(['fe', 'be', 'qa', 'seed'].every((key) => frozenAtStart.get(key) === true)).toBe(true);
    const byKey = new Map(contexts.map((item) => [item.task.key, item.workspace]));
    expect(byKey.get('qa')).toMatchObject({ branch: null, readOnly: true });
    expect(new Set([...byKey.values()].map((workspace) => workspace.workspaceKey)).size).toBe(5);
    const branches = [...byKey.values()].map((workspace) => workspace.branch).filter((branch): branch is string => branch !== null);
    expect(branches).toHaveLength(4);
    expect(new Set(branches).size).toBe(4);
    for (const workspace of byKey.values()) expect(workspace.baseCommit).toBe(SPEC.baseCommit);
    for (const key of ['fe', 'be', 'qa', 'seed']) gates.get(key)!.resolve(defaultResult(contexts.find((context) => context.task.key === key)!));
    const report = await run;
    expect(report.status).toBe('completed');
    expect(report.maxConcurrencyObserved).toBe(4);
    expect(report.contractFreezes).toHaveLength(1);
    const freeze = report.contractFreezes[0];
    expect(freeze).toMatchObject({ contractId: 'order-api', version: 'v1', providerTaskId: taskId('contract'), commit: commitOf('contract') });
    const expectedFreeze = sha(JSON.stringify({ schema: 'contract-freeze/v1', contractId: 'order-api', version: 'v1', providerTaskId: taskId('contract'), commit: commitOf('contract') }));
    expect(freeze.digest).toBe(expectedFreeze);
    const candidate = report.candidate!;
    expect(candidate.contractVersions).toEqual([{ contractId: 'order-api', version: 'v1', digest: expectedFreeze }]);
    expect(candidate.taskCommits.map((item) => item.taskId)).toEqual(sortedTaskIds(['contract', 'fe', 'be', 'seed']));
    expect(candidate.taskCommits.some((item) => item.taskId === taskId('qa'))).toBe(false);
    expect(recordOf(report, 'qa')).toMatchObject({ status: 'passed', commit: null, changedPaths: [], workspaceId: 'ws-qa' });
  });

  it('rejects contract version mismatches and missing freeze ordering', () => {
    const provider: MultiWorkerTaskInput = { key: 'contract', role: 'contract', writePaths: ['src/contracts'], contracts: [{ contractId: 'order-api', version: 'v1', access: 'provides' }] };
    const consumer = (version: string, depends = true): MultiWorkerTaskInput => writeTask('fe', { dependsOn: depends ? [taskId('contract')] : [], contracts: [{ contractId: 'order-api', version, access: 'consumes' }] });
    expect(planError([provider, consumer('v2')])).toBe('contract_version_conflict');
    expect(planError([provider, consumer('v1', false)])).toBe('contract_dependency_missing');
    expect(planError([consumer('v1', false)])).toBe('contract_provider_missing');
    expect(planError([provider, { ...provider, key: 'contract-2', writePaths: ['src/contracts2'] }])).toBe('contract_provider_conflict');
    expect(planError([readTask('qa', { contracts: [{ contractId: 'order-api', version: 'v1', access: 'provides' }] })])).toBe('invalid_contract');
    const transitive = writeTask('be', { dependsOn: [taskId('fe')], contracts: [{ contractId: 'order-api', version: 'v1', access: 'consumes' }] });
    expect(planError([provider, consumer('v1'), transitive])).toBeUndefined();
  });

  it('stops downstream tasks after a task failure', async () => {
    const tasks = [writeTask('a'), writeTask('b', { dependsOn: [taskId('a')] }), writeTask('c', { dependsOn: [taskId('b')] })];
    const called: string[] = [];
    const report = await runMultiWorker(requestOf(tasks, { execution: { mode: 'serial' } }), async (context) => { called.push(context.task.key); if (context.task.key === 'a') throw new Error('build exploded'); return defaultResult(context); });
    expect(called).toEqual(['a']);
    expect(report.status).toBe('failed');
    expect(report.candidate).toBeNull();
    expect(report.failure).toEqual({ taskId: taskId('a'), code: 'worker_error', reason: 'build exploded' });
    expect(recordOf(report, 'a')).toMatchObject({ status: 'failed', commit: null });
    expect(recordOf(report, 'b').status).toBe('cancelled');
    expect(recordOf(report, 'c').status).toBe('cancelled');
  });

  it('aborts in-flight sibling tasks when one task fails', async () => {
    const started: string[] = [];
    let siblingSignal: AbortSignal | undefined;
    const report = await runMultiWorker(requestOf([writeTask('a'), writeTask('b')], { execution: { mode: 'parallel', maxConcurrency: 2 } }), (context) => {
      started.push(context.task.key);
      if (context.task.key === 'a') return Promise.reject(new Error('boom'));
      siblingSignal = context.signal;
      return new Promise<WorkerExecutionResult>((_, reject) => { context.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); });
    });
    expect(new Set(started)).toEqual(new Set(['a', 'b']));
    expect(report.status).toBe('failed');
    expect(siblingSignal?.aborted).toBe(true);
    expect(recordOf(report, 'b').status).toBe('cancelled');
    expect(report.candidate).toBeNull();
  });

  it('cancels pending and in-flight tasks when the external signal aborts', async () => {
    const tasks = [writeTask('a'), writeTask('b', { dependsOn: [taskId('a')] })];
    const controller = new AbortController();
    const started: string[] = [];
    let signalSeen: AbortSignal | undefined;
    const run = runMultiWorker(requestOf(tasks, { execution: { mode: 'serial' } }), (context) => {
      started.push(context.task.key);
      signalSeen = context.signal;
      return new Promise<WorkerExecutionResult>((_, reject) => { context.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); });
    }, { signal: controller.signal });
    await waitUntil(() => started.length === 1);
    controller.abort();
    const report = await run;
    expect(started).toEqual(['a']);
    expect(signalSeen?.aborted).toBe(true);
    expect(report.status).toBe('cancelled');
    expect(recordOf(report, 'a').status).toBe('cancelled');
    expect(recordOf(report, 'b').status).toBe('cancelled');
    expect(report.candidate).toBeNull();
    expect(report.failure?.code).toBe('cancelled');
    const pre = new AbortController();
    pre.abort();
    const calls: string[] = [];
    const cancelled = await runMultiWorker(requestOf(tasks), async (context) => { calls.push(context.task.key); return defaultResult(context); }, { signal: pre.signal });
    expect(calls).toEqual([]);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.tasks.every((task) => task.status === 'cancelled')).toBe(true);
  });
});

// prettier-ignore
describe('combined candidate checks, approval and supersede gate', () => {
  it('blocks delivery when a single task passes but a combined check fails', async () => {
    const report = await runMultiWorker(requestOf([writeTask('alpha')]), async () => ({ commit: commitOf('alpha'), changedPaths: ['src/alpha/index.ts'], workspaceId: 'ws-alpha' }));
    expect(report.status).toBe('completed');
    expect(report.tasks[0].status).toBe('passed');
    const candidate = report.candidate!;
    const registry = new CombinedCandidateRegistry();
    expect(registry.registerCandidate(candidate)).toMatchObject({ created: true, superseded: false, supersededDigests: [] });
    expect(registry.evaluateDelivery(candidate.digest)).toMatchObject({ allowed: false, status: 'pending_checks', approval: 'pending' });
    expect(registry.bindCheckReport(reportOf(candidate, 'lint', 'passed'))).toMatchObject({ accepted: true, duplicate: false });
    expect(registry.bindCheckReport(reportOf(candidate, 'unit', 'failed'))).toMatchObject({ accepted: true, duplicate: false });
    expect(registry.bindCheckReport(reportOf(candidate, 'integration', 'passed'))).toMatchObject({ accepted: true, duplicate: false });
    const blocked = registry.evaluateDelivery(candidate.digest);
    expect(blocked).toMatchObject({ allowed: false, status: 'checks_failed', superseded: false, approval: 'pending' });
    expect(blocked.reason).toContain('unit');
    expect(codeOf(() => registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' }))).toBe('checks_not_passed');
    expect(registry.bindCheckReport(reportOf(candidate, 'unit', 'failed'))).toMatchObject({ accepted: true, duplicate: true });
    expect(codeOf(() => registry.bindCheckReport(reportOf(candidate, 'unit', 'passed', 'evidence:unit-2')))).toBe('check_report_conflict');
  });

  it('allows delivery only after all combined checks pass and approval is approved', async () => {
    const { candidate, registry } = await prepareCandidate('alpha');
    for (const name of CHECKS) expect(registry.bindCheckReport(reportOf(candidate, name, 'passed'))).toMatchObject({ accepted: true, duplicate: false });
    expect(registry.evaluateDelivery(candidate.digest)).toMatchObject({ allowed: false, status: 'awaiting_approval', approval: 'pending' });
    expect(registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' })).toMatchObject({ accepted: true, duplicate: false, superseded: false });
    expect(registry.evaluateDelivery(candidate.digest)).toMatchObject({ allowed: true, status: 'ready', approval: 'approved', superseded: false });
    expect(registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' })).toMatchObject({ accepted: true, duplicate: true });
    expect(codeOf(() => registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-2', decision: 'rejected' }))).toBe('approval_conflict');
  });

  it('treats skipped, infra_error and rejected approvals as blocked', async () => {
    const skipped = await prepareCandidate('skipped');
    for (const name of ['lint', 'unit']) skipped.registry.bindCheckReport(reportOf(skipped.candidate, name, 'passed'));
    skipped.registry.bindCheckReport(reportOf(skipped.candidate, 'integration', 'skipped'));
    let gate = skipped.registry.evaluateDelivery(skipped.candidate.digest);
    expect(gate).toMatchObject({ allowed: false, status: 'checks_failed' });
    expect(gate.reason).toContain('integration');
    expect(codeOf(() => skipped.registry.recordApproval({ candidateDigest: skipped.candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' }))).toBe('checks_not_passed');
    const infra = await prepareCandidate('infra');
    for (const name of ['lint', 'unit']) infra.registry.bindCheckReport(reportOf(infra.candidate, name, 'passed'));
    infra.registry.bindCheckReport(reportOf(infra.candidate, 'integration', 'infra_error'));
    gate = infra.registry.evaluateDelivery(infra.candidate.digest);
    expect(gate).toMatchObject({ allowed: false, status: 'checks_failed' });
    expect(gate.reason).toContain('integration');
    const rejected = await prepareCandidate('rejected');
    for (const name of CHECKS) rejected.registry.bindCheckReport(reportOf(rejected.candidate, name, 'passed'));
    rejected.registry.recordApproval({ candidateDigest: rejected.candidate.digest, actorUserId: 'reviewer-1', decision: 'rejected' });
    gate = rejected.registry.evaluateDelivery(rejected.candidate.digest);
    expect(gate).toMatchObject({ allowed: false, status: 'approval_rejected', approval: 'rejected' });
  });

  it('supersedes old candidates, reports and approvals when a task commit is replaced', async () => {
    const tasks = [writeTask('alpha'), writeTask('beta')];
    const executor = (version: string): WorkerExecutor => async (context) => ({ commit: context.task.key === 'beta' ? commitOf(`beta-${version}`) : commitOf('alpha'), changedPaths: [`src/${context.task.key}/index.ts`], workspaceId: `ws-${context.task.key}` });
    const first = await runMultiWorker(requestOf(tasks), executor('v1'));
    expect(first.status).toBe('completed');
    const oldCandidate = first.candidate!;
    const hookCalls: string[] = [];
    const registry = new CombinedCandidateRegistry((candidate) => hookCalls.push(candidate.digest));
    expect(registry.registerCandidate(oldCandidate)).toMatchObject({ created: true, supersededDigests: [] });
    for (const name of CHECKS) registry.bindCheckReport(reportOf(oldCandidate, name, 'passed'));
    registry.recordApproval({ candidateDigest: oldCandidate.digest, actorUserId: 'reviewer-1', decision: 'approved' });
    expect(registry.evaluateDelivery(oldCandidate.digest)).toMatchObject({ allowed: true, status: 'ready' });
    expect(hookCalls).toEqual([oldCandidate.digest]);
    const second = await runMultiWorker(requestOf(tasks), executor('v2'));
    expect(second.status).toBe('completed');
    const nextCandidate = second.candidate!;
    expect(nextCandidate.digest).not.toBe(oldCandidate.digest);
    const registration = registry.registerCandidate(nextCandidate);
    expect(registration).toMatchObject({ created: true, superseded: false });
    expect(registration.supersededDigests).toEqual([oldCandidate.digest]);
    expect(hookCalls).toEqual([oldCandidate.digest, nextCandidate.digest]);
    const oldGate = registry.evaluateDelivery(oldCandidate.digest);
    expect(oldGate).toMatchObject({ allowed: false, status: 'superseded', superseded: true, approval: 'approved' });
    expect(oldGate.reason).toContain(`任务 ${taskId('beta')} 的提交 ${commitOf('beta-v1')} 被替换为 ${commitOf('beta-v2')}`);
    expect(oldGate.reason).toContain('失效');
    const oldReportBinding = registry.bindCheckReport(reportOf(oldCandidate, 'lint', 'passed'));
    expect(oldReportBinding).toMatchObject({ accepted: false, superseded: true });
    expect(oldReportBinding.reason).toContain('失效');
    const oldApproval = registry.recordApproval({ candidateDigest: oldCandidate.digest, actorUserId: 'reviewer-2', decision: 'approved' });
    expect(oldApproval).toMatchObject({ accepted: false, superseded: true });
    expect(oldApproval.reason).toContain('失效');
    expect(registry.evaluateDelivery(nextCandidate.digest)).toMatchObject({ allowed: false, status: 'pending_checks', approval: 'pending' });
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(nextCandidate, 'lint', 'passed'), checkBatchId: oldCandidate.checkBatchId }))).toBe('invalid_check_report');
    const revived = registry.registerCandidate(oldCandidate);
    expect(revived).toMatchObject({ created: false, superseded: true, supersededDigests: [] });
    expect(hookCalls).toHaveLength(2);
    expect(registry.evaluateDelivery(oldCandidate.digest).superseded).toBe(true);
  });

  it('is idempotent for repeated combination, report and approval requests', async () => {
    const hookCalls: string[] = [];
    const registry = new CombinedCandidateRegistry((candidate) => hookCalls.push(candidate.digest));
    const candidate = await candidateFor('alpha');
    expect(registry.registerCandidate(candidate)).toMatchObject({ created: true, superseded: false, supersededDigests: [] });
    const duplicate = registry.registerCandidate(candidate);
    expect(duplicate).toMatchObject({ created: false, superseded: false, supersededDigests: [] });
    expect(duplicate.candidate.digest).toBe(candidate.digest);
    expect(hookCalls).toEqual([candidate.digest]);
    const rebuilt = buildCombinedCandidate({ spec: candidate.spec, environment: candidate.environment, requiredChecks: candidate.requiredChecks, taskCommits: candidate.taskCommits, contractVersions: candidate.contractVersions });
    expect(rebuilt.digest).toBe(candidate.digest);
    const rerun = await runMultiWorker(requestOf([writeTask('alpha')]), async () => ({ commit: commitOf('alpha'), changedPaths: ['src/alpha/index.ts'], workspaceId: 'ws-alpha' }));
    expect(rerun.candidate!.digest).toBe(candidate.digest);
    expect(registry.registerCandidate(rerun.candidate!)).toMatchObject({ created: false, superseded: false });
    expect(hookCalls).toHaveLength(1);
    const planA = createMultiWorkerPlan(requestOf([writeTask('alpha'), writeTask('beta')]));
    const planB = createMultiWorkerPlan(requestOf([writeTask('beta'), writeTask('alpha')]));
    expect(planA.workspaces).toEqual(planB.workspaces);
    expect(planA.tasks.map((task) => task.taskId)).toEqual(planB.tasks.map((task) => task.taskId));
    for (const name of CHECKS) registry.bindCheckReport(reportOf(candidate, name, 'passed'));
    expect(registry.bindCheckReport(reportOf(candidate, 'lint', 'passed'))).toMatchObject({ accepted: true, duplicate: true });
    registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' });
    expect(registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' })).toMatchObject({ accepted: true, duplicate: true });
    expect(registry.evaluateDelivery(candidate.digest)).toMatchObject({ allowed: true, status: 'ready' });
  });
});

// prettier-ignore
describe('multi-worker invalid input rejection', () => {
  it('rejects malformed plans with specific validation codes', () => {
    const base = requestOf([writeTask('alpha')]);
    expect(codeOf(() => createMultiWorkerPlan({ ...base, tasks: [] }))).toBe('invalid_tasks');
    expect(planError([writeTask('alpha'), writeTask('alpha')])).toBe('duplicate_task');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, tasks: [{ ...writeTask('alpha'), taskId: 'f'.repeat(64) }] }))).toBe('invalid_task');
    expect(planError([writeTask('alpha', { role: 'Frontend Dev' })])).toBe('invalid_task');
    expect(planError([writeTask('alpha', { dependsOn: ['missing'] })])).toBe('invalid_dependency');
    expect(planError([writeTask('alpha', { dependsOn: ['a'.repeat(64)] })])).toBe('unknown_dependency');
    expect(planError([writeTask('alpha', { dependsOn: [taskId('alpha')] })])).toBe('dependency_cycle');
    expect(planError([writeTask('x', { dependsOn: [taskId('y')] }), writeTask('y', { dependsOn: [taskId('x')] })])).toBe('dependency_cycle');
    for (const badPath of ['/etc/passwd', '../secret', 'package.json', '.github/workflows/ci.yml', 'src/a/../b', 'src/a\\b']) expect(planError([writeTask('alpha', { writePaths: [badPath] })])).toBe('invalid_write_path');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, combinedCheck: { environment: ENVIRONMENT, requiredChecks: [] } }))).toBe('invalid_combined_check');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, combinedCheck: { environment: ENVIRONMENT, requiredChecks: ['lint', 'lint'] } }))).toBe('invalid_combined_check');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, combinedCheck: undefined }))).toBe('invalid_combined_check');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, spec: { ...SPEC, specDigest: 'not-a-digest' } }))).toBe('invalid_spec');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, spec: { ...SPEC, baseCommit: 'xyz' } }))).toBe('invalid_spec');
    expect(codeOf(() => createMultiWorkerPlan({ ...base, spec: { ...SPEC, revision: 0 } }))).toBe('invalid_spec');
    expect(planError([writeTask('alpha', { contracts: [{ contractId: 'order-api', version: 'v1', access: 'reads' as unknown as 'provides' }] })])).toBe('invalid_contract');
  });

  it('rejects invalid executor results and invalid plan execution input', async () => {
    const plan = createMultiWorkerPlan(requestOf([writeTask('alpha')]));
    expect(await asyncCode(executeMultiWorkerPlan({ ...plan, execution: { mode: 'parallel', maxConcurrency: 0 } }, async (context) => defaultResult(context)))).toBe('invalid_plan');
    expect(await asyncCode(executeMultiWorkerPlan(plan, null as unknown as WorkerExecutor))).toBe('invalid_executor');
    const tampered = { ...plan, combinedCheck: { environment: 'other', requiredChecks: ['lint'] } };
    expect(verifyMultiWorkerPlan(tampered)).toBe(false);
    expect(await asyncCode(executeMultiWorkerPlan(tampered, async (context) => defaultResult(context)))).toBe('invalid_plan');
    const noCommit = await executeMultiWorkerPlan(plan, async () => ({ changedPaths: ['src/alpha/x.ts'] }));
    expect(noCommit.status).toBe('failed');
    expect(noCommit.failure).toMatchObject({ code: 'invalid_worker_result' });
    expect(noCommit.candidate).toBeNull();
    const baseCommit = await executeMultiWorkerPlan(plan, async () => ({ commit: SPEC.baseCommit, changedPaths: ['src/alpha/x.ts'] }));
    expect(baseCommit.status).toBe('failed');
    expect(baseCommit.failure).toMatchObject({ code: 'invalid_worker_result' });
    const emptyPaths = await executeMultiWorkerPlan(plan, async () => ({ commit: commitOf('alpha'), changedPaths: [] }));
    expect(emptyPaths.status).toBe('failed');
    expect(emptyPaths.failure).toMatchObject({ code: 'invalid_worker_result' });
  });

  it('rejects invalid candidate, report and approval inputs', async () => {
    const candidate = await candidateFor('alpha');
    const registry = new CombinedCandidateRegistry();
    registry.registerCandidate(candidate);
    expect(codeOf(() => buildCombinedCandidate({ spec: SPEC, environment: ENVIRONMENT, requiredChecks: CHECKS, taskCommits: [], contractVersions: [] }))).toBe('invalid_candidate');
    expect(codeOf(() => buildCombinedCandidate({ spec: SPEC, environment: ENVIRONMENT, requiredChecks: CHECKS, taskCommits: [{ taskId: taskId('alpha'), commit: SPEC.baseCommit, changedPaths: ['src/alpha/x.ts'] }], contractVersions: [] }))).toBe('invalid_candidate');
    expect(codeOf(() => buildCombinedCandidate({ spec: SPEC, environment: ENVIRONMENT, requiredChecks: CHECKS, taskCommits: [{ taskId: taskId('alpha'), commit: commitOf('alpha'), changedPaths: ['../bad'] }], contractVersions: [] }))).toBe('invalid_candidate');
    expect(codeOf(() => registry.registerCandidate({ ...candidate, digest: 'f'.repeat(64) }))).toBe('invalid_candidate_digest');
    expect(codeOf(() => registry.registerCandidate({ ...candidate, checkBatchId: 'cb-other' }))).toBe('invalid_candidate');
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(candidate, 'lint', 'passed'), candidateDigest: 'a'.repeat(64) }))).toBe('unknown_candidate');
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(candidate, 'lint', 'passed'), checkBatchId: 'cb-other' }))).toBe('invalid_check_report');
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(candidate, 'lint', 'passed'), environment: 'other' }))).toBe('invalid_check_report');
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(candidate, 'lint', 'passed'), name: 'e2e' }))).toBe('invalid_check_report');
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(candidate, 'lint', 'passed'), status: 'weird' as unknown as 'passed' }))).toBe('invalid_check_report');
    expect(codeOf(() => registry.bindCheckReport({ ...reportOf(candidate, 'lint', 'passed'), evidenceId: 'bad evidence' }))).toBe('invalid_check_report');
    expect(codeOf(() => registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: 'reviewer-1', decision: 'approved' }))).toBe('checks_not_passed');
    expect(codeOf(() => registry.recordApproval({ candidateDigest: candidate.digest, actorUserId: '', decision: 'approved' }))).toBe('invalid_approval');
    expect(codeOf(() => registry.recordApproval({ candidateDigest: 'a'.repeat(64), actorUserId: 'reviewer-1', decision: 'approved' }))).toBe('unknown_candidate');
    expect(codeOf(() => registry.evaluateDelivery('not-a-digest'))).toBe('invalid_candidate');
    expect(registry.evaluateDelivery('a'.repeat(64))).toMatchObject({ allowed: false, status: 'unknown_candidate', superseded: false });
  });
});
