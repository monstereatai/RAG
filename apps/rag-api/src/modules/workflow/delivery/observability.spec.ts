/* eslint-disable prettier/prettier -- 为满足单文件 ≤1000 行约束采用紧凑排版，语义校验不弱化 */
import { createHash } from 'node:crypto';
import {
  ObservabilityError,
  ObservabilityLedger,
  appendObservation,
  assertTraceAccess,
  computeRunStats,
  createObservedRun,
  createTraceSnapshot,
  detectTraceConflicts,
  evaluateAlerts,
  orderTimeline,
  readTimeline,
  readStatistics,
  redactAuditValue,
  replayTrace,
  verifyObservedRun,
  verifyTrace,
  type CreateObservedRunInput,
  type ObservationDraft,
  type ObservabilityAccess,
  type ObservabilityErrorCode,
  type ObservabilityTraceSnapshot,
} from './observability';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const T0 = Date.parse('2026-12-17T01:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const SPEC = sha('spec-v1');
const CAND = sha('candidate-v1');
const CANDIDATE_ID = 'cand:thread-1:1';
const BATCH = 'ci:batch-1';
const RUN_ID = 'run:thread-1:rev1';

function runInput(overrides: Partial<CreateObservedRunInput> = {}): CreateObservedRunInput {
  return {
    runId: RUN_ID,
    tenantId: 'tenant:game',
    ownerUserId: 'user:owner',
    threadId: 'thread-1',
    revisionNumber: 1,
    baseCommit: 'b'.repeat(40),
    specDigest: SPEC,
    createdAt: at(0),
    ...overrides,
  };
}

function fullAccess(overrides: Partial<ObservabilityAccess> = {}): ObservabilityAccess {
  return {
    actorUserId: 'user:owner',
    tenantId: 'tenant:game',
    permissions: ['observability:read', 'observability:replay'],
    ...overrides,
  };
}

function expectObservabilityError(fn: () => unknown, code: ObservabilityErrorCode): ObservabilityError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ObservabilityError);
  const typed = caught as ObservabilityError;
  expect(typed.code).toBe(code);
  return typed;
}

function invocation(overrides: Record<string, unknown> = {}): NonNullable<ObservationDraft['invocation']> {
  return {
    invocationId: 'inv:fe:1', agent: { id: 'agent:frontend', role: 'frontend' },
    skill: { name: 'frontend', version: '2.1.0' }, tool: { name: 'artifact_generate', callId: 'call:1' },
    model: { provider: 'qwen', name: 'qwen-plus', version: '2026-12' },
    usage: { inputTokens: 1200, outputTokens: 450, calls: 2 }, costUsd: 0.1234, durationMs: 4321,
    failureKind: 'none', status: 'completed', attempt: 1, ...overrides,
  };
}

function evidence() {
  return [
    { kind: 'diff' as const, evidenceId: 'diff:1', digest: sha('diff-1'), candidateDigest: CAND, taskId: 'task-fe' },
    { kind: 'ci' as const, evidenceId: 'ci:1', digest: sha('ci-1'), candidateDigest: CAND, batchId: BATCH, status: 'passed', recordedAt: at(3500) },
    { kind: 'deployment' as const, evidenceId: 'deploy:1', digest: sha('deploy-1'), candidateDigest: CAND, status: 'deployed', url: 'https://ci.example.com/deploy/1' },
    { kind: 'approval' as const, evidenceId: 'approval:1', digest: sha('approval-1'), status: 'approved' },
    { kind: 'acceptance' as const, evidenceId: 'acceptance:1', digest: sha('acceptance-1'), candidateDigest: CAND, status: 'passed' },
  ];
}

/** 覆盖 run/task/candidate/batch/event 全链路、五类 evidence、planning 与状态迁移。 */
function seedLedger(): ObservabilityLedger {
  const ledger = ObservabilityLedger.start(runInput());
  const records: ObservationDraft[] = [
    { kind: 'run.started', occurredAt: at(0) },
    { kind: 'status.changed', occurredAt: at(500), statusChange: { resource: 'run', from: 'pending', to: 'running' } },
    { kind: 'plan.decided', occurredAt: at(1000), planning: {
      strategy: 'multi_worker', selectedCapabilities: ['frontend', 'backend', 'qa'],
      splitRationale: '前后端改动可独立验收，QA 依赖两者产物', workerCount: 2,
      tasks: [
        { taskId: 'task-fe', role: 'frontend', dependsOn: [] },
        { taskId: 'task-be', role: 'backend', dependsOn: [] },
        { taskId: 'task-qa', role: 'qa', dependsOn: ['task-fe', 'task-be'], readOnly: true },
      ],
    } },
    { kind: 'task.created', occurredAt: at(1500), taskId: 'task-fe' },
    { kind: 'task.created', occurredAt: at(1600), taskId: 'task-be' },
    { kind: 'status.changed', occurredAt: at(2000), taskId: 'task-fe', statusChange: { resource: 'task', from: 'queued', to: 'running' } },
    { kind: 'invocation.completed', occurredAt: at(2500), taskId: 'task-fe', invocation: invocation() },
    { kind: 'status.changed', occurredAt: at(3000), taskId: 'task-fe', statusChange: { resource: 'task', from: 'running', to: 'completed' } },
    { kind: 'evidence.linked', occurredAt: at(3500), taskId: 'task-fe', candidateId: CANDIDATE_ID, candidateDigest: CAND, batchId: BATCH, evidence: evidence() },
    { kind: 'status.changed', occurredAt: at(4000), candidateId: CANDIDATE_ID, statusChange: { resource: 'candidate', from: 'pending_review', to: 'accepted' } },
    { kind: 'status.changed', occurredAt: at(4500), batchId: BATCH, statusChange: { resource: 'batch', from: 'pending', to: 'passed' } },
    { kind: 'status.changed', occurredAt: at(5000), statusChange: { resource: 'run', from: 'running', to: 'completed' } },
    { kind: 'run.completed', occurredAt: at(5500) },
  ];
  for (const record of records) ledger.record(record);
  return ledger;
}

