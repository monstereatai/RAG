/* eslint-disable @typescript-eslint/require-await */
import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DeliveryStateStore } from './delivery-store';
import { ProductionDeliveryService } from './delivery.service';
import type { CodingHarness, CodingResult, CodingTask } from './coding-harness';
import type { ProductionWorkflowService } from '../production-workflow.service';
import type { DeliveryView } from './delivery.types';
import { verifyPlan } from './planner';
import { startSupervisor } from './supervisor';

const THREAD = 'thread-1';
const OWNER = 'owner-1';
const TENANT = 'tenant-1';
const SPEC_SCOPE = {
  baseCommit: 'a'.repeat(40),
  acceptanceIds: ['AC-01'],
  writePaths: ['src'],
  requiredChecks: ['lint', 'test'],
  source: {
    kind: 'repository' as const,
    provider: 'github' as const,
    repositoryId: '12345',
  },
};

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function createHandoff(revision = 1) {
  const stages = [
    {
      role: 'frontend',
      revision,
      reviewStatus: 'approved',
      evidenceCoverage: 1,
      generatedArtifact: {
        id: `artifact-${revision}`,
        title: 'frontend',
        kind: 'markdown',
        status: 'ready',
      },
      schemaSha256: sha256(`schema-${revision}`),
      evidenceSha256: sha256(`evidence-${revision}`),
    },
  ];
  const markdown = `# handoff ${revision}`;
  const contentHash = sha256(
    JSON.stringify({
      threadId: THREAD,
      projectId: 'project-1',
      stages,
      markdown,
    }),
  );
  return {
    formatVersion: 1,
    artifactName: 'project-1-handoff',
    threadId: THREAD,
    projectId: 'project-1',
    contentHash,
    context: {
      threadId: THREAD,
      revisionNumber: revision,
      runId: `run-${revision}`,
      projectId: 'project-1',
      status: 'completed',
      selectedRoles: ['product', 'frontend', 'backend', 'qa'],
      completedRoles: ['product', 'frontend', 'backend', 'qa'],
      brief: '实现活动页面和接口，并满足验收项。',
      stages: [
        {
          role: 'product',
          revision,
          reviewStatus: 'approved',
          summary: '需求已确认：活动页按验收项 AC-01 交付。',
          deliverables: [
            {
              type: 'prd',
              title: '需求',
              markdown: '# 需求\n实现活动页面，支持 AC-01。',
            },
          ],
          lowCodeSchemas: [],
          evidence: [],
          promptVersion: 'test-prompt',
        },
        {
          role: 'qa',
          revision,
          reviewStatus: 'approved',
          summary: '验收项 AC-01。',
          deliverables: [],
          lowCodeSchemas: [
            {
              schemaVersion: 1,
              role: 'qa',
              kind: 'acceptanceSchema',
              title: '验收',
              source: 'llm',
              checks: [{ id: 'AC-01', name: '页面可用' }],
            },
          ],
          evidence: [],
        },
      ],
    },
    manifest: {
      contentHash,
      selectedRoles: ['product', 'frontend', 'backend', 'qa'],
      completedRoles: ['product', 'frontend', 'backend', 'qa'],
      stages,
    },
    markdown,
    schemas: [],
    citations: [],
  };
}

function createWorkflows() {
  let revision = 1;
  let status = 'completed';
  let handoff = createHandoff(revision);
  const workflows = {
    status: jest.fn(() =>
      Promise.resolve({
        threadId: THREAD,
        userId: OWNER,
        tenantId: TENANT,
        status,
        selectedRoles: ['product', 'frontend', 'backend', 'qa'],
        revisionNumber: revision,
        results: {},
      }),
    ),
    handoffManifest: jest.fn(() => Promise.resolve(handoff)),
    setRevision(next: number) {
      revision = next;
      handoff = createHandoff(next);
    },
    setStatus(next: string) {
      status = next;
    },
  };
  return workflows;
}

