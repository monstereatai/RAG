import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, In, Not, type EntityManager } from 'typeorm';
import { z } from 'zod';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentTaskEntity } from '../../providers/db/entities/agent-task.entity';
import { GeneratedArtifactEntity } from '../../providers/db/entities/generated-artifact.entity';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { BusinessProjectsService } from '../enterprise-collaboration/business-projects.service';
import type { CollaborationActor } from '../enterprise-collaboration/collaboration-access.service';
import {
  buildProductionExecutionBatches,
  dependenciesForProductionRole,
} from './production-workflow.plan';
import { ProductionWorkflowService } from './production-workflow.service';
import type { ProductionWorkflowJob } from './production-workflow-queue.service';
import { WORKFLOW_DISPATCH_REQUESTED_EVENT } from './workflow-dispatch-contract';
import {
  PRODUCTION_ROLES,
  type ProductionRole,
} from './production-workflow.state';

const actionName = 'project_workflow_followup';
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const role = z.enum(PRODUCTION_ROLES);
export const followupRequest = z
  .object({
    requestId: z.uuid(),
    brief: z.string().trim().min(1).max(12_000),
    changedRoles: z
      .array(role)
      .min(1)
      .max(PRODUCTION_ROLES.length)
      .refine((roles) => new Set(roles).size === roles.length, '岗位不能重复'),
  })
  .strict();
