import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { z } from 'zod';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { ObjectStorageProvider } from '../../providers/object-storage/object-storage.provider';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { BusinessProjectsService } from '../enterprise-collaboration/business-projects.service';
import type { CollaborationActor } from '../enterprise-collaboration/collaboration-access.service';
import {
  parseCollaborationInput,
  resourceId,
} from '../enterprise-collaboration/collaboration.dto';
import { ProductionArtifactStudioService } from './production-artifact-studio.service';
import {
  PRODUCTION_ARTIFACT_TARGETS,
  type ProductionArtifactTarget,
} from './production-artifact-studio.shared';

const targetType = z.enum(PRODUCTION_ARTIFACT_TARGETS);
const actionName = 'project_artifact_version';
const approvalLifetime = 24 * 60 * 60 * 1_000;
const identity = z.object({
  projectId: resourceId,
  threadId: resourceId,
  requester: resourceId,
  artifactId: resourceId,
  headId: resourceId,
  target: targetType,
  requestHash: z.string().length(64),
  payloadHash: z.string().length(64),
  expiresAt: z.number().int(),
});
const candidate = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('restore'), diff: z.array(z.unknown()) }),
  z.object({
    operation: z.literal('schema'),
    schema: z.record(z.string(), z.unknown()),
    diff: z.array(z.unknown()),
  }),
  z.object({
    operation: z.literal('code'),
    files: z.record(z.string(), z.string()),
    instruction: z.string(),
    diff: z.array(z.unknown()),
  }),
]);
type Candidate = z.infer<typeof candidate>;
type Identity = z.infer<typeof identity>;
type Result = {
  decision: 'approved' | 'rejected';
  reason: string;
  reviewer: string;
  decidedAt: number;
  artifactId?: string;
};

@Injectable()
export class ProjectArtifactVersionsService {
  constructor(
    private readonly db: DataSource,
    private readonly projects: BusinessProjectsService,
    private readonly studio: ProductionArtifactStudioService,
    private readonly artifacts: ArtifactsService,
    private readonly storage: ObjectStorageProvider,
  ) {}

  async list(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    cursor?: string,
  ) {
    await this.projects.latestWorkflowRun(actor, projectId, threadId);
    const versions = (
      await this.artifacts.listStudioVersions(actor.userId, threadId, {
        tenantId: actor.tenantId,
        manager: this.db.manager,
      })
    ).sort(
      (a, b) =>
        (Number(b.metadata?.version) || 0) - (Number(a.metadata?.version) || 0),
    );
    const targets = new Set<ProductionArtifactTarget>();
    const artifacts = versions.flatMap((item) => {
      const target = targetType.safeParse(item.metadata?.target).data;
      if (!target || item.status !== 'ready') return [];
      const current = !targets.has(target);
      targets.add(target);
      return [
        {
          id: item.id,
          title: item.title,
          target,
          current,
          version: Number(item.metadata?.version) || null,
          canEdit: current && target !== 'nestjs-api',
        },
      ];
    });
    const prefix = JSON.stringify({ projectId, threadId })
      .slice(0, -1)
      .replace(/[!%_]/g, '!$&');
    const query = this.db
      .getRepository(AgentActionEntity)
      .createQueryBuilder('action')
      .innerJoin(
        AgentRunEntity,
        'run',
        'run.id = action.runId AND run.tenantId = action.tenantId',
      )
      .where(
        'action.name = :name AND action.tenantId = :tenantId AND run.userId = :userId AND run.threadId = :threadId',
        { name: actionName, ...actor, threadId },
      )
      .andWhere("action.input LIKE :prefix ESCAPE '!'", {
        prefix: prefix + ',%',
      });
    if (cursor) query.andWhere('action.id < :cursor', { cursor });
    const rows = await query.orderBy('action.id', 'DESC').take(31).getMany();
    return {
      artifacts,
      proposals: rows
        .slice(0, 30)
        .map((action) =>
          this.summary(action, this.scope(action, actor, projectId, threadId)),
        ),
      nextCursor: rows.length > 30 ? rows[29].id : null,
    };
  }

