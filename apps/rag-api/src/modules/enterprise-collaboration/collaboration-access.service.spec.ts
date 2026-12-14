import { CollaborationAccessService } from './collaboration-access.service';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import { createEnterpriseAgentRegistryDataSource } from './enterprise-agent-registry.test-support';

describe('CollaborationAccessService employee directory', () => {
  it('returns only authorized directory entries and does not expose raw agent definitions', async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const db = {
      getRepository: jest.fn().mockReturnValue({
        createQueryBuilder: jest.fn().mockReturnValue(query),
      }),
    };
    const registry = new EnterpriseAgentRegistry(
      createEnterpriseAgentRegistryDataSource(),
    );
    await registry.upsertDefinition({
      tenantId: 'tenant-a',
      agentId: 'private.finance',
      roleFamily: 'data',
      jobTitle: 'Finance analyst',
      displayName: 'Finance agent',
      aliases: [],
      visibility: 'private',
      enabled: true,
    });
    const service = new CollaborationAccessService(
      {} as never,
      db as never,
      registry,
      {
        resolveFavoriteIds: jest.fn(
          async ({ defaults }: { defaults: ReadonlySet<string> }) =>
            new Set(defaults),
        ),
      } as never,
    );

    const result = await service.listEmployees(
      { tenantId: 'tenant-a', userId: 'employee-a' },
      { limit: 30 },
    );

    expect(Object.keys(result).sort()).toEqual(['items', 'nextCursor']);
    expect(
      result.items.some(
        (item) => item.kind === 'agent' && item.id === 'private.finance',
      ),
    ).toBe(false);
  });
});
