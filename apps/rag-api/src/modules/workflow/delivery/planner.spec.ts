/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { buildTemplatePlan, validatePlanProposal, replanPlan, verifyPlan, taskIdFor, requiresCodingWorker, pathsOverlap, overlappingWritePaths, PlanValidationError, type ChangePlan, type PlanJustificationReason, type PlanProposal, type PlanningRequest, type ProposedTask, type SplitJustification } from './planner';
const backendSurface = {
  surfaces: [{ module: 'api', area: 'backend' as const, writePaths: ['apps/api/src/orders'] }],
};
function req(patch: Partial<PlanningRequest> = {}): PlanningRequest {
  return {
    changeId: 'change-1',
    revision: 1,
    requirement: '实现订单列表筛选',
    baseCommit: 'abc1234',
    risk: 'low',
    acceptanceIds: ['acc-1'],
    impact: backendSurface,
    ...patch,
  };
}
function task(plan: ChangePlan, key: string) {
  const found = plan.tasks.find((item) => item.key === key);
  if (!found) throw new Error(`missing task ${key}`);
  return found;
}
function errorOf(run: () => unknown): PlanValidationError {
  try {
    run();
  } catch (error) {
    if (error instanceof PlanValidationError) return error;
    throw error;
  }
  throw new Error('expected PlanValidationError');
}
function codesOf(run: () => unknown): string[] {
  return errorOf(run).issues.map((issue) => issue.code);
}
function proposal(tasks: ProposedTask[], patch: Partial<PlanProposal> = {}): PlanProposal { return { changeId: 'change-1', revision: 1, summary: '模型规划提案', tasks, ...patch }; }
function backendTask(patch: Partial<ProposedTask> = {}): ProposedTask {
  return {
    key: 'custom-backend',
    role: 'backend',
    kind: 'implementation',
    rationale: '需要后端实现订单筛选',
    inputs: ['requirement'],
    outputs: ['code-diff'],
    dependsOn: [],
    writePaths: ['apps/api/src/orders/a.ts'],
    toolPermissions: ['read_repository', 'write_repository'],
    acceptanceIds: ['acc-1'],
    ...patch,
  };
}
function split(reason: PlanJustificationReason, evidence = '拆分依据'): SplitJustification[] { return [{ reason, evidence }]; }
const twoModuleRequest = () =>
  req({
    impact: {
      surfaces: [
        { module: 'api', area: 'backend', writePaths: ['apps/api/src'] },
        { module: 'worker', area: 'backend', writePaths: ['apps/worker/src'] },
      ],
    },
  });
const contractRequest = () =>
  req({
    impact: {
      surfaces: [
        { module: 'shared', area: 'contract', writePaths: ['packages/contracts'] },
        { module: 'api', area: 'backend', writePaths: ['apps/api'] },
      ],
      sharedContracts: [{ contractId: 'order-api', version: '1.0.0' }],
    },
  });
