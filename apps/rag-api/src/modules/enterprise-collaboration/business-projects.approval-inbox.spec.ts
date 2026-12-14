import { ForbiddenException } from '@nestjs/common';
import { BusinessProjectsService } from './business-projects.service';

describe('BusinessProjectsService pending approval inbox candidates', () => {
  function serviceFor(
    rows: Array<{ threadId: string }> = [],
    accessError?: Error,
  ) {
    const requireTenantMember = accessError
      ? jest.fn().mockRejectedValue(accessError)
      : jest.fn().mockResolvedValue(undefined);
    const query = {
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rows),
    };
    const db = { manager: { createQueryBuilder: jest.fn(() => query) } };
    const service = new BusinessProjectsService(
      db as never,
      { requireTenantMember } as never,
      {} as never,
      {} as never,
    );
    return { service, query, db, requireTenantMember };
  }

  it('scopes candidates to active tenant workflows and active project editors', async () => {
    const { service, query, requireTenantMember } = serviceFor([
      { threadId: 'workflow-a' },
      { threadId: 'workflow-b' },
      { threadId: 'workflow-c' },
    ]);

    await expect(
      service.listPendingApprovalThreads(
        { tenantId: 'tenant-a', userId: 'editor-a' },
        undefined,
        2,
      ),
    ).resolves.toEqual({
      items: ['workflow-a', 'workflow-b'],
      nextCursor: 'workflow-b',
    });

    expect(requireTenantMember).toHaveBeenCalledWith('tenant-a', 'editor-a');
    expect(query.where).toHaveBeenCalledWith('run.tenantId = :tenantId', {
      tenantId: 'tenant-a',
    });
    expect(query.innerJoin).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      'link',
      expect.stringContaining('link.resourceId = run.threadId'),
      { resourceType: 'workflow' },
    );
    expect(query.innerJoin).toHaveBeenNthCalledWith(
      3,
      expect.any(String),
      'member',
      expect.stringContaining('member.role IN (:...editorRoles)'),
      {
        actorUserId: 'editor-a',
        memberStatus: 'active',
        editorRoles: ['owner', 'admin'],
      },
    );
    expect(query.andWhere).toHaveBeenCalledWith('run.status = :runStatus', {
      runStatus: 'waiting_approval',
    });
    expect(query.andWhere).toHaveBeenCalledWith(
      'run.requiresApproval = :requiresApproval',
      { requiresApproval: true },
    );
    expect(query.limit).toHaveBeenCalledWith(3);
  });

  it('rejects inactive tenant users before querying approval candidates', async () => {
    const denied = new ForbiddenException('租户成员身份无效或已停用');
    const { service, db } = serviceFor([], denied);

    await expect(
      service.listPendingApprovalThreads(
        { tenantId: 'tenant-a', userId: 'former-user' },
      ),
    ).rejects.toBe(denied);
    expect(db.manager.createQueryBuilder).not.toHaveBeenCalled();
  });
});