describe('P2.12 observability: linked trace, planning, timeline', () => {
  it('links run/task/candidate/batch/event IDs and records planning rationale + dependencies', () => {
    const ledger = seedLedger();
    const snapshot = ledger.snapshot();
    const timeline = readTimeline(snapshot, fullAccess());
    const replay = ledger.replay(fullAccess());
    const events = snapshot.events;

    expect(events).toHaveLength(13);
    expect(new Set(events.map((event) => event.eventId)).size).toBe(13);
    for (const [index, event] of events.entries()) {
      expect(event.eventId).toMatch(/^evt_[0-9a-f]{32}$/);
      expect(event.sequence).toBe(index + 1);
      expect(event.runId).toBe(RUN_ID);
      expect(event.prevDigest).toBe(index === 0 ? null : events[index - 1].digest);
    }
    expect(verifyObservedRun(snapshot.run)).toBe(true);
    expect(verifyTrace(snapshot)).toEqual({ ok: true, issues: [] });

    expect(timeline.total).toBe(13);
    expect(timeline.traceDigest).toBe(snapshot.digest);
    const planEntry = timeline.entries.find((entry) => entry.kind === 'plan.decided')!;
    expect(planEntry.summary).toContain('multi_worker');
    expect(planEntry.summary).toContain('前后端改动可独立验收');
    expect(planEntry.summary).toContain('task-qa<-task-fe|task-be');
    expect(timeline.entries.map((entry) => entry.occurredAt)).toEqual(
      [...timeline.entries.map((entry) => entry.occurredAt)].sort(),
    );

    expect(replay.links).toMatchObject({
      runId: RUN_ID,
      taskIds: ['task-be', 'task-fe', 'task-qa'],
      candidateIds: [CANDIDATE_ID],
      candidateDigests: [CAND],
      batchIds: [BATCH],
    });
    expect(replay.links.eventIds).toEqual(events.map((event) => event.eventId));
    expect(replay.evidenceIndex.diff).toHaveLength(1);
    expect(replay.evidenceIndex.ci).toHaveLength(1);
    expect(replay.evidenceIndex.deployment).toHaveLength(1);
    expect(replay.evidenceIndex.approval).toHaveLength(1);
    expect(replay.evidenceIndex.acceptance).toHaveLength(1);
    expect(replay.evidenceIndex.ci[0]).toMatchObject({
      evidenceId: 'ci:1',
      candidateDigest: CAND,
      batchId: BATCH,
      eventId: events[8].eventId,
    });
    expect(replay.finalStates).toEqual({
      run: 'completed',
      tasks: { 'task-fe': 'completed' },
      candidates: { [CANDIDATE_ID]: 'accepted' },
      batches: { [BATCH]: 'passed' },
    });
    expect(replay.transitions).toHaveLength(6);
    expect(replay.invocations).toHaveLength(1);
    expect(replay.invocations[0].invocation).toMatchObject({
      agent: { id: 'agent:frontend', role: 'frontend' },
      skill: { name: 'frontend', version: '2.1.0' },
      tool: { name: 'artifact_generate', callId: 'call:1' },
      model: { provider: 'qwen', name: 'qwen-plus' },
      costUsd: 0.1234,
      durationMs: 4321,
      failureKind: 'none',
    });
    expect(replay.failures).toEqual([]);
    expect(replay.conflicts).toEqual([]);
    expect(replay.issues).toEqual([]);
    expect(replay.mode).toBe('read_only');
    expect(replay.writeOperations).toBe(0);

    const stats = ledger.statistics(fullAccess());
    expect(stats).toMatchObject({
      eventCount: 13,
      spanMs: 5500,
      terminal: 'completed',
      invocationCount: 1,
      inputTokens: 1200,
      outputTokens: 450,
      totalTokens: 1650,
      costUsd: 0.1234,
      invocationDurationMs: 4321,
      retryCount: 0,
      failureCount: 0,
      failureRate: 0,
      conflicts: 0,
      evidenceCount: 5,
      evidenceByKind: { diff: 1, ci: 1, deployment: 1, approval: 1, acceptance: 1 },
      taskCount: 3,
      candidateCount: 1,
      batchCount: 1,
    });
    expect(evaluateAlerts(stats)).toEqual([]);
  });

  it('orders late events by occurredAt without touching the append-order hash chain', () => {
    const ledger = ObservabilityLedger.start(runInput());
    ledger.record({ kind: 'run.started', occurredAt: at(0) });
    const late = ledger.record({ kind: 'task.created', occurredAt: at(3000), taskId: 'task-late' });
    const early = ledger.record({ kind: 'task.created', occurredAt: at(1000), taskId: 'task-early' });
    ledger.record({ kind: 'task.created', occurredAt: at(2000), taskId: 'task-middle' });
    const snapshot = ledger.snapshot();

    expect(verifyTrace(snapshot).ok).toBe(true);
    expect(snapshot.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
    expect(orderTimeline(snapshot.events).map((event) => event.taskId)).toEqual([
      undefined,
      'task-early',
      'task-middle',
      'task-late',
    ]);
    const timeline = readTimeline(snapshot, fullAccess());
    expect(timeline.entries.map((entry) => entry.taskId)).toEqual([
      undefined,
      'task-early',
      'task-middle',
      'task-late',
    ]);
    expect(timeline.entries.map((entry) => entry.occurredAt)).toEqual([
      at(0),
      at(1000),
      at(2000),
      at(3000),
    ]);
    expect(ledger.replay(fullAccess()).orderedEventIds).toEqual(
      orderTimeline(snapshot.events).map((event) => event.eventId),
    );
    // sequence 在 time 排序中保留追加顺序；同一时间按追加顺序决胜
    expect(timeline.entries.map((entry) => entry.sequence)).toEqual([1, 3, 4, 2]);
    expect(early.appended).toBe(true);
    expect(late.appended).toBe(true);
  });

  it('keeps event IDs stable across insertion orders while digests bind the chain', () => {
    const a = ObservabilityLedger.start(runInput());
    const b = ObservabilityLedger.start(runInput());
    const first = a.record({ kind: 'task.created', occurredAt: at(1000), taskId: 'task-a' });
    const second = a.record({ kind: 'task.created', occurredAt: at(2000), taskId: 'task-b' });
    const otherFirst = b.record({ kind: 'task.created', occurredAt: at(1000), taskId: 'task-a' });
    const otherSecond = b.record({ kind: 'task.created', occurredAt: at(2000), taskId: 'task-b' });

    expect(first.event.eventId).toBe(otherFirst.event.eventId);
    expect(second.event.eventId).toBe(otherSecond.event.eventId);
    // 追加顺序不同：eventId 仍稳定，但 sequence/prevDigest 使 digest 不同
    expect(first.event.sequence).toBe(1);
    expect(otherFirst.event.sequence).toBe(1);
    const c = ObservabilityLedger.start(runInput());
    const otherOrder = c.record({ kind: 'task.created', occurredAt: at(2000), taskId: 'task-b' });
    const reorderedFirst = c.record({ kind: 'task.created', occurredAt: at(1000), taskId: 'task-a' });
    expect(reorderedFirst.event.eventId).toBe(first.event.eventId);
    expect(reorderedFirst.event.digest).not.toBe(first.event.digest);
    expect(otherOrder.event.sequence).toBe(1);
    expect(reorderedFirst.event.sequence).toBe(2);
  });
});

describe('P2.12 observability: idempotency and immutable digest', () => {
  it('dedupes repeated events and sourceEventIds; conflicting duplicates are rejected', () => {
    const ledger = ObservabilityLedger.start(runInput());
    const draft: ObservationDraft = {
      kind: 'task.created',
      occurredAt: at(1000),
      taskId: 'task-1',
      sourceEventId: 'callback:task-1',
    };
    const first = ledger.record(draft);
    const duplicate = ledger.record({ ...draft });
    expect(first.appended).toBe(true);
    expect(duplicate.appended).toBe(false);
    expect(duplicate.event.eventId).toBe(first.event.eventId);
    expect(duplicate.event.digest).toBe(first.event.digest);
    expect(ledger.eventCount).toBe(1);

    expectObservabilityError(
      () => ledger.record({ ...draft, taskId: 'task-other' }),
      'DUPLICATE_CONFLICT',
    );

    const pureInput = { ...draft, runId: RUN_ID, sourceEventId: undefined };
    const appended = appendObservation([], pureInput);
    expect(appended.appended).toBe(true);
    expect(appended.events).toHaveLength(1);
    const replayed = appendObservation(appended.events, pureInput);
    expect(replayed.appended).toBe(false);
    expect(replayed.events).not.toBe(appended.events);
    expect(replayed.events[0]).toBe(appended.events[0]);
    expect(appendObservation([], { ...pureInput, runId: 'run:other' }).events).toHaveLength(1);
    expectObservabilityError(
      () => appendObservation(appended.events, { ...pureInput, runId: 'run:other' }),
      'INVALID_EVENT',
    );
  });

  it('freezes events and detects tampering through digest, chain and snapshot digest', () => {
    const ledger = seedLedger();
    const snapshot = ledger.snapshot();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.events)).toBe(true);
    expect(Object.isFrozen(snapshot.events[2])).toBe(true);
    expect(Object.isFrozen(snapshot.events[2].planning)).toBe(true);
    expect(Object.isFrozen(snapshot.events[8].evidence)).toBe(true);
    const originalOccurredAt = snapshot.events[2].occurredAt;
    try {
      (snapshot.events[2] as unknown as { occurredAt: string }).occurredAt = 'tamper';
    } catch {
      // 严格模式下对冻结对象赋值会抛 TypeError；两种模式都必须保持原值。
    }
    expect(snapshot.events[2].occurredAt).toBe(originalOccurredAt);

    const roundTripped = JSON.parse(JSON.stringify(snapshot)) as ObservabilityTraceSnapshot;
    expect(roundTripped).toEqual(snapshot);
    expect(verifyTrace(roundTripped)).toEqual({ ok: true, issues: [] });
    const restored = ObservabilityLedger.restore(roundTripped);
    expect(restored.timeline(fullAccess())).toEqual(ledger.timeline(fullAccess()));
    restored.record({ kind: 'run.failed', occurredAt: at(5600), failureKind: 'test', error: 'late failure' });
    expect(verifyTrace(restored.snapshot()).ok).toBe(true);
    expect(restored.snapshot().events.at(-1)!.sequence).toBe(14);

    const tampered = JSON.parse(JSON.stringify(snapshot)) as ObservabilityTraceSnapshot;
    (tampered.events[2] as { payload?: Record<string, unknown> }).payload = { forged: true };
    const verification = verifyTrace(tampered);
    expect(verification.ok).toBe(false);
    expect(verification.issues.join(';')).toMatch(/event\[2\] (eventId|digest|sequence) mismatch/);
    expectObservabilityError(() => readTimeline(tampered, fullAccess()), 'TRACE_INTEGRITY');
    expectObservabilityError(() => replayTrace(tampered, fullAccess()), 'TRACE_INTEGRITY');

    const shortened = JSON.parse(JSON.stringify(snapshot)) as ObservabilityTraceSnapshot;
    (shortened.events as unknown[]).splice(3, 1);
    const shortenedCheck = verifyTrace(shortened);
    expect(shortenedCheck.ok).toBe(false);
    expect(shortenedCheck.issues.join(';')).toMatch(/sequence mismatch|prevDigest mismatch/);

    const badDigest = JSON.parse(JSON.stringify(snapshot)) as ObservabilityTraceSnapshot;
    badDigest.digest = sha('forged snapshot');
    expect(verifyTrace(badDigest).ok).toBe(false);
    expect(verifyTrace(badDigest).issues).toContain('snapshot digest mismatch');

    const reversed = [...snapshot.events].reverse();
    expectObservabilityError(
      () => createTraceSnapshot(snapshot.run, reversed),
      'TRACE_INTEGRITY',
    );
    // 旧快照不受后续追加影响
    const before = ledger.snapshot();
    ledger.record({ kind: 'run.failed', occurredAt: at(6000), failureKind: 'test' });
    expect(verifyTrace(before).ok).toBe(true);
    expect(before.events).toHaveLength(13);
  });

  it('validates run manifest digest and rejects malformed manifests', () => {
    const run = createObservedRun(runInput());
    expect(verifyObservedRun(run)).toBe(true);
    expect(createObservedRun(runInput())).toEqual(run);
    const tampered = { ...run, baseCommit: 'c'.repeat(40) };
    expect(verifyObservedRun(tampered)).toBe(false);
    expectObservabilityError(() => createObservedRun(runInput({ specDigest: 'not-hex' })), 'INVALID_RUN');
    expectObservabilityError(() => createObservedRun(runInput({ revisionNumber: 0 })), 'INVALID_RUN');
    expectObservabilityError(() => createObservedRun(runInput({ baseCommit: 'bad commit' })), 'INVALID_RUN');
    expectObservabilityError(
      () => createObservedRun({ ...runInput(), extra: true } as unknown as CreateObservedRunInput),
      'INVALID_RUN',
    );
  });
});

