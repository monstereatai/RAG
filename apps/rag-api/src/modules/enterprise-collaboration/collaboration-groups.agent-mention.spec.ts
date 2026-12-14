import {
  EmployeeNotifications,
  EnterpriseAgentDispatches,
} from '../../providers/db/entities/enterprise-workspace.entity';
import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import {
  BusinessProjectLinks,
  BusinessProjectMembers,
  BusinessProjects,
  CollaborationGroupMembers,
  CollaborationGroupMessages,
  CollaborationGroups,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { CollaborationGroupsService } from './collaboration-groups.service';
import { sendGroupMessage, type SendGroupMessage } from './collaboration.dto';

const actor = { tenantId: 'tenant-a', userId: 'user-a' };
const groupId = 'group-a';
const agentId = 'ecommerce-operator';
const projectId = 'project-a';

function createHarness(options?: {
  agentGroupMember?: boolean;
  projectMember?: boolean;
  rejectAgent?: boolean;
  agentVersion?: number;
  existingMessage?: Record<string, unknown>;
}) {
  let publishedVersion = options?.agentVersion ?? 1;
  let storedMessage = options?.existingMessage ?? null;
  const group = {
    id: groupId,
    tenantId: actor.tenantId,
    ownerUserId: actor.userId,
    name: 'Engineering',
    type: 'project',
    status: 'active',
    lastMessageSequence: '0',
  };
  const project = {
    id: projectId,
    tenantId: actor.tenantId,
    ownerUserId: actor.userId,
    name: 'Commerce',
    type: 'ecommerce',
    status: 'active',
  };
  const manager = {
    findOne: jest.fn((entity: unknown) =>
      Promise.resolve(
        entity === CollaborationGroups
          ? group
          : entity === BusinessProjects
            ? project
            : null,
      ),
    ),
    findOneBy: jest.fn((entity: unknown, where: Record<string, unknown>) =>
      Promise.resolve(
        entity === CollaborationGroupMembers && where.memberType === 'human'
          ? { role: 'owner', status: 'active' }
          : entity === CollaborationGroupMessages
            ? storedMessage
            : null,
      ),
    ),
    existsBy: jest.fn((entity: unknown, where: Record<string, unknown>) =>
      Promise.resolve(
        entity === CollaborationGroupMembers
          ? where.memberType === 'human' || options?.agentGroupMember === true
          : entity === BusinessProjectLinks
            ? true
            : entity === BusinessProjectMembers
              ? options?.projectMember === true
              : false,
      ),
    ),
    update: jest.fn(() => Promise.resolve({ affected: 1 })),
    save: jest.fn((_entity: unknown, row: Record<string, unknown>) => {
      storedMessage = {
        ...row,
        createdAt: new Date('2026-12-08T00:00:00.000Z'),
      };
      return Promise.resolve(storedMessage);
    }),
    insert: jest.fn(() => Promise.resolve({ identifiers: [] })),
  };
  const db = {
    manager,
    transaction: (operation: (tx: typeof manager) => Promise<unknown>) =>
      operation(manager),
  };
  const agents = {
    ensureTenant: jest.fn(() => Promise.resolve()),
    assertAgentCallable: jest.fn(() =>
      options?.rejectAgent
        ? Promise.reject(new ForbiddenException('project binding required'))
        : Promise.resolve({ agentId }),
    ),
    getPublishedVersion: jest.fn(() =>
      Promise.resolve({ version: publishedVersion }),
    ),
  };
  const domainEvents = { emitInTransaction: jest.fn(() => Promise.resolve()) };
  const service = new CollaborationGroupsService(
    db as unknown as DataSource,
    domainEvents as never,
    { requireTenantMember: jest.fn().mockResolvedValue(undefined) } as never,
    agents as never,
  );
  return {
    service,
    manager,
    agents,
    domainEvents,
    setPublishedVersion: (version: number) => {
      publishedVersion = version;
    },
  };
}

function message(project = false): SendGroupMessage {
  return {
    content: '请@电商处理',
    idempotencyKey: 'message-agent-1',
    mentions: [{ kind: 'agent', agentId, label: '电商', start: 1, end: 4 }],
    attachmentRefs: [],
    ...(project ? { projectId } : {}),
  };
}

describe('CollaborationGroupsService Agent mentions', () => {
  it('stores a structured Agent mention only after member and project authorization', async () => {
    const harness = createHarness({
      agentGroupMember: true,
      projectMember: true,
    });
    const result = await harness.service.sendMessage(
      actor,
      groupId,
      message(true),
    );

    expect(harness.agents.assertAgentCallable).toHaveBeenCalledWith({
      tenantId: actor.tenantId,
      userId: actor.userId,
      agentId,
      projectId,
    });
    expect(result.mentions).toEqual([
      { ...message(true).mentions[0], agentVersion: 1 },
    ]);
    expect(harness.agents.getPublishedVersion).toHaveBeenCalledWith(
      actor.tenantId,
      agentId,
      harness.manager,
    );
    expect(harness.manager.update).toHaveBeenCalledWith(
      CollaborationGroups,
      { tenantId: actor.tenantId, id: groupId },
      { lastMessageSequence: '1' },
    );
    expect(harness.manager.insert).toHaveBeenCalledWith(
      EnterpriseAgentDispatches,
      expect.objectContaining({
        agentId,
        agentVersion: 1,
        actorId: actor.userId,
        groupId,
        projectId,
        status: 'pending',
        snapshot: JSON.stringify({
          version: { version: 1 },
          memberId: actor.userId,
          projectId,
          groupId,
        }),
      }),
    );
    expect(harness.domainEvents.emitInTransaction).toHaveBeenCalledTimes(2);
    expect(harness.domainEvents.emitInTransaction).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({
        eventType: 'collaboration.agent.dispatch',
        aggregateId: result.id,
      }),
    );
  });

  it('writes one inbox item for repeated human mentions and idempotent retries', async () => {
    const h = createHarness({});
    const mention = { userId: 'user-b', label: '电商', start: 1, end: 4 };
    const input = { ...message(), mentions: [mention, mention] };
    await h.service.sendMessage(actor, groupId, input);
    await h.service.sendMessage(actor, groupId, input);
    expect(h.manager.insert).toHaveBeenCalledTimes(1);
    expect(h.manager.insert).toHaveBeenCalledWith(
      EmployeeNotifications,
      expect.objectContaining({
        tenantId: actor.tenantId,
        groupId,
        userId: 'user-b',
        kind: 'mention',
      }),
    );
  });

  it('rejects unavailable attachment references before publishing a group event', async () => {
    const h = createHarness({});
    h.manager.update
      .mockResolvedValueOnce({ affected: 1 })
      .mockResolvedValueOnce({ affected: 0 });
    await expect(
      h.service.sendMessage(actor, groupId, {
        ...message(),
        mentions: [],
        attachmentRefs: ['missing'],
      }),
    ).rejects.toThrow('附件未就绪');
    expect(h.domainEvents.emitInTransaction).not.toHaveBeenCalled();
  });

  it('rejects a structured mention when the Agent is not an active group member', async () => {
    const harness = createHarness({ projectMember: true });

    await expect(
      harness.service.sendMessage(actor, groupId, message(true)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(harness.agents.assertAgentCallable).not.toHaveBeenCalled();
    expect(harness.manager.update).not.toHaveBeenCalled();
  });

  it('rechecks the project Agent binding before saving a project-scoped mention', async () => {
    const noBinding = createHarness({
      agentGroupMember: true,
      projectMember: true,
      rejectAgent: true,
    });
    await expect(
      noBinding.service.sendMessage(actor, groupId, message(true)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(noBinding.manager.update).not.toHaveBeenCalled();
  });

  it('pins the first authorized Agent version across an idempotent retry', async () => {
    const harness = createHarness({
      agentGroupMember: true,
      agentVersion: 4,
    });

    const first = await harness.service.sendMessage(actor, groupId, message());
    harness.setPublishedVersion(5);
    const retry = await harness.service.sendMessage(actor, groupId, message());

    expect(first.mentions).toEqual([
      { ...message().mentions[0], agentVersion: 4 },
    ]);
    expect(retry.mentions).toEqual(first.mentions);
    expect(harness.agents.getPublishedVersion).toHaveBeenCalledTimes(1);
    expect(harness.manager.save).toHaveBeenCalledTimes(1);
  });

  it('does not accept a client-supplied Agent version snapshot', () => {
    const input = {
      ...message(),
      mentions: [{ ...message().mentions[0], agentVersion: 99 }],
    };

    expect(sendGroupMessage.safeParse(input).success).toBe(false);
  });
});
