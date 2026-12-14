import { CollaborationGroupsService } from './collaboration-groups.service';

describe('CollaborationGroupsService.searchMessages', () => {
  it('escapes search syntax and returns only results visible through active group and project membership', async () => {
    const content = `${'before '.repeat(18)}A%_! needle ${'after '.repeat(50)}`;
    const query = {
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawAndEntities: jest.fn().mockResolvedValue({
        raw: [
          {
            message_id: 'message-1',
            visibleGroup_name: 'Payroll group',
            visibleGroup_type: 'enterprise',
            project_id: 'project-1',
          },
        ],
        entities: [
          {
            id: 'message-1',
            groupId: 'group-1',
            sequence: '42',
            content,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
          },
        ],
      }),
    };
    const createQueryBuilder = jest.fn().mockReturnValue(query);
    const db = { getRepository: jest.fn(() => ({ createQueryBuilder })) };
    const service = new CollaborationGroupsService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const actor = { tenantId: 'tenant-1', userId: 'employee-1' };

    const results = await service.searchMessages(actor, 'A%_!', 7);

    expect(db.getRepository).toHaveBeenCalledTimes(1);
    expect(query.where).toHaveBeenCalledWith('message.tenantId = :tenantId', {
      tenantId: 'tenant-1',
    });
    expect(query.innerJoin).toHaveBeenCalledWith(
      expect.any(String),
      'viewerGroupMember',
      expect.stringContaining('viewerGroupMember.memberId = :userId'),
      { humanMember: 'human', userId: 'employee-1', activeMember: 'active' },
    );
    expect(query.leftJoin).toHaveBeenCalledWith(
      expect.any(String),
      'viewerProjectMember',
      expect.stringContaining('viewerProjectMember.userId = :userId'),
      { activeProjectMember: 'active' },
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      "LOWER(message.content) LIKE :pattern ESCAPE '!'",
      {
        pattern: '%a!%!_!!%',
      },
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      '(projectScope.id IS NULL OR (activeProject.id IS NOT NULL AND viewerProjectMember.id IS NOT NULL))',
    );
    expect(query.limit).toHaveBeenCalledWith(7);
    expect(results).toHaveLength(1);
    expect(results[0]?.id).toBe('message-1');
    expect(results[0]?.groupId).toBe('group-1');
    expect(results[0]?.groupName).toBe('Payroll group');
    expect(results[0]?.groupType).toBe('enterprise');
    expect(results[0]?.sequence).toBe('42');
    expect(results[0]?.projectId).toBe('project-1');
    expect(results[0]?.createdAt).toEqual(new Date('2026-12-01T00:00:00.000Z'));
    expect(results[0]?.excerpt).toContain('A%_! needle');
    expect(results[0]).not.toHaveProperty('content');
  });
});
