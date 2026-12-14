import {
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import {
  BusinessProjectLinks,
  CollaborationGroupMembers,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  EnterpriseAgentDispatches,
  type EnterpriseAgentDispatchRow,
} from '../../providers/db/entities/enterprise-workspace.entity';
import { ChatService } from '../chat/chat.service';
import {
  DomainEventsService,
  GROUP_AGENT_EVENT,
} from '../domain-events/domain-events.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import {
  parseCollaborationInput as parse,
  resourceId,
} from './collaboration.dto';

@Injectable()
export class GroupAgentDispatchService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly events: DomainEventsService,
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
    private readonly agents: EnterpriseAgentRegistry,
    private readonly chat: ChatService,
  ) {}
  onModuleInit() {
    this.events.registerInternalHandler(GROUP_AGENT_EVENT, async (event) => {
      if (!event.tenantId || event.aggregateType !== 'group_message')
        throw new Error('Invalid group dispatch event');
      await this.dispatch(event.tenantId, event.aggregateId);
    });
  }
  private async verify(row: EnterpriseAgentDispatchRow) {
    const {
      tenantId,
      actorId: userId,
      agentId,
      groupId,
      projectId,
      messageId,
    } = row;
    const actor = { tenantId, userId };
    await this.access.requireTenantMember(tenantId, userId);
    const group = await this.groups.detail(actor, groupId);
    if (
      group.status !== 'active' ||
      !(await this.db.manager.existsBy(CollaborationGroupMembers, {
        tenantId,
        groupId,
        memberType: 'agent',
        memberId: agentId,
        status: 'active',
      }))
    )
      throw new ForbiddenException();
    const message = await this.groups.getMessage(actor, groupId, messageId);
    if (
      message.senderType !== 'human' ||
      message.senderId !== userId ||
      message.projectId !== projectId ||
      !message.mentions.some(
        (m) =>
          'agentId' in m &&
          m.agentId === agentId &&
          'agentVersion' in m &&
          m.agentVersion === row.agentVersion,
      )
    )
      throw new ForbiddenException();
    if (
      projectId &&
      !(await this.db.manager.existsBy(BusinessProjectLinks, {
        tenantId,
        projectId,
        resourceType: 'group',
        resourceId: groupId,
      }))
    )
      throw new ForbiddenException();
    const definition = await this.agents.assertAgentCallable({
      ...actor,
      agentId,
      ...(projectId ? { projectId } : {}),
    });
    return { message, definition };
  }
  async dispatch(tenantId: string, messageId: string) {
    const repo = this.db.getRepository(EnterpriseAgentDispatches);
    const rows = await repo.findBy({ tenantId, messageId, status: 'pending' });
    for (const row of rows) {
      const key = { tenantId, messageId, agentId: row.agentId };
      // Redelivery must never repeat a tool or a charged model request.
      const claimed = await repo.update(
        { ...key, status: 'pending' },
        { status: 'running', updatedAt: new Date() },
      );
      if (claimed.affected !== 1) continue;
      const controller = new AbortController();
      let checking = false;
      let timer: ReturnType<typeof setInterval> | undefined;
      try {
        const { message, definition } = await this.verify(row);
        const version = await this.agents.getVersionConfig(
          tenantId,
          row.agentId,
          row.agentVersion,
        );
        if (
          version.runtimeRef !== 'agent-core' ||
          version.version !== row.agentVersion ||
          !version.published
        )
          throw new ForbiddenException();
        timer = setInterval(() => {
          if (checking || controller.signal.aborted) return;
          checking = true;
          void this.verify(row)
            .catch(() => controller.abort())
            .finally(() => {
              checking = false;
            });
        }, 2000);
        const rolePresetId = version.promptRef?.startsWith('role-preset:')
          ? version.promptRef.slice('role-preset:'.length)
          : undefined;
        const result = await this.chat.chat(
          {
            query:
              definition.jobTitle +
              '，请处理以下工作群消息：\n' +
              message.content,
            ...(rolePresetId ? { rolePresetId } : {}),
            ...(row.projectId ? { scope: { projectId: row.projectId } } : {}),
          },
          row.actorId,
          undefined,
          {
            tenantId,
            signal: controller.signal,
            ...(version.modelRef && version.modelRef !== 'default'
              ? { model: version.modelRef }
              : {}),
          },
        );
        await this.verify(row);
        controller.signal.throwIfAborted();
        await repo.update(
          { ...key, status: 'running' },
          {
            status: 'completed',
            answer: Array.from(result.answer).slice(0, 12000).join(''),
            threadId: result.threadId ?? null,
            updatedAt: new Date(),
          },
        );
      } catch (error) {
        const denied =
          controller.signal.aborted ||
          error instanceof ForbiddenException ||
          error instanceof NotFoundException;
        await repo.update(
          { ...key, status: 'running' },
          { status: denied ? 'revoked' : 'failed', updatedAt: new Date() },
        );
      } finally {
        if (timer) clearInterval(timer);
      }
    }
  }
  async results(actor: CollaborationActor, groupId: string, messageId: string) {
    const rows = await this.db.getRepository(EnterpriseAgentDispatches).findBy({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      groupId,
      messageId,
    });
    if (!rows.length) throw new NotFoundException('无可访问的数字员工结果');
    const items = [];
    for (const row of rows) {
      const { definition } = await this.verify(row);
      items.push({
        agentId: row.agentId,
        name: definition.displayName,
        version: row.agentVersion,
        status: row.status,
        answer: row.status === 'completed' ? row.answer : null,
        threadId: row.threadId,
      });
    }
    return { items };
  }
}

@Controller('collaboration/groups/:groupId/messages/:messageId/agents')
export class GroupAgentDispatchController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly dispatches: GroupAgentDispatchService,
  ) {}
  @Get()
  async results(
    @CurrentUser() user: JwtPayload,
    @Param('groupId') groupId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.dispatches.results(
      await this.access.authenticate(user),
      parse(resourceId, groupId),
      parse(resourceId, messageId),
    );
  }
}
