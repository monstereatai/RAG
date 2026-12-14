import { DocumentPermissionService } from './document-permission.service';

describe('DocumentPermissionService ACL replacement', () => {
  it('replaces ACL rows inside one transaction and invalidates cache after commit', async () => {
    const manager = {
      delete: jest.fn().mockResolvedValue(undefined),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const permissionRepo = {
      manager: {
        transaction: jest.fn((work: (tx: typeof manager) => unknown) =>
          Promise.resolve(work(manager)),
        ),
      },
    };
    const redisProvider = {
      keys: jest.fn().mockResolvedValue(['doc-acl:user-1::']),
      scan: jest.fn().mockResolvedValue(['doc-acl:user-1::']),
      del: jest.fn().mockResolvedValue(undefined),
    };
    const service = new DocumentPermissionService(
      permissionRepo as never,
      {} as never,
      {} as never,
      redisProvider as never,
    );

    await service.setPermissions('doc-1', [{ type: 'user', id: 'user-1' }]);

    expect(permissionRepo.manager.transaction).toHaveBeenCalledTimes(1);
    expect(manager.delete).toHaveBeenCalledTimes(1);
    expect(manager.save).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        docId: 'doc-1',
        subjectType: 'user',
        subjectId: 'user-1',
        action: 'read',
      }),
    ]);
    expect(redisProvider.scan).toHaveBeenCalledWith('doc-acl:*');
  });

  it('filters shared ACL results to the current user tenant', async () => {
    const permissionRepo = {
      find: jest.fn().mockResolvedValue([
        { docId: 'doc-same', subjectType: 'public', action: 'read' },
        { docId: 'doc-other', subjectType: 'public', action: 'read' },
        { docId: 'doc-legacy', subjectType: 'public', action: 'read' },
      ]),
    };
    const documentMetaRepo = {
      find: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { docId: 'doc-same', userId: 'owner-a' },
          { docId: 'doc-other', userId: 'owner-b' },
          { docId: 'doc-legacy', userId: null },
        ]),
    };
    const userRepo = {
      findOne: jest
        .fn()
        .mockResolvedValue({ role: 'user', tenantId: 'tenant-a' }),
      find: jest.fn().mockResolvedValue([{ id: 'owner-a' }]),
    };
    const redisProvider = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(true),
    };
    const service = new DocumentPermissionService(
      permissionRepo as never,
      documentMetaRepo as never,
      userRepo as never,
      redisProvider as never,
    );

    await expect(service.getAllowedDocIds('user-a')).resolves.toEqual(
      new Set(['doc-same']),
    );
    expect(redisProvider.set).toHaveBeenCalledWith(
      expect.stringContaining('doc-acl:tenant-a:user-a:'),
      JSON.stringify(['doc-same']),
      300,
    );
  });

  it('uses the authenticated tenant when the database principal is not hydrated', async () => {
    const permissionRepo = {
      find: jest
        .fn()
        .mockResolvedValue([
          { docId: 'doc-same', subjectType: 'public', action: 'read' },
        ]),
    };
    const documentMetaRepo = {
      find: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ docId: 'doc-same', userId: 'owner-a' }]),
    };
    const userRepo = {
      findOne: jest.fn().mockResolvedValue({ role: 'user', tenantId: null }),
      find: jest.fn().mockResolvedValue([{ id: 'owner-a' }]),
    };
    const redisProvider = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(true),
    };
    const service = new DocumentPermissionService(
      permissionRepo as never,
      documentMetaRepo as never,
      userRepo as never,
      redisProvider as never,
    );

    await expect(
      service.getAllowedDocIds('user-a', [], [], 'tenant-a'),
    ).resolves.toEqual(new Set(['doc-same']));
    expect(redisProvider.set).toHaveBeenCalledWith(
      expect.stringContaining('doc-acl:tenant-a:user-a:'),
      JSON.stringify(['doc-same']),
      300,
    );
  });

  it.each([
    { name: 'missing or archived project', project: null, member: null },
    {
      name: 'inactive project member',
      project: { id: 'project-1', tenantId: 'tenant-a', status: 'active' },
      member: null,
    },
  ])(
    'rejects project-scoped ACL resolution for $name',
    async ({ project, member }) => {
      const permissionRepo = { find: jest.fn() };
      const projectRepo = { findOneBy: jest.fn().mockResolvedValue(project) };
      const projectMemberRepo = {
        findOneBy: jest.fn().mockResolvedValue(member),
      };
      const service = new DocumentPermissionService(
        permissionRepo as never,
        {} as never,
        {
          findOne: jest
            .fn()
            .mockResolvedValue({ role: 'user', tenantId: 'tenant-a' }),
        } as never,
        {} as never,
        undefined,
        undefined,
        projectRepo as never,
        projectMemberRepo as never,
      );

      await expect(
        service.getAllowedDocIds(
          'user-a',
          [],
          [],
          'tenant-a',
          false,
          'project-1',
        ),
      ).rejects.toThrow('project scope is not accessible');
      expect(permissionRepo.find).not.toHaveBeenCalled();
      expect(projectRepo.findOneBy).toHaveBeenCalledWith({
        id: 'project-1',
        tenantId: 'tenant-a',
        status: 'active',
      });
    },
  );

  it('resolves project-scoped ACLs only after active tenant membership is confirmed', async () => {
    const permissionRepo = { find: jest.fn().mockResolvedValue([]) };
    const documentMetaRepo = { find: jest.fn().mockResolvedValue([]) };
    const userRepo = {
      findOne: jest
        .fn()
        .mockResolvedValue({ role: 'user', tenantId: 'tenant-a' }),
    };
    const redisProvider = {
      get: jest.fn().mockResolvedValue(JSON.stringify(['revoked-document'])),
      set: jest.fn().mockResolvedValue(true),
    };
    const projectRepo = {
      findOneBy: jest.fn().mockResolvedValue({
        id: 'project-1',
        tenantId: 'tenant-a',
        status: 'active',
      }),
    };
    const projectMemberRepo = {
      findOneBy: jest.fn().mockResolvedValue({
        tenantId: 'tenant-a',
        projectId: 'project-1',
        userId: 'user-a',
        status: 'active',
      }),
    };
    const service = new DocumentPermissionService(
      permissionRepo as never,
      documentMetaRepo as never,
      userRepo as never,
      redisProvider as never,
      undefined,
      undefined,
      projectRepo as never,
      projectMemberRepo as never,
    );

    await expect(
      service.getAllowedDocIds(
        'user-a',
        [],
        [],
        'tenant-a',
        false,
        'project-1',
      ),
    ).resolves.toEqual(new Set());
    expect(projectMemberRepo.findOneBy).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      projectId: 'project-1',
      userId: 'user-a',
      status: 'active',
    });
    expect(permissionRepo.find).toHaveBeenCalledTimes(1);
  });

  it('rejects project scope when the principal has no active tenant context', async () => {
    const permissionRepo = { find: jest.fn() };
    const projectRepo = { findOneBy: jest.fn() };
    const projectMemberRepo = { findOneBy: jest.fn() };
    const service = new DocumentPermissionService(
      permissionRepo as never,
      {} as never,
      {
        findOne: jest.fn().mockResolvedValue({ role: 'user', tenantId: null }),
      } as never,
      {} as never,
      undefined,
      undefined,
      projectRepo as never,
      projectMemberRepo as never,
    );

    await expect(
      service.getAllowedDocIds(
        'user-a',
        [],
        [],
        'tenant-a',
        false,
        'project-1',
      ),
    ).rejects.toThrow('project scope is not accessible');
    expect(projectRepo.findOneBy).not.toHaveBeenCalled();
    expect(projectMemberRepo.findOneBy).not.toHaveBeenCalled();
    expect(permissionRepo.find).not.toHaveBeenCalled();
  });

  it('rejects a queued write whose tenant does not match the principal', async () => {
    const service = new DocumentPermissionService(
      {} as never,
      {} as never,
      {
        findOne: jest.fn().mockResolvedValue({ tenantId: 'tenant-a' }),
      } as never,
      {} as never,
    );

    await expect(service.assertTenant('user-a', 'tenant-b')).rejects.toThrow(
      'tenant scope does not match current user',
    );
  });
});

