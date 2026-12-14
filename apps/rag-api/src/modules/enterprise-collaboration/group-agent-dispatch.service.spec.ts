import { ForbiddenException } from '@nestjs/common';
import { GroupAgentDispatchService } from './group-agent-dispatch.service';
import { GROUP_AGENT_EVENT } from '../domain-events/domain-events.service';

function harness() {
  const actor = { tenantId: 't', userId: 'user' };
  const row = {
    tenantId: 't',
    actorId: 'user',
    messageId: 'message',
    agentId: 'agent',
    agentVersion: 4,
    projectId: 'p',
    groupId: 'g',
    status: 'pending',
    answer: null,
  };
  const repo = {
    findBy: jest.fn((where: Partial<typeof row>) =>
      Promise.resolve(
        Object.entries(where).every(
          ([key, value]) => row[key as keyof typeof row] === value,
        )
          ? [row]
          : [],
      ),
    ),
    update: jest.fn((where: { status: string }, patch: Partial<typeof row>) => {
      if (row.status !== where.status) return Promise.resolve({ affected: 0 });
      Object.assign(row, patch);
      return Promise.resolve({ affected: 1 });
    }),
  };
  const events = { registerInternalHandler: jest.fn() };
  const db = {
    manager: { existsBy: jest.fn().mockResolvedValue(true) },
    getRepository: () => repo,
  };
  const access = {
    requireTenantMember: jest.fn().mockResolvedValue(undefined),
  };
  const message = {
    senderType: 'human',
    senderId: 'user',
    projectId: 'p',
    content: '@助手 汇总需求',
    mentions: [{ agentId: 'agent', agentVersion: 4 }],
  };
  const groups = {
    detail: jest.fn().mockResolvedValue({ status: 'active' }),
    getMessage: jest.fn().mockResolvedValue(message),
  };
  const agents = {
    assertAgentCallable: jest
      .fn()
      .mockResolvedValue({ displayName: '助手', jobTitle: '数字员工' }),
    getVersionConfig: jest.fn().mockResolvedValue({
      version: 4,
      published: true,
      runtimeRef: 'agent-core',
      modelRef: 'default',
    }),
  };
  const chat = {
    chat: jest.fn().mockResolvedValue({ answer: '已整理', threadId: 'thread' }),
  };
  const service = new GroupAgentDispatchService(
    db as never,
    events as never,
    access as never,
    groups as never,
    agents as never,
    chat as never,
  );
  return { actor, row, events, access, groups, agents, chat, service };
}
describe('group agent dispatch', () => {
  it('uses the pinned version and authenticated tenant once across concurrent outbox retries', async () => {
    const { service, events, agents, chat, row, actor } = harness();
    service.onModuleInit();
    expect(events.registerInternalHandler).toHaveBeenCalledWith(
      GROUP_AGENT_EVENT,
      expect.any(Function),
    );
    await Promise.all([
      service.dispatch('t', 'message'),
      service.dispatch('t', 'message'),
    ]);
    expect(agents.getVersionConfig).toHaveBeenCalledWith('t', 'agent', 4);
    expect(chat.chat).toHaveBeenCalledTimes(1);
    expect(chat.chat).toHaveBeenCalledWith(
      expect.objectContaining({ scope: { projectId: 'p' } }),
      'user',
      undefined,
      expect.objectContaining({ tenantId: 't' }),
    );
    expect(row.status).toBe('completed');
    await expect(service.results(actor, 'g', 'message')).resolves.toMatchObject(
      { items: [{ answer: '已整理' }] },
    );
    await expect(
      service.results({ ...actor, userId: 'other' }, 'g', 'message'),
    ).rejects.toThrow();
    agents.assertAgentCallable.mockRejectedValue(new ForbiddenException());
    await expect(service.results(actor, 'g', 'message')).rejects.toThrow(
      ForbiddenException,
    );
  });
  it('does not execute unknown runtimes or agent-authored messages', async () => {
    for (const source of ['runtime', 'sender']) {
      const { service, agents, groups, chat, row } = harness();
      if (source === 'runtime')
        agents.getVersionConfig.mockResolvedValue({
          version: 4,
          published: true,
          runtimeRef: 'unknown',
        });
      else groups.getMessage.mockResolvedValue({ senderType: 'agent' });
      await service.dispatch('t', 'message');
      expect(chat.chat).not.toHaveBeenCalled();
      expect(row.status).toBe('revoked');
    }
  });
  it('aborts in-flight work on revocation and does not save late answers', async () => {
    jest.useFakeTimers();
    try {
      const { service, chat, access, row } = harness();
      chat.chat.mockImplementation(
        (
          _req: unknown,
          _id: string,
          _event: unknown,
          opts: { signal: AbortSignal },
        ) =>
          new Promise((resolve) => {
            opts.signal.addEventListener(
              'abort',
              () => resolve({ answer: 'late' }),
              { once: true },
            );
          }),
      );
      const running = service.dispatch('t', 'message');
      await jest.advanceTimersByTimeAsync(1);
      expect(chat.chat).toHaveBeenCalledTimes(1);
      access.requireTenantMember.mockRejectedValue(new ForbiddenException());
      await jest.advanceTimersByTimeAsync(2000);
      await running;
      expect(row).toMatchObject({ status: 'revoked', answer: null });
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
