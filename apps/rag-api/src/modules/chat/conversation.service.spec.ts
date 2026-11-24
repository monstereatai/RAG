import { ConversationService } from './conversation.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('ConversationService deletion cleanup', () => {
  it('cleans parsed conversation attachments after the delete event', async () => {
    let deletedHandler:
      | ((event: { aggregateId: string; payload: string; tenantId: string }) => Promise<void>)
      | undefined;
    const domainEvents = {
      registerInternalHandler: jest.fn((_type, handler) => {
        deletedHandler = handler;
      }),
    };
    const shortTermMemory = { clearConversation: jest.fn().mockResolvedValue(undefined) };
    const memoryService = { deleteSessionMemory: jest.fn().mockResolvedValue(undefined) };
    const conversationEmbedding = { deleteByThreadId: jest.fn().mockResolvedValue(undefined) };
    const conversationAttachments = { removeAll: jest.fn().mockResolvedValue({ deleted: 1 }) };
    const service = new ConversationService(
      { findOne: jest.fn().mockResolvedValue(null) } as never,
      {} as never,
      { isConfigured: () => false } as never,
      shortTermMemory as never,
      memoryService as never,
      conversationEmbedding as never,
      domainEvents as never,
      conversationAttachments as never,
    );

    await deletedHandler?.({
      aggregateId: 'thread-1',
      tenantId: 'tenant-1',
      payload: JSON.stringify({ userId: 'admin:owner-hash' }),
    });

    expect(conversationAttachments.removeAll).toHaveBeenCalledWith(
      'admin:owner-hash',
      'thread-1',
    );
    expect(shortTermMemory.clearConversation).toHaveBeenCalledWith('thread-1');
    expect(memoryService.deleteSessionMemory).toHaveBeenCalledWith(
      'admin:owner-hash',
      'thread-1',
    );
  });
});