function createHarness() {
  let release: ((value: CodingResult) => void) | undefined;
  const cancelMock = jest.fn(() => Promise.resolve());
  const execute = jest.fn(async (task: CodingTask, signal: AbortSignal) => {
    const result: CodingResult = {
      taskId: task.taskId,
      specDigest: task.spec.digest,
      revision: sha256(`files-${task.attempt}`),
      changedPaths: ['src/page.ts'],
      selfCheckReports: ['lint:passed; test:passed'],
      checks: [
        {
          name: 'lint',
          status: 'passed',
          command: 'npm run lint',
          exitCode: 0,
          output: 'lint ok',
        },
        {
          name: 'test',
          status: 'passed',
          command: 'npm run test',
          exitCode: 0,
          output: 'test ok',
        },
      ],
    };
    if (release) {
      return new Promise<CodingResult>((resolve, reject) => {
        const finish = release!;
        signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
        finish(result);
      });
    }
    return result;
  });
  return {
    harness: {
      execute,
      cancel: cancelMock,
    } as unknown as CodingHarness,
    execute,
    cancel: cancelMock,
    hold() {
      release = () => undefined;
    },
  };
}

function createFakeCi() {
  return {
    name: 'fake-ci',
    isConfigured: () => true,
    trigger: jest.fn(async (request: { requiredChecks: string[] }) => ({
      status: 'passed' as const,
      externalRunId: 'fake-ci-run-1',
      externalUrl: 'https://ci.example.test/runs/fake-ci-run-1',
      reports: request.requiredChecks.map((name) => ({
        name,
        status: 'passed' as const,
        evidenceId: sha256(`ci-evidence:${name}`),
        recordedAt: new Date().toISOString(),
      })),
    })),
  };
}

function createService() {
  const store = new DeliveryStateStore({
    isEnabled: () => false,
  } as never);
  const workflows = createWorkflows();
  const harness = createHarness();
  const ci = createFakeCi();
  const service = new ProductionDeliveryService(
    workflows as unknown as ProductionWorkflowService,
    store,
    harness.harness as never,
    undefined,
    ci as never,
  );
  return { service, workflows, store, harness, ci };
}