describe('P2.12 observability: redaction and access control', () => {
  it('redacts secrets in keys and free text before the event is hashed or stored', () => {
    const secretBearer = 'bearer-token-9f8e7d6c5b4a';
    const secretJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const secretApiKey = 'sk-live-abc123def456ghi789';
    const secretGithub = `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'}`;
    const secrets = [secretBearer, secretJwt, secretApiKey, secretGithub, 'header-secret-value', 'refresh-secret-value',
      'hunter2-password', 'client-secret-value', 'access-secret-value', 'url-token-secret', 'ci-pass',
      'inline-password-secret', 'plan-secret-value', 'run-secret-value'];
    const ledger = ObservabilityLedger.start(runInput());
    const records: ObservationDraft[] = [
      { kind: 'run.started', occurredAt: at(0) },
      { kind: 'plan.decided', occurredAt: at(1000), planning: { strategy: 'single_worker', selectedCapabilities: ['frontend'],
        splitRationale: 'single worker; ignore token=plan-secret-value in rationale', workerCount: 1,
        tasks: [{ taskId: 'task-1', role: 'frontend', dependsOn: [] }] } },
      { kind: 'invocation.completed', occurredAt: at(2000), taskId: 'task-1', invocation: invocation({ invocationId: 'inv:redact',
        error: `upstream rejected Authorization: Bearer ${secretBearer} (${secretApiKey})` }) },
      { kind: 'evidence.linked', occurredAt: at(3000), candidateDigest: CAND,
        evidence: [{ kind: 'approval', evidenceId: 'approval:redact', digest: sha('approval-redact'), summary: `artifact key ${secretGithub}` }],
        payload: {
          authorization: `Bearer ${secretBearer}`, apiKey: 'plain-api-key-value',
          headers: [{ 'x-api-key': 'header-secret-value' }],
          nested: { refreshToken: 'refresh-secret-value', password: 'hunter2-password', clientSecret: 'client-secret-value', accessToken: 'access-secret-value' },
          url: 'https://ci-user:ci-pass@ci.example.com/run/1?token=url-token-secret&build=7',
          note: 'password=inline-password-secret; build ok', note2: `jwt ${secretJwt}`,
          tokenBudget: 9000, maxTokens: 4096, inputTokens: 1234,
        } },
      { kind: 'run.failed', occurredAt: at(4000), failureKind: 'environment', error: 'secret=run-secret-value' },
    ];
    for (const record of records) ledger.record(record);
    const snapshot = ledger.snapshot();
    const invocationEvent = snapshot.events[2];
    expect(invocationEvent.invocation!.error).toContain('Bearer [REDACTED]');
    expect(invocationEvent.invocation!.error).toContain('[REDACTED_KEY]');
    const serialized = JSON.stringify(snapshot);
    for (const secret of secrets) expect(serialized).not.toContain(secret);
    expect(serialized).toContain('[REDACTED_JWT]');
    const payload = snapshot.events[3].payload!;
    expect([payload.tokenBudget, payload.maxTokens, payload.inputTokens]).toEqual([9000, 4096, 1234]);
    expect(payload.headers).toEqual([{ 'x-api-key': '[REDACTED]' }]);
    expect(payload.url).toBe('https://[REDACTED]@ci.example.com/run/1?token=[REDACTED]&build=7');
    expect(snapshot.events[3].evidence![0].summary).toContain('[REDACTED');
    // 统计仍基于脱敏后的数值字段：用量、成本不受影响
    const stats = ledger.statistics(fullAccess());
    expect(stats.costUsd).toBe(0.1234);
    expect(stats.totalTokens).toBe(1650);
    const raw = { apiKey: 'raw-secret', accessToken: 'raw-token', inputTokens: 10, maxTokens: 20, tokenBudget: 30,
      tokenCount: 2, tokens: ['not-a-secret-key'], nested: { password: 'p', note: 'Bearer abcdefghijklmnop' } };
    expect(redactAuditValue(raw)).toEqual({ apiKey: '[REDACTED]', accessToken: '[REDACTED]', inputTokens: 10, maxTokens: 20,
      tokenBudget: 30, tokenCount: 2, tokens: ['not-a-secret-key'], nested: { password: '[REDACTED]', note: 'Bearer [REDACTED]' } });
    expect(raw.apiKey).toBe('raw-secret');
    expect(raw.nested.password).toBe('p');
  });

  it('requires tenant match plus read/replay permissions for timeline, stats and replay', () => {
    const ledger = seedLedger();
    const snapshot = ledger.snapshot();
    expect(readTimeline(snapshot, fullAccess()).total).toBe(13);
    expect(readStatistics(snapshot, fullAccess()).eventCount).toBe(13);

    const noPermissions = fullAccess({ permissions: [] });
    expectObservabilityError(() => readTimeline(snapshot, noPermissions), 'ACCESS_DENIED');
    expectObservabilityError(() => readStatistics(snapshot, noPermissions), 'ACCESS_DENIED');
    expectObservabilityError(() => replayTrace(snapshot, noPermissions), 'ACCESS_DENIED');

    const readOnly = fullAccess({ permissions: ['observability:read'] });
    expect(readTimeline(snapshot, readOnly).total).toBe(13);
    expectObservabilityError(() => replayTrace(snapshot, readOnly), 'ACCESS_DENIED');

    const replayOnly = fullAccess({ permissions: ['observability:replay'] });
    expectObservabilityError(() => replayTrace(snapshot, replayOnly), 'ACCESS_DENIED');
    expectObservabilityError(() => readTimeline(snapshot, replayOnly), 'ACCESS_DENIED');

    const otherTenant = fullAccess({ tenantId: 'tenant:other' });
    expectObservabilityError(() => replayTrace(snapshot, otherTenant), 'ACCESS_DENIED');
    expectObservabilityError(() => readTimeline(snapshot, otherTenant), 'ACCESS_DENIED');

    expectObservabilityError(
      () => assertTraceAccess(snapshot.run, { actorUserId: '', tenantId: 'tenant:game', permissions: ['observability:read'] }, 'observability:read'),
      'INVALID_ACCESS',
    );
    // 被拒绝时不会返回任何事件内容
    try {
      replayTrace(snapshot, otherTenant);
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain('plan.decided');
      expect((error as Error).message).not.toContain('agent:frontend');
    }
  });
});

