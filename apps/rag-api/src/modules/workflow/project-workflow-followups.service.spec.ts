import { ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { GeneratedArtifactEntity } from '../../providers/db/entities/generated-artifact.entity';
import { ProductionWorkflowRevision } from './production-workflow.revision';
import type { ProductionWorkflowStateType } from './production-workflow.state';
import type { FollowupWorkflowDispatchInput } from './workflow-dispatch-contract';
import {
  planFollowup,
  ProjectWorkflowFollowupsService,
} from './project-workflow-followups.service';

const actor = { userId: 'worker', tenantId: 'tenant-a' };
const project = 'active-project';
const thread = 'production-thread';
const input = {
  requestId: 'bef23512-75f9-4d8c-844d-075a02bffebb',
  brief: '在已有 API 加入分页。',
  changedRoles: ['backend' as const],
};

function setup() {
  const actions = new Map<string, AgentActionEntity>();
  const qb = () => {
    let prefix = '';
    let requestedId: string | undefined;
    let tenant = '';
    let runId = '';
    const rows = () =>
      [...actions.values()].filter(
        (row) =>
          row.tenantId === tenant &&
          row.runId === runId &&
          !!row.input?.startsWith(prefix.slice(0, -1)) &&
          (!requestedId || row.id === requestedId),
      );
    class Builder {
      where = jest.fn(
        (_where: string, args: { tenant: string; runId: string }): Builder => {
          tenant = args.tenant;
          runId = args.runId;
          return this;
        },
      );
      andWhere = jest.fn(
        (_where: string, args: { prefix?: string; id?: string }): Builder => {
          if (args.prefix) prefix = args.prefix;
          if (args.id) requestedId = args.id;
          return this;
        },
      );
      setLock = jest.fn((): Builder => this);
      orderBy = jest.fn((): Builder => this);
      take = jest.fn((): Builder => this);
      getMany = jest.fn(() => Promise.resolve(rows()));
      getCount = jest.fn(() => Promise.resolve(rows().length));
      getOne = jest.fn(() => Promise.resolve(rows()[0]));
    }
    return new Builder();
  };
  const actionRepository = {
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(actions.get(id)),
    ),
    create: (value: AgentActionEntity) => value,
    save: jest.fn((value: AgentActionEntity) => {
      actions.set(value.id, value);
      return Promise.resolve(value);
    }),
    createQueryBuilder: qb,
  };
  const taskRepository = {
    find: jest.fn().mockResolvedValue([
      {
        id: 'backend-task',
        role: 'backend',
        runId: 'original-run',
        status: 'completed',
        taskType: 'workflow_role',
      },
      {
        id: 'qa-task',
        role: 'qa',
        runId: 'newer-run',
        status: 'pending',
        taskType: 'workflow_role',
      },
    ]),
  };
  const artifactRepository = {
    find: jest.fn().mockResolvedValue([
      {
        id: 'product-approved',
        metadata: JSON.stringify({ revision: 2, reviewStatus: 'approved' }),
      },
    ]),
  };
  const manager = {
    getRepository: (entity: unknown) =>
      entity === AgentActionEntity
        ? actionRepository
        : entity === GeneratedArtifactEntity
          ? artifactRepository
          : taskRepository,
  } as unknown as EntityManager;
  const db = {
    manager,
    transaction: (run: (manager: EntityManager) => Promise<unknown>) =>
      run(manager),
  } as unknown as DataSource;
  const projects = {
    latestWorkflowRun: jest.fn().mockResolvedValue({ runId: 'original-run' }),
  };
  const state = {
    runId: 'original-run',
    revisionNumber: 3,
    status: 'completed',
    selectedRoles: ['product', 'backend', 'frontend', 'qa'],
    results: {
      product: {
        reviewStatus: 'approved',
        revision: 2,
        generatedArtifact: { id: 'product-approved' },
      },
      backend: { reviewStatus: 'approved' },
      frontend: { reviewStatus: 'approved' },
    },
  };
  const workflow = { status: jest.fn(() => Promise.resolve(state)) };
  const artifacts = {
    listStudioVersions: jest.fn().mockResolvedValue([
      {
        id: 'api-zip',
        title: '后台 v1',
        status: 'ready',
        metadata: { target: 'nestjs-api' },
      },
      { id: 'unknown', title: '无岗位标记', status: 'ready' },
    ]),
  };
  const events = { emitInTransaction: jest.fn().mockResolvedValue(undefined) };
  const service = new ProjectWorkflowFollowupsService(
    db,
    projects as never,
    workflow as never,
    artifacts as never,
    events as never,
  );
  return {
    service,
    state,
    projects,
    actionRepository,
    artifactRepository,
    events,
  };
}

