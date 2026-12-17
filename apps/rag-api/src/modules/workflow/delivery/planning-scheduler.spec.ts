/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import {
  buildTemplatePlan,
  validatePlanProposal,
  replanPlan,
  type ChangePlan,
  type PlanningRequest,
  type ProposedTask,
} from './planner';
import {
  buildSchedule,
  invalidateTaskResults,
  validateSchedule,
  assertSchedulable,
  evaluateCondition,
  ScheduleValidationError,
  DEFAULT_MAX_PARALLEL,
  type CrossChangeDependency,
  type TaskCondition,
  type TaskExecutionResult,
} from './planning-scheduler';

function backendReq(changeId: string, writePath: string): PlanningRequest {
  return {
    changeId,
    revision: 1,
    requirement: `需求 ${changeId}`,
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: [writePath] }] },
  };
}
function smallPlan(changeId: string, writePath: string): ChangePlan {
  return buildTemplatePlan(backendReq(changeId, writePath));
}
function taskOf(plan: ChangePlan, key: string) {
  const found = plan.tasks.find((item) => item.key === key);
  if (!found) throw new Error(`missing task ${key}`);
  return found;
}
function resultOf(
  task: { taskId: string; fingerprint: string; key?: string },
  patch: Partial<TaskExecutionResult> = {},
): TaskExecutionResult {
  return {
    taskId: task.taskId,
    fingerprint: task.fingerprint,
    status: 'succeeded',
    attempt: 1,
    outputDigest: `out:${task.key ?? task.taskId}`,
    ...patch,
  };
}
function proposed(
  partial: Partial<ProposedTask> &
    Pick<ProposedTask, 'key' | 'role' | 'kind' | 'writePaths'>,
): ProposedTask {
  const write = partial.writePaths.length > 0;
  const verification = partial.kind === 'verification';
  const tools: ProposedTask['toolPermissions'] = write
    ? ['read_repository', 'write_repository', ...(verification ? ['run_local_checks'] : [])]
    : ['read_repository', ...(verification ? ['run_local_checks'] : [])];
  return {
    rationale: '测试任务',
    inputs: ['requirement'],
    outputs: ['diff'],
    dependsOn: [],
    toolPermissions: tools,
    acceptanceIds: ['acc-1'],
    ...partial,
  };
}
function deliveryPlan(): ChangePlan {
  return buildTemplatePlan({
    changeId: 'rerun',
    revision: 1,
    requirement: '跨端订单筛选',
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1', 'acc-2'],
    impact: {
      surfaces: [
        { module: 'api', area: 'backend', writePaths: ['apps/api/src/orders'] },
        { module: 'web', area: 'frontend', writePaths: ['apps/web/src/orders'] },
      ],
    },
  });
}
function priorityPlan(): ChangePlan {
  const request: PlanningRequest = {
    changeId: 'priority',
    revision: 1,
    requirement: '三模块优先级',
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: {
      surfaces: (['a', 'b', 'c'] as const).map((name) => ({
        module: name,
        area: 'backend' as const,
        writePaths: [`src/${name}`],
      })),
    },
  };
  return validatePlanProposal(request, {
    changeId: 'priority',
    revision: 1,
    summary: '三模块优先级',
    splitRationale: [{ reason: 'cross_module', evidence: '三个独立模块' }],
    tasks: [
      proposed({ key: 'ta', role: 'backend', kind: 'implementation', writePaths: ['src/a/index.ts'], priority: 10 }),
      proposed({ key: 'tb', role: 'backend', kind: 'implementation', writePaths: ['src/b/index.ts'], priority: 90 }),
      proposed({ key: 'tc', role: 'backend', kind: 'implementation', writePaths: ['src/c/index.ts'], priority: 50 }),
    ],
  });
}
function conditionalPlan(): ChangePlan {
  const request: PlanningRequest = {
    changeId: 'cond',
    revision: 1,
    requirement: '条件执行',
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: {
      surfaces: [
        { module: 'core', area: 'backend', writePaths: ['src/core'] },
        { module: 'opt', area: 'backend', writePaths: ['src/opt'] },
      ],
    },
  };
  return validatePlanProposal(request, {
    changeId: 'cond',
    revision: 1,
    summary: '条件执行',
    splitRationale: [{ reason: 'cross_module', evidence: '两个模块' }],
    tasks: [
      proposed({ key: 'core', role: 'backend', kind: 'implementation', writePaths: ['src/core/a.ts'], priority: 10 }),
      proposed({
        key: 'opt',
        role: 'backend',
        kind: 'implementation',
        writePaths: ['src/opt/b.ts'],
        priority: 90,
        condition: { kind: 'fact', key: 'enable_opt', equals: true },
      }),
      proposed({
        key: 'check',
        role: 'qa',
        kind: 'verification',
        writePaths: [],
        dependsOn: ['opt'],
        outputs: ['report'],
        priority: 40,
      }),
    ],
  });
}
function dependencyPriorityPlan(): ChangePlan {
  const request: PlanningRequest = {
    changeId: 'dep-priority',
    revision: 1,
    requirement: '依赖优先于优先级',
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: {
      surfaces: [
        { module: 'core', area: 'backend', writePaths: ['src/core'] },
        { module: 'opt', area: 'backend', writePaths: ['src/opt'] },
      ],
    },
  };
  return validatePlanProposal(request, {
    changeId: 'dep-priority',
    revision: 1,
    summary: '依赖优先于优先级',
    splitRationale: [{ reason: 'cross_module', evidence: '两个模块' }],
    tasks: [
      proposed({ key: 'core', role: 'backend', kind: 'implementation', writePaths: ['src/core/a.ts'], priority: 10 }),
      proposed({
        key: 'opt',
        role: 'backend',
        kind: 'implementation',
        writePaths: ['src/opt/b.ts'],
        priority: 90,
        dependsOn: ['core'],
      }),
    ],
  });
}
function providerPlan(changeId = 'provider', contractPath = 'packages/contracts'): ChangePlan {
  return buildTemplatePlan({
    changeId,
    revision: 1,
    requirement: `提供契约 ${changeId}`,
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: {
      surfaces: [{ module: 'shared', area: 'contract', writePaths: [contractPath] }],
      sharedContracts: [{ contractId: 'order-api', version: '1.0.0' }],
    },
  });
}
function consumerPlan(changeId = 'consumer', version = '1.0.0'): ChangePlan {
  const request: PlanningRequest = {
    changeId,
    revision: 1,
    requirement: `消费契约 ${changeId}`,
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: ['apps/api'] }] },
  };
  return validatePlanProposal(request, {
    changeId,
    revision: 1,
    summary: '消费共享契约',
    tasks: [
      proposed({
        key: 'consumer-api',
        role: 'backend',
        kind: 'implementation',
        inputs: ['requirement', `contract:order-api@${version}`],
        writePaths: ['apps/api/a.ts'],
        contracts: [{ contractId: 'order-api', version, access: 'consumes' }],
      }),
    ],
  });
}
function link(downstream: ChangePlan, upstream: ChangePlan): CrossChangeDependency[] {
  return [{ taskId: downstream.tasks[0].taskId, dependsOn: upstream.tasks[0].taskId }];
}
function issueCodes(
  plans: readonly ChangePlan[],
  options: Parameters<typeof validateSchedule>[1] = {},
): string[] {
  return validateSchedule(plans, options).map((issue) => issue.code);
}

