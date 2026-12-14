import {
  EmployeeNotifications,
  EnterpriseAgentDispatches,
  GroupAttachments,
} from '../../providers/db/entities/enterprise-workspace.entity';
import type { EnterpriseAgentVersionConfig } from './enterprise-agent.types';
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
  QueryFailedError,
  IsNull,
  MoreThan,
  Or,
} from 'typeorm';
import {
  BusinessProjectLinks,
  BusinessProjectMembers,
  BusinessProjects,
  CollaborationGroupMembers,
  CollaborationGroupMessages,
  CollaborationGroups,
  type CollaborationGroup,
  type CollaborationGroupMessage,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  DomainEventsService,
  GROUP_AGENT_EVENT,
} from '../domain-events/domain-events.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import type {
  CreateGroup,
  GroupMessageEnvelope,
  ManagedMemberRole,
  MessagePage,
  ResourcePage,
  ResourceUpdate,
  SendGroupMessage,
} from './collaboration.dto';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import { attachDeliveryToEnvelope } from './message-delivery';

@Injectable()
export class CollaborationGroupsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly domainEvents: DomainEventsService,
    private readonly access: CollaborationAccessService,
    private readonly agents: EnterpriseAgentRegistry,
  ) {}

  async create(actor: CollaborationActor, input: CreateGroup) {
    if (input.type === 'enterprise')
      await this.access.requireTenantAdmin(actor);
    try {
      return await this.db.transaction(async (manager) => {
        const group = await manager.save(CollaborationGroups, {
          id: randomUUID(),
          tenantId: actor.tenantId,
          ownerUserId: actor.userId,
          ...input,
          enterpriseKey: input.type === 'enterprise' ? 'enterprise' : null,
          status: 'active',
          lastMessageSequence: '0',
          settings: null,
        });
        await manager.insert(CollaborationGroupMembers, {
          id: randomUUID(),
          tenantId: actor.tenantId,
          groupId: group.id,
          memberType: 'human',
          memberId: actor.userId,
          role: 'owner',
          status: 'active',
        });
        return group;
      });
    } catch (error) {
      if (input.type === 'enterprise' && error instanceof QueryFailedError) {
        const details = error.driverError as {
          code?: string;
          constraint?: string;
          sqlMessage?: string;
        };
        if (
          details.constraint === 'UQ_collab_groups_enterprise' ||
          (details.code === 'ER_DUP_ENTRY' &&
            details.sqlMessage?.includes('UQ_collab_groups_enterprise'))
        ) {
          throw new ConflictException('此租户已经有企业总群');
        }
      }
      throw error;
    }
  }

  async list(actor: CollaborationActor, page: ResourcePage) {
    const query = this.db
      .getRepository(CollaborationGroups)
      .createQueryBuilder('resource')
      .innerJoin(
        CollaborationGroupMembers.options.name,
        'member',
        'member.tenantId = resource.tenantId AND member.groupId = resource.id',
      )
      .where(
        'resource.tenantId = :tenantId AND member.memberId = :userId',
        actor,
      )
      .andWhere('member.memberType = :kind AND member.status = :state', {
        kind: 'human',
        state: 'active',
      });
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

  /** Count unread messages for one visible group page, excluding project messages the actor cannot read. */
  async unreadCounts(
    actor: CollaborationActor,
    cursors: Array<{ groupId: string; after?: string }>,
  ): Promise<Record<string, number>> {
    if (cursors.length === 0) return {};
    const valid = cursors.map(({ groupId, after }, index) => {
      let cursor = '0';
      if (typeof after === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(after)) {
        const value = BigInt(after);
        if (value <= 9_223_372_036_854_775_807n) cursor = after;
      }
      return { groupId, cursor, index };
    });
    const query = this.db
      .getRepository(CollaborationGroupMessages)
      .createQueryBuilder('message')
      .innerJoin(
        CollaborationGroupMembers.options.name,
        'groupMember',
        'groupMember.tenantId = message.tenantId AND groupMember.groupId = message.groupId AND groupMember.memberType = :groupMemberType AND groupMember.memberId = :userId AND groupMember.status = :memberStatus',
        {
          groupMemberType: 'human',
          userId: actor.userId,
          memberStatus: 'active',
        },
      )
      .leftJoin(
        BusinessProjectLinks.options.name,
        'scope',
        'scope.tenantId = message.tenantId AND scope.resourceType = :resourceType AND scope.resourceId = message.id',
        { resourceType: 'group_message' },
      )
      .leftJoin(
        BusinessProjectMembers.options.name,
        'viewer',
        'viewer.tenantId = scope.tenantId AND viewer.projectId = scope.projectId AND viewer.userId = :projectViewerId AND viewer.status = :projectMemberStatus',
        { projectViewerId: actor.userId, projectMemberStatus: 'active' },
      )
      .where('message.tenantId = :tenantId', { tenantId: actor.tenantId })
      .andWhere('(scope.id IS NULL OR viewer.id IS NOT NULL)')
      .andWhere(
        new Brackets((where) => {
          for (const { groupId, cursor, index } of valid) {
            where.orWhere(
              `(message.groupId = :groupId${index} AND message.sequence > :cursor${index})`,
              { [`groupId${index}`]: groupId, [`cursor${index}`]: cursor },
            );
          }
        }),
      )
      .select('message.groupId', 'groupId')
      .addSelect('COUNT(message.id)', 'count')
      .groupBy('message.groupId');
    const rows = await query.getRawMany<{
      groupId: string;
      count: string | number;
    }>();
    return Object.fromEntries(
      rows.map(({ groupId, count }) => [groupId, Number(count)]),
    );
  }

  async detail(actor: CollaborationActor, groupId: string) {
    return (await this.authorize(this.db.manager, actor, groupId)).group;
  }

  async update(
    actor: CollaborationActor,
    groupId: string,
    input: ResourceUpdate,
  ) {
    return this.db.transaction(async (manager) => {
      const { group, member } = await this.authorize(
        manager,
        actor,
        groupId,
        true,
      );
      if (
        member.role === 'member' ||
        (input.status && member.role !== 'owner')
      ) {
        throw new ForbiddenException('群角色无权修改此设置');
      }
      const { settings, ...rest } = input;
      return manager.save(CollaborationGroups, {
        ...group,
        ...rest,
        ...(settings !== undefined
          ? { settings: JSON.stringify(settings) }
          : {}),
      });
    });
  }

  async members(actor: CollaborationActor, groupId: string) {
    await this.authorize(this.db.manager, actor, groupId);
    return this.db.manager.find(CollaborationGroupMembers, {
      where: { tenantId: actor.tenantId, groupId, status: 'active' },
      order: { createdAt: 'ASC', id: 'ASC' },
      take: 500,
    });
  }

  async setMember(
    actor: CollaborationActor,
    groupId: string,
    userId: string,
    role: ManagedMemberRole | null,
  ) {
    return this.setGroupMember(actor, groupId, 'human', userId, role);
  }

  async setGroupMember(
    actor: CollaborationActor,
    groupId: string,
    memberType: 'human' | 'agent',
    memberId: string,
    role: ManagedMemberRole | null,
  ) {
    return this.db.transaction(async (manager) => {
      const { group, member } = await this.authorize(
        manager,
        actor,
        groupId,
        true,
      );
      this.requireActive(group);
      const selfExit =
        role === null && memberType === 'human' && actor.userId === memberId;
      if (member.role !== 'owner' && !selfExit)
        throw new ForbiddenException('仅群主可管理成员');
      if (memberType === 'human' && group.ownerUserId === memberId)
        throw new ConflictException('群主必须先移交所有权');
      const fields = {
        tenantId: actor.tenantId,
        groupId,
        memberType,
        memberId,
      };
      const existing = await manager.findOneBy(
        CollaborationGroupMembers,
        fields,
      );
      if (!role) {
        if (existing?.status === 'active')
          await manager.update(CollaborationGroupMembers, fields, {
            status: 'removed',
          });
        return { removed: true };
      }
      if (memberType === 'human') {
        await this.access.requireTenantMember(actor.tenantId, memberId);
      } else {
        await this.agents.assertAgentCallable({
          tenantId: actor.tenantId,
          userId: actor.userId,
          agentId: memberId,
        });
      }
      return manager.save(CollaborationGroupMembers, {
        ...existing,
        ...fields,
        id: existing?.id ?? randomUUID(),
        role,
        status: 'active',
      });
    });
  }

  /** E02.04 — block new work when group archived or actor not an active member. */
  async assertCallableMember(
    actor: CollaborationActor,
    groupId: string,
    memberType: 'human' | 'agent' = 'human',
    memberId = actor.userId,
  ): Promise<void> {
    const { group } = await this.authorize(this.db.manager, actor, groupId);
    this.requireActive(group);
    const active = await this.db.manager.existsBy(CollaborationGroupMembers, {
      tenantId: actor.tenantId,
      groupId,
      memberType,
      memberId,
      status: 'active',
    });
    if (!active) {
      throw new ForbiddenException('成员已不在群内，无法发起新任务');
    }
  }

  async listMessages(
    actor: CollaborationActor,
    groupId: string,
    page: MessagePage,
  ) {
    await this.authorize(this.db.manager, actor, groupId);
    const rows = await this.visibleMessages(this.db.manager, actor, groupId)
      .andWhere('message.sequence > :after', { after: page.after })
      .orderBy('message.sequence', 'ASC')
      .limit(page.limit + 1)
      .getRawAndEntities<{ message_id: string; project_id: string | null }>();
    const projectIds = new Map(
      rows.raw.map((row) => [row.message_id, row.project_id]),
    );
    return {
      items: rows.entities
        .slice(0, page.limit)
        .map((row) => this.messageView(row, projectIds.get(row.id))),
      nextCursor:
        rows.entities.length > page.limit
          ? rows.entities[page.limit - 1].sequence
          : null,
    };
  }

  async searchMessages(
    actor: CollaborationActor,
    query: string,
    limit: number,
  ) {
    const escapedQuery = query.toLowerCase().replace(/[!%_]/g, '!$&');
    const rows = await this.db
      .getRepository(CollaborationGroupMessages)
      .createQueryBuilder('message')
      .innerJoin(
        CollaborationGroups.options.name,
        'visibleGroup',
        'visibleGroup.id = message.groupId AND visibleGroup.tenantId = message.tenantId AND visibleGroup.status = :activeGroup',
        { activeGroup: 'active' },
      )
      .innerJoin(
        CollaborationGroupMembers.options.name,
        'viewerGroupMember',
        'viewerGroupMember.tenantId = message.tenantId AND viewerGroupMember.groupId = message.groupId AND viewerGroupMember.memberType = :humanMember AND viewerGroupMember.memberId = :userId AND viewerGroupMember.status = :activeMember',
        { humanMember: 'human', userId: actor.userId, activeMember: 'active' },
      )
      .leftJoin(
        BusinessProjectLinks.options.name,
        'projectScope',
        'projectScope.tenantId = message.tenantId AND projectScope.resourceType = :groupMessageType AND projectScope.resourceId = message.id',
        { groupMessageType: 'group_message' },
      )
      .leftJoin(
        BusinessProjects.options.name,
        'activeProject',
        'activeProject.tenantId = projectScope.tenantId AND activeProject.id = projectScope.projectId AND activeProject.status = :activeProjectStatus',
        { activeProjectStatus: 'active' },
      )
      .leftJoin(
        BusinessProjectMembers.options.name,
        'viewerProjectMember',
        'viewerProjectMember.tenantId = projectScope.tenantId AND viewerProjectMember.projectId = projectScope.projectId AND viewerProjectMember.userId = :userId AND viewerProjectMember.status = :activeProjectMember',
        { activeProjectMember: 'active' },
      )
      .where('message.tenantId = :tenantId', { tenantId: actor.tenantId })
      .andWhere("LOWER(message.content) LIKE :pattern ESCAPE '!'", {
        pattern: `%${escapedQuery}%`,
      })
      .andWhere(
        '(projectScope.id IS NULL OR (activeProject.id IS NOT NULL AND viewerProjectMember.id IS NOT NULL))',
      )
      .select([
        'message.id',
        'message.groupId',
        'message.content',
        'message.sequence',
        'message.createdAt',
        'visibleGroup.name',
        'visibleGroup.type',
      ])
      .addSelect('projectScope.projectId', 'project_id')
      .distinct(true)
      .orderBy('message.createdAt', 'DESC')
      .addOrderBy('message.id', 'DESC')
      .limit(limit)
      .getRawAndEntities<{
        message_id: string;
        visibleGroup_name: string;
        visibleGroup_type: string;
        project_id: string | null;
      }>();

    const details = new Map(rows.raw.map((row) => [row.message_id, row]));
    return rows.entities.map((message) => {
      const content = message.content;
      const points = Array.from(content);
      const matchIndex = content.toLowerCase().indexOf(query.toLowerCase());
      const start =
        matchIndex < 0
          ? 0
          : Math.max(0, Array.from(content.slice(0, matchIndex)).length - 80);
      const excerpt = points.slice(start, start + 240).join('');
      return {
        id: message.id,
        groupId: message.groupId,
        groupName: details.get(message.id)?.visibleGroup_name ?? '',
        groupType: details.get(message.id)?.visibleGroup_type ?? 'temporary',
        sequence: message.sequence,
        projectId: details.get(message.id)?.project_id ?? null,
        createdAt: message.createdAt,
        excerpt: `${start > 0 ? '…' : ''}${excerpt}${start + 240 < points.length ? '…' : ''}`,
      };
    });
  }

  async getMessage(actor: CollaborationActor, groupId: string, id: string) {
    await this.authorize(this.db.manager, actor, groupId);
    const {
      entities: [message],
      raw: [scope],
    } = await this.visibleMessages(this.db.manager, actor, groupId)
      .andWhere('message.id = :messageId', { messageId: id })
      .getRawAndEntities<{ project_id: string | null }>();
    if (!message) throw new NotFoundException('群消息不存在或不可访问');
    return this.messageView(message, scope?.project_id);
  }

  async sendMessage(
    actor: CollaborationActor,
    groupId: string,
    input: SendGroupMessage,
    beforeSend?: (manager: EntityManager) => Promise<void>,
    onStore?: (manager: EntityManager, messageId: string) => Promise<void>,
  ) {
    if (input.mentions.some((mention) => 'agentId' in mention)) {
      await this.agents.ensureTenant(actor.tenantId);
    }
    return this.db.transaction(async (manager) => {
      // Project/group association writes lock the project before the group.
      const project = input.projectId
        ? await manager.findOne(BusinessProjects, {
            where: { tenantId: actor.tenantId, id: input.projectId },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      const { group } = await this.authorize(manager, actor, groupId, true);
      if (input.projectId) {
        const projectScope = {
          tenantId: actor.tenantId,
          projectId: input.projectId,
        };
        const member =
          project &&
          (await manager.existsBy(BusinessProjectMembers, {
            ...projectScope,
            userId: actor.userId,
            status: 'active',
          }));
        const linked =
          member &&
          (await manager.existsBy(BusinessProjectLinks, {
            ...projectScope,
            resourceType: 'group',
            resourceId: groupId,
          }));
        if (!linked) throw new NotFoundException('群项目不存在或不可访问');
        if (project?.status !== 'active')
          throw new ConflictException('项目已归档');
      }
      await beforeSend?.(manager);
      const scope = { tenantId: actor.tenantId, groupId };
      const sender = {
        senderType: 'human' as const,
        senderId: actor.userId,
        idempotencyKey: input.idempotencyKey,
      };
      const requestMentions = JSON.stringify(input.mentions);
      const attachmentRefs = JSON.stringify(input.attachmentRefs ?? []);
      const replyToMessageId = input.replyToMessageId ?? null;
      const saved = await manager.findOneBy(CollaborationGroupMessages, {
        ...scope,
        ...sender,
      });
      if (saved) {
        const savedScope = await manager.findOneBy(BusinessProjectLinks, {
          tenantId: actor.tenantId,
          resourceType: 'group_message',
          resourceId: saved.id,
        });
        if (
          saved.content !== input.content ||
          this.clientMentionsJson(saved.mentions) !== requestMentions ||
          saved.attachmentRefs !== attachmentRefs ||
          saved.replyToMessageId !== replyToMessageId ||
          savedScope?.projectId !== input.projectId
        ) {
          throw new ConflictException('相同幂等键已用于不同的消息内容');
        }
        await onStore?.(manager, saved.id);
        return this.messageView(saved, savedScope?.projectId);
      }

      this.requireActive(group);
      if (replyToMessageId) {
        const original = await this.visibleMessages(manager, actor, groupId)
          .andWhere('message.id = :messageId', { messageId: replyToMessageId })
          .getRawOne<{ project_id: string | null }>();
        if (!original) throw new NotFoundException('引用消息不存在');
        if (original.project_id && original.project_id !== input.projectId)
          throw new ConflictException('请在原项目中回复此消息');
      }
      const recipients = new Set(
        input.mentions.flatMap((mention) =>
          'userId' in mention ? [mention.userId] : [],
        ),
      );
      for (const userId of recipients) {
        if (
          !(await manager.existsBy(CollaborationGroupMembers, {
            ...scope,
            memberType: 'human',
            memberId: userId,
            status: 'active',
          }))
        ) {
          throw new ForbiddenException('被提及的员工已不在群内');
        }
        await this.access.requireTenantMember(actor.tenantId, userId);
        if (
          project &&
          !(await manager.existsBy(BusinessProjectMembers, {
            tenantId: actor.tenantId,
            projectId: project.id,
            userId,
            status: 'active',
          }))
        ) {
          throw new ForbiddenException('被提及的员工无法查看此项目的消息');
        }
      }
      const agentVersions = new Map<string, EnterpriseAgentVersionConfig>();
      for (const agentId of new Set(
        input.mentions.flatMap((mention) =>
          'agentId' in mention ? [mention.agentId] : [],
        ),
      )) {
        if (
          !(await manager.existsBy(CollaborationGroupMembers, {
            ...scope,
            memberType: 'agent',
            memberId: agentId,
            status: 'active',
          }))
        ) {
          throw new ForbiddenException('被提及的数字员工已不在群内');
        }
        await this.agents.assertAgentCallable({
          tenantId: actor.tenantId,
          userId: actor.userId,
          agentId,
          ...(project ? { projectId: project.id } : {}),
        });
        const published = await this.agents.getPublishedVersion(
          actor.tenantId,
          agentId,
          manager,
        );
        agentVersions.set(agentId, published);
      }
      const mentions = JSON.stringify(
        input.mentions.map((mention) => {
          if (!('agentId' in mention)) return mention;
          const agentVersion = agentVersions.get(mention.agentId)?.version;
          if (agentVersion === undefined) {
            throw new ConflictException(
              'Published Agent version is unavailable',
            );
          }
          return { ...mention, agentVersion };
        }),
      );
      const sequence = (BigInt(group.lastMessageSequence) + 1n).toString();
      await manager.update(
        CollaborationGroups,
        { tenantId: scope.tenantId, id: groupId },
        { lastMessageSequence: sequence },
      );
      const message = await manager.save(CollaborationGroupMessages, {
        ...scope,
        ...sender,
        id: randomUUID(),
        sequence,
        content: input.content,
        mentions,
        attachmentRefs,
        replyToMessageId,
      });
      if (project)
        await manager.insert(BusinessProjectLinks, {
          id: randomUUID(),
          tenantId: actor.tenantId,
          projectId: project.id,
          resourceType: 'group_message',
          resourceId: message.id,
          sourceMessageId: message.id,
        });
      for (const id of [...new Set(input.attachmentRefs)].sort()) {
        const result = await manager.update(
          GroupAttachments,
          {
            ...scope,
            id,
            ownerId: actor.userId,
            messageId: IsNull(),
            status: 'ready',
            expiresAt: Or(IsNull(), MoreThan(new Date())),
          },
          { messageId: message.id, status: 'attached' },
        );
        if (result.affected !== 1)
          throw new ForbiddenException('附件未就绪、已过期或不可访问');
      }
      for (const [agentId, version] of agentVersions) {
        // A published registry reference alone grants no desktop capabilities.
        await manager.insert(EnterpriseAgentDispatches, {
          ...scope,
          messageId: message.id,
          agentId,
          agentVersion: version.version,
          actorId: actor.userId,
          projectId: project?.id ?? null,
          status: 'pending',
          snapshot: JSON.stringify({
            version,
            memberId: actor.userId,
            projectId: project?.id ?? null,
            groupId,
          }),
        });
      }
      if (agentVersions.size)
        await this.domainEvents.emitInTransaction(manager, {
          tenantId: actor.tenantId,
          eventType: GROUP_AGENT_EVENT,
          aggregateType: 'group_message',
          aggregateId: message.id,
          idempotencyKey: 'group-agent:' + message.id,
        });
      for (const userId of recipients) {
        if (userId === actor.userId) continue;
        await manager.insert(EmployeeNotifications, {
          ...scope,
          id: randomUUID(),
          messageId: message.id,
          userId,
          kind: 'mention',
          readAt: null,
          createdAt: new Date(),
        });
      }
      await onStore?.(manager, message.id);
      await this.domainEvents.emitInTransaction(manager, {
        tenantId: actor.tenantId,
        eventType: 'collaboration.group.message.created',
        aggregateType: 'collaboration_group',
        aggregateId: groupId,
        idempotencyKey: `group-message:${message.id}`,
        payload: { messageId: message.id, sequence },
      });
      return this.messageView(message, project?.id);
    });
  }

  async authorize(
    manager: EntityManager,
    actor: CollaborationActor,
    groupId: string,
    lock = false,
  ) {
    const group = await manager.findOne(CollaborationGroups, {
      where: { tenantId: actor.tenantId, id: groupId },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!group) throw new NotFoundException('工作群不存在或不可访问');
    const member = await manager.findOneBy(CollaborationGroupMembers, {
      tenantId: actor.tenantId,
      groupId,
      memberType: 'human',
      memberId: actor.userId,
      status: 'active',
    });
    if (!member) throw new NotFoundException('工作群不存在或不可访问');
    return { group, member };
  }

  private requireActive(group: CollaborationGroup) {
    if (group.status !== 'active') throw new ConflictException('群已归档');
  }

  private visibleMessages(
    manager: EntityManager,
    actor: CollaborationActor,
    groupId: string,
  ) {
    return manager
      .getRepository(CollaborationGroupMessages)
      .createQueryBuilder('message')
      .leftJoin(
        BusinessProjectLinks.options.name,
        'scope',
        'scope.tenantId = message.tenantId AND scope.resourceType = :resourceType AND scope.resourceId = message.id',
        { resourceType: 'group_message' },
      )
      .leftJoin(
        BusinessProjectMembers.options.name,
        'viewer',
        'viewer.tenantId = scope.tenantId AND viewer.projectId = scope.projectId AND viewer.userId = :userId AND viewer.status = :memberStatus',
        { userId: actor.userId, memberStatus: 'active' },
      )
      .where('message.tenantId = :tenantId AND message.groupId = :groupId', {
        tenantId: actor.tenantId,
        groupId,
      })
      .andWhere('(scope.id IS NULL OR viewer.id IS NOT NULL)')
      .addSelect('scope.projectId', 'project_id');
  }

  private messageView(
    row: CollaborationGroupMessage,
    projectId?: string | null,
  ): GroupMessageEnvelope {
    const { mentions, attachmentRefs, ...message } = row;
    return attachDeliveryToEnvelope({
      ...message,
      projectId: projectId ?? null,
      mentions: JSON.parse(
        mentions ?? '[]',
      ) as GroupMessageEnvelope['mentions'],
      attachmentRefs: JSON.parse(attachmentRefs ?? '[]') as string[],
    });
  }

  private clientMentionsJson(raw: string | null): string {
    const mentions = JSON.parse(raw ?? '[]') as Array<Record<string, unknown>>;
    return JSON.stringify(
      mentions.map((mention) => {
        const clientMention = { ...mention };
        delete clientMention.agentVersion;
        return clientMention;
      }),
    );
  }
}