  async propose(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    input: {
      requestId: string;
      artifactId: string;
      operation: 'edit' | 'restore';
      instruction?: string;
    },
  ) {
    await this.projects.latestWorkflowRun(actor, projectId, threadId, true);
    const actionId = this.hash(
      JSON.stringify([
        actionName,
        actor.tenantId,
        actor.userId,
        projectId,
        input.requestId,
      ]),
    );
    const requestHash = this.hash(
      JSON.stringify([
        threadId,
        input.artifactId,
        input.operation,
        input.instruction,
      ]),
    );
    const repo = this.db.getRepository(AgentActionEntity);
    const previous = await repo.findOneBy({
      id: actionId,
      name: actionName,
      tenantId: actor.tenantId,
    });
    if (previous) return this.accepted(previous, requestHash);

    const base = await this.artifacts.getStudioVersion(
      input.artifactId,
      actor.userId,
      threadId,
    );
    if (base.tenantId !== actor.tenantId || base.status !== 'ready')
      throw new NotFoundException('产物不可访问');
    const target = this.target(base.metadata);
    const head = await this.head(actor, threadId, target, this.db.manager);
    if (!head || (input.operation === 'edit' && base.id !== head.id)) {
      throw new ConflictException('请从当前产物版本发起修改');
    }
    const draft = await this.prepare(
      actor,
      threadId,
      base.id,
      head.id,
      target,
      input,
    );
    const payload = JSON.stringify(draft);
    const payloadHash = this.hash(payload);

    return this.db.transaction(async (manager) => {
      const run = await this.projects.latestWorkflowRun(
        actor,
        projectId,
        threadId,
        true,
        manager,
      );
      const actions = manager.getRepository(AgentActionEntity);
      const existing = await actions.findOneBy({ id: actionId });
      if (existing) return this.accepted(existing, requestHash);
      await this.assertHead(actor, threadId, target, head.id, manager);
      await this.storage.putObject({
        key: this.key(actionId, payloadHash),
        contentType: 'application/json',
        body: Buffer.from(payload),
      });
      const record: Identity = {
        projectId,
        threadId,
        target,
        artifactId: base.id,
        headId: head.id,
        requester: actor.userId,
        requestHash,
        payloadHash,
        expiresAt: Date.now() + approvalLifetime,
      };
      const action = await actions.save(
        actions.create({
          id: actionId,
          runId: run.runId,
          tenantId: actor.tenantId,
          name: actionName,
          actionType: 'artifact_version',
          status: 'waiting_approval',
          riskLevel: 'medium',
          requiresApproval: true,
          input: JSON.stringify(record),
        }),
      );
      return this.view(action, record, draft);
    });
  }

  async get(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    id: string,
  ) {
    await this.projects.latestWorkflowRun(actor, projectId, threadId);
    const action = await this.db
      .getRepository(AgentActionEntity)
      .findOneBy({ id, tenantId: actor.tenantId, name: actionName });
    const record = this.scope(action, actor, projectId, threadId);
    return this.view(action!, record, await this.readDraft(id, record));
  }

  async decide(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    id: string,
    decision: 'approved' | 'rejected',
    reason: string,
  ) {
    if (decision === 'rejected' && !reason)
      throw new BadRequestException('请填写驳回原因');
    return this.db.transaction(async (manager) => {
      const run = await this.projects.latestWorkflowRun(
        actor,
        projectId,
        threadId,
        true,
        manager,
      );
      const actions = manager.getRepository(AgentActionEntity);
      const action = await actions.findOne({
        where: { id, tenantId: actor.tenantId, name: actionName },
        lock: { mode: 'pessimistic_write' },
      });
      const record = this.scope(action, actor, projectId, threadId);
      if (action!.output) {
        const result = JSON.parse(action!.output) as Result;
        if (result.decision !== decision || result.reason !== reason)
          throw new ConflictException('该版本提议已经处理');
        return { id, ...result };
      }
      if (record.expiresAt <= Date.now())
        throw new ConflictException('版本提议已过期');
      if (run.runId !== action!.runId)
        throw new ConflictException('工作流运行已变更，请重新生成版本提议');
      const result: Result = {
        decision,
        reason,
        reviewer: actor.userId,
        decidedAt: Date.now(),
      };
      if (decision === 'approved') {
        await this.assertHead(
          actor,
          threadId,
          record.target,
          record.headId,
          manager,
        );
        const draft = await this.readDraft(id, record);
        result.artifactId = await this.apply(actor, record, draft, manager);
      }
      await actions.update(id, {
        status: decision === 'approved' ? 'success' : 'skipped',
        approvedBy: decision === 'approved' ? actor.userId : null,
        output: JSON.stringify(result),
      });
      return { id, ...result };
    });
  }

