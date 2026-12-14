import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EnterpriseAgentFavoritesService } from './enterprise-agent-favorites.service';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import { createEnterpriseAgentRegistryDataSource } from './enterprise-agent-registry.test-support';

describe('EnterpriseAgentFavoritesService', () => {
  it('stores tenant/user-scoped favorite overrides outside the shared Agent definition', async () => {
    const values = new Map<string, string>();
    const redis = {
      isEnabled: () => true,
      get: jest.fn(async (key: string) => values.get(key) ?? null),
      setRequiredOrThrow: jest.fn(async (key: string, value: string) => {
        values.set(key, value);
      }),
    };
    const registry = new EnterpriseAgentRegistry(
      createEnterpriseAgentRegistryDataSource(),
    );
    await registry.ensureTenant('tenant-a');
    const service = new EnterpriseAgentFavoritesService(
      redis as never,
      registry,
    );

    await service.setFavorite({
      tenantId: 'tenant-a',
      userId: 'user-a',
      agentId: 'ecommerce-operator',
      favorite: true,
    });
    expect(
      await service.resolveFavoriteIds({
        tenantId: 'tenant-a',
        userId: 'user-a',
        agentIds: ['ecommerce-operator', 'project-data-analyst'],
        defaults: new Set(),
      }),
    ).toEqual(new Set(['ecommerce-operator']));
    expect(
      await service.resolveFavoriteIds({
        tenantId: 'tenant-a',
        userId: 'user-b',
        agentIds: ['ecommerce-operator'],
        defaults: new Set(),
      }),
    ).toEqual(new Set());
    expect(
      'favoriteOf' in
        (await registry.getDefinition('tenant-a', 'ecommerce-operator')),
    ).toBe(false);
    expect(redis.setRequiredOrThrow).toHaveBeenCalledWith(
      'enterprise-agent-favorite:v1:tenant-a:user-a:ecommerce-operator',
      '1',
      31_536_000,
    );

    await service.setFavorite({
      tenantId: 'tenant-a',
      userId: 'user-a',
      agentId: 'ecommerce-operator',
      favorite: false,
    });
    expect(
      await service.resolveFavoriteIds({
        tenantId: 'tenant-a',
        userId: 'user-a',
        agentIds: ['ecommerce-operator'],
        defaults: new Set(),
      }),
    ).toEqual(new Set());
    expect(redis.setRequiredOrThrow).toHaveBeenLastCalledWith(
      'enterprise-agent-favorite:v1:tenant-a:user-a:ecommerce-operator',
      '0',
      31_536_000,
    );
  });

  it('lets an explicit unfavorite override a legacy default without affecting another tenant', async () => {
    const redis = {
      isEnabled: () => true,
      get: jest.fn(async (key: string) =>
        key ===
        'enterprise-agent-favorite:v1:tenant-a:user-a:ecommerce-operator'
          ? '0'
          : null,
      ),
      setRequiredOrThrow: jest.fn(),
    };
    const registry = new EnterpriseAgentRegistry(
      createEnterpriseAgentRegistryDataSource(),
    );
    await registry.ensureTenant('tenant-a');
    const service = new EnterpriseAgentFavoritesService(
      redis as never,
      registry,
    );
    const defaults = new Set(['ecommerce-operator']);

    expect(
      await service.resolveFavoriteIds({
        tenantId: 'tenant-a',
        userId: 'user-a',
        agentIds: ['ecommerce-operator'],
        defaults,
      }),
    ).toEqual(new Set());
    expect(
      await service.resolveFavoriteIds({
        tenantId: 'tenant-b',
        userId: 'user-a',
        agentIds: ['ecommerce-operator'],
        defaults: new Set(),
      }),
    ).toEqual(new Set());
  });

  it('rejects favorites for unauthorized Agents and when Redis cannot persist the change', async () => {
    const redis = {
      isEnabled: () => false,
      get: jest.fn(),
      setRequiredOrThrow: jest.fn(),
    };
    const registry = new EnterpriseAgentRegistry(
      createEnterpriseAgentRegistryDataSource(),
    );
    await registry.ensureTenant('tenant-a');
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
    const service = new EnterpriseAgentFavoritesService(
      redis as never,
      registry,
    );

    await expect(
      service.setFavorite({
        tenantId: 'tenant-a',
        userId: 'user-a',
        agentId: 'private.finance',
        favorite: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.setFavorite({
        tenantId: 'tenant-a',
        userId: 'user-a',
        agentId: 'ecommerce-operator',
        favorite: true,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(redis.setRequiredOrThrow).not.toHaveBeenCalled();
  });
});