describe('P2.12 observability: read-only replay', () => {
  it('replays recorded evidence only, never re-executes writes or mutates the snapshot', () => {
    const ledger = ObservabilityLedger.start(runInput());
    ledger.record({ kind: 'run.started', occurredAt: at(0) });
    ledger.record({
      kind: 'plan.decided',
      occurredAt: at(1000),
      planning: {
        strategy: 'single_worker',
        selectedCapabilities: ['frontend'],
        splitRationale: '小变更单 Worker',
        workerCount: 1,
        tasks: [{ taskId: 'task-1', role: 'frontend', dependsOn: [] }],
      },
    });
    ledger.record({
      kind: 'invocation.completed',
      occurredAt: at(2000),
      taskId: 'task-1',
      invocation: invocation(),
    });
    ledger.record({
      kind: 'evidence.linked',
      occurredAt: at(3000),
      candidateDigest: CAND,
      candidateId: CANDIDATE_ID,
      batchId: BATCH,
      evidence: [
        {
          kind: 'deployment',
          evidenceId: 'deploy:1',
          digest: sha('deploy-1'),
          candidateDigest: CAND,
          status: 'deployed',
          url: 'https://ci.example.com/deploy/1',
        },
      ],
      payload: { requestId: 'deploy-req-1', intent: 'deploy', dryRun: false },
    });
    ledger.record({
      kind: 'status.changed',
      occurredAt: at(4000),
      candidateId: CANDIDATE_ID,
      statusChange: { resource: 'candidate', from: 'pending_review', to: 'accepted' },
    });
    const snapshot = ledger.snapshot();
    const before = JSON.stringify(snapshot);
    const execute = jest.fn();
    const fetchSpy =
      typeof globalThis.fetch === 'function' ? jest.spyOn(globalThis, 'fetch') : undefined;

    const first = replayTrace(snapshot, fullAccess(), { execute } as never);
    const second = replayTrace(snapshot, fullAccess(), { execute } as never);

    expect(execute).not.toHaveBeenCalled();
    expect(fetchSpy?.mock.calls ?? []).toHaveLength(0);
    expect(JSON.stringify(snapshot)).toBe(before);
    expect(JSON.stringify(ledger.snapshot())).toBe(before);
    expect(ledger.eventCount).toBe(5);
    expect(first).toEqual(second);
    expect(first.replayDigest).toBe(second.replayDigest);
    expect(first.replayDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(first.mode).toBe('read_only');
    expect(first.readOnly).toBe(true);
    expect(first.writeOperations).toBe(0);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.evidenceIndex.deployment)).toBe(true);
    expect(first.invocations).toHaveLength(1);
    expect(first.evidenceIndex.deployment[0]).toMatchObject({
      evidenceId: 'deploy:1',
      digest: sha('deploy-1'),
      status: 'deployed',
    });
    expect(first.finalStates).toEqual({
      run: null,
      tasks: {},
      candidates: { [CANDIDATE_ID]: 'accepted' },
      batches: {},
    });

    // 同一快照经 JSON 往返后回放结果一致（确定性）
    const roundTripped = JSON.parse(before) as ObservabilityTraceSnapshot;
    expect(replayTrace(roundTripped, fullAccess())).toEqual(
      replayTrace(snapshot, fullAccess()),
    );
    fetchSpy?.mockRestore();
  });
});