async function settle(
  service: ProductionDeliveryService,
  expected: DeliveryView['status'],
): Promise<DeliveryView> {
  for (let index = 0; index < 100; index += 1) {
    const view = await service.get(THREAD, OWNER, TENANT);
    if (view.status === expected) return view;
    if (view.status !== 'coding' && view.status !== 'ci_pending') {
      throw new Error(
        `unexpected delivery status ${view.status}: ${view.error}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`delivery did not settle to ${expected}`);
}

async function approveAndStart(service: ProductionDeliveryService) {
  await service.proposeSpec(THREAD, SPEC_SCOPE, OWNER, TENANT);
  await service.approveSpec(
    THREAD,
    {
      digest: (await service.get(THREAD, OWNER, TENANT)).spec!.digest,
      decision: 'approved',
    },
    OWNER,
    TENANT,
  );
  const view = await service.startCoding(
    THREAD,
    { specDigest: (await service.get(THREAD, OWNER, TENANT)).spec!.digest },
    OWNER,
    TENANT,
  );
  return view;
}

describe('ProductionDeliveryService', () => {
  it('shows awaiting spec only for completed workflows with coding roles', async () => {
    const { service } = createService();
    const view = await service.get(THREAD, OWNER, TENANT);
    expect(view).toMatchObject({
      status: 'awaiting_spec',
      applicable: true,
      stale: false,
      allowedActions: { proposeSpec: true, startCoding: false },
    });
    expect(
      view.stages.find((stage) => stage.key === 'test_deploy')?.status,
    ).toBe('pending');
  });

  it('does not offer delivery for product-only or unfinished workflows', async () => {
    const store = new DeliveryStateStore({ isEnabled: () => false } as never);
    const workflows = {
      status: jest.fn(() =>
        Promise.resolve({
          threadId: THREAD,
          userId: OWNER,
          tenantId: TENANT,
          status: 'completed',
          selectedRoles: ['product'],
          revisionNumber: 1,
        }),
      ),
      handoffManifest: jest.fn(),
    };
    const service = new ProductionDeliveryService(
      workflows as unknown as ProductionWorkflowService,
      store,
    );
    const view = await service.get(THREAD, OWNER, TENANT);
    expect(view.status).toBe('not_applicable');
    expect(view.allowedActions.proposeSpec).toBe(false);
    await expect(
      service.proposeSpec(THREAD, SPEC_SCOPE, OWNER, TENANT),
    ).rejects.toThrow('没有前端/后端');
  });

  it('locks scope and approval to a digest before coding can start', async () => {
    const { service, harness } = createService();
    await expect(
      service.proposeSpec(
        THREAD,
        { ...SPEC_SCOPE, writePaths: ['../outside'] },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.proposeSpec(
        THREAD,
        { ...SPEC_SCOPE, acceptanceIds: ['UNKNOWN'] },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const proposed = await service.proposeSpec(
      THREAD,
      SPEC_SCOPE,
      OWNER,
      TENANT,
    );
    expect(proposed.status).toBe('spec_pending');
    expect(proposed.spec).toMatchObject({
      changeId: THREAD,
      revision: 1,
      requiredChecks: ['lint', 'test'],
      responsibilities: ['frontend', 'backend'],
      source: SPEC_SCOPE.source,
    });
    expect(proposed.allowedActions).toMatchObject({
      proposeSpec: true,
      approveSpec: true,
      startCoding: false,
    });
    await expect(
      service.startCoding(
        THREAD,
        { specDigest: proposed.spec!.digest },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const approved = await service.approveSpec(
      THREAD,
      { digest: proposed.spec!.digest, decision: 'approved' },
      OWNER,
      TENANT,
    );
    expect(approved.status).toBe('spec_approved');
    expect(approved.allowedActions.startCoding).toBe(true);
    expect(harness.execute).not.toHaveBeenCalled();

    await expect(
      service.approveSpec(
        THREAD,
        { digest: 'f'.repeat(64), decision: 'rejected' },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('runs coding, binds candidate and checks, then requires explicit review', async () => {
    const { service, harness } = createService();
    const started = await approveAndStart(service);
    expect(started.status).toBe('coding');
    expect(started.attempt.running).toBe(true);
    const reviewed = await settle(service, 'awaiting_review');
    expect(reviewed.attempt).toMatchObject({ current: 1, max: 2 });
    expect(reviewed.candidate).toMatchObject({
      specDigest: reviewed.spec!.digest,
      changedPaths: ['src/page.ts'],
      status: 'pending_review',
    });
    expect(reviewed.candidate!.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(reviewed.checks).toHaveLength(2);
    expect(reviewed.checks.every((report) => report.status === 'passed')).toBe(
      true,
    );
    expect(reviewed.allowedActions).toMatchObject({
      review: true,
      startCoding: false,
    });
    expect(harness.execute).toHaveBeenCalledTimes(1);
    expect(harness.execute.mock.calls[0][0].instruction).toContain('AC-01');

    await expect(
      service.review(
        THREAD,
        {
          candidateDigest: reviewed.candidate!.digest,
          decision: 'rejected',
          comment: '',
        },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const accepted = await service.review(
      THREAD,
      {
        candidateDigest: reviewed.candidate!.digest,
        decision: 'approved',
        comment: '已核对 diff 与检查结果',
      },
      OWNER,
      TENANT,
    );
    expect(accepted.status).toBe('accepted');
    expect(accepted.review).toMatchObject({
      decision: 'approved',
      actorUserId: OWNER,
      comment: '已核对 diff 与检查结果',
    });
    expect(accepted.allowedActions.cancel).toBe(false);
    await expect(
      service.cancel(THREAD, { reason: 'late' }, OWNER, TENANT),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects, reworks once with prior feedback, then blocks when attempts are exhausted', async () => {
    const { service, harness } = createService();
    await approveAndStart(service);
    const first = await settle(service, 'awaiting_review');
    const rejected = await service.review(
      THREAD,
      {
        candidateDigest: first.candidate!.digest,
        decision: 'rejected',
        comment: '未覆盖错误态',
      },
      OWNER,
      TENANT,
    );
    expect(rejected.status).toBe('rework_required');
    expect(rejected.rework).toMatchObject({
      round: 1,
      maxRounds: 2,
      reason: '未覆盖错误态',
    });
    expect(rejected.allowedActions.rework).toBe(true);
    harness.execute.mockImplementationOnce((task: CodingTask) =>
      Promise.resolve({
        taskId: task.taskId,
        specDigest: task.spec.digest,
        revision: sha256('files-2'),
        changedPaths: ['src/page.ts'],
        selfCheckReports: ['lint:failed; test:passed'],
        checks: [
          {
            name: 'lint',
            status: 'failed',
            command: 'npm run lint',
            exitCode: 1,
            output: 'lint error',
          },
          {
            name: 'test',
            status: 'passed',
            command: 'npm run test',
            exitCode: 0,
            output: 'test ok',
          },
        ],
      }),
    );
    const reworked = await service.rework(
      THREAD,
      { feedback: '补齐错误态并重新跑 lint' },
      OWNER,
      TENANT,
    );
    expect(reworked.status).toBe('coding');
    const blocked = await settle(service, 'blocked');
    expect(blocked.attempt.current).toBe(2);
    expect(blocked.checkDecision).toBe('triage');
    expect(blocked.allowedActions.startCoding).toBe(false);
    expect(blocked.candidates).toHaveLength(2);
    expect(blocked.events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'spec.proposed',
        'spec.approved',
        'coding.started',
        'candidate.registered',
        'checks.completed',
        'review.rejected',
      ]),
    );
    expect(harness.execute).toHaveBeenCalledTimes(2);
    expect(harness.execute.mock.calls[1][0].instruction).toContain(
      '补齐错误态并重新跑 lint',
    );
  });

  it('keeps superseded Spec snapshots for version diff while replacing a cancelled delivery', async () => {
    const { service, store } = createService();
    await service.proposeSpec(THREAD, SPEC_SCOPE, OWNER, TENANT);
    const first = await service.get(THREAD, OWNER, TENANT);
    await store.mutate(THREAD, (current) => ({
      ...current!,
      status: 'cancelled',
    }));
    const next = await service.proposeSpec(
      THREAD,
      { ...SPEC_SCOPE, writePaths: ['src/page.ts'] },
      OWNER,
      TENANT,
    );
    expect(next.specHistory).toHaveLength(1);
    expect(next.specHistory[0]?.spec.digest).toBe(first.spec?.digest);
    expect(next.specHistory[0]?.supersededAt).toBeTruthy();
  });

  it('marks old specs stale when the workflow handoff changes', async () => {
    const { service, workflows } = createService();
    await service.proposeSpec(THREAD, SPEC_SCOPE, OWNER, TENANT);
    const proposed = await service.get(THREAD, OWNER, TENANT);
    await service.approveSpec(
      THREAD,
      { digest: proposed.spec!.digest, decision: 'approved' },
      OWNER,
      TENANT,
    );
    workflows.setRevision(2);
    const stale = await service.get(THREAD, OWNER, TENANT);
    expect(stale.status).toBe('stale');
    expect(stale.stale).toBe(true);
    expect(stale.allowedActions).toMatchObject({
      startCoding: false,
      proposeSpec: true,
    });
    await expect(
      service.startCoding(
        THREAD,
        { specDigest: proposed.spec!.digest },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const next = await service.proposeSpec(
      THREAD,
      { ...SPEC_SCOPE, baseCommit: 'b'.repeat(40) },
      OWNER,
      TENANT,
    );
    expect(next.status).toBe('spec_pending');
    expect(next.revisionNumber).toBe(2);
    expect(next.stale).toBe(false);
  });

  it('cancels an in-flight run without registering a candidate', async () => {
    const { service, harness } = createService();
    harness.hold();
    await approveAndStart(service);
    for (
      let index = 0;
      index < 20 && harness.execute.mock.calls.length === 0;
      index += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(harness.execute).toHaveBeenCalledTimes(1);
    const cancelled = await service.cancel(
      THREAD,
      { reason: '停止此次执行' },
      OWNER,
      TENANT,
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.candidate).toBeNull();
    const after = await service.get(THREAD, OWNER, TENANT);
    expect(after.status).toBe('cancelled');
    expect(after.error).toContain('停止此次执行');
    expect(harness.cancel).toHaveBeenCalled();
  });

  it('replays the same start request without running twice and rejects changed args', async () => {
    const { service, harness } = createService();
    const proposed = await service.proposeSpec(
      THREAD,
      SPEC_SCOPE,
      OWNER,
      TENANT,
    );
    await service.approveSpec(
      THREAD,
      { digest: proposed.spec!.digest, decision: 'approved' },
      OWNER,
      TENANT,
    );
    const requestId = 'e8a8e6d7-5a17-4d6c-930d-7b0a2d9e89d1';
    await service.startCoding(
      THREAD,
      { specDigest: proposed.spec!.digest, requestId },
      OWNER,
      TENANT,
    );
    await settle(service, 'awaiting_review');
    const replay = await service.startCoding(
      THREAD,
      { specDigest: proposed.spec!.digest, requestId },
      OWNER,
      TENANT,
    );
    expect(replay.status).toBe('awaiting_review');
    expect(harness.execute).toHaveBeenCalledTimes(1);
    await expect(
      service.startCoding(
        THREAD,
        { specDigest: 'f'.repeat(64), requestId },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lets a blocked or cancelled approved spec retry until the attempt limit', async () => {
    const { service, harness } = createService();
    await approveAndStart(service);
    await settle(service, 'awaiting_review');
    const first = await service.get(THREAD, OWNER, TENANT);
    await service.review(
      THREAD,
      {
        candidateDigest: first.candidate!.digest,
        decision: 'rejected',
        comment: '需要重做',
      },
      OWNER,
      TENANT,
    );
    const retried = await service.startCoding(
      THREAD,
      {
        specDigest: first.spec!.digest,
        requestId: 'e8a8e6d7-5a17-4d6c-930d-7b0a2d9e89d1',
      },
      OWNER,
      TENANT,
    );
    expect(retried.status).toBe('coding');
    const final = await settle(service, 'awaiting_review');
    expect(final.attempt.current).toBe(2);
    expect(harness.execute).toHaveBeenCalledTimes(2);
    await expect(
      service.startCoding(
        THREAD,
        { specDigest: final.spec!.digest },
        OWNER,
        TENANT,
      ),
    ).rejects.toThrow();
  });

  it('persists a program-validated change plan, initial schedule and structured worker order', async () => {
    const { service } = createService();
    await approveAndStart(service);
    const view = await settle(service, 'awaiting_review');
    expect(view.plan).not.toBeNull();
    expect(view.plan!.tasks.length).toBeGreaterThan(0);
    expect(verifyPlan(view.plan!)).toBe(true);
    expect(view.planSchedule?.waves.length).toBeGreaterThan(0);
    expect(view.planSchedule?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(view.planningError).toBe('');
    expect(view.workerOrder?.specDigest).toBe(view.spec!.digest);
    expect(view.workerOrder?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(view.workerOrder?.allowedTools).toContain('workspace_agent_command');
    expect(view.workerOrder?.budget.maxCalls).toBeGreaterThan(0);
    expect(view.failureTriages).toEqual([]);
  });

  it('applies a supervisor round to a conflict-triggered session without changing delivery review state', async () => {
    const { service, store } = createService();
    await approveAndStart(service);
    const view = await settle(service, 'awaiting_review');
    const started = startSupervisor({
      runId: 'run-supervisor-1',
      signal: { attribution: { category: 'unknown', evidenceConflict: true } },
      policy: {
        maxRounds: 2,
        budget: {
          maxCalls: 4,
          maxTokens: 4000,
          maxDurationMs: 120000,
          maxCostUsd: 0.2,
        },
        executionMode: 'single_executor',
      },
    });
    expect(started.started).toBe(true);
    expect(started.session?.status).toBe('investigating');
    await store.mutate(THREAD, (current) => ({
      ...current!,
      supervisor: {
        trigger: started.trigger,
        session: started.session,
        investigation: started.investigation,
        updatedAt: new Date().toISOString(),
      },
    }));
    const after = await service.applySupervisorRound(
      THREAD,
      {
        findings: [
          {
            findingId: 'finding-1',
            track: 'evidence',
            claim: '两份证据对同一检查结论不一致',
            conclusion: 'conflict',
            evidenceIds: ['evidence-a', 'evidence-b'],
          },
        ],
      },
      OWNER,
      TENANT,
    );
    expect(after.supervisor?.session?.rounds.length).toBe(1);
    expect(after.supervisor?.session?.status).toBe('investigating');
    expect(after.supervisor?.investigation?.readOnly).toBe(true);
    expect(after.status).toBe(view.status);
    expect(after.events.at(-1)?.type).toBe('supervisor.round');
  });

  it('captures LLM token usage from the provider into runtimeUsage and observability', async () => {
    const workflows = createWorkflows();
    const store = new DeliveryStateStore({
      isEnabled: () => false,
    } as never);
    const harness = createHarness();
    const ci = createFakeCi();
    const llm = {
      runWithUsage: jest.fn(
        async (
          onUsage: (usage: {
            inputTokens: number;
            outputTokens: number;
          }) => void,
          callback: () => Promise<unknown>,
        ) => {
          onUsage({ inputTokens: 100, outputTokens: 50 });
          onUsage({ inputTokens: 20, outputTokens: 10 });
          return callback();
        },
      ),
    };
    const service = new ProductionDeliveryService(
      workflows as unknown as ProductionWorkflowService,
      store,
      harness.harness as never,
      undefined,
      ci as never,
      undefined,
      undefined,
      llm as never,
      {
        estimateCostUsd: (input: number, output: number) =>
          Number(((input / 1000) * 0.001 + (output / 1000) * 0.002).toFixed(8)),
      } as never,
    );
    await approveAndStart(service);
    const done = await settle(service, 'awaiting_review');
    expect(done.runtimeUsage).toMatchObject({
      inputTokens: 120,
      outputTokens: 60,
      totalTokens: 180,
      llmCalls: 2,
      tokensCaptured: true,
      costUsd: 0.00024,
    });
    expect(done.workerOrder?.skillVersions[0]).toMatchObject({
      skillId: 'delivery-builder',
      version: '1.0.0',
    });
    const trace = await service.getObservability(THREAD, OWNER, TENANT);
    expect(trace.statistics.invocationCount).toBe(1);
    expect(trace.statistics.totalTokens).toBe(180);
  });

  it('retries a failed independent CI batch locally without rerunning coding', async () => {
    const { service, ci, harness } = createService();
    ci.trigger.mockImplementationOnce(
      async (request: { requiredChecks: string[] }) => ({
        status: 'failed' as const,
        externalRunId: 'fake-ci-failed',
        reports: request.requiredChecks.map((name) => ({
          name,
          status: name === 'test' ? ('failed' as const) : ('passed' as const),
          evidenceId: sha256(`failed-ci-evidence:${name}`),
          recordedAt: new Date().toISOString(),
        })),
      }),
    );
    await approveAndStart(service);
    const failed = await settle(service, 'rework_required');
    expect(failed.ci?.status).toBe('failed');
    expect(failed.allowedActions.retryCi).toBe(true);
    const oldBatch = failed.ci?.batchId;

    ci.trigger.mockImplementation(
      async (request: { requiredChecks: string[] }) => ({
        status: 'passed' as const,
        externalRunId: 'fake-ci-retry',
        reports: request.requiredChecks.map((name) => ({
          name,
          status: 'passed' as const,
          evidenceId: sha256(`retry-ci-evidence:${name}`),
          recordedAt: new Date().toISOString(),
        })),
      }),
    );
    const retried = await service.retryCi(THREAD, OWNER, TENANT);
    expect(['ci_pending', 'awaiting_review']).toContain(retried.status);
    const final = await settle(service, 'awaiting_review');
    expect(final.ci?.status).toBe('passed');
    expect(final.ci?.batchId).not.toBe(oldBatch);
    expect(final.candidate?.digest).toBe(failed.candidate?.digest);
    expect(harness.execute).toHaveBeenCalledTimes(1);
    expect(
      final.events.some((event) => event.type === 'ci.retry_requested'),
    ).toBe(true);
    expect(final.allowedActions.retryCi).toBe(false);
  });

  it('pauses an in-flight run, resumes the same attempt and still requires independent CI', async () => {
    const { service, harness, workflows, store, ci } = createService();
    harness.hold();
    await approveAndStart(service);
    for (
      let index = 0;
      index < 20 && harness.execute.mock.calls.length === 0;
      index += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const paused = await service.pause(THREAD, OWNER, TENANT);
    expect(paused.status).toBe('paused');
    expect(paused.allowedActions.resume).toBe(true);
    expect(paused.allowedActions.pause).toBe(false);
    expect(paused.candidate).toBeNull();
    await expect(
      service.startCoding(
        THREAD,
        { specDigest: paused.spec!.digest },
        OWNER,
        TENANT,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const fresh = createHarness();
    const resumedService = new ProductionDeliveryService(
      workflows as unknown as ProductionWorkflowService,
      store,
      fresh.harness as never,
      undefined,
      ci as never,
    );
    const resumed = await resumedService.resume(THREAD, OWNER, TENANT);
    expect(['coding', 'ci_pending', 'awaiting_review']).toContain(
      resumed.status,
    );
    const final = await settle(resumedService, 'awaiting_review');
    expect(final.attempt.current).toBe(1);
    expect(final.ci?.status).toBe('passed');
    expect(final.candidate?.digest).toBeTruthy();
  });
});