describe('project workflow follow-up', () => {
  it('resumes an interrupted worker checkpoint and ignores terminal redelivery', async () => {
    const product = {
      reviewStatus: 'approved',
      revision: 2,
      generatedArtifact: { id: 'approved' },
    };
    let state = {
      status: 'completed',
      runId: 'run-1',
      revisionNumber: 3,
      selectedRoles: ['product', 'backend'],
      results: { product },
    } as unknown as ProductionWorkflowStateType;
    const updateState = jest.fn(
      (_config: object, seed: Partial<ProductionWorkflowStateType>) => {
        state = {
          ...state,
          ...seed,
          results: { ...state.results, ...seed.results },
        };
        return Promise.resolve();
      },
    );
    let interrupted = false;
    const runUntilSettled = jest.fn(() => {
      state.stepCount = 1;
      if (!interrupted) {
        interrupted = true;
        return Promise.reject(new Error('worker interrupted'));
      }
      state.status = 'completed';
      return Promise.resolve(state);
    });
    const reopen = jest.fn().mockResolvedValue(undefined);
    const readArtifact = jest.fn().mockResolvedValue({
      artifact: {
        kind: 'markdown',
        metadata: { reviewStatus: 'approved', revision: 2 },
      },
    });
    const worker = new ProductionWorkflowRevision({
      state: { getOwnedState: () => Promise.resolve(state), runUntilSettled },
      app: { updateState },
      artifacts: { getFileOwned: readArtifact },
      agentRuns: { finish: reopen },
      events: {
        config: () => ({}),
        view: () => ({}),
        emitWorkflowState: () => Promise.resolve(),
        saveWorkflowIndex: () => Promise.resolve(),
      },
    } as never);
    const plan: FollowupWorkflowDispatchInput = {
      followupId: 'e'.repeat(64),
      runId: 'run-1',
      baseRevision: 3,
      executionBatches: [['backend']],
      reusable: [{ role: 'product', artifactId: 'approved' }],
      brief: 'Update only the backend.',
    };
    const execute = () =>
      worker.runFollowup('thread', 'owner', 'tenant', plan, false);
    await expect(execute()).rejects.toThrow('worker interrupted');
    await execute();
    await execute();
    expect(updateState).toHaveBeenCalledTimes(1);
    expect(readArtifact).toHaveBeenCalledTimes(1);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(runUntilSettled).toHaveBeenCalledTimes(2);
    expect(state).toMatchObject({
      revisionNumber: 4,
      completedRoles: ['product'],
      results: { product },
    });
  });

  it('traverses a backend dependency even when frontend precedes backend in the declared role list', () => {
    const steps = planFollowup(
      ['product', 'backend', 'frontend', 'qa'],
      ['product'],
    );
    expect(
      steps.filter((step) => step.affected).map((step) => step.role),
    ).toEqual(['product', 'frontend', 'backend', 'qa']);
    expect(() => planFollowup(['product'], ['design'])).toThrow(
      ConflictException,
    );
  });

  it('reuses the exact approved artifact and schedules a missing dependency before its consumers', async () => {
    const { service, artifactRepository } = setup();
    const original = await service.propose(actor, project, thread, input);
    expect(original.preview.executionBatches).toEqual([
      ['backend'],
      ['frontend'],
      ['qa'],
    ]);
    expect(
      original.preview.roles.find(({ role }) => role === 'product'),
    ).toMatchObject({
      reusable: true,
      reuseArtifactId: 'product-approved',
    });
    artifactRepository.find.mockResolvedValue([]);
    await expect(
      service.decide(actor, project, thread, original.id, {
        decision: 'confirm',
        planHash: original.planHash,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    const updated = await service.propose(actor, project, thread, {
      ...input,
      requestId: '109ebabb-d410-4776-91ce-b71eaedeb885',
    });
    expect(updated.preview.executionBatches).toEqual([
      ['product'],
      ['backend'],
      ['frontend'],
      ['qa'],
    ]);
    expect(
      updated.preview.roles.find(({ role }) => role === 'product'),
    ).toMatchObject({
      affected: true,
      reusable: false,
      reuseArtifactId: null,
    });
  });

  it('persists the original run, request version and diff; accepts only a current exact preview', async () => {
    const { service, state, projects, actionRepository } = setup();
    const first = await service.propose(actor, project, thread, input);
    expect(first).toMatchObject({
      projectId: project,
      threadId: thread,
      submittedBy: actor.userId,
      version: 1,
      baseRevision: 3,
      runId: 'original-run',
      status: 'pending',
      preview: {
        roles: [
          { role: 'product', affected: false, reusable: true, tasks: [] },
          { role: 'frontend', affected: true, dependsOn: ['backend'] },
          {
            role: 'backend',
            affected: true,
            tasks: [{ id: 'backend-task', status: 'completed' }],
          },
          { role: 'qa', affected: true, tasks: [] },
        ],
        artifacts: [
          { id: 'api-zip', disposition: 'review_required' },
          { id: 'unknown', disposition: 'unclassified' },
        ],
      },
    });
    expect(projects.latestWorkflowRun).toHaveBeenCalledWith(
      actor,
      project,
      thread,
      true,
      expect.anything(),
    );
    expect(await service.propose(actor, project, thread, input)).toEqual(first);
    await expect(
      service.propose(actor, project, thread, {
        ...input,
        brief: '不同的需求',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(actionRepository.save).toHaveBeenCalledTimes(1);

    const confirm = { decision: 'confirm' as const, planHash: first.planHash };
    await expect(
      service.decide(actor, 'other-project', thread, first.id, confirm),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.decide(actor, project, thread, first.id, {
        ...confirm,
        planHash: '0'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    state.revisionNumber++;
    await expect(
      service.decide(actor, project, thread, first.id, confirm),
    ).rejects.toBeInstanceOf(ConflictException);
    const second = await service.propose(actor, project, thread, {
      ...input,
      requestId: '109ebabb-d410-4776-91ce-b71eaedeb885',
    });
    expect(second.version).toBe(2);
    const cancellation = {
      decision: 'cancel' as const,
      planHash: first.planHash,
    };
    await expect(
      service.decide(actor, project, thread, first.id, cancellation),
    ).resolves.toMatchObject({ status: 'cancelled' });
    await expect(
      service.decide(actor, project, thread, second.id, {
        ...confirm,
        planHash: second.planHash,
      }),
    ).resolves.toMatchObject({ status: 'confirmed' });
    expect(
      (await service.list(actor, project, thread)).items.map(
        (entry) => entry.status,
      ),
    ).toEqual(['cancelled', 'confirmed']);
    expect(await service.list(actor, 'other-project', thread)).toEqual({
      items: [],
      nextCursor: null,
      selectedRoles: state.selectedRoles,
    });
  });
});
