import { BadRequestException } from '@nestjs/common';
import { CollaborationDirectoryController } from './enterprise-collaboration.controller';

describe('CollaborationDirectoryController favorite endpoint', () => {
  it('authenticates the caller and forwards a validated favorite update', async () => {
    const actor = { tenantId: 'tenant-a', userId: 'user-a' };
    const access = {
      authenticate: jest.fn(async () => actor),
      setAgentFavorite: jest.fn(async () => ({ agentId: 'ecommerce-operator', favorite: true })),
    };
    const controller = new CollaborationDirectoryController(access as never);

    await expect(controller.setFavorite(
      { tenantId: actor.tenantId, userId: actor.userId } as never,
      'ecommerce-operator',
      { favorite: true },
    )).resolves.toEqual({ agentId: 'ecommerce-operator', favorite: true });

    expect(access.authenticate).toHaveBeenCalledTimes(1);
    expect(access.setAgentFavorite).toHaveBeenCalledWith(actor, 'ecommerce-operator', true);
  });

  it('rejects malformed IDs and extra request fields before persisting', async () => {
    const access = {
      authenticate: jest.fn(async () => ({ tenantId: 'tenant-a', userId: 'user-a' })),
      setAgentFavorite: jest.fn(),
    };
    const controller = new CollaborationDirectoryController(access as never);
    const user = { tenantId: 'tenant-a', userId: 'user-a' } as never;

    await expect(controller.setFavorite(user, ' ', { favorite: true })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.setFavorite(user, 'ecommerce-operator', { favorite: true, userId: 'attacker' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(access.setAgentFavorite).not.toHaveBeenCalled();
  });
});
