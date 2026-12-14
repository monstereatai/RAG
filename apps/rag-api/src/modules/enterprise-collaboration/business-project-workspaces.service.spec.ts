import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  BusinessProjectMembers,
  BusinessProjectWorkspaceLinks,
  BusinessProjects,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { BusinessProjectsService } from './business-projects.service';

const tenantId = 'tenant-a';
const userId = 'user-a';
const projectId = 'project-a';
const workspaceId = '11111111-1111-4111-8111-111111111111';

function createService(overrides?: {
  member?: Record<string, unknown> | null;
  link?: Record<string, unknown> | null;
  linkRows?: Array<Record<string, unknown>>;
  visibleProjects?: Array<Record<string, unknown>>;
}) {
  const state: {
    member: Record<string, unknown> | null;
    link: Record<string, unknown> | null;
    inserted?: Record<string, unknown>;
  } = {
    member:
      overrides?.member === undefined
        ? { tenantId, projectId, userId, status: 'active' }
        : overrides.member,
    link: overrides?.link ?? null,
  };
  const linkQuery = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(overrides?.linkRows ?? []),
  };
  const projectQuery = {
    innerJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(overrides?.visibleProjects ?? []),
  };
  const linkRepository = {
    createQueryBuilder: jest.fn(() => linkQuery),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const projectRepository = { createQueryBuilder: jest.fn(() => projectQuery) };
  type InsertBuilder = {
    insert: jest.Mock<InsertBuilder, []>;
    into: jest.Mock<InsertBuilder, [unknown]>;
    values: jest.Mock<InsertBuilder, [Record<string, unknown>]>;
    orIgnore: jest.Mock<InsertBuilder, []>;
    execute: jest.Mock<Promise<{ identifiers: unknown[] }>, []>;
  };
  const insertBuilder: InsertBuilder = {
    insert: jest.fn<InsertBuilder, []>(() => insertBuilder),
    into: jest.fn<InsertBuilder, [unknown]>(() => insertBuilder),
    values: jest.fn<InsertBuilder, [Record<string, unknown>]>(
      (value: Record<string, unknown>) => {
        state.inserted = value;
        return insertBuilder;
      },
    ),
    orIgnore: jest.fn<InsertBuilder, []>(() => insertBuilder),
    execute: jest.fn<Promise<{ identifiers: unknown[] }>, []>(() => {
      state.link ??= {
        ...state.inserted,
        createdAt: new Date('2026-12-06T00:00:00.000Z'),
      };
      return Promise.resolve({ identifiers: [] });
    }),
  };
  const manager = {
    findOne: jest
      .fn()
      .mockImplementation((entity: unknown) =>
        Promise.resolve(
          entity === BusinessProjects
            ? { id: projectId, tenantId, status: 'active' }
            : null,
        ),
      ),
    findOneBy: jest
      .fn()
      .mockImplementation((entity: unknown, where: Record<string, unknown>) => {
        if (entity === BusinessProjectMembers)
          return Promise.resolve(state.member);
        if (
          entity === BusinessProjectWorkspaceLinks &&
          state.link?.tenantId === where.tenantId &&
          state.link?.userId === where.userId &&
          state.link?.workspaceId === where.workspaceId
        )
          return Promise.resolve(state.link);
        return Promise.resolve(null);
      }),
    createQueryBuilder: jest.fn<InsertBuilder, []>(() => insertBuilder),
  };
  const db = {
    transaction: jest
      .fn()
      .mockImplementation(
        (work: (transactionManager: typeof manager) => unknown) =>
          Promise.resolve(work(manager)),
      ),
    getRepository: jest.fn((entity: unknown) => {
      if (entity === BusinessProjectWorkspaceLinks) return linkRepository;
      if (entity === BusinessProjects) return projectRepository;
      throw new Error('Unexpected repository');
    }),
  };
  const service = new BusinessProjectsService(
    db as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return {
    service,
    db,
    manager,
    state,
    linkQuery,
    projectQuery,
    linkRepository,
    insertBuilder,
  };
}

describe('BusinessProjectsService Workspace associations', () => {
  it('creates a user-scoped idempotent link without storing a local path', async () => {
    const { service, manager, state, insertBuilder } = createService();
    const actor = { tenantId, userId };

    const first = await service.linkWorkspace(actor, projectId, workspaceId);
    const second = await service.linkWorkspace(actor, projectId, workspaceId);

    expect(first).toEqual(second);
    expect(first).toMatchObject({ workspaceId, projectId });
    expect(state.inserted).toMatchObject({
      tenantId,
      userId,
      projectId,
      workspaceId,
    });
    expect(state.inserted).not.toHaveProperty('path');
    expect(insertBuilder.orIgnore).toHaveBeenCalledTimes(2);
    expect(manager.findOneBy).toHaveBeenCalledWith(BusinessProjectMembers, {
      tenantId,
      projectId,
      userId,
      status: 'active',
    });
  });

  it('rejects inaccessible projects and conflicting Workspace links', async () => {
    const unauthorized = createService({ member: null });
    await expect(
      unauthorized.service.linkWorkspace(
        { tenantId, userId },
        projectId,
        workspaceId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(unauthorized.insertBuilder.execute).not.toHaveBeenCalled();

    const conflicting = createService({
      link: {
        tenantId,
        userId,
        workspaceId,
        projectId: 'project-other',
        createdAt: new Date(),
      },
    });
    await expect(
      conflicting.service.linkWorkspace(
        { tenantId, userId },
        projectId,
        workspaceId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists only the caller tenant and user links and hides inaccessible project names', async () => {
    const rows = [
      {
        workspaceId,
        projectId,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      },
      {
        workspaceId: '22222222-2222-4222-8222-222222222222',
        projectId: 'project-revoked',
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
      },
    ];
    const { service, linkQuery, projectQuery } = createService({
      linkRows: rows,
      visibleProjects: [{ id: projectId, name: 'Customer project' }],
    });

    const page = await service.listWorkspaceLinks(
      { tenantId, userId },
      { limit: 2 },
    );

    expect(linkQuery.where).toHaveBeenCalledWith(
      'link.tenantId = :tenantId AND link.userId = :userId',
      { tenantId, userId },
    );
    expect(projectQuery.andWhere).toHaveBeenCalledWith(
      'project.id IN (:...projectIds)',
      {
        projectIds: [projectId, 'project-revoked'],
      },
    );
    expect(page.items).toEqual([
      {
        workspaceId,
        projectId,
        projectName: 'Customer project',
        projectAvailable: true,
        createdAt: rows[0]?.createdAt,
      },
      {
        workspaceId: '22222222-2222-4222-8222-222222222222',
        projectId: 'project-revoked',
        projectName: null,
        projectAvailable: false,
        createdAt: rows[1]?.createdAt,
      },
    ]);
    expect(page.nextCursor).toBeNull();
  });

  it('limits workspace resolution to the requested workspace and actor', async () => {
    const { service, linkQuery } = createService({ linkRows: [] });
    await service.listWorkspaceLinks(
      { tenantId, userId },
      { limit: 10, workspaceId },
    );
    expect(linkQuery.where).toHaveBeenCalledWith(
      'link.tenantId = :tenantId AND link.userId = :userId',
      { tenantId, userId },
    );
    expect(linkQuery.andWhere).toHaveBeenCalledWith(
      'link.workspaceId = :workspaceId',
      { workspaceId },
    );
  });

  it('filters workspace links by an explicitly selected project', async () => {
    const { service, linkQuery } = createService({
      linkRows: [{ workspaceId, projectId, createdAt: new Date() }],
    });

    await service.listWorkspaceLinks(
      { tenantId, userId },
      { limit: 10, projectId },
    );

    expect(linkQuery.andWhere).toHaveBeenCalledWith(
      'link.projectId = :projectId',
      { projectId },
    );
  });

  it('paginates links and permits only the caller to remove their own mapping', async () => {
    const { service, linkQuery, linkRepository } = createService({
      linkRows: [
        { workspaceId, projectId, createdAt: new Date() },
        {
          workspaceId: '22222222-2222-4222-8222-222222222222',
          projectId,
          createdAt: new Date(),
        },
      ],
    });
    const page = await service.listWorkspaceLinks(
      { tenantId, userId },
      { limit: 1 },
    );
    expect(linkQuery.take).toHaveBeenCalledWith(2);
    expect(page.nextCursor).toBe(workspaceId);

    await service.unlinkWorkspace({ tenantId, userId }, workspaceId);
    expect(linkRepository.delete).toHaveBeenCalledWith({
      tenantId,
      userId,
      workspaceId,
    });
  });
});
