import { ConflictException, ForbiddenException } from '@nestjs/common';
import { BusinessProjectsService } from './business-projects.service';

describe('BusinessProjectsService workflow approval access', () => {
  const actor = { tenantId: 'tenant-1', userId: 'user-1' };
  const projectId = 'project-1';

  function serviceFor(role: 'owner' | 'admin' | 'member', status = 'active') {
    const requireTenantMember = jest.fn().mockResolvedValue(undefined);
    const service = new BusinessProjectsService(
      { manager: {} } as never,
      { requireTenantMember } as never,
      {} as never,
      {} as never,
    );
    const subject = service as unknown as {
      authorize: (...args: unknown[]) => Promise<unknown>;
    };
    const authorize = jest
      .spyOn(subject, 'authorize')
      .mockResolvedValue({ project: { status }, member: { role } });
    return { service, requireTenantMember, authorize };
  }

  it.each(['owner', 'admin'] as const)(
    'allows project %s to inspect and execute approvals',
    async (role) => {
      const { service, requireTenantMember, authorize } = serviceFor(role);

      await expect(
        service.requireContextProjectEditor(actor, projectId),
      ).resolves.toBeUndefined();
      expect(requireTenantMember).toHaveBeenCalledWith('tenant-1', 'user-1');
      expect(authorize).toHaveBeenCalledWith(expect.anything(), actor, projectId);
    },
  );

  it('rejects project members without approval authority', async () => {
    const { service } = serviceFor('member');

    await expect(
      service.requireContextProjectEditor(actor, projectId),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects approvals for archived projects', async () => {
    const { service } = serviceFor('owner', 'archived');

    await expect(
      service.requireContextProjectEditor(actor, projectId),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
