import { Brackets } from 'typeorm';
import { CollaborationGroupsService } from './collaboration-groups.service';

describe('CollaborationGroupsService.unreadCounts', () => {
  it('counts only visible messages after each user cursor in one query', async () => {
    const query = {
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { groupId: 'group-a', count: '3' },
        { groupId: 'group-b', count: 1 },
      ]),
    };
    const createQueryBuilder = jest.fn().mockReturnValue(query);
    const db = { getRepository: jest.fn(() => ({ createQueryBuilder })) };
    const service = new CollaborationGroupsService(db as never, {} as never, {} as never, {} as never);

    await expect(service.unreadCounts(
      { tenantId: 'tenant-a', userId: 'employee-1' },
      [
        { groupId: 'group-a', after: '2' },
        { groupId: 'group-b', after: '9223372036854775808' },
      ],
    )).resolves.toEqual({ 'group-a': 3, 'group-b': 1 });

    expect(query.innerJoin).toHaveBeenCalledWith(
      expect.any(String),
      'groupMember',
      expect.stringContaining('groupMember.memberId = :userId'),
      { groupMemberType: 'human', userId: 'employee-1', memberStatus: 'active' },
    );
    expect(query.leftJoin).toHaveBeenCalledWith(expect.any(String), 'scope', expect.any(String), { resourceType: 'group_message' });
    expect(query.leftJoin).toHaveBeenCalledWith(expect.any(String), 'viewer', expect.stringContaining('projectViewerId'), {
      projectViewerId: 'employee-1', projectMemberStatus: 'active',
    });
    expect(query.andWhere).toHaveBeenCalledWith('(scope.id IS NULL OR viewer.id IS NOT NULL)');
    const bracket = query.andWhere.mock.calls[1]?.[0] as Brackets;
    expect(bracket).toBeInstanceOf(Brackets);
    const predicates: Array<{ sql: string; parameters: Record<string, string> }> = [];
    bracket.whereFactory({ orWhere: (sql: string, parameters: Record<string, string>) => {
      predicates.push({ sql, parameters });
      return undefined;
    } } as never);
    expect(predicates).toEqual([
      { sql: '(message.groupId = :groupId0 AND message.sequence > :cursor0)', parameters: { groupId0: 'group-a', cursor0: '2' } },
      { sql: '(message.groupId = :groupId1 AND message.sequence > :cursor1)', parameters: { groupId1: 'group-b', cursor1: '0' } },
    ]);
    expect(query.getRawMany).toHaveBeenCalledTimes(1);
  });

  it('does not query when there are no groups on the page', async () => {
    const db = { getRepository: jest.fn() };
    const service = new CollaborationGroupsService(db as never, {} as never, {} as never, {} as never);

    await expect(service.unreadCounts({ tenantId: 'tenant-a', userId: 'employee-1' }, [])).resolves.toEqual({});
    expect(db.getRepository).not.toHaveBeenCalled();
  });
});