  private async prepare(
    actor: CollaborationActor,
    threadId: string,
    artifactId: string,
    headId: string,
    target: ProductionArtifactTarget,
    input: {
      operation: 'edit' | 'restore';
      instruction?: string;
    },
  ): Promise<Candidate> {
    if (input.operation === 'restore') {
      return {
        operation: 'restore',
        diff: await this.restoreDiff(actor, threadId, artifactId, headId),
      };
    }
    if (!input.instruction) throw new BadRequestException('请填写修改要求');
    if (target === 'activity-schema' || target === 'dashboard-schema') {
      const draft = await this.studio.proposeEdit(
        threadId,
        actor.userId,
        target,
        artifactId,
        input.instruction,
      );
      return { operation: 'schema', schema: draft.schema, diff: draft.diff };
    }
    const draft = await this.studio.proposeCodeEdit(
      threadId,
      actor.userId,
      artifactId,
      input.instruction,
    );
    return {
      operation: 'code',
      files: draft.files,
      instruction: input.instruction,
      diff: draft.diff,
    };
  }

  private async restoreDiff(
    actor: CollaborationActor,
    threadId: string,
    artifactId: string,
    headId: string,
  ) {
    const [baseline, selected] = await Promise.all([
      this.studio.source(threadId, actor.userId, headId),
      this.studio.source(threadId, actor.userId, artifactId),
    ]);
    if (baseline.kind === 'json' && selected.kind === 'json') {
      return baseline.sourceText === selected.sourceText
        ? []
        : [
            {
              path: '$',
              before: baseline.sourceText,
              after: selected.sourceText,
            },
          ];
    }
    return [
      ...new Set([
        ...Object.keys(baseline.files),
        ...Object.keys(selected.files),
      ]),
    ]
      .filter((path) => baseline.files[path] !== selected.files[path])
      .map((path) => ({
        path,
        before: baseline.files[path] ?? null,
        after: selected.files[path] ?? null,
      }));
  }

  private async apply(
    actor: CollaborationActor,
    record: Identity,
    draft: Candidate,
    manager: EntityManager,
  ) {
    const { threadId, artifactId, target } = record;
    const scope = { tenantId: actor.tenantId, manager };
    const source = await this.artifacts.getStudioVersion(
      artifactId,
      actor.userId,
      threadId,
      scope,
    );
    if (
      source.tenantId !== actor.tenantId ||
      source.status !== 'ready' ||
      this.target(source.metadata) !== target
    )
      throw new ConflictException('提议引用的产物已不可用');
    if (draft.operation === 'schema') {
      if (target !== 'activity-schema' && target !== 'dashboard-schema')
        throw new ConflictException('产物类型已变更');
      const result = await this.studio.applyEdit(
        threadId,
        actor.userId,
        actor.tenantId,
        {
          target,
          baseArtifactId: artifactId,
          schema: draft.schema,
        },
        scope,
      );
      return result.schema.id;
    }
    if (draft.operation === 'code') {
      const result = await this.studio.applyCodeEdit(
        threadId,
        actor.userId,
        actor.tenantId,
        {
          baseArtifactId: artifactId,
          files: draft.files,
          instruction: draft.instruction,
        },
        scope,
      );
      return result.artifact.id;
    }
    if (source.kind === 'json')
      return (
        await this.studio.restore(
          threadId,
          actor.userId,
          actor.tenantId,
          artifactId,
          { ...scope, headId: record.headId },
        )
      ).id;
    const file = await this.artifacts.getStudioVersionFile(
      artifactId,
      actor.userId,
      threadId,
      scope,
    );
    const head = await this.head(actor, threadId, target, manager);
    const version = Number(head?.metadata?.version ?? 0) + 1;
    const restored = await this.artifacts.createStudioVersion(
      {
        ownerUserId: actor.userId,
        tenantId: actor.tenantId,
        threadId,
        title: `恢复产物 v${version}`,
        kind: 'code',
        filename: `${target}-v${version}.zip`,
        sourceText: source.sourceText,
        body: file.body,
        contentType: file.artifact.contentType ?? 'application/zip',
        metadata: {
          ...file.artifact.metadata,
          target,
          version,
          parentArtifactId: record.headId,
          restoredFromArtifactId: artifactId,
        },
      },
      manager,
    );
    return restored.id;
  }

