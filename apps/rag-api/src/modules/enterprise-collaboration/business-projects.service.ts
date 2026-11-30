import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import {
  Brackets,
  DataSource,
  EntityManager,
  type ObjectLiteral,
  type SelectQueryBuilder,
} from 'typeorm';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { FeishuWikiConnectorEntity } from '../../providers/db/entities/feishu-wiki-connector.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentTaskEntity } from '../../providers/db/entities/agent-task.entity';
import { ConversationEntity } from '../../providers/db/entities/conversation.entity';
import { GeneratedArtifactEntity } from '../../providers/db/entities/generated-artifact.entity';
import {
  BusinessProjectLinks,
  BusinessProjectMembers,
  BusinessProjects,
  CollaborationGroupMembers,
  CollaborationGroupMessages,
  CollaborationGroups,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import type {
  CreateProject,
  ManagedMemberRole,
  ProjectContextRequest,
  ProjectResourceType,
  ResourcePage,
  ResourceUpdate,
} from './collaboration.dto';
import {
  WORKFLOW_ROUTE as workflowRoute,
  resourceIdColumnFor,
} from './domain-resource-ids';

const contextResources = {
  task: 'target.resultSummary',
  thread: null,
  artifact: null,
  data_source: null,
} as const;
type ProjectContextResource = keyof typeof contextResources;
export type ProjectContextItem = {
  type: ProjectContextResource | 'source_message';
  id: string;
  title: string;
  excerpt?: string;
};

const resourceOwnership = {
  thread: {
    entity: ConversationEntity,
    owner: 'target.userId',
    label: 'title',
  },
  task: {
    entity: AgentTaskEntity,
    owner: 'target.ownerUserId',
    label: 'title',
  },
  run: { entity: AgentRunEntity, owner: 'target.userId', label: 'mode' },
  workflow: {
    entity: AgentRunEntity,
    owner: 'target.userId',
    label: 'threadId',
  },
  approval: {
    entity: AgentActionEntity,
    owner: 'approvalRun.userId',
    label: 'name',
  },
  verification: {
    entity: AgentTaskEntity,
    owner: 'target.ownerUserId',
    label: 'title',
  },
  data_source: {
    entity: FeishuWikiConnectorEntity,
    owner: 'target.ownerUserId',
    label: 'spaceId',
  },
  artifact: {
    entity: GeneratedArtifactEntity,
    owner: 'target.ownerUserId',
    label: 'title',
  },
} as const;

@Injectable()
export class BusinessProjectsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
  ) {}

  create(actor: CollaborationActor, input: CreateProject) {
    return this.db.transaction((manager) =>
      this.createProject(manager, actor, input),
    );
  }

  private async createProject(
    manager: EntityManager,
    actor: CollaborationActor,
    input: CreateProject,
  ) {
    const project = await manager.save(BusinessProjects, {
      id: randomUUID(),
      tenantId: actor.tenantId,
      ownerUserId: actor.userId,
      ...input,
      status: 'active',
      templateVersionId: null,
    });
    await manager.insert(BusinessProjectMembers, {
      id: randomUUID(),
      tenantId: actor.tenantId,
      projectId: project.id,
      userId: actor.userId,
      role: 'owner',
      status: 'active',
    });
    return project;
  }

  async createFromMessage(
    actor: CollaborationActor,
    groupId: string,
    messageId: string,
    input: CreateProject,
  ) {
    return this.db.transaction(async (manager) => {
      await this.requireGroupManager(manager, actor, groupId);
      await this.requireProjectSource(manager, actor, groupId, messageId);
      const prior = await manager
        .getRepository(BusinessProjects)
        .createQueryBuilder('project')
        .innerJoin(
          BusinessProjectLinks.options.name,
          'origin',
          'origin.tenantId = project.tenantId AND origin.projectId = project.id AND origin.resourceType = :kind AND origin.resourceId = :messageId',
          { kind: 'group_project_created', messageId },
        )
        .where(
          'project.tenantId = :tenantId AND project.ownerUserId = :userId',
          actor,
        )
        .getOne();
      if (prior) return prior;
      const project = await this.createProject(manager, actor, input);
      await this.saveGroupOrigin(
        manager,
        actor,
        project.id,
        groupId,
        messageId,
        true,
      );
      return project;
    });
  }

  async bindMessage(
    actor: CollaborationActor,
    groupId: string,
    messageId: string,
    projectId: string,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.authorize(
        manager,
        actor,
        projectId,
        true,
      );
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权关联工作群');
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      await this.requireGroupManager(manager, actor, groupId);
      await this.requireProjectSource(
        manager,
        actor,
        groupId,
        messageId,
        projectId,
      );
      await this.saveGroupOrigin(manager, actor, projectId, groupId, messageId);
      return project;
    });
  }

  private async requireGroupManager(
    manager: EntityManager,
    actor: CollaborationActor,
    groupId: string,
  ) {
    const { group, member } = await this.groups.authorize(
      manager,
      actor,
      groupId,
      true,
    );
    if (member.role === 'member')
      throw new ForbiddenException('群角色无权关联项目');
    if (group.status !== 'active') throw new ConflictException('群已归档');
  }

  private async requireProjectSource(
    manager: EntityManager,
    actor: CollaborationActor,
    groupId: string,
    messageId: string,
    projectId?: string,
  ) {
    const keys = { tenantId: actor.tenantId, id: messageId };
    if (
      !(await manager.existsBy(CollaborationGroupMessages, {
        ...keys,
        groupId,
      }))
    )
      throw new NotFoundException('来源消息不存在');
    const scoped = await manager.findOneBy(BusinessProjectLinks, {
      tenantId: actor.tenantId,
      resourceType: 'group_message',
      resourceId: messageId,
    });
    if (scoped && scoped.projectId !== projectId)
      throw new NotFoundException('来源消息不存在或不可关联');
  }

  private async saveGroupOrigin(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    groupId: string,
    messageId: string,
    created = false,
  ) {
    const fields = { tenantId: actor.tenantId, projectId };
    const links = [
      { ...fields, resourceType: 'group', resourceId: groupId },
      {
        ...fields,
        resourceType: created
          ? 'group_project_created'
          : 'group_project_origin',
        resourceId: messageId,
      },
    ];
    if (
      !created &&
      (await manager.existsBy(BusinessProjectLinks, {
        ...fields,
        resourceType: 'group_project_created',
        resourceId: messageId,
      }))
    )
      links.pop();
    for (const link of links) {
      if (!(await manager.existsBy(BusinessProjectLinks, link)))
        await manager.insert(BusinessProjectLinks, {
          ...link,
          id: randomUUID(),
          sourceMessageId: messageId,
        });
    }
  }

  async list(actor: CollaborationActor, page: ResourcePage, groupId?: string) {
    const query = this.db
      .getRepository(BusinessProjects)
      .createQueryBuilder('resource')
      .innerJoin(
        BusinessProjectMembers.options.name,
        'member',
        'member.tenantId = resource.tenantId AND member.projectId = resource.id',
      )
      .where('resource.tenantId = :tenantId AND member.userId = :userId', actor)
      .andWhere('member.status = :state', { state: 'active' });
    if (groupId) {
      await this.groups.detail(actor, groupId);
      query.innerJoin(
        BusinessProjectLinks.options.name,
        'link',
        'link.tenantId = resource.tenantId AND link.projectId = resource.id AND link.resourceType = :kind AND link.resourceId = :groupId',
        { kind: 'group', groupId },
      );
      query.innerJoin(
        CollaborationGroupMembers.options.name,
        'groupMember',
        'groupMember.tenantId = link.tenantId AND groupMember.groupId = link.resourceId AND groupMember.memberId = :userId AND groupMember.memberType = :human AND groupMember.status = :state',
        { human: 'human' },
      );
    }
    if (page.cursor)
      query.andWhere('resource.id > :cursor', { cursor: page.cursor });
    if (page.q)
      query.andWhere("LOWER(resource.name) LIKE :pattern ESCAPE '!'", {
        pattern: '%' + page.q.toLowerCase().replace(/[!%_]/g, '!$&') + '%',
      });
    const rows = await query
      .orderBy('resource.id', 'ASC')
      .take(page.limit + 1)
      .getMany();
    return {
      items: rows.slice(0, page.limit),
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  async detail(actor: CollaborationActor, projectId: string) {
    return (await this.authorize(this.db.manager, actor, projectId)).project;
  }

  async detailWithMember(actor: CollaborationActor, projectId: string) {
    return this.authorize(this.db.manager, actor, projectId);
  }

  async groupDefault(actor: CollaborationActor, groupId: string) {
    const group = await this.groups.detail(actor, groupId);
    if (group.status !== 'active') return null;
    return this.db
      .getRepository(BusinessProjects)
      .createQueryBuilder('project')
      .innerJoin(
        BusinessProjectMembers.options.name,
        'membership',
        'membership.tenantId = project.tenantId AND membership.projectId = project.id AND membership.userId = :userId AND membership.status = :active',
      )
      .innerJoin(
        BusinessProjectLinks.options.name,
        'preferred',
        'preferred.tenantId = project.tenantId AND preferred.projectId = project.id AND preferred.resourceType = :defaultType AND preferred.resourceId = :groupId',
      )
      .innerJoin(
        BusinessProjectLinks.options.name,
        'linked',
        'linked.tenantId = project.tenantId AND linked.projectId = project.id AND linked.resourceType = :groupType AND linked.resourceId = :groupId',
      )
      .where('project.tenantId = :tenantId AND project.status = :active', {
        ...actor,
        groupId,
        active: 'active',
        defaultType: 'group_default',
        groupType: 'group',
      })
      .getOne();
  }

  async setGroupDefault(
    actor: CollaborationActor,
    groupId: string,
    projectId: string | null,
  ) {
    return this.db.transaction(async (manager) => {
      // Use the same project → group lock order as project links and scoped sends.
      const project = projectId
        ? (await this.authorize(manager, actor, projectId, true)).project
        : null;
      const { group, member } = await this.groups.authorize(
        manager,
        actor,
        groupId,
        true,
      );
      if (member.role === 'member')
        throw new ForbiddenException('仅群管理员可设置默认项目');
      if (group.status !== 'active' || (project && project.status !== 'active'))
        throw new ConflictException('群或项目已归档');
      const scope = { tenantId: actor.tenantId, resourceId: groupId };
      if (
        project &&
        !(await manager.existsBy(BusinessProjectLinks, {
          ...scope,
          projectId: project.id,
          resourceType: 'group',
        }))
      )
        throw new NotFoundException('群项目不存在或不可访问');
      await manager.delete(BusinessProjectLinks, {
        ...scope,
        resourceType: 'group_default',
      });
      if (project)
        await manager.insert(BusinessProjectLinks, {
          ...scope,
          id: randomUUID(),
          projectId: project.id,
          resourceType: 'group_default',
          sourceMessageId: null,
        });
      return project;
    });
  }

  async update(
    actor: CollaborationActor,
    projectId: string,
    input: ResourceUpdate,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.authorize(
        manager,
        actor,
        projectId,
        true,
      );
      if (
        member.role === 'member' ||
        (input.status && member.role !== 'owner')
      ) {
        throw new ForbiddenException('项目角色无权修改此设置');
      }
      return manager.save(BusinessProjects, { ...project, ...input });
    });
  }

  async members(actor: CollaborationActor, projectId: string) {
    await this.authorize(this.db.manager, actor, projectId);
    return this.db.manager.find(BusinessProjectMembers, {
      where: { tenantId: actor.tenantId, projectId, status: 'active' },
      order: { createdAt: 'ASC', id: 'ASC' },
      take: 500,
    });
  }

  async setMember(
    actor: CollaborationActor,
    projectId: string,
    userId: string,
    role: ManagedMemberRole | null,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.authorize(
        manager,
        actor,
        projectId,
        true,
      );
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      const selfExit = role === null && actor.userId === userId;
      if (member.role !== 'owner' && !selfExit)
        throw new ForbiddenException('仅项目所有者可管理成员');
      if (project.ownerUserId === userId)
        throw new ConflictException('项目所有者必须先移交所有权');
      const fields = { tenantId: actor.tenantId, projectId, userId };
      const existing = await manager.findOneBy(BusinessProjectMembers, fields);
      if (!role) {
        if (existing?.status === 'active')
          await manager.update(BusinessProjectMembers, fields, {
            status: 'removed',
          });
        return { removed: true };
      }
      await this.access.requireTenantMember(actor.tenantId, userId);
      return manager.save(BusinessProjectMembers, {
        ...existing,
        ...fields,
        id: existing?.id ?? randomUUID(),
        role,
        status: 'active',
      });
    });
  }

  async listLinkedGroups(
    actor: CollaborationActor,
    projectId: string,
    page: Pick<ResourcePage, 'cursor' | 'limit'>,
  ) {
    await this.authorize(this.db.manager, actor, projectId);
    const query = this.db
      .getRepository(BusinessProjectLinks)
      .createQueryBuilder('link')
      .innerJoin(
        CollaborationGroupMembers.options.name,
        'member',
        'member.tenantId = link.tenantId AND member.groupId = link.resourceId',
      )
      .where(
        'link.tenantId = :tenantId AND link.projectId = :projectId AND link.resourceType = :resourceType',
        {
          tenantId: actor.tenantId,
          projectId,
          resourceType: 'group',
        },
      )
      .andWhere(
        'member.memberType = :memberType AND member.memberId = :userId AND member.status = :state',
        {
          memberType: 'human',
          userId: actor.userId,
          state: 'active',
        },
      );
    if (page.cursor)
      query.andWhere('link.id > :cursor', { cursor: page.cursor });
    const rows = await query
      .orderBy('link.id', 'ASC')
      .take(page.limit + 1)
      .getMany();
    return {
      items: rows.slice(0, page.limit),
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  async linkGroup(
    actor: CollaborationActor,
    projectId: string,
    groupId: string,
    sourceMessageId?: string,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.authorize(
        manager,
        actor,
        projectId,
        true,
      );
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权关联工作群');
      await this.requireGroupManager(manager, actor, groupId);
      const fields = {
        tenantId: actor.tenantId,
        projectId,
        resourceType: 'group',
        resourceId: groupId,
      };
      const prior = await manager.findOneBy(BusinessProjectLinks, fields);
      if (prior) {
        if (prior.sourceMessageId !== (sourceMessageId ?? null))
          throw new ConflictException('已有不同来源的群关联');
        return prior;
      }
      if (sourceMessageId)
        await this.requireProjectSource(
          manager,
          actor,
          groupId,
          sourceMessageId,
          projectId,
        );
      return manager.save(BusinessProjectLinks, {
        ...fields,
        id: randomUUID(),
        sourceMessageId: sourceMessageId ?? null,
      });
    });
  }

  async listOwnedResourceLinks(
    actor: CollaborationActor,
    projectId: string,
    page: Pick<ResourcePage, 'cursor' | 'limit'>,
  ) {
    await this.authorize(this.db.manager, actor, projectId);
    const query = this.db
      .getRepository(BusinessProjectLinks)
      .createQueryBuilder('link')
      .where('link.tenantId = :tenantId AND link.projectId = :projectId', {
        tenantId: actor.tenantId,
        projectId,
      });
    query.andWhere(
      new Brackets((filter) => {
        for (const type of Object.keys(
          resourceOwnership,
        ) as ProjectResourceType[]) {
          const visible = query.subQuery().select('1');
          const { idColumn, owner } = this.configureResourceTarget(
            visible,
            type,
          );
          visible
            .andWhere(
              `target.${idColumn} = link.resourceId AND target.tenantId = link.tenantId`,
            )
            .andWhere(`${owner} = :actorId`);
          const typeParam = `resourceType_${type}`;
          filter.orWhere(
            `(link.resourceType = :${typeParam} AND EXISTS ${visible.getQuery()})`,
            {
              [typeParam]: type,
              actorId: actor.userId,
              ...visible.getParameters(),
            },
          );
        }
      }),
    );
    if (page.cursor)
      query.andWhere('link.id > :cursor', { cursor: page.cursor });
    const rows = await query
      .orderBy('link.id', 'ASC')
      .take(page.limit + 1)
      .getMany();
    return {
      items: rows.slice(0, page.limit),
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  async listSourceMessages(
    actor: CollaborationActor,
    projectId: string,
    page: Pick<ResourcePage, 'cursor' | 'limit'>,
    sourceId?: string,
  ) {
    await this.authorize(this.db.manager, actor, projectId);
    const query = this.sourceMessagesQuery(actor, projectId)
      .select('message.id', 'id')
      .addSelect('message.groupId', 'groupId')
      .addSelect('originGroup.name', 'groupName')
      .addSelect('message.createdAt', 'createdAt');
    if (sourceId) query.andWhere('message.id = :sourceId', { sourceId });
    if (page.cursor)
      query.andWhere('message.id > :cursor', { cursor: page.cursor });
    const rows = await query
      .orderBy('message.id', 'ASC')
      .limit(page.limit + 1)
      .getRawMany<{
        id: string;
        groupId: string;
        groupName: string;
        createdAt: Date;
      }>();
    return {
      items: rows.slice(0, page.limit),
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  private sourceMessagesQuery(actor: CollaborationActor, projectId: string) {
    const query = this.db
      .getRepository(CollaborationGroupMessages)
      .createQueryBuilder('message')
      .innerJoin(
        CollaborationGroups.options.name,
        'originGroup',
        'originGroup.tenantId = message.tenantId AND originGroup.id = message.groupId',
      )
      .innerJoin(
        CollaborationGroupMembers.options.name,
        'groupViewer',
        'groupViewer.tenantId = message.tenantId AND groupViewer.groupId = message.groupId AND groupViewer.memberId = :userId AND groupViewer.memberType = :human AND groupViewer.status = :active',
      )
      .innerJoin(
        BusinessProjectMembers.options.name,
        'projectViewer',
        'projectViewer.tenantId = message.tenantId AND projectViewer.projectId = :projectId AND projectViewer.userId = :userId AND projectViewer.status = :active',
      )
      .where('message.tenantId = :tenantId', {
        ...actor,
        projectId,
        human: 'human',
        active: 'active',
      });
    const provenance = query
      .subQuery()
      .select('1')
      .from(BusinessProjectLinks, 'link')
      .where(
        'link.tenantId = message.tenantId AND link.projectId = :projectId AND link.sourceMessageId = message.id',
      )
      .andWhere('link.resourceType IN (:...originKinds)', {
        originKinds: ['group', 'group_project_origin', 'group_project_created'],
      });
    const foreignScope = query
      .subQuery()
      .select('1')
      .from(BusinessProjectLinks, 'scope')
      .where(
        'scope.tenantId = message.tenantId AND scope.resourceId = message.id AND scope.resourceType = :scopeKind AND scope.projectId <> :projectId',
        { scopeKind: 'group_message' },
      );
    query.andWhere(
      `EXISTS ${provenance.getQuery()} AND NOT EXISTS ${foreignScope.getQuery()}`,
    );
    return query;
  }

  async getSourceMessage(
    actor: CollaborationActor,
    projectId: string,
    messageId: string,
  ) {
    const {
      items: [source],
    } = await this.listSourceMessages(
      actor,
      projectId,
      { limit: 1 },
      messageId,
    );
    if (!source) throw new NotFoundException('来源消息不存在或不可访问');
    return this.groups.getMessage(actor, source.groupId, source.id);
  }

  async listResourceCandidates(
    actor: CollaborationActor,
    projectId: string,
    type: ProjectResourceType,
    page: ResourcePage,
  ) {
    await this.authorize(this.db.manager, actor, projectId);
    const query = this.db.manager.createQueryBuilder();
    const { idColumn, owner, label } = this.configureResourceTarget(
      query,
      type,
    );
    query
      .select(`target.${idColumn}`, 'id')
      .addSelect(`target.${label}`, 'label')
      .andWhere(`target.tenantId = :tenantId AND ${owner} = :userId`, actor);
    if (type === 'workflow') query.distinct();
    if (page.cursor)
      query.andWhere(`target.${idColumn} > :cursor`, { cursor: page.cursor });
    if (page.q)
      query.andWhere(
        `(target.${idColumn} = :query OR LOWER(target.${label}) LIKE :pattern ESCAPE '!')`,
        {
          query: page.q,
          pattern: '%' + page.q.toLowerCase().replace(/[!%_]/g, '!$&') + '%',
        },
      );
    const rows = await query
      .orderBy(`target.${idColumn}`, 'ASC')
      .limit(page.limit + 1)
      .getRawMany<{ id: string; label: string }>();
    return {
      items: rows.slice(0, page.limit),
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  async latestWorkflowRun(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    requireEditor = false,
    transaction?: EntityManager,
  ) {
    const manager = transaction ?? this.db.manager;
    const { project, member } = await this.authorize(
      manager,
      actor,
      projectId,
      !!transaction,
    );
    if (requireEditor) {
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权执行编码或验证任务');
    }
    const query = manager
      .getRepository(AgentRunEntity)
      .createQueryBuilder('run')
      .innerJoin(
        BusinessProjectLinks.options.name,
        'link',
        'link.tenantId = run.tenantId AND link.resourceId = run.threadId',
      )
      .where(
        'run.tenantId = :tenantId AND run.userId = :userId AND run.threadId = :threadId AND run.route = :workflowRoute',
        { ...actor, threadId, workflowRoute },
      )
      .andWhere('link.projectId = :projectId AND link.resourceType = :type', {
        projectId,
        type: 'workflow',
      })
      .orderBy('run.createdAt', 'DESC')
      .addOrderBy('run.id', 'DESC')
      .limit(1);
    if (transaction) query.setLock('pessimistic_write');
    const run = await query.getOne();
    if (!run) throw new NotFoundException('没有可访问的工作流运行记录');
    return { runId: run.id, status: run.status };
  }

  async listWorkflowOutputs(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    kind: 'task' | 'artifact',
    page: Pick<ResourcePage, 'cursor' | 'limit'>,
  ) {
    await this.latestWorkflowRun(actor, projectId, threadId);
    const query = this.db.manager
      .createQueryBuilder()
      .select('output.id', 'id')
      .addSelect('output.title', 'title')
      .addSelect('output.status', 'status');
    if (kind === 'task') {
      query
        .from(AgentTaskEntity, 'output')
        .addSelect('output.runId', 'runId')
        .addSelect('output.role', 'role')
        .andWhere('output.taskType = :taskType', { taskType: 'coding_task' });
    } else {
      query
        .from(GeneratedArtifactEntity, 'output')
        .addSelect('output.kind', 'kind')
        .addSelect(
          "CASE WHEN output.objectKey IS NOT NULL AND output.objectKey <> '' AND output.contentType IS NOT NULL AND output.contentType <> '' THEN 1 ELSE 0 END",
          'fileAvailable',
        );
    }
    query.andWhere(
      'output.tenantId = :tenantId AND output.ownerUserId = :userId AND output.threadId = :threadId',
      {
        ...actor,
        threadId,
      },
    );
    if (page.cursor)
      query.andWhere('output.id > :cursor', { cursor: page.cursor });
    const rows = await query
      .orderBy('output.id', 'ASC')
      .limit(page.limit + 1)
      .getRawMany<{
        id: string;
        title: string;
        status: string;
        runId?: string | null;
        role?: string;
        kind?: string;
        fileAvailable?: number;
      }>();
    return {
      items: rows.slice(0, page.limit).map(({ fileAvailable, ...output }) =>
        kind === 'artifact'
          ? {
              ...output,
              downloadable: output.status === 'ready' && fileAvailable === 1,
            }
          : output,
      ),
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  async previewWorkflowArtifact(
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
    artifactId: string,
  ) {
    await this.latestWorkflowRun(actor, projectId, threadId);
    const limit = 4_000;
    const artifact = await this.db
      .getRepository(GeneratedArtifactEntity)
      .createQueryBuilder('artifact')
      .select('artifact.id', 'id')
      .addSelect('artifact.title', 'title')
      .addSelect('SUBSTRING(artifact.sourceText, 1, :previewLength)', 'preview')
      .where(
        'artifact.tenantId = :tenantId AND artifact.ownerUserId = :userId AND artifact.threadId = :threadId AND artifact.id = :artifactId AND artifact.status = :ready',
        {
          ...actor,
          threadId,
          artifactId,
          ready: 'ready',
          previewLength: limit + 1,
        },
      )
      .andWhere('artifact.kind <> :imageKind', { imageKind: 'image' })
      .getRawOne<{ id: string; title: string; preview: string }>();
    if (!artifact)
      throw new NotFoundException('产物不存在、尚未就绪或不可访问');
    const chars = Array.from(artifact.preview);
    return {
      id: artifact.id,
      title: artifact.title,
      preview: chars.slice(0, limit).join(''),
      truncated: chars.length > limit,
    };
  }

  async locateResource(
    actor: CollaborationActor,
    projectId: string,
    type: 'approval' | 'verification' | 'data_source',
    resourceId: string,
  ) {
    await this.authorize(this.db.manager, actor, projectId);
    const query = this.db.manager
      .createQueryBuilder()
      .select('target.id', 'id');
    const { owner } = this.configureResourceTarget(query, type);
    query
      .innerJoin(
        BusinessProjectLinks.options.name,
        'link',
        'link.tenantId = target.tenantId AND link.resourceId = target.id AND link.projectId = :projectId AND link.resourceType = :type',
      )
      .andWhere(
        `target.tenantId = :tenantId AND target.id = :resourceId AND ${owner} = :userId`,
        {
          ...actor,
          projectId,
          type,
          resourceId,
        },
      );
    if (type === 'approval') query.addSelect('target.runId', 'runId');
    if (type === 'verification')
      query
        .addSelect('target.runId', 'runId')
        .addSelect('target.threadId', 'threadId');
    const source = await query.getRawOne<{
      id: string;
      runId?: string | null;
      threadId?: string;
    }>();
    if (!source) throw new NotFoundException('资源不存在或不可访问');
    if (type === 'data_source')
      return { type, id: source.id, provider: 'feishu_wiki' };
    return { type, ...source };
  }

  async requireContextProject(actor: CollaborationActor, projectId: string) {
    await this.access.requireTenantMember(actor.tenantId, actor.userId);
    const { project } = await this.authorize(this.db.manager, actor, projectId);
    if (project.status !== 'active') throw new ConflictException('项目已归档');
  }

  async linkAcceptedWorkflow(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    threadId: string,
  ) {
    const { project, member } = await this.authorize(
      manager,
      actor,
      projectId,
      true,
    );
    if (project.status !== 'active') throw new ConflictException('项目已归档');
    if (member.role === 'member')
      throw new ForbiddenException('项目角色无权启动产研工作流');
    const fields = {
      tenantId: actor.tenantId,
      projectId,
      resourceType: 'workflow',
      resourceId: threadId,
    };
    if (!(await manager.existsBy(BusinessProjectLinks, fields)))
      await manager.insert(BusinessProjectLinks, {
        ...fields,
        id: randomUUID(),
        sourceMessageId: null,
      });
  }

  async buildProjectContext(
    actor: CollaborationActor,
    projectId: string,
    input: ProjectContextRequest,
  ) {
    await this.requireContextProject(actor, projectId);
    const terms = [
      ...new Set(input.query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []),
    ].slice(0, 8);
    const items: ProjectContextItem[] = [];
    if (!terms.length)
      return { projectId, items, usedChars: 2, truncated: false };
    const types = Object.keys(contextResources) as ProjectContextResource[];
    const parameters = Object.fromEntries(
      terms.map((term, index) => [
        `term${index}`,
        '%' + term.replace(/[!%_]/g, '!$&') + '%',
      ]),
    );
    const scoreFor = (title: string, summary: string | null) =>
      terms
        .map((_, index) => {
          const summaryScore = summary
            ? `WHEN LOWER(SUBSTRING(${summary}, 1, 480)) LIKE :term${index} ESCAPE '!' THEN 1`
            : '';
          return `CASE WHEN LOWER(${title}) LIKE :term${index} ESCAPE '!' THEN 2 ${summaryScore} ELSE 0 END`;
        })
        .join(' + ');
    type RankedContextRow = ProjectContextItem & { score: number };
    const sourceScore = scoreFor('originGroup.name', 'message.content');
    const sources = this.sourceMessagesQuery(actor, projectId)
      .select('message.id', 'id')
      .addSelect('originGroup.name', 'title')
      .addSelect('SUBSTRING(message.content, 1, 480)', 'excerpt')
      .addSelect(sourceScore, 'score')
      .innerJoin(
        BusinessProjects.options.name,
        'contextProject',
        'contextProject.tenantId = message.tenantId AND contextProject.id = :projectId AND contextProject.status = :active',
      )
      .andWhere(`(${sourceScore}) > 0`, parameters)
      .orderBy('score', 'DESC')
      .addOrderBy('message.id', 'ASC')
      .limit(input.maxItems + 1)
      .getRawMany<Omit<RankedContextRow, 'type'>>()
      .then((rows) =>
        rows.map(
          (row): RankedContextRow => ({ ...row, type: 'source_message' }),
        ),
      );
    const ranked = (
      await Promise.all([
        sources,
        ...types.map(async (type) => {
          const query = this.db.manager.createQueryBuilder();
          const { owner, label } = this.configureResourceTarget(query, type);
          const summary = contextResources[type];
          const score = scoreFor(`target.${label}`, summary);
          query
            .select('target.id', 'id')
            .addSelect(`target.${label}`, 'title')
            .addSelect(score, 'score')
            .innerJoin(
              BusinessProjectLinks.options.name,
              'link',
              'link.tenantId = target.tenantId AND link.projectId = :projectId AND link.resourceType = :type AND link.resourceId = target.id',
            )
            .innerJoin(
              BusinessProjects.options.name,
              'contextProject',
              'contextProject.tenantId = target.tenantId AND contextProject.id = :projectId AND contextProject.status = :active',
            )
            .innerJoin(
              BusinessProjectMembers.options.name,
              'viewer',
              'viewer.tenantId = target.tenantId AND viewer.projectId = :projectId AND viewer.userId = :userId AND viewer.status = :active',
            )
            .andWhere(
              `target.tenantId = :tenantId AND ${owner} = :userId AND (${score}) > 0`,
              {
                ...actor,
                ...parameters,
                projectId,
                type,
                active: 'active',
              },
            );
          if (summary)
            query.addSelect(`SUBSTRING(${summary}, 1, 480)`, 'excerpt');
          if (type === 'artifact')
            query.andWhere('target.status = :ready', { ready: 'ready' });
          const rows = await query
            .orderBy('score', 'DESC')
            .addOrderBy('target.id', 'ASC')
            .limit(input.maxItems + 1)
            .getRawMany<{
              id: string;
              title: string;
              excerpt?: string | null;
              score: number;
            }>();
          return rows.map((row) => ({ ...row, type }));
        }),
      ])
    )
      .flat()
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.type.localeCompare(b.type) ||
          a.id.localeCompare(b.id),
      );

    // Count the exact JSON representation that downstream callers insert into context.
    let usedChars = 2;
    let truncated = false;
    for (const { type, id, title, excerpt } of ranked) {
      if (items.length >= input.maxItems) {
        truncated = true;
        break;
      }
      const item: ProjectContextItem = { type, id, title };
      if (excerpt?.trim()) item.excerpt = excerpt.trim();
      let size = JSON.stringify(item).length + Number(items.length > 0);
      if (usedChars + size > input.maxChars && item.excerpt) {
        delete item.excerpt;
        size = JSON.stringify(item).length + Number(items.length > 0);
        truncated = true;
      }
      if (usedChars + size > input.maxChars) {
        truncated = true;
        continue;
      }
      items.push(item);
      usedChars += size;
    }
    return { projectId, items, usedChars, truncated };
  }

  async linkOwnedResource(
    actor: CollaborationActor,
    projectId: string,
    type: ProjectResourceType,
    resourceId: string,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.authorize(
        manager,
        actor,
        projectId,
        true,
      );
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权关联资源');
      const query = manager.createQueryBuilder().select('target.id');
      const { idColumn, owner } = this.configureResourceTarget(query, type);
      query
        .andWhere(
          `target.${idColumn} = :resourceId AND target.tenantId = :tenantId`,
          {
            resourceId,
            tenantId: actor.tenantId,
          },
        )
        .andWhere(`${owner} = :userId`, { userId: actor.userId });
      const original = await query.limit(1).getRawOne<{ target_id: string }>();
      if (!original) throw new NotFoundException('资源不存在或不可访问');
      const fields = {
        tenantId: actor.tenantId,
        projectId,
        resourceType: type,
        resourceId,
      };
      const previous = await manager.findOneBy(BusinessProjectLinks, fields);
      return (
        previous ??
        manager.save(BusinessProjectLinks, {
          ...fields,
          id: randomUUID(),
          sourceMessageId: null,
        })
      );
    });
  }

  async unlink(
    actor: CollaborationActor,
    projectId: string,
    resourceType: ProjectResourceType | 'group',
    resourceId: string,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.authorize(
        manager,
        actor,
        projectId,
        true,
      );
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权解除关联');

      const removed = await manager.delete(BusinessProjectLinks, {
        tenantId: actor.tenantId,
        projectId,
        resourceType,
        resourceId,
      });
      if (resourceType === 'group' && removed.affected)
        await manager.delete(BusinessProjectLinks, {
          tenantId: actor.tenantId,
          projectId,
          resourceId,
          resourceType: 'group_default',
        });
      return { unlinked: (removed.affected ?? 0) > 0 };
    });
  }

  private configureResourceTarget(
    query: Pick<
      SelectQueryBuilder<ObjectLiteral>,
      'from' | 'andWhere' | 'innerJoin'
    >,
    type: ProjectResourceType,
  ) {
    const { entity, owner, label } = resourceOwnership[type];
    query.from(entity, 'target');
    if (type === 'workflow')
      query.andWhere('target.route = :workflowRoute', { workflowRoute });
    if (type === 'approval') {
      query
        .innerJoin(
          AgentRunEntity,
          'approvalRun',
          'approvalRun.tenantId = target.tenantId AND approvalRun.id = target.runId',
        )
        .andWhere('target.requiresApproval = :approvalRequired', {
          approvalRequired: true,
        });
    }
    if (type === 'verification') {
      query
        .andWhere('target.taskType = :verificationTaskType', {
          verificationTaskType: 'coding_task',
        })
        .andWhere(
          "target.verification IS NOT NULL AND target.verification <> ''",
        );
    }
    // Workflow links intentionally key by production threadId, never a bare chat id.
    return { idColumn: resourceIdColumnFor(type), owner, label };
  }

  private async authorize(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    lock = false,
  ) {
    const project = await manager.findOne(BusinessProjects, {
      where: { tenantId: actor.tenantId, id: projectId },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!project) throw new NotFoundException('项目不存在或不可访问');
    const member = await manager.findOneBy(BusinessProjectMembers, {
      tenantId: actor.tenantId,
      projectId,
      userId: actor.userId,
      status: 'active',
    });
    if (!member) throw new NotFoundException('项目不存在或不可访问');
    return { project, member };
  }
}