export const followupDecision = z
  .object({
    decision: z.enum(['confirm', 'cancel']),
    planHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
type Request = z.infer<typeof followupRequest>;

export function planFollowup(
  selected: ProductionRole[],
  changed: ProductionRole[],
  unavailable: ReadonlySet<ProductionRole> = new Set(),
) {
  if (changed.some((item) => !selected.includes(item))) {
    throw new ConflictException('追加需求包含原工作流未选择的岗位');
  }
  const affected = new Set(changed);
  const ordered = buildProductionExecutionBatches(selected).flat();
  const unusable = new Set(unavailable);
  for (const item of ordered) {
    if (
      dependenciesForProductionRole(item, selected).some((parent) =>
        unusable.has(parent),
      )
    ) {
      unusable.add(item);
    }
  }
  let size = 0;
  while (size !== affected.size) {
    size = affected.size;
    for (const item of ordered) {
      const parents = dependenciesForProductionRole(item, selected);
      if (parents.some((parent) => affected.has(parent))) affected.add(item);
      if (affected.has(item)) {
        for (const parent of parents) {
          if (unusable.has(parent)) affected.add(parent);
        }
      }
    }
  }
  return PRODUCTION_ROLES.filter((item) => selected.includes(item)).map(
    (item) => ({
      role: item,
      affected: affected.has(item),
      reusable: !affected.has(item) && !unusable.has(item),
      dependsOn: dependenciesForProductionRole(item, selected),
    }),
  );
}

type Preview = Awaited<ReturnType<ProjectWorkflowFollowupsService['preview']>>;
type StoredRequest = Request & {
  projectId: string;
  threadId: string;
  submittedBy: string;
  version: number;
  baseRevision: number;
  preview: Preview;
  planHash: string;
};

const artifactRole = (target: unknown): ProductionRole | undefined => {
  switch (target) {
    case 'activity-schema':
    case 'dashboard-schema':
    case 'vue-page':
    case 'vue-dashboard':
    case 'react-page':
    case 'react-dashboard':
      return 'frontend';
    case 'nestjs-api':
      return 'backend';
  }
};

@Injectable()
export class ProjectWorkflowFollowupsService {
  constructor(
    private readonly db: DataSource,
    private readonly projects: BusinessProjectsService,
    private readonly workflows: ProductionWorkflowService,
    private readonly artifacts: ArtifactsService,
    private readonly events: DomainEventsService,
  ) {}

  async propose(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    input: Request,
  ) {
    return this.db.transaction(async (manager) => {
      const { runId } = await this.projects.latestWorkflowRun(
        actor,
        projectId,
        threadId,
        true,
        manager,
      );
      const id = digest([actor.tenantId, projectId, threadId, input.requestId]);
      const repo = manager.getRepository(AgentActionEntity);
      const existing = await repo.findOneBy({
        id,
        tenantId: actor.tenantId,
        name: actionName,
      });
      const changedRoles = PRODUCTION_ROLES.filter((item) =>
        input.changedRoles.includes(item),
      );
      if (existing) {
        const record = this.request(existing);
        if (
          record.brief !== input.brief ||
          digest(record.changedRoles) !== digest(changedRoles)
        ) {
          throw new ConflictException('请求编号已用于其他追加需求');
        }
        return this.view(existing);
      }
      const preview = await this.preview(
        manager,
        actor,
        threadId,
        runId,
        changedRoles,
      );
      const version =
        1 +
        (await this.scoped(
          manager,
          actor,
          projectId,
          threadId,
          runId,
        ).getCount());
      const record: StoredRequest = {
        projectId,
        threadId,
        submittedBy: actor.userId,
        ...input,
        changedRoles,
        version,
        baseRevision: preview.baseRevision,
        preview,
        planHash: digest(preview),
      };
      const saved = await repo.save(
        repo.create({
          id,
          tenantId: actor.tenantId,
          runId,
          name: actionName,
          actionType: 'planning',
          status: 'waiting_approval',
          requiresApproval: true,
          input: JSON.stringify(record),
        }),
      );
      return this.view(saved);
    });
  }

  async list(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    cursor?: string,
  ) {
    const { runId } = await this.projects.latestWorkflowRun(
      actor,
      projectId,
      threadId,
    );
    const query = this.scoped(
      this.db.manager,
      actor,
      projectId,
      threadId,
      runId,
    );
    if (cursor) query.andWhere('action.id < :cursor', { cursor });
    const rows = await query.orderBy('action.id', 'DESC').take(31).getMany();
    const state = await this.workflows.status(
      threadId,
      actor.userId,
      actor.tenantId,
    );
    return {
      items: rows.slice(0, 30).map((item) => this.view(item)),
      nextCursor: rows[30] ? rows[29].id : null,
      selectedRoles:
        state.runId === runId && state.status === 'completed'
          ? state.selectedRoles
          : [],
    };
  }

  async decide(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    id: string,
    input: z.infer<typeof followupDecision>,
  ) {
    return this.db.transaction(async (manager) => {
      const { runId } = await this.projects.latestWorkflowRun(
        actor,
        projectId,
        threadId,
        true,
        manager,
      );
      const action = await this.scoped(
        manager,
        actor,
        projectId,
        threadId,
        runId,
      )
        .andWhere('action.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!action) throw new NotFoundException('追加需求不可访问');
      const record = this.request(action);
      if (input.planHash !== record.planHash)
        throw new ConflictException('差异计划已经变更');
      const status = input.decision === 'confirm' ? 'success' : 'skipped';
      if (action.status === status) return this.view(action);
      if (action.status !== 'waiting_approval')
        throw new ConflictException('追加需求已有决定');
      if (
        input.decision === 'confirm' &&
        digest(
          await this.preview(
            manager,
            actor,
            threadId,
            runId,
            record.changedRoles,
          ),
        ) !== record.planHash
      ) {
        throw new ConflictException('原工作流有更新，请重新创建差异计划');
      }
      if (input.decision === 'confirm') {
        const job: ProductionWorkflowJob = {
          id: `production-workflow-followup-${id.slice(0, 32)}`,
          operation: 'followup',
          threadId,
          tenantId: actor.tenantId,
          userId: actor.userId,
          dto: {
            followupId: id,
            runId,
            baseRevision: record.baseRevision,
            brief: record.brief,
            executionBatches: record.preview.executionBatches,
            reusable: record.preview.roles
              .filter((step) => step.reusable)
              .map((step) => ({
                role: step.role,
                artifactId: step.reuseArtifactId,
              })),
          },
        };
        await this.events.emitInTransaction(
          manager,
          {
            eventType: WORKFLOW_DISPATCH_REQUESTED_EVENT,
            aggregateType: 'production_workflow',
            aggregateId: threadId,
            tenantId: actor.tenantId,
            idempotencyKey: `workflow-followup:${digest([actor.tenantId, runId, record.baseRevision])}`,
            payload: { job },
          },
          { rejectExisting: true },
        );
      }
      action.status = status;
      action.approvedBy = status === 'success' ? actor.userId : null;
      action.output = JSON.stringify({
        decision: input.decision,
        by: actor.userId,
        at: new Date().toISOString(),
      });
      return this.view(
        await manager.getRepository(AgentActionEntity).save(action),
      );
    });
  }

  private async preview(
    manager: EntityManager,
    actor: CollaborationActor,
    threadId: string,
    runId: string,
    changed: ProductionRole[],
  ) {
    const state = await this.workflows.status(
      threadId,
      actor.userId,
      actor.tenantId,
    );
    if (state.runId !== runId || state.status !== 'completed') {
      throw new ConflictException('原工作流尚未完成或已经更新');
    }
    const referenced = state.selectedRoles.flatMap((role) => {
      const id = state.results[role]?.generatedArtifact?.id;
      return id ? [id] : [];
    });
    const available = referenced.length
      ? await manager.getRepository(GeneratedArtifactEntity).find({
          select: { id: true, metadata: true },
          where: {
            id: In(referenced),
            tenantId: actor.tenantId,
            ownerUserId: actor.userId,
            threadId,
            status: 'ready',
            objectKey: Not(''),
            contentType: Not(''),
          },
        })
      : [];
    const approvedArtifacts = new Map(
      available.flatMap(({ id, metadata }) => {
        try {
          const value = JSON.parse(metadata ?? '{}') as {
            revision?: number;
            reviewStatus?: string;
          };
          return value.reviewStatus === 'approved'
            ? [[id, value.revision] as const]
            : [];
        } catch {
          return [];
        }
      }),
    );
    const unavailable = new Set(
      state.selectedRoles.filter((role) => {
        const result = state.results[role];
        if (result?.reviewStatus !== 'approved') return true;
        const id = result.generatedArtifact?.id;
        return (
          !!id &&
          (!approvedArtifacts.has(id) ||
            approvedArtifacts.get(id) !== result.revision)
        );
      }),
    );
    const roles = planFollowup(state.selectedRoles, changed, unavailable);
    const affected = new Set(
      roles.filter((step) => step.affected).map((step) => step.role),
    );
    const batches = buildProductionExecutionBatches(state.selectedRoles)
      .map((batch) => batch.filter((role) => affected.has(role)))
      .filter((batch) => batch.length > 0);
    const [tasks, artifacts] = await Promise.all([
      manager.getRepository(AgentTaskEntity).find({
        where: {
          tenantId: actor.tenantId,
          ownerUserId: actor.userId,
          threadId,
        },
        select: {
          id: true,
          role: true,
          runId: true,
          status: true,
          taskType: true,
          outputArtifactId: true,
        },
        order: { id: 'ASC' },
      }),
      this.artifacts.listStudioVersions(actor.userId, threadId, {
        tenantId: actor.tenantId,
        manager,
      }),
    ]);
    const currentTasks = tasks.filter(
      (task) => task.taskType === 'coding_task' || task.runId === runId,
    );
    return {
      baseRevision: state.revisionNumber,
      executionBatches: batches,
      roles: roles.map((step) => ({
        ...step,
        reuseArtifactId: step.reusable
          ? (state.results[step.role]?.generatedArtifact?.id ?? null)
          : null,
        tasks: currentTasks
          .filter((task) => task.role === step.role)
          .map(({ id, status }) => ({ id, status })),
      })),
      artifacts: artifacts
        .filter((item) => item.status === 'ready')
        .map((item) => {
          const linkedRoles = currentTasks
            .filter((task) => task.outputArtifactId === item.id)
            .map((task) => task.role);
          const ownerRole = artifactRole(item.metadata?.target);
          const applicable = roles.filter(
            (step) =>
              linkedRoles.includes(step.role) || ownerRole === step.role,
          );
          return {
            id: item.id,
            title: item.title,
            disposition: applicable.some((step) => step.affected)
              ? 'review_required'
              : applicable.length && applicable.every((step) => step.reusable)
                ? 'reuse_candidate'
                : 'unclassified',
          };
        })
        .sort((left, right) => left.id.localeCompare(right.id)),
    };
  }

  private scoped(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    runId: string,
  ) {
    const prefix = JSON.stringify({
      projectId,
      threadId,
      submittedBy: actor.userId,
    })
      .slice(0, -1)
      .replace(/[!%_]/g, '!$&');
    return manager
      .getRepository(AgentActionEntity)
      .createQueryBuilder('action')
      .where(
        'action.tenantId = :tenant AND action.runId = :runId AND action.name = :name',
        { tenant: actor.tenantId, runId, name: actionName },
      )
      .andWhere("action.input LIKE :prefix ESCAPE '!'", {
        prefix: prefix + ',%',
      });
  }

  private request(action: AgentActionEntity) {
    return JSON.parse(action.input ?? '{}') as StoredRequest;
  }

  private view(action: AgentActionEntity) {
    return {
      ...this.request(action),
      id: action.id,
      runId: action.runId,
      status:
        action.status === 'success'
          ? 'confirmed'
          : action.status === 'skipped'
            ? 'cancelled'
            : 'pending',
      decision: action.output ? (JSON.parse(action.output) as unknown) : null,
      createdAt: action.createdAt,
    };
  }
}