describe('scheduler condition evaluation', () => {
  const flag: TaskCondition = { kind: 'fact', key: 'flag', equals: true };
  const known: TaskCondition = { kind: 'fact', key: 'mode', equals: 'fast' };

  it('evaluates facts and boolean combinations with three-valued logic', () => {
    expect(evaluateCondition(undefined, {})).toBe(true);
    expect(evaluateCondition(flag, { flag: true })).toBe(true);
    expect(evaluateCondition(flag, { flag: false })).toBe(false);
    expect(evaluateCondition(flag, {})).toBeUndefined();
    expect(evaluateCondition(flag, { flag: null })).toBeUndefined();
    expect(evaluateCondition(known, { mode: 'fast' })).toBe(true);
    expect(evaluateCondition({ kind: 'all', conditions: [flag, known] }, { flag: true })).toBeUndefined();
    expect(evaluateCondition({ kind: 'all', conditions: [flag, known] }, { flag: true, mode: 'slow' })).toBe(false);
    expect(evaluateCondition({ kind: 'all', conditions: [flag, known] }, { flag: true, mode: 'fast' })).toBe(true);
    expect(evaluateCondition({ kind: 'any', conditions: [flag, known] }, { flag: true })).toBe(true);
    expect(evaluateCondition({ kind: 'any', conditions: [flag, known] }, { mode: 'slow' })).toBeUndefined();
    expect(evaluateCondition({ kind: 'any', conditions: [flag, known] }, { flag: false, mode: 'slow' })).toBe(false);
    expect(evaluateCondition({ kind: 'any', conditions: [flag, known] }, {})).toBeUndefined();
  });
});