describe('tenant retrieval scope', () => {
  function setup(tenantId: string | null) {
    const query = jest.fn().mockResolvedValue([{ docId: 'shared' }]);
    const cache = {
      get: jest.fn().mockResolvedValue('["direct"]'),
      set: jest.fn(),
    };
    const service = new DocumentPermissionService(
      {} as never,
      { query } as never,
      { findOne: async () => ({ role: 'user', tenantId }) } as never,
      cache as never,
    );
    return { service, query, cache };
  }

  it('rechecks ordinary user search without expanding cached read permissions', async () => {
    const { service, query, cache } = setup('a');
    const search = () =>
      service.getAllowedDocIds('u', [], [], 'a', false, undefined, 'retrieval');
    await expect(search()).resolves.toEqual(new Set(['shared']));
    expect(query).toHaveBeenCalledWith(expect.any(String), ['a', ['direct']]);
    await expect(service.getAllowedDocIds('u')).resolves.toEqual(new Set(['direct']));
    expect(cache.set).not.toHaveBeenCalled();
    query.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(search()).rejects.toThrow('database unavailable');
  });

  it('does not derive tenant membership from a caller-supplied tenant or role', async () => {
    const { service, query } = setup(null);
    await expect(
      service.getAllowedDocIds('u', ['admin'], [], 'a', false, undefined, 'retrieval'),
    ).resolves.toEqual(new Set(['direct']));
    expect(query).not.toHaveBeenCalled();
    const other = setup('b');
    await expect(
      other.service.getAllowedDocIds('u', [], [], 'a', false, undefined, 'retrieval'),
    ).rejects.toThrow('tenant scope');
    expect(other.query).not.toHaveBeenCalled();
  });
});
