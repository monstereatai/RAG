/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { canonicalJson, createBudgetLedger, createSkillRegistry, registerSkill, buildWorkerTaskOrder, verifyWorkerTaskOrder, openTaskContext, appendTaskMemory, closeTaskContext, assertTaskContextAccess, verifyTaskContext, selectKnowledgeForTask, compressTaskMemory, verifyCompressedMemory, reviewPermissions, isToolPermitted, assertToolPermitted, consumeBudget, canAffordBudget, budgetStopReason, budgetExhaustedDimensions, BudgetExhaustedError, ToolPermissionError, latestSkill, listSkillVersions, loadSkillsForTask, sha256Hex, stableDigest } from './runtime-control';
import type { BuildWorkerTaskOrderInput, KnowledgeItem, RuntimeBudget, SkillRegistryState, TaskContext, WorkerTaskOrder } from './runtime-control';
import type { ChangeSpec } from './runtime';

function makeSpec(overrides: Record<string, unknown> = {}): ChangeSpec {
  const body = {
    changeId: 'thread-1', revision: 3, baseCommit: 'a'.repeat(40),
    acceptanceIds: ['AC-01', 'AC-02'],
    writePaths: ['apps/admin-web/src', 'src/modules/payments'],
    requiredChecks: ['lint', 'test'], handoffDigest: 'b'.repeat(64),
    responsibilities: ['frontend', 'backend'], executorRole: 'frontend', sources: [],
    ...overrides,
  };
  return { ...body, digest: sha256Hex(canonicalJson(body)) } as unknown as ChangeSpec;
}

const spec = makeSpec();
const budget: RuntimeBudget = { maxCalls: 5, maxTokens: 1000, maxDurationMs: 10_000, maxCostUsd: 1 };

function registryWith(...skills: Array<{ skillId: string; version: string; roles?: string[]; tools?: string[]; instructions?: string }>): SkillRegistryState {
  let registry = createSkillRegistry();
  for (const skill of skills) {
    registry = registerSkill(registry, {
      skillId: skill.skillId, version: skill.version, title: '测试技能',
      roles: (skill.roles ?? ['frontend']) as never, tools: skill.tools ?? ['repo.read', 'repo.write'],
      instructions: skill.instructions ?? '按规范执行任务。',
    }).registry;
  }
  return registry;
}
const registry = registryWith({ skillId: 'frontend-ui', version: '1.0.0' });

function makeOrder(overrides: Partial<BuildWorkerTaskOrderInput> = {}): WorkerTaskOrder {
  return buildWorkerTaskOrder({
    spec, taskId: 'task-fe', runId: 'run-1', role: 'frontend', model: 'qwen-plus', objective: '实现前端页面',
    allowedTools: ['repo.read', 'repo.write'], budget, skillRegistry: registry,
    skills: [{ skillId: 'frontend-ui' }],
    inputVersions: [{ kind: 'knowledge', id: 'doc-1', version: 'v2', digest: 'c'.repeat(64) }],
    ...overrides,
  });
}

function makeBackendOrder(taskId = 'task-be'): WorkerTaskOrder {
  return makeOrder({ taskId, role: 'backend', skills: [], writePaths: ['src/modules/payments'], acceptanceIds: ['AC-02'] });
}

function evidence(evidenceId: string, sourceVersion = 'v1') {
  return { evidenceId, sourceId: 'doc:kb-1', sourceVersion, sourceDigest: sha256Hex(`${evidenceId}:${sourceVersion}`), quote: '原文摘录' };
}