describe('scheduler graph validation', () => {
  it('rejects empty schedules, duplicate changes and tampered plans', () => {
    expect(issueCodes([])).toContain('empty_schedule');
    const plan = smallPlan('dup', 'apps/api/src/dup');
    expect(issueCodes([plan, plan])).toEqual(
      expect.arrayContaining(['duplicate_change', 'duplicate_task']),
    );
    const tampered: ChangePlan = {
      ...plan,
      tasks: [{ ...plan.tasks[0], writePaths: ['apps/api/src/other'] }],
    };
    expect(issueCodes([tampered])).toContain('plan_integrity');
    expect(() => assertSchedulable([tampered])).toThrow(ScheduleValidationError);
    expect(() => buildSchedule([plan, plan])).toThrow(ScheduleValidationError);
  });

  it('rejects dependency cycles formed through cross-change extra dependencies', () => {
    const a = smallPlan('change-a', 'apps/api/src/a');
    const b = smallPlan('change-b', 'apps/api/src/b');
    const ta = a.tasks[0];
    const tb = b.tasks[0];
    const extra = [
      { taskId: ta.taskId, dependsOn: tb.taskId },
      { taskId: tb.taskId, dependsOn: ta.taskId },
    ];
    const issues = validateSchedule([a, b], { extraDependencies: extra });
    expect(issues.map((issue) => issue.code)).toContain('dependency_cycle');
    expect(issues.find((issue) => issue.code === 'dependency_cycle')?.taskIds).toEqual(
      expect.arrayContaining([ta.taskId, tb.taskId]),
    );
    expect(() => buildSchedule([a, b], { extraDependencies: extra })).toThrow(ScheduleValidationError);
    try {
      assertSchedulable([a, b], { extraDependencies: extra });
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ScheduleValidationError);
      expect((error as ScheduleValidationError).issues[0]?.code).toBe('dependency_cycle');
    }
  });

  it('rejects malformed, unknown and self-referencing extra dependencies', () => {
    const plan = smallPlan('change-a', 'apps/api/src/a');
    const ta = plan.tasks[0];
    expect(
      issueCodes([plan], { extraDependencies: [{ taskId: ta.taskId, dependsOn: 'missing' }] }),
    ).toContain('unknown_dependency');
    expect(
      issueCodes([plan], { extraDependencies: [{ taskId: ta.taskId, dependsOn: ta.taskId }] }),
    ).toContain('self_dependency');
    expect(issueCodes([plan], { extraDependencies: 'bad' as never })).toContain(
      'invalid_extra_dependency',
    );
    expect(
      issueCodes([plan], { extraDependencies: [{ taskId: '', dependsOn: ta.taskId }] }),
    ).toContain('invalid_extra_dependency');
  });

  it('rejects overlapping write paths across changes until explicitly ordered', () => {
    const a = smallPlan('change-a', 'apps/api/src/orders');
    const b = smallPlan('change-b', 'apps/api/src/orders/detail');
    const ta = a.tasks[0];
    const tb = b.tasks[0];
    const issues = validateSchedule([a, b]);
    expect(issues.map((issue) => issue.code)).toContain('write_path_conflict');
    expect(issues.find((issue) => issue.code === 'write_path_conflict')?.paths?.length).toBeGreaterThan(0);
    expect(() => buildSchedule([a, b])).toThrow(/overlapping write paths/);

    const ordered = buildSchedule([a, b], {
      extraDependencies: [{ taskId: tb.taskId, dependsOn: ta.taskId }],
    });
    expect(ordered.waves.map((wave) => wave.taskIds)).toEqual([[ta.taskId], [tb.taskId]]);
    expect(ordered.waves.every((wave) => wave.parallel === false)).toBe(true);
    expect(ordered.invalidated).toEqual([]);
    expect(ordered.retained).toEqual([]);
  });

  it('enforces shared contract versions, providers and ordering across changes', () => {
    const provider = providerPlan();
    const consumer = consumerPlan();
    const providerTask = provider.tasks[0];
    const consumerTask = consumer.tasks[0];

    expect(issueCodes([provider, consumer])).toContain('contract_dependency_missing');
    const orderedDeps = link(consumer, provider);
    expect(validateSchedule([provider, consumer], { extraDependencies: orderedDeps })).toEqual([]);
    const schedule = buildSchedule([provider, consumer], { extraDependencies: orderedDeps });
    expect(schedule.waves.map((wave) => wave.taskIds)).toEqual([
      [providerTask.taskId],
      [consumerTask.taskId],
    ]);
    expect(schedule.waves.map((wave) => wave.changeIds)).toEqual([['provider'], ['consumer']]);

    const mismatched = consumerPlan('consumer-2', '2.0.0');
    expect(
      issueCodes([provider, mismatched], { extraDependencies: link(mismatched, provider) }),
    ).toContain('contract_version_mismatch');

    expect(issueCodes([consumer])).toContain('contract_provider_missing');

    const duplicate = providerPlan('provider-2', 'packages/contracts-v2');
    expect(
      issueCodes([provider, duplicate], { extraDependencies: link(duplicate, provider) }),
    ).toContain('contract_provider_duplicate');

    expect(issueCodes([provider, consumer], { extraDependencies: orderedDeps })).toEqual([]);
  });

  it('rejects invalid concurrency limits and accepts only well-formed options', () => {
    const plan = smallPlan('limit', 'apps/api/src/limit');
    expect(() => buildSchedule([plan], { maxParallel: 0 })).toThrow(/maxParallel/);
    expect(() => buildSchedule([plan], { maxParallel: 33 })).toThrow(/maxParallel/);
    expect(() => buildSchedule([plan], { maxParallel: 1.5 })).toThrow(/maxParallel/);
    expect(DEFAULT_MAX_PARALLEL).toBe(4);
    expect(() => buildSchedule([plan], { facts: 'bad' as never })).toThrow(/facts/);
    expect(
      () => buildSchedule([plan], { results: [{ taskId: 'x', fingerprint: 'f', status: 'weird' as never }] }),
    ).toThrow(/status/);
    expect(() => buildSchedule([plan], { changedTaskIds: ['missing'] })).toThrow(/unknown task/);
    expect(
      () => buildSchedule([plan], { readOnlyArtifacts: [{ fingerprint: '', artifactIds: ['a'], outputDigest: 'x' }] }),
    ).toThrow(/fingerprint/);
  });
});