describe('ConversationService QA Ops endpoints', () => {
  function createBuilder(rawRows: unknown[] = []) {
    const builder: Record<string, any> = {};
    for (const method of [
      'innerJoin',
      'select',
      'addSelect',
      'where',
      'andWhere',
      'from',
      'setParameters',
      'setParameter',
      'orderBy',
      'addOrderBy',
      'take',
    ]) {
      builder[method] = jest.fn(() => builder);
    }
    builder.getQuery = jest.fn(() => 'SELECT ranked conversation messages');
    builder.getParameters = jest.fn(() => ({
      userId: 'owner-1',
      tenantId: 'tenant-1',
    }));
    builder.getRawMany = jest.fn().mockResolvedValue(rawRows);
    return builder;
  }

  function createService(
    conversationRepo: Record<string, any>,
    messageRepo: Record<string, any>,
    redisProvider: Record<string, any> = { isEnabled: () => false, del: jest.fn() },
    domainEvents: Record<string, any> = {
      registerInternalHandler: jest.fn(),
      emitInTransaction: jest.fn().mockResolvedValue(undefined),
    },
  ) {
    return new ConversationService(
      conversationRepo as never,
      messageRepo as never,
      redisProvider as never,
      { clearConversation: jest.fn() } as never,
      { deleteSessionMemory: jest.fn() } as never,
      { deleteByThreadId: jest.fn() } as never,
      domainEvents as never,
      { removeAll: jest.fn() } as never,
    );
  }

  it('searches only owner and tenant messages, returns snippets and caps results', async () => {
    const content = 'A private message contains Needle_50% and more text.';
    const rankedBuilder = createBuilder();
    const outerBuilder = createBuilder([
      {
        thread_id: 'thread-1',
        title: 'Original conversation title',
        message_index: '3',
        role: 'human',
        content: `${content}\n\n<!-- rag-message-meta:eyJzZWNyZXQiOiJub3QtcmV0dXJuZWQifQ -->`,
        created_at: new Date('2026-01-02T03:04:05.000Z'),
        updated_at: new Date('2026-01-03T03:04:05.000Z'),
      },
    ]);
    const messageRepo = {
      createQueryBuilder: jest.fn(() => rankedBuilder),
      manager: { createQueryBuilder: jest.fn(() => outerBuilder) },
    };
    const service = createService({} as any, messageRepo as any);

    await expect(
      service.searchMessages('Needle_50%', 'owner-1', 'tenant-1', 100),
    ).resolves.toEqual([
      {
        threadId: 'thread-1',
        title: 'Original conversation title',
        messageIndex: 2,
        role: 'human',
        createdAt: '2026-01-02T03:04:05.000Z',
        updatedAt: '2026-01-03T03:04:05.000Z',
        snippet: content,
      },
    ]);
    expect(rankedBuilder.where).toHaveBeenCalledWith(
      'conversation.userId = :userId',
      { userId: 'owner-1' },
    );
    expect(rankedBuilder.andWhere).toHaveBeenNthCalledWith(
      1,
      'conversation.tenantId = :tenantId',
      { tenantId: 'tenant-1' },
    );
    expect(rankedBuilder.andWhere).toHaveBeenNthCalledWith(
      2,
      'message.tenantId = :tenantId',
      { tenantId: 'tenant-1' },
    );
    expect(outerBuilder.setParameter).toHaveBeenCalledWith(
      'query',
      '%needle!_50!%%',
    );
    expect(outerBuilder.take).toHaveBeenCalledWith(50);
    expect(rankedBuilder.addSelect).toHaveBeenCalledWith(
      expect.stringContaining('ROW_NUMBER() OVER'),
      'message_index',
    );
  });

  it('rejects an empty conversation search query', async () => {
    const service = createService({} as any, {} as any);
    await expect(
      service.searchMessages('   ', 'owner-1', 'tenant-1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('updates titles with one owner and tenant scoped write and invalidates cache', async () => {
    const conversationRepository = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      findOne: jest.fn(),
    };
    const manager = {
      getRepository: jest.fn(() => conversationRepository),
    };
    const conversationRepo = {
      manager: {
        transaction: jest.fn((callback) => callback(manager)),
      },
    };
    const redisProvider = { isEnabled: () => true, del: jest.fn() };
    const domainEvents = {
      registerInternalHandler: jest.fn(),
      emitInTransaction: jest.fn().mockResolvedValue(undefined),
    };
    const service = createService(
      conversationRepo,
      {} as any,
      redisProvider,
      domainEvents,
    );

    await expect(
      service.renameConversation('thread-1', '  Renamed  ', 'owner-1', 'tenant-1'),
    ).resolves.toEqual({ threadId: 'thread-1', title: 'Renamed' });
    expect(conversationRepository.update).toHaveBeenCalledWith(
      { id: 'thread-1', userId: 'owner-1', tenantId: 'tenant-1' },
      { title: 'Renamed' },
    );
    expect(domainEvents.emitInTransaction).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        eventType: 'conversation.cache_invalidate',
        aggregateId: 'thread-1',
        payload: { userId: 'owner-1' },
      }),
    );
    expect(redisProvider.del).toHaveBeenCalled();
  });

  it('does not rename a conversation owned by another user or tenant', async () => {
    const conversationRepository = {
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      findOne: jest.fn().mockResolvedValue(null),
    };
    const manager = {
      getRepository: jest.fn(() => conversationRepository),
    };
    const conversationRepo = {
      manager: {
        transaction: jest.fn((callback) => callback(manager)),
      },
    };
    const domainEvents = {
      registerInternalHandler: jest.fn(),
      emitInTransaction: jest.fn(),
    };
    const service = createService(
      conversationRepo,
      {} as any,
      { isEnabled: () => false, del: jest.fn() },
      domainEvents,
    );

    await expect(
      service.renameConversation('thread-1', 'Renamed', 'owner-1', 'tenant-1'),
    ).resolves.toBeNull();
    expect(conversationRepository.update).toHaveBeenCalledWith(
      { id: 'thread-1', userId: 'owner-1', tenantId: 'tenant-1' },
      { title: 'Renamed' },
    );
    expect(domainEvents.emitInTransaction).not.toHaveBeenCalled();
  });

  it('accepts an unchanged title when the database reports no changed rows', async () => {
    const conversationRepository = {
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      findOne: jest.fn().mockResolvedValue({ id: 'thread-1', title: 'Same' }),
    };
    const manager = { getRepository: jest.fn(() => conversationRepository) };
    const service = createService(
      { manager: { transaction: (callback: (manager: unknown) => unknown) => callback(manager) } },
      {} as any,
      { isEnabled: () => false, del: jest.fn() },
    );

    await expect(
      service.renameConversation('thread-1', 'Same', 'owner-1', 'tenant-1'),
    ).resolves.toEqual({ threadId: 'thread-1', title: 'Same' });
    expect(conversationRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'thread-1', userId: 'owner-1', tenantId: 'tenant-1' },
      select: { id: true, title: true },
    });
  });

  it('rejects empty and overlong titles', async () => {
    const service = createService({} as any, {} as any);
    await expect(
      service.renameConversation('thread-1', ' ', 'owner-1', 'tenant-1'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.renameConversation('thread-1', 'x'.repeat(101), 'owner-1', 'tenant-1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('checks conversation ownership and tenant before returning attachment context', async () => {
    const conversationRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 'thread-1' }),
    };
    const service = createService(conversationRepo, {} as any);

    await service.assertAccessible('thread-1', 'owner-1', 'tenant-a');
    expect(conversationRepo.findOne).toHaveBeenCalledWith({
      where: { id: 'thread-1', userId: 'owner-1', tenantId: 'tenant-a' },
      select: { id: true },
    });

    conversationRepo.findOne.mockResolvedValue(null);
    await expect(
      service.assertAccessible('thread-1', 'owner-1', 'tenant-b'),
    ).rejects.toThrow(NotFoundException);
    expect(conversationRepo.findOne).toHaveBeenLastCalledWith({
      where: { id: 'thread-1', userId: 'owner-1', tenantId: 'tenant-b' },
      select: { id: true },
    });
  });
});