describe('runtime-control digest helpers', () => {
  it('canonicalizes objects and separates digest domains', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 }, ignored: undefined })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(stableDigest('a', { x: 1 })).not.toBe(stableDigest('b', { x: 1 }));
    expect(sha256Hex('x')).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('skill registry and task scoped loading', () => {
  it('registers immutable versions, deduplicates identical content and orders semver', () => {
    const first = registerSkill(createSkillRegistry(), { skillId: 's-ui', version: '1.2.0', title: 'UI', roles: ['frontend'], tools: ['repo.read'], instructions: 'v1' });
    expect(first.duplicate).toBe(false);
    const again = registerSkill(first.registry, { skillId: 's-ui', version: '1.2.0', title: 'UI', roles: ['frontend'], tools: ['repo.read'], instructions: 'v1' });
    expect(again.duplicate).toBe(true);
    expect(again.registry.digest).toBe(first.registry.digest);
    expect(() => registerSkill(first.registry, { skillId: 's-ui', version: '1.2.0', title: 'UI', roles: ['frontend'], tools: ['repo.read'], instructions: 'changed' })).toThrow('already registered with different content');
    const newer = registerSkill(first.registry, { skillId: 's-ui', version: '1.10.0', title: 'UI', roles: ['frontend'], tools: ['repo.read'], instructions: 'v2' });
    const oldest = registerSkill(newer.registry, { skillId: 's-ui', version: '1.3.0', title: 'UI', roles: ['frontend'], tools: ['repo.read'], instructions: 'v1.1' });
    expect(listSkillVersions(oldest.registry, 's-ui').map((skill) => skill.version)).toEqual(['1.2.0', '1.3.0', '1.10.0']);
    expect(latestSkill(oldest.registry, 's-ui')?.version).toBe('1.10.0');
    expect(() => registerSkill(oldest.registry, { skillId: 's-ui', version: '1.0', title: 'UI', instructions: 'x' })).toThrow('skill version');
  });

  it('loads only pinned or latest registered skills allowed for role and tools', () => {
    const reg = registryWith({ skillId: 'frontend-ui', version: '1.0.0' }, { skillId: 'frontend-ui', version: '2.0.0', instructions: 'v2' }, { skillId: 'backend-only', version: '1.0.0', roles: ['backend'] }, { skillId: 'needs-admin', version: '1.0.0', tools: ['repo.write', 'repo.admin'] });
    const latest = loadSkillsForTask(reg, { role: 'frontend', allowedTools: ['repo.read', 'repo.write'], skills: [{ skillId: 'frontend-ui' }] });
    expect(latest).toHaveLength(1);
    expect(latest[0]).toMatchObject({ skillId: 'frontend-ui', version: '2.0.0' });
    const pinned = loadSkillsForTask(reg, { role: 'frontend', allowedTools: ['repo.read', 'repo.write'], skills: [{ skillId: 'frontend-ui', version: '1.0.0' }] });
    expect(pinned[0].version).toBe('1.0.0');
    expect(() => loadSkillsForTask(reg, { role: 'frontend', allowedTools: ['repo.read', 'repo.write'], skills: [{ skillId: 'backend-only' }] })).toThrow('not available for role');
    expect(() => loadSkillsForTask(reg, { role: 'frontend', allowedTools: ['repo.read', 'repo.write'], skills: [{ skillId: 'needs-admin' }] })).toThrow('requires tools that are not allowed');
    expect(() => loadSkillsForTask(reg, { role: 'frontend', allowedTools: ['repo.read', 'repo.write'], skills: [{ skillId: 'unknown-skill' }] })).toThrow('is not registered');
    expect(() => loadSkillsForTask(reg, { role: 'frontend', allowedTools: ['repo.read', 'repo.write'], skills: [{ skillId: 'frontend-ui', version: '1.0.0' }, { skillId: 'frontend-ui', version: '2.0.0' }] })).toThrow('Conflicting skill versions');
  });
});