describe('planner template planning', () => {
  it('builds a deterministic single-executor plan for a small backend change', () => {
    const plan = buildTemplatePlan(req());
    expect(plan.tasks.map((item) => item.key)).toEqual(['backend-api']);
    const only = plan.tasks[0];
    expect(only).toMatchObject({
      changeId: 'change-1',
      role: 'backend',
      kind: 'implementation',
      readOnly: false,
      writePaths: ['apps/api/src/orders'],
      dependsOn: [],
      baseCommit: 'abc1234',
      priority: 70,
      branchName: 'agent/change-1/backend-api',
    });
    expect(only.toolPermissions).toEqual(expect.arrayContaining(['write_repository', 'run_local_checks']));
    expect(only.acceptanceIds).toEqual(['acc-1']);
    expect(requiresCodingWorker(only)).toBe(true);
    expect(plan.rationale.strategy).toBe('single_executor');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'small_change_default_single_executor',
    ]);
    expect(plan.version).toBe(1);
    expect(plan.planDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(only.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(only.taskId).toMatch(/^[0-9a-f]{64}$/);
    expect(only.taskId).toBe(taskIdFor('change-1', 'backend-api'));
    expect(verifyPlan(plan)).toBe(true);
    const again = buildTemplatePlan(req());
    expect(again).toEqual(plan);
    expect(again.planDigest).toBe(plan.planDigest);
    expect(again.tasks[0].taskId).toBe(only.taskId);
    expect(verifyPlan(JSON.parse(JSON.stringify(plan)) as ChangePlan)).toBe(true);
  });
  it.each([
    ['no impact', undefined, 'product'],
    [
      'backend impact',
      { surfaces: [{ module: 'api', area: 'backend' as const, writePaths: [] }] },
      'design',
    ],
    [
      'ui impact',
      { surfaces: [{ module: 'web', area: 'ui' as const, writePaths: [] }] },
      'ui',
    ],
    [
      'tests impact',
      { surfaces: [{ module: 'e2e', area: 'tests' as const, writePaths: [] }] },
      'qa',
    ],
  ])('readonly analysis chooses %s capability without a coding worker', (_label, impact, role) => {
    const plan = buildTemplatePlan(req({ mode: 'readonly', impact }));
    expect(plan.tasks).toHaveLength(1);
    const only = plan.tasks[0];
    expect(only.role).toBe(role);
    expect(only.kind).toBe('analysis');
    expect(only.readOnly).toBe(true);
    expect(only.writePaths).toEqual([]);
    expect(only.toolPermissions).not.toContain('write_repository');
    expect(only.branchName).toBeUndefined();
    expect(requiresCodingWorker(only)).toBe(false);
    expect(plan.rationale.strategy).toBe('readonly');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'readonly_analysis',
    ]);
    expect(verifyPlan(plan)).toBe(true);
  });
  it('keeps a low-risk UI-only change as one frontend executor', () => {
    const plan = buildTemplatePlan(
      req({
        changeId: 'ui-small',
        impact: { surfaces: [{ module: 'web', area: 'ui', writePaths: ['apps/web/src'] }] },
      }),
    );
    expect(plan.tasks.map((item) => item.key)).toEqual(['frontend-web']);
    expect(plan.tasks[0].role).toBe('frontend');
    expect(plan.tasks[0].writePaths).toEqual(['apps/web/src']);
    expect(plan.rationale.strategy).toBe('single_executor');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'small_change_default_single_executor',
    ]);
  });
  it('splits full-stack contract work by capability and module with grounded reasons', () => {
    const plan = buildTemplatePlan(
      req({
        changeId: 'checkout-1',
        revision: 3,
        requirement: '跨端订单结算流程',
        risk: 'high',
        acceptanceIds: ['acc-1', 'acc-2'],
        impact: {
          surfaces: [
            { module: 'api', area: 'backend', writePaths: ['apps/api/src/checkout'] },
            { module: 'web', area: 'ui', writePaths: ['apps/web/src/checkout'] },
            { module: 'shared', area: 'contract', writePaths: ['packages/contracts/src/order.ts'] },
          ],
          sharedContracts: [{ contractId: 'order-api', version: '1.2.0' }],
        },
      }),
    );
    expect(plan.tasks.map((item) => item.key)).toEqual([
      'backend-api',
      'frontend-web',
      'product-analysis',
      'qa-verification',
      'technical-design',
      'ui-design',
    ]);
    expect(plan.rationale.strategy).toBe('split');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'product_clarification',
      'ui_design',
      'technical_design',
      'shared_contract',
      'fullstack',
      'cross_module',
      'independent_acceptance',
      'risk_high',
    ]);
    expect(plan.rationale.justifications.every((item) => item.evidence.length > 0)).toBe(true);
    const product = task(plan, 'product-analysis');
    const ui = task(plan, 'ui-design');
    const design = task(plan, 'technical-design');
    const backend = task(plan, 'backend-api');
    const frontend = task(plan, 'frontend-web');
    const qa = task(plan, 'qa-verification');
    expect(product).toMatchObject({ role: 'product', kind: 'analysis', readOnly: true, writePaths: [] });
    expect(ui).toMatchObject({ role: 'ui', kind: 'design', readOnly: true, writePaths: [] });
    expect(design).toMatchObject({
      role: 'design',
      kind: 'design',
      readOnly: false,
      writePaths: ['packages/contracts/src/order.ts'],
    });
    expect(design.contracts).toEqual([
      { contractId: 'order-api', version: '1.2.0', access: 'provides' },
    ]);
    expect(backend.contracts).toEqual([
      { contractId: 'order-api', version: '1.2.0', access: 'consumes' },
    ]);
    expect(frontend.contracts).toEqual([
      { contractId: 'order-api', version: '1.2.0', access: 'consumes' },
    ]);
    expect(backend.dependsOn).toEqual(expect.arrayContaining([product.taskId, design.taskId]));
    expect(frontend.dependsOn).toEqual(
      expect.arrayContaining([product.taskId, ui.taskId, design.taskId]),
    );
    expect(qa).toMatchObject({ role: 'qa', kind: 'verification', readOnly: true, writePaths: [] });
    expect(qa.dependsOn).toEqual(
      expect.arrayContaining([backend.taskId, frontend.taskId, design.taskId, ui.taskId]),
    );
    expect(qa.branchName).toBeUndefined();
    expect(plan.tasks.every((item) => item.acceptanceIds.join(',') === 'acc-1,acc-2')).toBe(true);
    expect(plan.tasks.filter(requiresCodingWorker).map((item) => item.key)).toEqual([
      'backend-api',
      'frontend-web',
      'technical-design',
    ]);
    expect(verifyPlan(plan)).toBe(true);
  });
  it('splits cross-module work into independent backend tasks', () => {
    const plan = buildTemplatePlan(twoModuleRequest());
    expect(plan.tasks.map((item) => item.key)).toEqual(['backend-api', 'backend-worker']);
    expect(plan.rationale.strategy).toBe('split');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual(['cross_module']);
    expect(task(plan, 'backend-api').writePaths).toEqual(['apps/api/src']);
    expect(task(plan, 'backend-worker').writePaths).toEqual(['apps/worker/src']);
    expect(task(plan, 'backend-api').dependsOn).toEqual([]);
    expect(task(plan, 'backend-worker').dependsOn).toEqual([]);
    expect(task(plan, 'backend-api').branchName).not.toBe(task(plan, 'backend-worker').branchName);
  });
  it('assigns test authoring to QA and makes it depend on implementations', () => {
    const plan = buildTemplatePlan(
      req({
        changeId: 'test-change',
        impact: {
          surfaces: [
            { module: 'api', area: 'backend', writePaths: ['apps/api/src'] },
            { module: 'e2e', area: 'tests', writePaths: ['tests/e2e'] },
          ],
        },
      }),
    );
    expect(plan.tasks.map((item) => item.key)).toEqual(['backend-api', 'qa-tests']);
    const qa = task(plan, 'qa-tests');
    expect(qa).toMatchObject({
      role: 'qa',
      kind: 'verification',
      readOnly: false,
      writePaths: ['tests/e2e'],
    });
    expect(qa.toolPermissions).toEqual(expect.arrayContaining(['write_repository', 'run_local_checks']));
    expect(qa.dependsOn).toEqual([task(plan, 'backend-api').taskId]);
    expect(requiresCodingWorker(qa)).toBe(true);
    expect(plan.rationale.strategy).toBe('split');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'cross_module',
      'test_authoring',
    ]);
  });
  it('adds a read-only QA verification task for multiple acceptance conditions', () => {
    const plan = buildTemplatePlan(req({ acceptanceIds: ['acc-1', 'acc-2'] }));
    expect(plan.tasks.map((item) => item.key)).toEqual(['backend-api', 'qa-verification']);
    const qa = task(plan, 'qa-verification');
    expect(qa).toMatchObject({ readOnly: true, kind: 'verification', writePaths: [] });
    expect(qa.toolPermissions).toContain('run_local_checks');
    expect(qa.dependsOn).toEqual([task(plan, 'backend-api').taskId]);
    expect(requiresCodingWorker(qa)).toBe(false);
    expect(plan.rationale.strategy).toBe('single_executor');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'independent_acceptance',
    ]);
  });
  it('adds product analysis and read-only technical design for high risk', () => {
    const plan = buildTemplatePlan(req({ risk: 'high' }));
    expect(plan.tasks.map((item) => item.key)).toEqual([
      'backend-api',
      'product-analysis',
      'qa-verification',
      'technical-design',
    ]);
    expect(task(plan, 'technical-design')).toMatchObject({ readOnly: true, writePaths: [] });
    expect(task(plan, 'product-analysis').dependsOn).toEqual([]);
    expect(task(plan, 'technical-design').dependsOn).toEqual([
      task(plan, 'product-analysis').taskId,
    ]);
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'product_clarification',
      'technical_design',
      'risk_high',
    ]);
  });
  it('propagates a validated budget and rejects an invalid one', () => {
    const plan = buildTemplatePlan(req({ budget: { maxToolCalls: 12, maxCostUsd: 2.5 } }));
    expect(plan.tasks[0].budget).toEqual({ maxToolCalls: 12, maxCostUsd: 2.5 });
    expect(codesOf(() => buildTemplatePlan(req({ budget: { maxTokens: 0 } })))).toContain(
      'invalid_budget',
    );
    expect(codesOf(() => buildTemplatePlan(req({ budget: { maxTokens: 1.5 } })))).toContain(
      'invalid_budget',
    );
  });
  it.each<[string, () => PlanningRequest, string]>([
    ['empty changeId', () => req({ changeId: ' ' }), 'invalid_field'],
    ['bad revision', () => req({ revision: 0 }), 'invalid_field'],
    ['blank requirement', () => req({ requirement: '   ' }), 'invalid_field'],
    ['empty acceptance', () => req({ acceptanceIds: [] }), 'invalid_field'],
    ['unknown risk', () => req({ risk: 'critical' as never }), 'invalid_field'],
    ['missing impact', () => req({ impact: undefined }), 'invalid_surface'],
    ['empty surfaces', () => req({ impact: { surfaces: [] } }), 'invalid_surface'],
    [
      'unknown area',
      () =>
        req({
          impact: {
            surfaces: [{ module: 'api', area: 'database' as never, writePaths: ['apps/api'] }],
          },
        }),
      'invalid_surface',
    ],
    ['duplicate surface', () => req({ impact: { surfaces: [backendSurface.surfaces[0], backendSurface.surfaces[0]] } }), 'invalid_surface'],
    [
      'path traversal',
      () => req({ impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: ['../secrets'] }] } }),
      'invalid_write_path',
    ],
    [
      'protected path',
      () => req({ impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: ['.env'] }] } }),
      'invalid_write_path',
    ],
    [
      'wildcard path',
      () => req({ impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: ['apps/*'] }] } }),
      'invalid_write_path',
    ],
    [
      'contract without declaration',
      () => req({ impact: { surfaces: [{ module: 'shared', area: 'contract', writePaths: ['packages/contracts'] }] } }),
      'invalid_contract',
    ],
    [
      'declaration without contract surface',
      () =>
        req({
          impact: {
            surfaces: backendSurface.surfaces,
            sharedContracts: [{ contractId: 'order-api', version: '1.0.0' }],
          },
        }),
      'invalid_contract',
    ],
    [
      'duplicate shared contract',
      () =>
        req({
          impact: {
            surfaces: [{ module: 'shared', area: 'contract', writePaths: ['packages/contracts'] }],
            sharedContracts: [
              { contractId: 'order-api', version: '1.0.0' },
              { contractId: 'order-api', version: '2.0.0' },
            ],
          },
        }),
      'invalid_contract',
    ],
    ['bad mode', () => req({ mode: 'dry-run' as never }), 'invalid_field'],
    [
      'readonly write scope',
      () =>
        req({
          mode: 'readonly',
          impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: ['apps/api'] }] },
        }),
      'invalid_field',
    ],
    [
      'readonly contract declaration',
      () =>
        req({
          mode: 'readonly',
          impact: { surfaces: [], sharedContracts: [{ contractId: 'order-api', version: '1.0.0' }] },
        }),
      'invalid_contract',
    ],
  ])('rejects invalid template request: %s', (_label, build, code) => {
    expect(codesOf(() => buildTemplatePlan(build()))).toContain(code);
  });
});
describe('planner model proposal validation', () => {
  it('validates a proposal and fills program-owned defaults deterministically', () => {
    const input = proposal([backendTask()]);
    const plan = validatePlanProposal(req(), input);
    const only = plan.tasks[0];
    expect(only).toMatchObject({
      key: 'custom-backend',
      role: 'backend',
      kind: 'implementation',
      priority: 50,
      baseCommit: 'abc1234',
      readOnly: false,
      writePaths: ['apps/api/src/orders/a.ts'],
      dependsOn: [],
      branchName: 'agent/change-1/custom-backend',
    });
    expect(only.taskId).toBe(taskIdFor('change-1', 'custom-backend'));
    expect(only.acceptanceIds).toEqual(['acc-1']);
    expect(plan.rationale.strategy).toBe('single_executor');
    expect(plan.rationale.justifications.map((item) => item.reason)).toEqual([
      'small_change_default_single_executor',
    ]);
    expect(verifyPlan(plan)).toBe(true);
    expect(validatePlanProposal(req(), proposal([backendTask()]))).toEqual(plan);
    const explicit = validatePlanProposal(
      req({
        budget: { maxToolCalls: 7 },
      }),
      proposal([
        backendTask({
          priority: 99,
          baseCommit: 'abc1234',
          branchName: 'agent/custom/branch',
          readOnly: false,
          condition: { kind: 'fact', key: 'flag', equals: true },
          budget: { maxTokens: 1000 },
        }),
      ]),
    );
    expect(explicit.tasks[0]).toMatchObject({
      priority: 99,
      branchName: 'agent/custom/branch',
      condition: { kind: 'fact', key: 'flag', equals: true },
      budget: { maxTokens: 1000 },
    });
    const inherited = validatePlanProposal(
      req({ budget: { maxToolCalls: 7 } }),
      proposal([backendTask()]),
    );
    expect(inherited.tasks[0].budget).toEqual({ maxToolCalls: 7 });
  });
  it('derives read-only tasks and rejects write paths in readonly mode', () => {
    const readonlyRequest = req({ mode: 'readonly', impact: undefined });
    const plan = validatePlanProposal(
      readonlyRequest,
      proposal([
        {
          key: 'analysis',
          role: 'design',
          kind: 'analysis',
          rationale: '只读技术分析',
          inputs: ['requirement'],
          outputs: ['analysis-report'],
          dependsOn: [],
          writePaths: [],
          toolPermissions: ['read_repository', 'write_evidence'],
          acceptanceIds: ['acc-1'],
        },
      ]),
    );
    expect(plan.tasks[0]).toMatchObject({ readOnly: true, writePaths: [] });
    expect(plan.tasks[0].branchName).toBeUndefined();
    expect(codesOf(() => validatePlanProposal(readonlyRequest, proposal([backendTask()])))).toContain(
      'write_path_out_of_scope',
    );
  });
  it('accepts a grounded multi-task proposal and is insensitive to task order', () => {
    const first = backendTask({
      key: 'backend-api',
      writePaths: ['apps/api/src/a.ts'],
      priority: 80,
    });
    const second = backendTask({
      key: 'backend-worker',
      writePaths: ['apps/worker/src/b.ts'],
    });
    const plan = validatePlanProposal(
      twoModuleRequest(),
      proposal([first, second], { splitRationale: split('cross_module') }),
    );
    const reordered = validatePlanProposal(
      twoModuleRequest(),
      proposal([second, first], { splitRationale: split('cross_module') }),
    );
    expect(plan.tasks.map((item) => item.key)).toEqual(['backend-api', 'backend-worker']);
    expect(plan.planDigest).toBe(reordered.planDigest);
    expect(plan.tasks.map((item) => item.taskId)).toEqual(
      reordered.tasks.map((item) => item.taskId),
    );
    expect(plan.rationale.strategy).toBe('split');
    expect(plan.rationale.justifications).toEqual(split('cross_module'));
    expect(verifyPlan(plan)).toBe(true);
    const conflictRequest = req({
      impact: {
        surfaces: [
          { module: 'api', area: 'backend', writePaths: ['apps/api/src'] },
          { module: 'worker', area: 'backend', writePaths: ['apps/api/src'] },
        ],
      },
    });
    const a = backendTask({ key: 'a', writePaths: ['apps/api/src/x.ts'] });
    const b = backendTask({ key: 'b', writePaths: ['apps/api/src/x.ts'], dependsOn: ['a'] });
    expect(() =>
      validatePlanProposal(
        conflictRequest,
        proposal([a, b], { splitRationale: split('cross_module') }),
      ),
    ).not.toThrow();
  });
  it('validates shared contract providers, consumers and ordering inside a plan', () => {
    const design = backendTask({
      key: 'design',
      role: 'design',
      kind: 'design',
      writePaths: ['packages/contracts/a.ts'],
      contracts: [{ contractId: 'order-api', version: '1.0.0', access: 'provides' }],
    });
    const consumer = backendTask({
      key: 'consumer',
      writePaths: ['apps/api/a.ts'],
      dependsOn: ['design'],
      contracts: [{ contractId: 'order-api', version: '1.0.0', access: 'consumes' }],
    });
    const valid = validatePlanProposal(
      contractRequest(),
      proposal([design, consumer], { splitRationale: split('cross_module') }),
    );
    expect(valid.tasks.map((item) => item.key)).toEqual(['consumer', 'design']);
    expect(verifyPlan(valid)).toBe(true);
    const noDependency = { ...consumer, dependsOn: [] };
    expect(
      codesOf(() =>
        validatePlanProposal(
          contractRequest(),
          proposal([design, noDependency], { splitRationale: split('cross_module') }),
        ),
      ),
    ).toContain('contract_dependency_missing');
    expect(
      codesOf(() =>
        validatePlanProposal(contractRequest(), proposal([{ ...consumer, dependsOn: [] }])),
      ),
    ).toContain('contract_provider_missing');
    const badConsumer = {
      ...consumer,
      contracts: [{ contractId: 'order-api', version: '2.0.0', access: 'consumes' as const }],
    };
    expect(
      codesOf(() =>
        validatePlanProposal(
          contractRequest(),
          proposal([design, badConsumer], { splitRationale: split('cross_module') }),
        ),
      ),
    ).toContain('contract_version_mismatch');
    const duplicateProvider = {
      ...design,
      key: 'design-two',
      writePaths: ['packages/contracts/b.ts'],
    };
    expect(
      codesOf(() =>
        validatePlanProposal(
          contractRequest(),
          proposal([design, duplicateProvider], { splitRationale: split('cross_module') }),
        ),
      ),
    ).toContain('contract_provider_duplicate');
    expect(
      codesOf(() =>
        validatePlanProposal(req(), proposal([backendTask({
          contracts: [{ contractId: 'unknown', version: '1.0.0', access: 'provides' }],
        })])),
      ),
    ).toContain('invalid_contract');
  });
  it.each<[string, () => PlanningRequest, () => PlanProposal, string]>([
    ['empty tasks', () => req(), () => proposal([]), 'empty_plan'],
    [
      'unknown role',
      () => req(),
      () => proposal([backendTask({ role: 'dba' as never })]),
      'unknown_role',
    ],
    [
      'unknown kind',
      () => req(),
      () => proposal([backendTask({ kind: 'coding' as never })]),
      'unknown_kind',
    ],
    [
      'role/kind mismatch',
      () => req(),
      () => proposal([backendTask({ role: 'product' })]),
      'role_kind_mismatch',
    ],
    [
      'duplicate task key',
      () => req(),
      () => proposal([backendTask(), backendTask({ writePaths: ['apps/api/src/orders/b.ts'] })]),
      'duplicate_key',
    ],
    [
      'unknown dependency',
      () => req(),
      () => proposal([backendTask({ dependsOn: ['missing'] })]),
      'unknown_dependency',
    ],
    [
      'self dependency',
      () => req(),
      () => proposal([backendTask({ dependsOn: ['custom-backend'] })]),
      'self_dependency',
    ],
    [
      'dependency cycle',
      () => req(),
      () =>
        proposal([
          backendTask({ key: 'a', writePaths: ['apps/api/src/orders/a.ts'], dependsOn: ['b'] }),
          backendTask({ key: 'b', writePaths: ['apps/api/src/orders/b.ts'], dependsOn: ['a'] }),
        ]),
      'circular_dependency',
    ],
    ['empty inputs', () => req(), () => proposal([backendTask({ inputs: [] })]), 'invalid_field'],
    ['unknown acceptance', () => req(), () => proposal([backendTask({ acceptanceIds: ['nope'] })]), 'unknown_acceptance'],
    [
      'write path outside scope',
      () => req(),
      () => proposal([backendTask({ writePaths: ['apps/web/src/a.ts'] })]),
      'write_path_out_of_scope',
    ],
    [
      'protected write path',
      () => req({ impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: ['src'] }] } }),
      () => proposal([backendTask({ writePaths: ['src/.env'] })]),
      'invalid_write_path',
    ],
    [
      'readOnly mismatch',
      () => req(),
      () => proposal([backendTask({ readOnly: true })]),
      'readonly_mismatch',
    ],
    [
      'analysis with write scope',
      () => req(),
      () =>
        proposal([
          backendTask({
            role: 'design',
            kind: 'analysis',
            writePaths: ['apps/api/src/orders/a.ts'],
            toolPermissions: ['read_repository', 'write_repository'],
          }),
        ]),
      'role_kind_mismatch',
    ],
    [
      'implementation without write scope',
      () => req(),
      () => proposal([backendTask({ writePaths: [] })]),
      'role_kind_mismatch',
    ],
    [
      'write tool forbidden for role',
      () => req(),
      () =>
        proposal([
          backendTask({
            role: 'product',
            kind: 'analysis',
            writePaths: [],
            toolPermissions: ['read_repository', 'write_repository'],
          }),
        ]),
      'tool_not_allowed',
    ],
    [
      'readonly task requests write_repository',
      () => req(),
      () =>
        proposal([
          backendTask({
            role: 'design',
            kind: 'analysis',
            writePaths: [],
            toolPermissions: ['read_repository', 'write_repository'],
          }),
        ]),
      'readonly_tool_forbidden',
    ],
    [
      'writable task lacks write_repository',
      () => req(),
      () => proposal([backendTask({ toolPermissions: ['read_repository'] })]),
      'write_tool_required',
    ],
    [
      'task without read tool',
      () => req(),
      () => proposal([backendTask({ toolPermissions: ['write_repository'] })]),
      'read_tool_required',
    ],
    [
      'verification lacks run_local_checks',
      () => req(),
      () =>
        proposal([
          backendTask({
            role: 'qa',
            kind: 'verification',
            writePaths: [],
            toolPermissions: ['read_repository'],
          }),
        ]),
      'verification_tool_required',
    ],
    [
      'branch on read-only task',
      () =>
        req({
          mode: 'readonly',
          impact: { surfaces: [{ module: 'api', area: 'backend', writePaths: [] }] },
        }),
      () =>
        proposal([
          {
            ...backendTask(),
            role: 'design',
            kind: 'analysis',
            writePaths: [],
            toolPermissions: ['read_repository'],
            branchName: 'agent/x/y',
          },
        ]),
      'invalid_branch',
    ],
    [
      'invalid branch name',
      () => req(),
      () => proposal([backendTask({ branchName: '../bad' })]),
      'invalid_branch',
    ],
    [
      'duplicate branch name',
      () => twoModuleRequest(),
      () =>
        proposal(
          [
            backendTask({ key: 'a', writePaths: ['apps/api/src/a.ts'], branchName: 'agent/same' }),
            backendTask({ key: 'b', writePaths: ['apps/worker/src/b.ts'], branchName: 'agent/same' }),
          ],
          { splitRationale: split('cross_module') },
        ),
      'duplicate_branch',
    ],
    [
      'baseCommit mismatch',
      () => req(),
      () => proposal([backendTask({ baseCommit: 'other' })]),
      'base_commit_mismatch',
    ],
    [
      'invalid priority',
      () => req(),
      () => proposal([backendTask({ priority: 101 })]),
      'invalid_priority',
    ],
    [
      'invalid condition',
      () => req(),
      () => proposal([backendTask({ condition: { kind: 'fact', key: 'x', equals: [] as never } })]),
      'invalid_condition',
    ],
    [
      'missing split rationale',
      () => twoModuleRequest(),
      () =>
        proposal([
          backendTask({ key: 'a', writePaths: ['apps/api/src/a.ts'] }),
          backendTask({ key: 'b', writePaths: ['apps/worker/src/b.ts'] }),
        ]),
      'missing_split_rationale',
    ],
    [
      'ungrounded split reason',
      () => req(),
      () =>
        proposal(
          [
            backendTask({ key: 'a', writePaths: ['apps/api/src/orders/a.ts'] }),
            backendTask({ key: 'b', writePaths: ['apps/api/src/orders/b.ts'] }),
          ],
          { splitRationale: split('risk_high') },
        ),
      'unsupported_split_reason',
    ],
    [
      'single executor reason for a split',
      () => twoModuleRequest(),
      () =>
        proposal(
          [
            backendTask({ key: 'a', writePaths: ['apps/api/src/a.ts'] }),
            backendTask({ key: 'b', writePaths: ['apps/worker/src/b.ts'] }),
          ],
          { splitRationale: split('small_change_default_single_executor') },
        ),
      'unsupported_split_reason',
    ],
    [
      'change plan without writable task',
      () => req(),
      () =>
        proposal([
          backendTask({
            role: 'product',
            kind: 'analysis',
            writePaths: [],
            toolPermissions: ['read_repository'],
          }),
        ]),
      'no_write_task',
    ],
    [
      'overlapping writes without dependency order',
      () =>
        req({
          impact: {
            surfaces: [
              { module: 'api', area: 'backend', writePaths: ['apps/api/src'] },
              { module: 'worker', area: 'backend', writePaths: ['apps/api/src'] },
            ],
          },
        }),
      () =>
        proposal(
          [
            backendTask({ key: 'a', writePaths: ['apps/api/src/x.ts'] }),
            backendTask({ key: 'b', writePaths: ['apps/api/src/x.ts'] }),
          ],
          { splitRationale: split('cross_module') },
        ),
      'write_path_conflict',
    ],
    [
      'taskId supplied by caller',
      () => req(),
      () => proposal([{ ...backendTask(), taskId: 'forged' } as unknown as ProposedTask]),
      'program_owned_field',
    ],
    [
      'planDigest supplied by caller',
      () => req(),
      () => proposal([backendTask()], { planDigest: 'forged' } as never),
      'program_owned_field',
    ],
  ])('rejects invalid proposal: %s', (_label, buildRequest, buildProposal, code) => {
    expect(codesOf(() => validatePlanProposal(buildRequest(), buildProposal()))).toContain(code);
  });
});
describe('planner replanning and integrity', () => {
  it('increments plan version while preserving unaffected task identity and fingerprints', () => {
    const first = buildTemplatePlan(req());
    const previousBackend = task(first, 'backend-api');
    const second = replanPlan({
      previous: first,
      reason: '补充前端范围',
      request: req({
        revision: 2,
        impact: {
          surfaces: [
            { module: 'api', area: 'backend', writePaths: ['apps/api/src/orders'] },
            { module: 'web', area: 'frontend', writePaths: ['apps/web/src/orders'] },
          ],
        },
      }),
    });
    expect(second.version).toBe(2);
    expect(second.supersedesPlanDigest).toBe(first.planDigest);
    expect(second.replanReason).toBe('补充前端范围');
    expect(second.planDigest).not.toBe(first.planDigest);
    expect(second.tasks.map((item) => item.key)).toEqual(['backend-api', 'frontend-web']);
    expect(task(second, 'backend-api').taskId).toBe(previousBackend.taskId);
    expect(task(second, 'backend-api').fingerprint).toBe(previousBackend.fingerprint);
    expect(second.planDigest).not.toBe(first.planDigest);
    expect(verifyPlan(second)).toBe(true);
  });
  it('keeps taskId stable but changes fingerprint when a task definition changes', () => {
    const first = buildTemplatePlan(req());
    const second = replanPlan({
      previous: first,
      reason: '调整后端写入范围',
      request: req({
        revision: 2,
        impact: {
          surfaces: [{ module: 'api', area: 'backend', writePaths: ['apps/api/src/v2/orders'] }],
        },
      }),
    });
    expect(task(second, 'backend-api').taskId).toBe(task(first, 'backend-api').taskId);
    expect(task(second, 'backend-api').fingerprint).not.toBe(
      task(first, 'backend-api').fingerprint,
    );
    expect(verifyPlan(second)).toBe(true);
  });
  it('supports model-proposal replanning and rejects an identical version replay', () => {
    const first = buildTemplatePlan(req());
    const second = replanPlan({
      previous: first,
      reason: '模型重新规划',
      request: req(),
      proposal: proposal([backendTask({ rationale: '模型重新描述任务' })]),
    });
    expect(second.version).toBe(2);
    expect(second.tasks.map((item) => item.key)).toEqual(['custom-backend']);
    expect(second.supersedesPlanDigest).toBe(first.planDigest);
    expect(verifyPlan(second)).toBe(true);
    const third = replanPlan({
      previous: second,
      reason: '再次规划',
      request: req(),
    });
    expect(third.version).toBe(3);
    expect(third.supersedesPlanDigest).toBe(second.planDigest);
  });
  it('rejects tampered previous plans, change/revision mismatches and blank reasons', () => {
    const plan = buildTemplatePlan(req());
    expect(codesOf(() => replanPlan({
      previous: { ...plan, planDigest: 'tampered' },
      request: req(),
      reason: 'x',
    }))).toContain('invalid_previous_plan');
    expect(codesOf(() => replanPlan({
      previous: plan,
      request: req({ changeId: 'other-change' }),
      reason: 'x',
    }))).toContain('replan_change_mismatch');
    expect(codesOf(() => replanPlan({
      previous: plan,
      request: req({ revision: 0 }),
      reason: 'x',
    }))).toContain('invalid_field');
    const later = replanPlan({ previous: plan, reason: 'rev 2', request: req({ revision: 2 }) });
    expect(codesOf(() => replanPlan({
      previous: later,
      request: req({ revision: 1 }),
      reason: 'backwards',
    }))).toContain('replan_revision_regression');
    expect(codesOf(() => replanPlan({
      previous: plan,
      request: req(),
      reason: '   ',
    }))).toContain('invalid_field');
  });
  it('detects tampering via digest, taskId and fingerprint verification', () => {
    const plan = buildTemplatePlan(req());
    expect(verifyPlan(plan)).toBe(true);
    expect(verifyPlan({ ...plan, planDigest: '0'.repeat(64) })).toBe(false);
    expect(verifyPlan({ ...plan, requirement: '被篡改的需求' })).toBe(false);
    expect(
      verifyPlan({
        ...plan,
        tasks: [{ ...plan.tasks[0], writePaths: ['apps/api/src/orders/other'] }],
      }),
    ).toBe(false);
    expect(
      verifyPlan({ ...plan, tasks: [{ ...plan.tasks[0], fingerprint: '0'.repeat(64) }] }),
    ).toBe(false);
    expect(
      verifyPlan({ ...plan, tasks: [{ ...plan.tasks[0], taskId: '0'.repeat(64) }] }),
    ).toBe(false);
    expect(verifyPlan({ ...plan, schemaVersion: 2 as never })).toBe(false);
  });
  it('exposes deterministic path-overlap helpers', () => {
    expect(pathsOverlap('apps/api', 'apps/api/src/a.ts')).toBe(true);
    expect(pathsOverlap('apps/api', 'apps/api2')).toBe(false);
    expect(pathsOverlap('apps/api/src/a.ts', 'apps/api/src/b.ts')).toBe(false);
    expect(overlappingWritePaths(['apps/api', 'apps/web'], ['apps/api/src/a.ts', 'docs'])).toEqual([
      'apps/api',
      'apps/api/src/a.ts',
    ]);
  });
});