  private async head(
    actor: CollaborationActor,
    threadId: string,
    target: ProductionArtifactTarget,
    manager: EntityManager,
  ) {
    const items = await this.artifacts.listStudioVersions(
      actor.userId,
      threadId,
      { tenantId: actor.tenantId, manager },
    );
    return items
      .filter(
        (item) => item.status === 'ready' && item.metadata?.target === target,
      )
      .sort(
        (a, b) =>
          (Number(b.metadata?.version) || 0) -
          (Number(a.metadata?.version) || 0),
      )[0];
  }

  private async assertHead(
    actor: CollaborationActor,
    threadId: string,
    target: ProductionArtifactTarget,
    expected: string,
    manager: EntityManager,
  ) {
    if ((await this.head(actor, threadId, target, manager))?.id !== expected) {
      throw new ConflictException('基础版本已变化，请重新发起版本提议');
    }
  }

  private scope(
    action: AgentActionEntity | null,
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
  ) {
    const record =
      action?.input && identity.safeParse(JSON.parse(action.input)).data;
    if (
      !record ||
      record.projectId !== projectId ||
      record.threadId !== threadId ||
      record.requester !== actor.userId
    ) {
      throw new NotFoundException('版本提议不可访问');
    }
    return record;
  }

  private async accepted(action: AgentActionEntity, requestHash: string) {
    const record = identity.parse(JSON.parse(action.input!));
    if (record.requestHash !== requestHash)
      throw new ConflictException('请求 ID 已用于其他版本提议');
    return this.view(action, record, await this.readDraft(action.id, record));
  }

  private view(action: AgentActionEntity, record: Identity, draft: Candidate) {
    return {
      ...this.summary(action, record),
      operation: draft.operation,
      diff: draft.diff,
    };
  }

  private summary(action: AgentActionEntity, record: Identity) {
    return {
      id: action.id,
      artifactId: record.artifactId,
      headId: record.headId,
      target: record.target,
      expiresAt: record.expiresAt,
      status:
        action.status === 'waiting_approval' && record.expiresAt <= Date.now()
          ? 'expired'
          : action.status,
      result: action.output ? (JSON.parse(action.output) as Result) : null,
    };
  }

  private async readDraft(id: string, record: Identity): Promise<Candidate> {
    const payload = (
      await this.storage.getObject(this.key(id, record.payloadHash))
    ).toString('utf8');
    if (this.hash(payload) !== record.payloadHash)
      throw new ConflictException('版本提议内容已变更');
    return candidate.parse(JSON.parse(payload));
  }

  private key(id: string, hash: string) {
    return `project-version-proposals/${id}/${hash}.json`;
  }

  private target(metadata: string | null) {
    const value = JSON.parse(metadata ?? '{}') as { target?: unknown };
    return parseCollaborationInput(targetType, value.target);
  }

  private hash(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }
}