describe('scheduler waves: parallelism, ordering and limits', () => {
  it('runs independent tasks across changes in one parallel wave, independent of plan order', () => {
    const a = smallPlan('change-a', 'apps/api/src/a');
    const b = smallPlan('change-b', 'apps/api/src/b');
    const ta = a.tasks[0];
    const tb = b.tasks[0];
    const schedule = buildSchedule([a, b]);
    expect(schedule.maxParallel).toBe(DEFAULT_MAX_PARALLEL);
    expect(schedule.waves).toHaveLength(1);
    expect(schedule.waves[0]).toMatchObject({ index: 1, parallel: true });
    expect(schedule.waves[0].taskIds).toHaveLength(2);
    expect(schedule.waves[0].taskIds).toEqual(expect.arrayContaining([ta.taskId, tb.taskId]));
    expect(schedule.waves[0].changeIds).toEqual(expect.arrayContaining(['change-a', 'change-b']));
    expect(schedule.pendingTaskIds).toEqual(schedule.waves[0].taskIds);
    expect(schedule.retained).toEqual([]);
    expect(schedule.invalidated).toEqual([]);
    expect(schedule.skipped).toEqual([]);
    expect(schedule.blocked).toEqual([]);
    expect(schedule.planDigests).toEqual([a.planDigest, b.planDigest]);
    expect(schedule.digest).toMatch(/^[0-9a-f]{64}$/);

    const reversed = buildSchedule([b, a]);
    expect(reversed).toEqual(schedule);
    expect(buildSchedule([a, b])).toEqual(schedule);
    expect(schedule.digest).toBe(reversed.digest);
  });

  it('respects priority and maxParallel when tasks are independent', () => {
    const plan = priorityPlan();
    const ta = taskOf(plan, 'ta');
    const tb = taskOf(plan, 'tb');
    const tc = taskOf(plan, 'tc');
    const serial = buildSchedule([plan], { maxParallel: 1 });
    expect(serial.maxParallel).toBe(1);
    expect(serial.waves.map((wave) => wave.taskIds)).toEqual([
      [tb.taskId],
      [tc.taskId],
      [ta.taskId],
    ]);
    expect(serial.waves.every((wave) => wave.parallel === false)).toBe(true);

    const capped = buildSchedule([plan], { maxParallel: 2 });
    expect(capped.waves.map((wave) => wave.taskIds)).toEqual([[tb.taskId, tc.taskId], [ta.taskId]]);
    expect(capped.waves.map((wave) => wave.parallel)).toEqual([true, false]);

    const all = buildSchedule([plan], { maxParallel: 3 });
    expect(all.waves).toHaveLength(1);
    expect(all.waves[0].taskIds).toEqual([tb.taskId, tc.taskId, ta.taskId]);
    expect(all.pendingTaskIds).toHaveLength(3);
  });

  it('never schedules a high-priority task before its dependency is complete', () => {
    const plan = dependencyPriorityPlan();
    const core = taskOf(plan, 'core');
    const opt = taskOf(plan, 'opt');
    expect(opt.priority).toBeGreaterThan(core.priority);
    const schedule = buildSchedule([plan], { maxParallel: 4 });
    expect(schedule.waves.map((wave) => wave.taskIds)).toEqual([[core.taskId], [opt.taskId]]);
    expect(schedule.pendingTaskIds).toEqual([core.taskId, opt.taskId]);
  });

  it('evaluates conditions only after dependencies and handles true, false and unknown facts', () => {
    const plan = conditionalPlan();
    const core = taskOf(plan, 'core');
    const opt = taskOf(plan, 'opt');
    const check = taskOf(plan, 'check');

    const enabled = buildSchedule([plan], { facts: { enable_opt: true } });
    expect(enabled.waves.map((wave) => wave.taskIds)).toEqual([
      [opt.taskId, core.taskId],
      [check.taskId],
    ]);
    expect(enabled.waves[0].parallel).toBe(true);
    expect(enabled.skipped).toEqual([]);
    expect(enabled.blocked).toEqual([]);

    const disabled = buildSchedule([plan], { facts: { enable_opt: false } });
    expect(disabled.waves.map((wave) => wave.taskIds)).toEqual([[core.taskId]]);
    expect(disabled.skipped).toEqual(
      expect.arrayContaining([
        { taskId: opt.taskId, reason: 'condition_false' },
        { taskId: check.taskId, reason: 'upstream_skipped' },
      ]),
    );
    expect(disabled.pendingTaskIds).toEqual([core.taskId]);
    expect(disabled.blocked).toEqual([]);

    const unknown = buildSchedule([plan], { facts: {} });
    expect(unknown.waves.map((wave) => wave.taskIds)).toEqual([[core.taskId]]);
    expect(unknown.blocked).toEqual(
      expect.arrayContaining([
        { taskId: opt.taskId, reason: 'condition_unknown' },
        { taskId: check.taskId, reason: 'upstream_blocked' },
      ]),
    );
    expect(unknown.skipped).toEqual([]);

    const unknownOther = buildSchedule([plan], {
      facts: { enable_opt: true, unrelated: 'value' },
    });
    expect(unknownOther.waves.map((wave) => wave.taskIds)).toEqual([
      [opt.taskId, core.taskId],
      [check.taskId],
    ]);
    expect(unknownOther.digest).not.toBe(enabled.digest);
  });
});

