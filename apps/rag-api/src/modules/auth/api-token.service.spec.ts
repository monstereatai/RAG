import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RedisProvider } from '../../providers/redis/redis.provider';
import { ApiTokenService } from './api-token.service';

describe('API token tenant binding', () => {
  const admin = {
    userId: 'admin-backend',
    username: 'admin-backend',
    role: 'admin',
    authType: 'service',
  } as const;

  function setup(tenant: string) {
    let data: string | undefined;
    const redis = {
      isEnabled: () => true,
      setIfAbsent: async () => true,
      releaseLock: async () => true,
      get: async () => data,
      setRequired: async (_key: string, value: string) => {
        data = value;
        return true;
      },
    } as unknown as RedisProvider;
    const config = new ConfigService({ RAG_ADMIN_TENANT_ID: tenant });
    return new ApiTokenService(config, redis);
  }

  it('binds the configured tenant at issuance and respects revocation', async () => {
    const service = setup(' tenant-a ');
    const issued = await service.createToken({ name: 'Codex' }, admin);
    const profile = await service.verifyApiToken(issued.token);
    expect(profile.tenantId).toBe('tenant-a');
    expect(profile.scopes).toEqual(['rag:chat']);
    await service.revokeToken(issued.id, admin);
    await expect(service.verifyApiToken(issued.token)).rejects.toThrow('revoked');
  });

  it('rejects admin issuance without a configured tenant', async () => {
    await expect(
      setup('  ').createToken({ name: 'Codex' }, admin),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it.each(['tenant-b', undefined])(
    'does not assign the admin tenant to a JWT user with tenant %s',
    async (tenantId) => {
      const service = setup('tenant-a');
      const issued = await service.createToken(
        { name: 'personal' },
        { ...admin, authType: 'jwt', tenantId },
      );
      expect((await service.verifyApiToken(issued.token)).tenantId).toBe(tenantId);
    },
  );
});
