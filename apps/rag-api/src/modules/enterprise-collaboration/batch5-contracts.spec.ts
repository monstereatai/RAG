import {
  ScheduleJobStore,
  assertValidTimezone,
  buildTriggerKey,
  normalizeSchedulePolicy,
} from './scheduled-job-policy';
import {
  BusinessEventTriggerEngine,
  signBusinessEvent,
} from './business-event-trigger';
import {
  assertSuggestionWriteAllowed,
  buildSuggestion,
} from './proactive-suggestion';
import {
  EnterpriseReportStore,
  buildEnterpriseReport,
  buildReportWindow,
  rollupTasks,
} from './enterprise-report';
import {
  assertCanReadMemory,
  correctMemory,
  deleteMemory,
  expireMemory,
  promotePersonalToEnterprise,
  retentionDaysForLayer,
  selectMemoriesForContext,
  type LayeredMemoryItem,
} from './memory-layer-governance';
import { SkillsCapabilityCenter } from './skills-capability-center';
import {
  mergeRankedHits,
  normalizeSearchQuery,
  searchFixtureCorpus,
} from './enterprise-unified-search';

describe('Batch5 L01–L04 / M02–M05 / M08 contracts', () => {
  it('L01 validates timezone schedules and dedupes triggers', () => {
    expect(() => assertValidTimezone('Not/AZone')).toThrow('invalid_timezone');
    const policy = normalizeSchedulePolicy({
      kind: 'cron',
      cron: '0 9 * * *',
      timezone: 'Asia/Shanghai',
      subscriberUserIds: ['u1', 'u1'],
    });
    expect(policy.subscriberUserIds).toEqual(['u1']);
    const store = new ScheduleJobStore();
    store.create({
      jobId: 'j1',
      tenantId: 't1',
      policy,
    });
    store.setStatus('j1', 'paused');
    const planned = new Date('2026-11-30T01:00:00.000Z');
    expect(
      store.tryTrigger({
        jobId: 'j1',
        plannedAt: planned,
        actorAuthorized: true,
      }).reason,
    ).toBe('paused');
    store.setStatus('j1', 'active');
    const first = store.tryTrigger({
      jobId: 'j1',
      plannedAt: planned,
      actorAuthorized: true,
    });
    expect(first.run).toBe(true);
    expect(first.triggerKey).toBe(buildTriggerKey('j1', planned));
    expect(
      store.tryTrigger({
        jobId: 'j1',
        plannedAt: planned,
        actorAuthorized: true,
      }).reason,
    ).toBe('duplicate');
    expect(
      store.tryTrigger({
        jobId: 'j1',
        plannedAt: planned,
        actorAuthorized: false,
      }).reason,
    ).toBe('unauthorized');
  });

  it('L02 verifies signatures, dedupes, cooldown and concurrency', () => {
    const secret = 's';
    const base = {
      eventId: 'e1',
      kind: 'alert' as const,
      tenantId: 't1',
      projectId: 'p1',
      source: 'ops',
      payload: { severity: 'high' },
      occurredAt: new Date().toISOString(),
    };
    const event = { ...base, signatureHex: signBusinessEvent(secret, base) };
    const engine = new BusinessEventTriggerEngine();
    const rules = [
      {
        ruleId: 'r1',
        kinds: ['alert' as const],
        tenantId: 't1',
        projectId: 'p1',
        enabled: true,
        cooldownMs: 60_000,
        maxConcurrent: 1,
      },
    ];
    const task = engine.ingest({ secret, event, rules, nowMs: 1_000 });
    expect('taskId' in task && task.taskId).toBeTruthy();
    expect(
      engine.ingest({
        secret,
        event: { ...event, eventId: 'e2', signatureHex: signBusinessEvent(secret, { ...base, eventId: 'e2' }) },
        rules,
        nowMs: 2_000,
      }),
    ).toMatchObject({ rejected: true, reason: 'cooldown' });
    engine.complete((task as { taskId: string }).taskId);
    const forged = { ...event, eventId: 'e3', signatureHex: 'bad' };
    expect(engine.ingest({ secret, event: forged, rules })).toMatchObject({
      rejected: true,
      reason: 'bad_signature',
    });
  });

  it('L03 builds suggestions and gates controlled writes', () => {
    const weak = buildSuggestion({
      suggestionId: 's0',
      tenantId: 't1',
      trigger: 'investigate',
      title: 'x',
      body: 'y',
      evidence: [{ sourceId: 'a', authorized: false }],
    });
    expect(weak.status).toBe('rejected');
    const write = buildSuggestion({
      suggestionId: 's1',
      tenantId: 't1',
      trigger: '补货执行',
      title: '补货',
      body: '建议补货',
      evidence: [{ sourceId: 'inv', authorized: true, excerpt: '库存<阈值' }],
    });
    expect(write.mode).toBe('controlled_write');
    expect(write.requiresApproval).toBe(true);
    expect(() =>
      assertSuggestionWriteAllowed({ suggestion: write, approved: false }),
    ).toThrow('write_requires_approval');
    assertSuggestionWriteAllowed({ suggestion: write, approved: true });
  });

  it('L04/M04 builds versioned reports with missing metrics', () => {
    const window = buildReportWindow({
      grain: 'weekly',
      timezone: 'Asia/Shanghai',
      anchor: new Date('2026-11-30T08:00:00.000Z'),
    });
    const tasks = rollupTasks([
      { status: 'done', deliverableId: 'd1' },
      { status: 'blocked' },
      { status: 'running' },
    ]);
    expect(tasks).toMatchObject({ completed: 1, blocked: 1, inProgress: 1 });
    const store = new EnterpriseReportStore();
    const report = store.save(
      buildEnterpriseReport({
        reportId: 'r1',
        tenantId: 't1',
        window,
        tasks,
        metrics: [{ metricId: 'gmv' }, { metricId: 'orders', value: 10 }],
        subscribers: ['u1'],
      }),
    );
    expect(report.metrics.find((m) => m.metricId === 'gmv')?.missing).toBe(true);
    const again = store.save({ ...report, version: report.version });
    expect(again.version).toBe(report.version + 1);
    store.disable('r1', window.startInclusive);
    expect(store.get('r1', window.startInclusive)?.disabled).toBe(true);
  });

  it('M02/M03 layers, share gate, and governance mutations', () => {
    expect(retentionDaysForLayer('session')).toBe(7);
    const personal: LayeredMemoryItem = {
      memoryId: 'm1',
      layer: 'personal',
      tenantId: 't1',
      ownerUserId: 'u1',
      content: '偏好暗色',
      source: 'chat',
      version: 1,
      trust: 'observed',
      status: 'active',
      createdAt: '2026-11-01T00:00:00.000Z',
    };
    expect(() =>
      assertCanReadMemory({
        item: personal,
        viewerUserId: 'u2',
        viewerRoleIds: [],
        viewerProjectIds: [],
        viewerGroupIds: [],
        isEnterpriseAdmin: false,
      }),
    ).toThrow('memory_denied');
    expect(() =>
      promotePersonalToEnterprise({ item: personal, approvedByAdmin: false }),
    ).toThrow('share_requires_review');
    const shared = promotePersonalToEnterprise({
      item: personal,
      approvedByAdmin: true,
    });
    expect(shared.layer).toBe('enterprise');
    const corrected = correctMemory(shared, '偏好浅色');
    expect(corrected.status).toBe('corrected');
    expect(expireMemory(corrected).status).toBe('expired');
    expect(deleteMemory(corrected).content).toBe('');
    const selected = selectMemoriesForContext(
      [
        personal,
        {
          ...personal,
          memoryId: 'm2',
          status: 'conflict',
          createdAt: '2026-11-02T00:00:00.000Z',
        },
      ],
      {
        budget: 5,
        viewerUserId: 'u1',
        viewerRoleIds: [],
        viewerProjectIds: [],
        viewerGroupIds: [],
        isEnterpriseAdmin: false,
      },
    );
    expect(selected.map((m) => m.memoryId)).toEqual(['m1']);
  });

  it('M05 publishes skills with dependency and pins run versions', () => {
    const center = new SkillsCapabilityCenter();
    center.register({
      skillId: 'base',
      version: '1.0.0',
      requiredTools: [],
      dataScopes: ['project'],
      allowedRoleIds: ['ops'],
      name: 'Base',
      tags: ['core'],
      lifecycle: 'published',
      tenantId: 't1',
      favoriteUserIds: [],
      dependsOnSkillIds: [],
    });
    center.register({
      skillId: 'commerce',
      version: '2.0.0',
      requiredTools: ['sql'],
      dataScopes: ['commerce'],
      allowedRoleIds: ['ops'],
      name: 'Commerce Ops',
      tags: ['commerce'],
      lifecycle: 'draft',
      tenantId: 't1',
      favoriteUserIds: [],
      dependsOnSkillIds: ['base'],
    });
    expect(() =>
      center.publish({
        tenantId: 't1',
        skillId: 'commerce',
        version: '2.0.0',
        availableTools: [],
      }),
    ).toThrow(/missing_tools/);
    center.publish({
      tenantId: 't1',
      skillId: 'commerce',
      version: '2.0.0',
      availableTools: ['sql'],
    });
    center.favorite('t1', 'commerce', '2.0.0', 'u1');
    expect(center.search({ tenantId: 't1', query: 'commerce' })).toHaveLength(1);
    expect(
      center.pinForRun('t1', [{ skillId: 'commerce', version: '2.0.0' }])[0]
        .lifecycle,
    ).toBe('published');
  });

  it('M08 federates and ACL-filters search hits', () => {
    expect(() =>
      normalizeSearchQuery({ tenantId: 't1', q: '  ' }),
    ).toThrow('empty_query');
    const hits = searchFixtureCorpus(
      { tenantId: 't1', q: '补货', limit: 10 },
      [
        {
          source: 'rag_doc',
          id: 'd1',
          title: '补货手册',
          snippet: '安全库存',
          score: 0.9,
          tenantId: 't1',
          projectId: 'p1',
          href: '/docs/d1',
        },
        {
          source: 'task',
          id: 't9',
          title: '补货任务',
          snippet: '待审批',
          score: 0.8,
          tenantId: 't1',
          projectId: 'p2',
          href: '/tasks/t9',
        },
        {
          source: 'wiki',
          id: 'w1',
          title: '补货 wiki',
          snippet: '流程',
          score: 0.95,
          tenantId: 't1',
          href: '/wiki/w1',
        },
      ],
      { allowedProjectIds: ['p1'], canReadEnterprise: true },
    );
    expect(hits.map((h) => h.id)).toEqual(['w1', 'd1']);
    expect(
      mergeRankedHits(
        [
          [{ ...hits[0], id: 'dup', score: 1 }],
          [{ ...hits[0], id: 'dup', score: 0.5 }],
        ],
        5,
      ),
    ).toHaveLength(1);
  });
});