describe('scheduler result reuse and selective invalidation', () => {
  const plan = deliveryPlan();
  const backend = taskOf(plan, 'backend-api');
  const frontend = taskOf(plan, 'frontend-web');
  const qa = taskOf(plan, 'qa-verification');
  const results = [resultOf(backend), resultOf(frontend), resultOf(qa, { artifactIds: ['qa-evidence'] })];

  it('reuses all matching results after success and reports unknown stale results', () => {
    const stale: TaskExecutionResult = {
      taskId: 'stale-task',
      fingerprint: 'deadbeef',
      status: 'succeeded',
    };
    const schedule = buildSchedule([plan], { results: [...results, stale] });
    expect(schedule.waves).toEqual([]);
    expect(schedule.retained.map((item) => item.taskId)).toEqual(
      [backend.taskId, frontend.taskId, qa.taskId].sort(),
    );
    expect(schedule.invalidated).toEqual([]);
    expect(schedule.pendingTaskIds).toEqual([]);
    expect(schedule.skipped).toEqual([]);
    expect(schedule.blocked).toEqual([]);
    expect(schedule.reusedArtifacts).toEqual([]);
    expect(invalidateTaskResults([plan], [...results, stale]).ignoredResultTaskIds).toEqual(['stale-task']);
  });

  it('reruns only the changed upstream task and its dependents, keeping unrelated results', () => {
    const schedule = buildSchedule([plan], {
      results,
      changedTaskIds: [backend.taskId],
    });
    expect(schedule.retained.map((item) => item.taskId)).toEqual([frontend.taskId]);
    expect(schedule.invalidated).toEqual(
      expect.arrayContaining([
        { taskId: backend.taskId, reason: 'marked_changed' },
        { taskId: qa.taskId, reason: 'upstream_changed', upstreamTaskId: backend.taskId },
      ]),
    );
    expect(schedule.invalidated.find((item) => item.taskId === frontend.taskId)).toBeUndefined();
    expect(schedule.waves.map((wave) => wave.taskIds)).toEqual([
      [backend.taskId],
      [qa.taskId],
    ]);
    expect(schedule.pendingTaskIds).toEqual([backend.taskId, qa.taskId]);
    expect(schedule.waves.flatMap((wave) => wave.taskIds)).not.toContain(frontend.taskId);
    const direct = invalidateTaskResults([plan], results, { changedTaskIds: [backend.taskId] });
    expect(direct.pendingTaskIds).toEqual([backend.taskId, qa.taskId].sort());
    expect(direct.retained.map((item) => item.taskId)).toEqual([frontend.taskId]);
  });

  it('treats failed attempts as rerunnable and still isolates unrelated results', () => {
    const failed = [
      resultOf(backend, { status: 'failed', attempt: 2, outputDigest: undefined }),
      resultOf(frontend),
      resultOf(qa),
    ];
    const schedule = buildSchedule([plan], { results: failed });
    expect(schedule.retained.map((item) => item.taskId)).toEqual([frontend.taskId]);
    const reasons = new Map(schedule.invalidated.map((item) => [item.taskId, item]));
    expect(reasons.get(backend.taskId)?.reason).toBe('previous_attempt_failed');
    expect(reasons.get(qa.taskId)?.reason).toBe('upstream_changed');
    expect(schedule.waves.map((wave) => wave.taskIds)).toEqual([
      [backend.taskId],
      [qa.taskId],
    ]);

    const qaFailed = buildSchedule([plan], {
      results: [resultOf(backend), resultOf(frontend), resultOf(qa, { status: 'failed', outputDigest: undefined })],
    });
    expect(qaFailed.retained.map((item) => item.taskId)).toEqual(
      [backend.taskId, frontend.taskId].sort(),
    );
    expect(qaFailed.invalidated).toEqual([
      { taskId: qa.taskId, reason: 'previous_attempt_failed' },
    ]);
    expect(qaFailed.waves.map((wave) => wave.taskIds)).toEqual([[qa.taskId]]);
  });

  it('uses the latest attempt for a task and ignores older failed attempts', () => {
    const schedule = buildSchedule([plan], {
      results: [
        resultOf(backend, { status: 'failed', attempt: 1, outputDigest: undefined }),
        resultOf(backend, { status: 'succeeded', attempt: 2 }),
        resultOf(frontend),
        resultOf(qa),
      ],
    });
    expect(schedule.retained).toHaveLength(3);
    expect(schedule.retained.find((item) => item.taskId === backend.taskId)?.attempt).toBe(2);
    expect(schedule.waves).toEqual([]);
    expect(schedule.invalidated).toEqual([]);
  });

  it('invalidates only tasks whose definition changed after replanning', () => {
    const v1Request: PlanningRequest = {
      changeId: 'replan',
      revision: 1,
      requirement: '跨模块重规划',
      baseCommit: 'abc1234',
      risk: 'low',
      acceptanceIds: ['acc-1'],
      impact: {
        surfaces: [
          { module: 'api', area: 'backend', writePaths: ['apps/api/src'] },
          { module: 'worker', area: 'backend', writePaths: ['apps/worker/src'] },
        ],
      },
    };
    const v1 = buildTemplatePlan(v1Request);
    const v2 = replanPlan({
      previous: v1,
      reason: '调整 worker 写入范围',
      request: {
        ...v1Request,
        revision: 2,
        impact: {
          surfaces: [
            { module: 'api', area: 'backend', writePaths: ['apps/api/src'] },
            { module: 'worker', area: 'backend', writePaths: ['apps/worker-v2/src'] },
          ],
        },
      },
    });
    const apiV1 = taskOf(v1, 'backend-api');
    const workerV1 = taskOf(v1, 'backend-worker');
    const workerV2 = taskOf(v2, 'backend-worker');
    expect(taskOf(v2, 'backend-api').fingerprint).toBe(apiV1.fingerprint);
    expect(workerV2.taskId).toBe(workerV1.taskId);
    expect(workerV2.fingerprint).not.toBe(workerV1.fingerprint);

    const schedule = buildSchedule([v2], {
      results: [resultOf(apiV1), resultOf(workerV1)],
    });
    expect(schedule.retained.map((item) => item.taskId)).toEqual([apiV1.taskId]);
    expect(schedule.invalidated).toEqual([
      { taskId: workerV2.taskId, reason: 'task_definition_changed' },
    ]);
    expect(schedule.waves.map((wave) => wave.taskIds)).toEqual([[workerV2.taskId]]);
  });

  it('reuses read-only artifacts without scheduling a worker and never reuses write-task artifacts', () => {
    const baseResults = [resultOf(backend), resultOf(frontend)];
    const artifact = {
      fingerprint: qa.fingerprint,
      artifactIds: ['analysis-artifact'],
      outputDigest: 'read-artifact-digest',
      sourceTaskId: 'prior-analysis-task',
    };
    const reused = buildSchedule([plan], { results: baseResults, readOnlyArtifacts: [artifact] });
    expect(reused.reusedArtifacts).toEqual([{ taskId: qa.taskId, ...artifact }]);
    expect(reused.retained.map((item) => item.taskId)).toEqual(
      [backend.taskId, frontend.taskId].sort(),
    );
    expect(reused.waves).toEqual([]);
    expect(reused.pendingTaskIds).toEqual([]);

    const mismatched = buildSchedule([plan], {
      results: baseResults,
      readOnlyArtifacts: [{ ...artifact, fingerprint: '0'.repeat(64) }],
    });
    expect(mismatched.reusedArtifacts).toEqual([]);
    expect(mismatched.waves.map((wave) => wave.taskIds)).toEqual([[qa.taskId]]);

    const writePlan = smallPlan('write-artifact', 'apps/api/src/wa');
    const writeTask = writePlan.tasks[0];
    const writeReuse = buildSchedule([writePlan], {
      readOnlyArtifacts: [{ ...artifact, fingerprint: writeTask.fingerprint }],
    });
    expect(writeReuse.reusedArtifacts).toEqual([]);
    expect(writeReuse.waves.map((wave) => wave.taskIds)).toEqual([[writeTask.taskId]]);

    const blocked = buildSchedule([plan], {
      results: baseResults,
      changedTaskIds: [backend.taskId],
      readOnlyArtifacts: [artifact],
    });
    expect(blocked.reusedArtifacts).toEqual([]);
    expect(blocked.pendingTaskIds).toEqual([backend.taskId, qa.taskId]);
    expect(blocked.waves.map((wave) => wave.taskIds)).toEqual([
      [backend.taskId],
      [qa.taskId],
    ]);
  });
});