describe('P2.12 observability: statistics, conflicts and alerts', () => {
  function metricLedger(): ObservabilityLedger {
    const ledger = ObservabilityLedger.start(runInput());
    ledger.record({ kind: 'run.started', occurredAt: at(0) });
    ledger.record({
      kind: 'invocation.completed',
      occurredAt: at(1000),
      taskId: 'task-a',
      invocation: invocation({
        invocationId: 'inv:a',
        usage: { inputTokens: 100, outputTokens: 50 },
        costUsd: 0.1,
        durationMs: 1000,
      }),
    });
    ledger.record({
      kind: 'invocation.completed',
      occurredAt: at(5000),
      taskId: 'task-b',
      invocation: invocation({
        invocationId: 'inv:b',
        usage: { inputTokens: 200, outputTokens: 100 },
        costUsd: 0.2,
        durationMs: 2000,
        failureKind: 'test',
        status: 'failed',
        error: 'assert failed',
      }),
    });
    ledger.record({
      kind: 'retry.scheduled',
      occurredAt: at(6000),
      taskId: 'task-b',
      retry: { attempt: 2, reason: 'test failed', maxAttempts: 2 },
    });
    ledger.record({
      kind: 'invocation.completed',
      occurredAt: at(10000),
      taskId: 'task-b',
      invocation: invocation({
        invocationId: 'inv:c',
        usage: { inputTokens: 300, outputTokens: 150 },
        costUsd: 0.3,
        durationMs: 3000,
        attempt: 2,
      }),
    });
    ledger.record({
      kind: 'conflict.detected',
      occurredAt: at(40000),
      conflict: {
        resource: 'evidence',
        key: 'evidence:diff',
        values: ['v1', 'v2'],
        resolution: 'manual review',
      },
    });
    return ledger;
  }

  it('aggregates tokens, cost, duration, retries, failure rate, stall and conflicts deterministically', () => {
    const ledger = metricLedger();
    const stats = ledger.statistics(fullAccess());
    expect(stats).toMatchObject({
      runId: RUN_ID,
      eventCount: 6,
      firstEventAt: at(0),
      lastEventAt: at(40000),
      spanMs: 40000,
      terminal: null,
      invocationCount: 3,
      inputTokens: 600,
      outputTokens: 300,
      totalTokens: 900,
      costUsd: 0.6,
      invocationDurationMs: 6000,
      retryCount: 1,
      failureCount: 1,
      failureRate: 0.333333,
      failureKinds: { test: 1 },
      stalledMs: 30000,
      stalledAt: at(10000),
      conflicts: 1,
      taskCount: 2,
    });
    const reversed = computeRunStats([...ledger.snapshot().events].reverse());
    expect(reversed).toEqual(stats);
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(stats));
    // now 参与尾部停滞：未终态的运行从最后事件到 now 也计入
    const withNow = computeRunStats(ledger.snapshot().events, { now: at(90000) });
    expect(withNow.stalledMs).toBe(50000);
    expect(withNow.stalledAt).toBe(at(40000));
    // 终态运行不把之后的静默算成停滞
    const terminal = ObservabilityLedger.start(runInput());
    terminal.record({ kind: 'run.started', occurredAt: at(0) });
    terminal.record({ kind: 'run.completed', occurredAt: at(1000) });
    const terminalStats = terminal.statistics(fullAccess(), { now: at(100000) });
    expect(terminalStats.terminal).toBe('completed');
    expect(terminalStats.stalledMs).toBe(1000);
  });

  it('fires cost, retry, stalled, failure-rate and conflict alerts only above threshold', () => {
    const stats = metricLedger().statistics(fullAccess());
    const generous = {
      maxCostUsd: 100,
      maxRetries: 10,
      maxStalledMs: 1_000_000,
      maxFailureRate: 1,
      maxConflicts: 10,
    };
    expect(evaluateAlerts(stats, generous)).toEqual([]);
    // 恰好等于阈值不告警
    expect(
      evaluateAlerts(stats, {
        maxCostUsd: 0.6,
        maxRetries: 1,
        maxStalledMs: 30000,
        maxFailureRate: 0.333333,
        maxConflicts: 1,
      }),
    ).toEqual([]);
    expect(evaluateAlerts(stats, { ...generous, maxCostUsd: 0.59 }).map((a) => a.code)).toEqual([
      'cost_exceeded',
    ]);
    expect(evaluateAlerts(stats, { ...generous, maxRetries: 0 }).map((a) => a.code)).toEqual([
      'retry_limit_exceeded',
    ]);
    expect(evaluateAlerts(stats, { ...generous, maxStalledMs: 29999 }).map((a) => a.code)).toEqual([
      'stalled',
    ]);
    expect(
      evaluateAlerts(stats, { ...generous, maxFailureRate: 0.3 }).map((a) => a.code),
    ).toEqual(['failure_rate_exceeded']);
    expect(evaluateAlerts(stats, { ...generous, maxConflicts: 0 }).map((a) => a.code)).toEqual([
      'conflicts_detected',
    ]);
    const all = evaluateAlerts(stats, {
      maxCostUsd: 0.5,
      maxRetries: 0,
      maxStalledMs: 1000,
      maxFailureRate: 0.3,
      maxConflicts: 0,
    });
    expect(all.map((alert) => alert.code)).toEqual([
      'cost_exceeded',
      'retry_limit_exceeded',
      'stalled',
      'failure_rate_exceeded',
      'conflicts_detected',
    ]);
    expect(all.every((alert) => alert.message.length > 0 && alert.value > alert.threshold)).toBe(true);
    expect(evaluateAlerts(stats).map((alert) => alert.code)).toContain('conflicts_detected');

    expectObservabilityError(() => evaluateAlerts(stats, { maxCostUsd: -1 }), 'INVALID_THRESHOLDS');
    expectObservabilityError(
      () => evaluateAlerts(stats, { maxFailureRate: 1.5 }),
      'INVALID_THRESHOLDS',
    );
    expectObservabilityError(
      () => evaluateAlerts(stats, { maxRetries: 1.5 }),
      'INVALID_THRESHOLDS',
    );
    expectObservabilityError(
      () => evaluateAlerts(stats, { maxStalledMs: Number.NaN }),
      'INVALID_THRESHOLDS',
    );
  });

  it('detects state-transition, evidence-digest, terminal and explicit conflicts', () => {
    // 1) 状态迁移不连续：task 已 completed 后又从 running 迁到 failed
    const transitions = ObservabilityLedger.start(runInput());
    transitions.record({ kind: 'run.started', occurredAt: at(0) });
    transitions.record({
      kind: 'status.changed',
      occurredAt: at(1000),
      taskId: 'task-1',
      statusChange: { resource: 'task', from: 'running', to: 'completed' },
    });
    transitions.record({
      kind: 'status.changed',
      occurredAt: at(2000),
      taskId: 'task-1',
      statusChange: { resource: 'task', from: 'running', to: 'failed' },
    });
    const transitionConflicts = detectTraceConflicts(transitions.snapshot().events);
    expect(transitionConflicts).toHaveLength(1);
    expect(transitionConflicts[0]).toMatchObject({
      source: 'state_transition',
      resource: 'task',
      key: 'task-1',
      values: ['completed', 'running', 'failed'],
    });
    const transitionReplay = transitions.replay(fullAccess());
    expect(transitionReplay.issues).toHaveLength(1);
    expect(transitionReplay.alerts.map((alert) => alert.code)).toContain('conflicts_detected');

    // 2) 同 evidenceId 两次 digest 不一致
    const evidenceLedger = ObservabilityLedger.start(runInput());
    evidenceLedger.record({ kind: 'run.started', occurredAt: at(0) });
    evidenceLedger.record({
      kind: 'evidence.linked',
      occurredAt: at(1000),
      evidence: [{ kind: 'approval', evidenceId: 'approval:1', digest: sha('v1') }],
    });
    evidenceLedger.record({
      kind: 'evidence.linked',
      occurredAt: at(2000),
      evidence: [{ kind: 'approval', evidenceId: 'approval:1', digest: sha('v2') }],
    });
    const evidenceConflict = detectTraceConflicts(evidenceLedger.snapshot().events);
    expect(evidenceConflict).toHaveLength(1);
    expect(evidenceConflict[0]).toMatchObject({
      source: 'evidence_digest',
      resource: 'evidence',
      key: 'approval:approval:1',
      values: [sha('v1'), sha('v2')],
    });
    expect(evidenceLedger.statistics(fullAccess()).conflicts).toBe(1);

    // 3) 同一运行出现多个终态事件（取消竞争）
    const terminals = ObservabilityLedger.start(runInput());
    terminals.record({ kind: 'run.started', occurredAt: at(0) });
    terminals.record({ kind: 'run.completed', occurredAt: at(1000) });
    terminals.record({ kind: 'run.cancelled', occurredAt: at(2000) });
    const terminalConflicts = detectTraceConflicts(terminals.snapshot().events);
    expect(terminalConflicts).toHaveLength(1);
    expect(terminalConflicts[0]).toMatchObject({
      source: 'terminal_state',
      resource: 'run',
      key: 'terminal',
      values: ['run.completed', 'run.cancelled'],
    });
    expect(terminals.statistics(fullAccess()).conflicts).toBe(1);
    expect(terminals.replay(fullAccess()).alerts.map((alert) => alert.code)).toContain(
      'conflicts_detected',
    );

    // 4) 显式 conflict 事件被原样纳入告警
    const explicit = ObservabilityLedger.start(runInput());
    explicit.record({ kind: 'run.started', occurredAt: at(0) });
    explicit.record({
      kind: 'conflict.detected',
      occurredAt: at(1000),
      conflict: { resource: 'candidate', key: 'candidate:1', values: ['pass', 'fail'] },
    });
    const explicitConflicts = detectTraceConflicts(explicit.snapshot().events);
    expect(explicitConflicts).toHaveLength(1);
    expect(explicitConflicts[0]).toMatchObject({ source: 'recorded' });
    expect(explicit.statistics(fullAccess()).conflicts).toBe(1);
    expect(explicit.replay(fullAccess()).alerts.map((alert) => alert.code)).toEqual([
      'conflicts_detected',
    ]);
  });
});