describe('structured worker task order', () => {
  it('binds spec, role, tools, inputs, acceptance, budget and skill versions', () => {
    const order = makeOrder({ acceptanceIds: ['AC-01'], writePaths: ['apps/admin-web/src/pages'] });
    expect(order).toMatchObject({
      version: 1, taskId: 'task-fe', runId: 'run-1', changeId: 'thread-1', role: 'frontend', model: 'qwen-plus',
      specDigest: spec.digest, specRevision: 3, baseCommit: spec.baseCommit,
      acceptanceIds: ['AC-01'], writePaths: ['apps/admin-web/src/pages'],
      allowedTools: ['repo.read', 'repo.write'], requiredTools: ['repo.read', 'repo.write'],
      skillVersions: [{ skillId: 'frontend-ui', version: '1.0.0', digest: registry.skills[0].digest }],
    });
    expect(order.inputVersions.map((entry) => `${entry.kind}:${entry.id}`)).toEqual(['handoff:thread-1', 'knowledge:doc-1', 'spec:thread-1']);
    expect(order.inputVersions.find((entry) => entry.kind === 'spec')?.digest).toBe(spec.digest);
    expect(order.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(order.orderId).toBe(`worker-order:${order.digest.slice(0, 32)}`);
    expect(verifyWorkerTaskOrder(order, spec, registry)).toEqual({ valid: true, reasons: [] });
  });

  it('rejects invalid role, write scope, acceptance or required tools', () => {
    const frontendOnly = makeSpec({ responsibilities: ['frontend'], executorRole: 'frontend' });
    expect(() => makeOrder({ role: 'backend', skills: [], spec: frontendOnly })).toThrow('not part of spec responsibilities');
    expect(() => makeOrder({ writePaths: ['other/path'] })).toThrow('exceeds spec write scope');
    expect(() => makeOrder({ writePaths: ['apps/admin-web/src', '.github/workflows/ci.yml'] })).toThrow('exceeds spec write scope');
    expect(() => makeOrder({ acceptanceIds: ['AC-99'] })).toThrow('not part of spec');
    expect(() => makeOrder({ requiredTools: ['repo.admin'] })).toThrow('Required tool is not allowed');
    expect(() => makeOrder({ model: 'bad model' })).toThrow('Invalid model');
    expect(() => makeOrder({ budget: { ...budget, maxCalls: -1 } })).toThrow('Invalid maxCalls');
    expect(() => makeOrder({ budget: { ...budget, maxCostUsd: Number.NaN } })).toThrow('Invalid maxCostUsd');
    expect(() => makeOrder({ spec: makeSpec({ baseCommit: '' }) })).toThrow();
    expect(() => makeOrder({ skills: [{ skillId: 'frontend-ui', version: '9.9.9' }] })).toThrow('is not registered');
  });

  it('rejects conflicting input versions and tampered spec binding', () => {
    expect(() => makeOrder({ inputVersions: [{ kind: 'spec', id: 'thread-1', version: '3', digest: 'd'.repeat(64) }] })).toThrow('conflicts with task binding');
    expect(() => makeOrder({ inputVersions: [{ kind: 'spec', id: 'other', version: '3', digest: spec.digest }] })).toThrow('Unknown spec input version');
    expect(() => makeOrder({ inputVersions: [{ kind: 'knowledge', id: 'doc-1', version: 'v2', digest: 'not-a-digest' }] })).toThrow('Invalid input version digest');
    const order = makeOrder();
    const tamperedSpec = { ...spec, baseCommit: 'c'.repeat(40) } as ChangeSpec;
    const tamperedVerification = verifyWorkerTaskOrder(order, tamperedSpec, registry);
    expect(tamperedVerification.valid).toBe(false);
    expect(tamperedVerification.reasons).toContain('spec digest verification failed');
    expect(tamperedVerification.reasons).toContain('base commit mismatch');
    expect(() => makeOrder({ spec: tamperedSpec })).toThrow('Spec digest verification failed');
    const reboundSpec = makeSpec({ baseCommit: 'c'.repeat(40) });
    const rebound = verifyWorkerTaskOrder(order, reboundSpec, registry);
    expect(rebound.reasons).toEqual(expect.arrayContaining(['spec digest mismatch', 'base commit mismatch', 'spec input version missing']));
  });

  it('detects order tampering and skill registry mismatches', () => {
    const order = makeOrder();
    expect(verifyWorkerTaskOrder({ ...order, objective: 'changed' }, spec, registry).valid).toBe(false);
    expect(verifyWorkerTaskOrder({ ...order, acceptanceIds: ['AC-99'] }, spec, registry).reasons).toEqual(expect.arrayContaining(['order digest mismatch', 'unknown acceptance AC-99']));
    expect(verifyWorkerTaskOrder({ ...order, writePaths: ['apps/admin-web/src', 'outside/path'] }, spec, registry).reasons).toEqual(expect.arrayContaining(['write scope escaped: outside/path']));
    expect(verifyWorkerTaskOrder({ ...order, inputVersions: order.inputVersions.filter((entry) => entry.kind !== 'spec') }, spec, registry).reasons).toContain('spec input version missing');
    const fakeRegistry: SkillRegistryState = { ...registry, skills: registry.skills.map((skill) => ({ ...skill, digest: 'e'.repeat(64) })) };
    const result = verifyWorkerTaskOrder(order, spec, fakeRegistry);
    expect(result.valid).toBe(false);
    expect(result.reasons.some((reason) => reason.includes('digest mismatch'))).toBe(true);
    expect(verifyWorkerTaskOrder(null as unknown as WorkerTaskOrder, spec, registry).valid).toBe(false);
    expect(() => verifyWorkerTaskOrder(order, spec, registry)).not.toThrow();
  });
});

describe('independent task contexts and short-term memory', () => {
  it('keeps task contexts isolated and rejects cross-task access', () => {
    const orderA = makeOrder();
    const orderB = makeBackendOrder();
    const ctxA = openTaskContext(orderA);
    const ctxB = openTaskContext(orderB);
    expect(ctxA.contextId).not.toBe(ctxB.contextId);
    expect(ctxA.taskId).toBe('task-fe');
    expect(ctxB.taskId).toBe('task-be');
    const withMemory = appendTaskMemory(ctxA, { kind: 'observation', content: '页面首屏渲染正常', evidenceRefs: [evidence('ev:1')] });
    expect(withMemory.memory).toHaveLength(1);
    expect(withMemory.memory[0]).toMatchObject({ taskId: 'task-fe', runId: 'run-1', contextId: ctxA.contextId, sequence: 1 });
    expect(withMemory.memory[0].memoryId).toMatch(/^memory:[a-f0-9]{24}$/);
    expect(ctxA.memory).toHaveLength(0);
    expect(ctxB.memory).toHaveLength(0);
    expect(verifyTaskContext(withMemory, orderA)).toEqual({ valid: true, reasons: [] });
    expect(verifyTaskContext(ctxB, orderB).valid).toBe(true);
    expect(verifyTaskContext(withMemory, orderB).valid).toBe(false);
    expect(() => assertTaskContextAccess(withMemory, { taskId: 'task-be', runId: 'run-1' })).toThrow('Task context isolation violation');
    expect(() => assertTaskContextAccess(withMemory, { taskId: 'task-fe', runId: 'other-run' })).toThrow('isolation');
    expect(() => assertTaskContextAccess(withMemory, { taskId: 'task-fe', runId: 'run-1', orderDigest: orderB.digest })).toThrow('isolation');
    expect(() => assertTaskContextAccess(withMemory, { taskId: 'task-fe', runId: 'run-1', orderDigest: orderA.digest })).not.toThrow();
  });

  it('enforces memory evidence, immutability and closed context rules', () => {
    const order = makeOrder();
    const ctx = openTaskContext(order);
    expect(() => appendTaskMemory(ctx, { kind: 'fact', content: 'x', evidenceRefs: [] })).toThrow('requires evidence');
    expect(() => appendTaskMemory(ctx, { kind: 'fact', content: 'x', evidenceRefs: [evidence('ev:1', 'v1')] })).not.toThrow();
    expect(() => appendTaskMemory(ctx, { kind: 'fact', content: 'x', evidenceRefs: [{ ...evidence('ev:1'), sourceDigest: 'bad' }] })).toThrow('sourceDigest');
    expect(() => appendTaskMemory(ctx, { kind: 'unknown' as never, content: 'x', evidenceRefs: [evidence('ev:1')] })).toThrow('kind');
    expect(() => appendTaskMemory(ctx, { kind: 'fact', content: '', evidenceRefs: [evidence('ev:1')] })).toThrow('content');
    const first = appendTaskMemory(ctx, { kind: 'decision', content: '采用现有组件', evidenceRefs: [evidence('ev:1')] });
    const second = appendTaskMemory(first, { kind: 'fact', content: '构建通过', evidenceRefs: [evidence('ev:2', 'v2')] });
    expect(first.memory).toHaveLength(1);
    expect(second.memory).toHaveLength(2);
    expect(second.memory[1].sequence).toBe(2);
    expect(second.digest).not.toBe(first.digest);
    expect(second.contextId).toBe(first.contextId);
    const closed = closeTaskContext(second);
    expect(closed.status).toBe('closed');
    expect(() => appendTaskMemory(closed, { kind: 'fact', content: 'x', evidenceRefs: [evidence('ev:3')] })).toThrow('closed');
    expect(closeTaskContext(closed).digest).toBe(closed.digest);
    expect(verifyTaskContext(closed, order).valid).toBe(true);
    const tampered: TaskContext = { ...second, memory: [{ ...second.memory[0], content: 'tampered' }] };
    expect(verifyTaskContext(tampered, order).reasons).toContain('memory entry digest mismatch');
    const anotherOrder = makeOrder({ taskId: 'task-fe', runId: 'run-1', objective: '另一个目标' });
    expect(verifyTaskContext(second, anotherOrder).valid).toBe(false);
  });
});

describe('budget ledger', () => {
  it('accumulates usage and stops safely at a dimension limit', () => {
    const ledger = createBudgetLedger('task-fe', { ...budget, maxCalls: 2, maxTokens: 200, maxDurationMs: 1000, maxCostUsd: 0.5 });
    expect(ledger.status).toBe('active');
    expect(ledger.ledgerId).toMatch(/^budget:[a-f0-9]{24}$/);
    const one = consumeBudget(ledger, { calls: 1, tokens: 80, durationMs: 100, costUsd: 0.1 });
    expect(one.usage).toEqual({ calls: 1, tokens: 80, durationMs: 100, costUsd: 0.1 });
    expect(one.status).toBe('active');
    expect(budgetStopReason(one)).toBeNull();
    expect(budgetExhaustedDimensions(one.budget, one.usage)).toEqual([]);
    const two = consumeBudget(one, { calls: 1, tokens: 20, durationMs: 200, costUsd: 0.2 });
    expect(two.status).toBe('exhausted');
    expect(two.exhausted).toEqual(['calls']);
    expect(budgetStopReason(two)).toContain('calls 2/2');
    expect(() => consumeBudget(two, { calls: 1 })).toThrow(BudgetExhaustedError);
    try {
      consumeBudget(two, { calls: 1 });
    } catch (error) {
      expect(error).toBeInstanceOf(BudgetExhaustedError);
      expect((error as BudgetExhaustedError).dimensions).toEqual(['calls']);
      expect((error as BudgetExhaustedError).ledger.usage.calls).toBe(2);
    }
    expect(consumeBudget(ledger, { calls: 1 }).usage.calls).toBe(1);
  });

  it('claims over-budget consumption, zero budget and forecast boundaries', () => {
    const zero = createBudgetLedger('task-fe', { ...budget, maxCalls: 0 });
    expect(zero.status).toBe('exhausted');
    expect(budgetStopReason(zero)).toContain('calls 0/0');
    expect(() => consumeBudget(zero, {})).toThrow(BudgetExhaustedError);
    const over = consumeBudget(createBudgetLedger('task-fe', { ...budget, maxTokens: 100 }), { tokens: 150 });
    expect(over.status).toBe('exhausted');
    expect(over.exhausted).toEqual(['tokens']);
    expect(budgetStopReason(over)).toContain('tokens 150/100');
    const durationBound = consumeBudget(createBudgetLedger('task-fe', { ...budget, maxDurationMs: 100 }), { durationMs: 100 });
    expect(durationBound.status).toBe('exhausted');
    expect(durationBound.exhausted).toEqual(['durationMs']);
    expect(budgetStopReason(durationBound)).toContain('durationMs 100/100');
    const ledger = consumeBudget(createBudgetLedger('task-fe', { ...budget, maxCalls: 2, maxCostUsd: 0.5 }), { calls: 1, costUsd: 0.25 });
    expect(canAffordBudget(ledger, { calls: 1, costUsd: 0.25 })).toEqual({ allowed: true, exceeded: [], willExhaust: ['calls', 'costUsd'] });
    expect(canAffordBudget(ledger, { calls: 2 })).toEqual({ allowed: false, exceeded: ['calls'], willExhaust: ['calls'] });
    expect(canAffordBudget(ledger, { tokens: 1 })).toEqual({ allowed: true, exceeded: [], willExhaust: [] });
    expect(canAffordBudget(over, { tokens: 1 }).allowed).toBe(false);
  });

  it('rejects invalid budget, usage and tampered ledger', () => {
    expect(() => createBudgetLedger('task-fe', { ...budget, maxCalls: 1.5 })).toThrow('Invalid maxCalls');
    expect(() => createBudgetLedger('task-fe', { ...budget, maxDurationMs: -1 })).toThrow('Invalid maxDurationMs');
    expect(() => createBudgetLedger('task-fe', { ...budget, maxCostUsd: Number.POSITIVE_INFINITY })).toThrow('Invalid maxCostUsd');
    expect(() => createBudgetLedger('bad id', budget)).toThrow('budget taskId');
    const ledger = createBudgetLedger('task-fe', budget);
    expect(() => consumeBudget(ledger, { calls: -1 })).toThrow('Invalid calls usage');
    expect(() => consumeBudget(ledger, { tokens: 1.2 })).toThrow('Invalid tokens usage');
    expect(() => consumeBudget(ledger, { unknown: 1 } as never)).toThrow('Invalid budget usage');
    const tampered = { ...ledger, usage: { ...ledger.usage, calls: 1 } };
    expect(() => consumeBudget(tampered, { calls: 1 })).toThrow('Invalid budget ledger');
  });
});

describe('runtime permission review', () => {
  it('allows the full grant and narrows when tools are revoked without failing required tools', () => {
    const order = makeOrder({ allowedTools: ['repo.read', 'repo.write'], requiredTools: ['repo.read'] });
    const allow = reviewPermissions({ order, current: { grantedTools: ['repo.read', 'repo.write'], availableTools: ['repo.read', 'repo.write'] } });
    expect(allow.decision).toBe('allow');
    expect(allow.effectiveTools).toEqual(['repo.read', 'repo.write']);
    expect(allow.pauseReasons).toEqual([]);
    expect(assertToolPermitted(allow, 'repo.write')).toBeUndefined();
    const narrowed = reviewPermissions({ order, current: { grantedTools: ['repo.read'], availableTools: ['repo.read', 'repo.write'] } });
    expect(narrowed.decision).toBe('allow');
    expect(narrowed.effectiveTools).toEqual(['repo.read']);
    expect(narrowed.revokedTools).toEqual(['repo.write']);
    expect(isToolPermitted(narrowed, 'repo.write')).toBe(false);
    expect(() => assertToolPermitted(narrowed, 'repo.write')).toThrow(ToolPermissionError);
    expect(isToolPermitted(narrowed, 'repo.read')).toBe(true);
  });

  it('pauses when a required tool is revoked or unavailable', () => {
    const order = makeOrder();
    const revoked = reviewPermissions({ order, current: { grantedTools: ['repo.read'], availableTools: ['repo.read', 'repo.write'] } });
    expect(revoked.decision).toBe('pause');
    expect(revoked.unavailableRequiredTools).toEqual(['repo.write']);
    expect(revoked.pauseReasons).toEqual(['required_tool_unavailable', 'permission_revoked']);
    expect(isToolPermitted(revoked, 'repo.read')).toBe(false);
    expect(() => assertToolPermitted(revoked, 'repo.read')).toThrow(ToolPermissionError);
    const unavailable = reviewPermissions({ order, current: { grantedTools: ['repo.read', 'repo.write'], availableTools: ['repo.read'] } });
    expect(unavailable.decision).toBe('pause');
    expect(unavailable.revokedTools).toEqual([]);
    expect(unavailable.unavailableRequiredTools).toEqual(['repo.write']);
    expect(unavailable.pauseReasons).toEqual(['required_tool_unavailable']);
    expect(unavailable.reason).toContain('必需工具不可用');
  });

  it('rejects privilege expansion even when the live grant contains extra tools', () => {
    const order = makeOrder({ allowedTools: ['repo.read'], requiredTools: ['repo.read'], skills: [] });
    const expanded = reviewPermissions({ order, current: { grantedTools: ['repo.read', 'repo.admin'], availableTools: ['repo.read', 'repo.admin'] }, requestedTools: ['repo.read', 'repo.admin'] });
    expect(expanded.decision).toBe('pause');
    expect(expanded.effectiveTools).toEqual(['repo.read']);
    expect(expanded.deniedExpansionTools).toEqual(['repo.admin']);
    expect(expanded.pauseReasons).toEqual(['requested_expansion']);
    expect(isToolPermitted(expanded, 'repo.admin')).toBe(false);
    expect(expanded.reason).toContain('请求扩大授权');
    const clamped = reviewPermissions({ order, current: { grantedTools: ['repo.read', 'repo.admin'], availableTools: ['repo.read', 'repo.admin'] }, requestedTools: ['repo.read'] });
    expect(clamped.decision).toBe('allow');
    expect(clamped.effectiveTools).toEqual(['repo.read']);
    const secondReview = reviewPermissions({ order, current: { grantedTools: ['repo.read'], availableTools: ['repo.read'] }, requestedTools: ['repo.read'] });
    expect(secondReview.digest).not.toBe(expanded.digest);
    expect(() => reviewPermissions({ order: { ...order, allowedTools: ['repo.read', 'repo.write'] }, current: { grantedTools: [], availableTools: [] } })).toThrow('digest mismatch');
    expect(() => reviewPermissions({ order, current: { grantedTools: ['bad tool'], availableTools: [] } })).toThrow('Invalid granted tools');
  });
});

describe('project knowledge and compressed memory provenance', () => {
  const base = { projectId: 'project-1', sourceId: 'doc:kb-1', sourceVersion: 'v1', sourceDigest: 'd'.repeat(64), content: '项目知识正文', classification: 'project' as const };
  const items: KnowledgeItem[] = [
    { ...base, knowledgeId: 'kb-shared', roles: ['frontend', 'backend'] },
    { ...base, knowledgeId: 'kb-fe-only', roles: ['frontend'] },
    { ...base, knowledgeId: 'kb-be-only', roles: ['backend'] },
    { ...base, knowledgeId: 'kb-other-project', projectId: 'project-2' },
    { ...base, knowledgeId: 'kb-tenant', tenantId: 'tenant-a' },
    { ...base, knowledgeId: 'kb-task-private', classification: 'task_private', taskId: 'task-fe' },
    { ...base, knowledgeId: 'kb-other-task', classification: 'task_private', taskId: 'task-be' },
  ];

  it('filters knowledge by project, tenant, role and task boundary', () => {
    const ctx = openTaskContext(makeOrder({ skills: [] }));
    const bundle = selectKnowledgeForTask({ context: ctx, projectId: 'project-1', tenantId: 'tenant-b', items, maxItems: 20, maxChars: 1000 });
    expect(bundle.includedKnowledgeIds).toEqual(['kb-fe-only', 'kb-shared', 'kb-task-private']);
    expect(bundle.denied).toEqual([
      { knowledgeId: 'kb-be-only', reason: 'role_not_allowed' },
      { knowledgeId: 'kb-other-project', reason: 'project_mismatch' },
      { knowledgeId: 'kb-other-task', reason: 'task_private_mismatch' },
      { knowledgeId: 'kb-tenant', reason: 'tenant_mismatch' },
    ]);
    expect(bundle.evidenceRefs).toHaveLength(3);
    expect(bundle.evidenceRefs[0]).toMatchObject({ evidenceId: 'kb-fe-only', sourceVersion: 'v1', sourceDigest: 'd'.repeat(64), quote: '项目知识正文' });
    expect(bundle.truncated).toBe(false);
    const reordered = selectKnowledgeForTask({ context: ctx, projectId: 'project-1', tenantId: 'tenant-b', items: [...items].reverse(), maxItems: 20, maxChars: 1000 });
    expect(reordered.digest).toBe(bundle.digest);
    const backendCtx = openTaskContext(makeBackendOrder());
    const backend = selectKnowledgeForTask({ context: backendCtx, projectId: 'project-1', tenantId: 'tenant-b', items, maxChars: 1000 });
    expect(backend.includedKnowledgeIds).toEqual(['kb-be-only', 'kb-other-task', 'kb-shared']);
    expect(backend.denied.map((item) => item.knowledgeId)).toContain('kb-task-private');
  });

  it('bounds knowledge size and rejects malformed or duplicate items', () => {
    const ctx = openTaskContext(makeOrder({ skills: [] }));
    const truncated = selectKnowledgeForTask({ context: ctx, projectId: 'project-1', tenantId: 'tenant-b', items, maxItems: 1 });
    expect(truncated.includedKnowledgeIds).toHaveLength(1);
    expect(truncated.truncated).toBe(true);
    const short = selectKnowledgeForTask({ context: ctx, projectId: 'project-1', tenantId: 'tenant-b', items, maxChars: 4 });
    expect(short.includedKnowledgeIds).toEqual([]);
    expect(short.truncated).toBe(true);
    expect(() => selectKnowledgeForTask({ context: ctx, projectId: 'project-1', items: [...items, items[0]] })).toThrow('Duplicate knowledge item');
    expect(() => selectKnowledgeForTask({ context: ctx, projectId: 'project-1', items: [{ ...base, knowledgeId: 'kb-bad', classification: 'task_private' }] })).toThrow('task private knowledge taskId');
    expect(() => selectKnowledgeForTask({ context: ctx, projectId: 'project-1', items: [{ ...base, knowledgeId: 'kb-bad', sourceDigest: 'bad' }] })).toThrow('sourceDigest');
    expect(() => selectKnowledgeForTask({ context: ctx, projectId: 'project-1', items, maxItems: 0 })).toThrow('knowledge maxItems');
  });

  it('compresses memory while preserving evidence source versions', () => {
    let ctx = openTaskContext(makeOrder());
    ctx = appendTaskMemory(ctx, { kind: 'observation', content: '首屏已渲染', evidenceRefs: [evidence('ev:1', 'v1')] });
    ctx = appendTaskMemory(ctx, { kind: 'decision', content: '沿用现有组件', evidenceRefs: [evidence('ev:2', 'v2'), evidence('ev:1', 'v1')] });
    const compressed = compressTaskMemory(ctx, { summary: '前端采用现有组件并验证通过', maxChars: 100 });
    expect(compressed.summaryDigest).toBe(sha256Hex(compressed.summary));
    expect(compressed.sourceEntryIds).toEqual(ctx.memory.map((entry) => entry.memoryId).sort());
    expect(compressed.evidenceRefs.map((ref) => `${ref.evidenceId}@${ref.sourceVersion}`)).toEqual(['ev:1@v1', 'ev:2@v2']);
    expect(compressed.compressionId).toMatch(/^memory-compression:/);
    expect(verifyCompressedMemory(compressed, ctx)).toEqual({ valid: true, reasons: [] });
    const subset = compressTaskMemory(ctx, { summary: '仅保留首条', maxChars: 100, memoryIds: [ctx.memory[0].memoryId] });
    expect(subset.evidenceRefs.map((ref) => ref.evidenceId)).toEqual(['ev:1']);
    expect(verifyCompressedMemory(subset, ctx).valid).toBe(true);
    expect(() => compressTaskMemory(openTaskContext(makeOrder()), { summary: '空', maxChars: 10 })).toThrow('No short-term memory');
    expect(() => compressTaskMemory(ctx, { summary: 'x'.repeat(11), maxChars: 10 })).toThrow('memory summary');
    expect(() => compressTaskMemory(ctx, { summary: 'x', maxChars: 10, memoryIds: ['memory:not-here'] })).toThrow('does not belong to context');
  });

  it('detects tampered summaries, dropped sources or changed source versions', () => {
    let ctx = openTaskContext(makeOrder());
    ctx = appendTaskMemory(ctx, { kind: 'observation', content: '首屏已渲染', evidenceRefs: [evidence('ev:1', 'v1')] });
    ctx = appendTaskMemory(ctx, { kind: 'fact', content: '接口返回 200', evidenceRefs: [evidence('ev:2', 'v2')] });
    const compressed = compressTaskMemory(ctx, { summary: '前端完成', maxChars: 50 });
    expect(verifyCompressedMemory({ ...compressed, summary: '被替换' }, ctx).valid).toBe(false);
    expect(verifyCompressedMemory({ ...compressed, evidenceRefs: compressed.evidenceRefs.slice(1) }, ctx).valid).toBe(false);
    // 即使重新计算全部摘要，来源版本改动仍会被来源 entry 的 EvidenceRef 对比发现。
    const forgedRefs = compressed.evidenceRefs.map((ref) => ref.evidenceId === 'ev:1' ? { ...ref, sourceVersion: 'v0' } : ref);
    const sourceDigest = stableDigest('compressed-memory-sources', forgedRefs);
    const summaryDigest = sha256Hex(compressed.summary);
    const body = {
      contextId: compressed.contextId, taskId: compressed.taskId, summary: compressed.summary, summaryDigest,
      sourceEntryIds: compressed.sourceEntryIds, evidenceRefs: forgedRefs, sourceDigest,
    };
    const forged = {
      compressionId: `memory-compression:${stableDigest('memory-compression-id', { contextId: body.contextId, taskId: body.taskId, sourceEntryIds: body.sourceEntryIds, sourceDigest, summaryDigest }).slice(0, 32)}`,
      ...body, digest: stableDigest('compressed-memory', body),
    };
    const result = verifyCompressedMemory(forged, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons).toContain('evidence source or version changed after compression');
    expect(verifyCompressedMemory(forged).valid).toBe(true);
  });
});
