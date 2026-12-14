import { BusinessProjects } from '../../providers/db/entities/enterprise-collaboration.entity';
import { BusinessProjectsService } from './business-projects.service';

describe('BusinessProjectsService active knowledge-search projects', () => {
  it('pages only active projects for active members in the actor tenant', async () => {
    const query = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([
        { id: 'project-a', name: '项目 A' },
        { id: 'project-b', name: '项目 B' },
        { id: 'project-c', name: '项目 C' },
      ]),
    };
    const repository = { createQueryBuilder: jest.fn(() => query) };
    const db = { getRepository: jest.fn(() => repository) };
    const service = new BusinessProjectsService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.listActiveKnowledgeSearchProjects(
        { tenantId: 'tenant-a', userId: 'user-a' },
        'project-0',
        2,
      ),
    ).resolves.toEqual({
      items: [
        { id: 'project-a', name: '项目 A' },
        { id: 'project-b', name: '项目 B' },
      ],
      nextCursor: 'project-b',
    });

    expect(db.getRepository).toHaveBeenCalledWith(BusinessProjects);
    expect(query.where).toHaveBeenCalledWith(
      'resource.tenantId = :tenantId AND member.userId = :userId',
      { tenantId: 'tenant-a', userId: 'user-a' },
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      'member.status = :activeStatus',
      { activeStatus: 'active' },
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      'resource.status = :activeStatus',
      { activeStatus: 'active' },
    );
    expect(query.andWhere).toHaveBeenCalledWith('resource.id > :cursor', {
      cursor: 'project-0',
    });
    expect(query.take).toHaveBeenCalledWith(3);
  });
});