describe('P2.12 observability: invalid input rejection', () => {
  function draft(patch: Partial<ObservationDraft> = {}): ObservationDraft {
    return { kind: 'task.created', occurredAt: at(1000), taskId: 'task-1', ...patch };
  }
  function expectDraftRejected(input: unknown, code: ObservabilityErrorCode = 'INVALID_EVENT') {
    expectObservabilityError(
      () => ObservabilityLedger.start(runInput()).record(input as ObservationDraft),
      code,
    );
  }

  it('rejects missing fields, bad identifiers, timestamps, numbers and unknown projections', () => {
    expectDraftRejected({ occurredAt: at(1000) });
    expectDraftRejected(draft({ kind: 'deploy.requested' as ObservationDraft['kind'] }));
    expectDraftRejected(draft({ occurredAt: '2026-12-17 01:00:00' }));
    expectDraftRejected(draft({ occurredAt: '2026-02-30T01:00:00.000Z' }));
    expectDraftRejected(draft({ occurredAt: '2026-12-17T09:00:00.000+08:00' }));
    expectDraftRejected({ ...draft(), execute: () => undefined });
    expectDraftRejected(draft({ taskId: 'bad id with space' }));
    expectDraftRejected(draft({ taskId: '' }));
    expectDraftRejected({ kind: 'task.created', occurredAt: at(1000) });
    expectDraftRejected(draft({ candidateDigest: 'abc' }));
    expectDraftRejected(draft({ payload: [] as unknown as Record<string, unknown> }));
    expectDraftRejected(draft({ payload: { ratio: Number.NaN } }));
    expectDraftRejected(draft({ payload: { fn: () => 1 } }));
    expectDraftRejected(draft({ payload: { when: new Date() } }));
    expectDraftRejected(draft({ payload: { nested: { arr: [1, undefined] } } }));
    expectDraftRejected(draft({ statusChange: { resource: 'task', from: 'a', to: 'a' } }));
    expectDraftRejected({ kind: 'status.changed', occurredAt: at(1000) });
    expectDraftRejected({
      kind: 'status.changed',
      occurredAt: at(1000),
      statusChange: { resource: 'candidate', from: 'a', to: 'b' },
    });
    expectDraftRejected({
      kind: 'conflict.detected',
      occurredAt: at(1000),
      conflict: { resource: 'candidate', key: 'k', values: ['only'] },
    });
    expectDraftRejected({
      kind: 'conflict.detected',
      occurredAt: at(1000),
      conflict: { resource: 'candidate', key: 'k', values: ['same', 'same'] },
    });
    expectDraftRejected({
      kind: 'retry.scheduled',
      occurredAt: at(1000),
      retry: { attempt: 1, reason: 'too early' },
    });
    expectDraftRejected({
      kind: 'retry.scheduled',
      occurredAt: at(1000),
      retry: { attempt: 3, reason: 'bad max', maxAttempts: 2 },
    });
    expectDraftRejected({
      kind: 'run.failed',
      occurredAt: at(1000),
      failureKind: 'none',
    });
    expectDraftRejected({ kind: 'evidence.linked', occurredAt: at(1000), evidence: [] });
  });

  it('rejects invalid planning, invocation, evidence and status payloads', () => {
    const validPlan = {
      strategy: 'multi_worker',
      selectedCapabilities: ['frontend', 'backend'],
      splitRationale: '可独立验收',
      workerCount: 2,
      tasks: [
        { taskId: 'task-a', role: 'frontend', dependsOn: [] },
        { taskId: 'task-b', role: 'backend', dependsOn: ['task-a'] },
      ],
    } as const;
    function plan(patch: Record<string, unknown>) {
      return draft({ kind: 'plan.decided', planning: { ...validPlan, ...patch } });
    }
    expectDraftRejected(plan({ workerCount: 1 }));
    expectDraftRejected(plan({ strategy: 'single_worker', workerCount: 2 }));
    expectDraftRejected(plan({ strategy: 'read_only', workerCount: 0 }));
    expectDraftRejected(plan({ splitRationale: '  ' }));
    expectDraftRejected(plan({ selectedCapabilities: [] }));
    expectDraftRejected(plan({ selectedCapabilities: ['frontend', 'frontend'] }));
    expectDraftRejected(
      plan({
        tasks: [
          { taskId: 'task-a', role: 'frontend', dependsOn: ['task-b'] },
          { taskId: 'task-b', role: 'backend', dependsOn: ['task-a'] },
        ],
      }),
    );
    expectDraftRejected(
      plan({
        tasks: [
          { taskId: 'task-a', role: 'frontend', dependsOn: ['task-missing'] },
          { taskId: 'task-b', role: 'backend', dependsOn: [] },
        ],
      }),
    );
    expectDraftRejected(
      plan({
        tasks: [
          { taskId: 'task-a', role: 'frontend', dependsOn: ['task-a'] },
          { taskId: 'task-b', role: 'backend', dependsOn: [] },
        ],
      }),
    );
    expectDraftRejected(
      plan({
        tasks: [
          { taskId: 'task-a', role: 'frontend', dependsOn: [] },
          { taskId: 'task-a', role: 'backend', dependsOn: [] },
        ],
      }),
    );

    const inv = (patch: Record<string, unknown>) =>
      draft({ kind: 'invocation.completed', invocation: invocation(patch) });
    expectDraftRejected(inv({ costUsd: -0.01 }));
    expectDraftRejected(inv({ costUsd: Number.NaN }));
    expectDraftRejected(inv({ durationMs: 1.5 }));
    expectDraftRejected(inv({ durationMs: -1 }));
    expectDraftRejected(inv({ usage: { inputTokens: -1, outputTokens: 0 } }));
    expectDraftRejected(inv({ failureKind: 'none', status: 'failed' }));
    expectDraftRejected(inv({ failureKind: 'code', status: 'completed' }));
    expectDraftRejected(inv({ failureKind: 'not-a-kind' }));
    expectDraftRejected(inv({ status: 'queued' }));
    expectDraftRejected(inv({ agent: undefined }));
    expectDraftRejected(inv({ invocationId: '' }));

    const ev = draft({
      kind: 'evidence.linked',
      candidateDigest: CAND,
      batchId: BATCH,
      evidence: [],
    });
    expectDraftRejected({ ...ev, evidence: [{ kind: 'unknown', evidenceId: 'x', digest: sha('x') }] });
    expectDraftRejected({ ...ev, evidence: [{ kind: 'diff', evidenceId: 'diff:1', digest: sha('x') }] });
    expectDraftRejected({
      ...ev,
      evidence: [{ kind: 'ci', evidenceId: 'ci:1', digest: sha('x'), candidateDigest: CAND }],
    });
    expectDraftRejected({
      ...ev,
      evidence: [{ kind: 'diff', evidenceId: 'diff:1', digest: 'short', candidateDigest: CAND }],
    });
    expectDraftRejected({
      ...ev,
      candidateDigest: sha('other'),
      evidence: [{ kind: 'diff', evidenceId: 'diff:1', digest: sha('x'), candidateDigest: CAND }],
    });
    expectDraftRejected({
      ...ev,
      evidence: [
        { kind: 'diff', evidenceId: 'diff:1', digest: sha('x'), candidateDigest: CAND },
        { kind: 'diff', evidenceId: 'diff:1', digest: sha('y'), candidateDigest: CAND },
      ],
    });
    expectDraftRejected({
      ...ev,
      evidence: [
        { kind: 'diff', evidenceId: 'diff:1', digest: sha('x'), candidateDigest: CAND, url: 'https://x y' },
      ],
    });
  });
});
