import {
  authorizeMemoryMutation,
  filterProjectMemoriesForContext,
} from './project-knowledge-memory';

describe('project-knowledge-memory (G10)', () => {
  const items = [
    {
      memoryId: 'm1',
      projectId: 'p1',
      tenantId: 't1',
      source: 'decision',
      version: 1,
      content: '采用方案 A',
      ownerUserId: 'u1',
    },
    {
      memoryId: 'm2',
      projectId: 'p1',
      tenantId: 't1',
      source: 'note',
      version: 1,
      content: '过期',
      expiresAt: '2020-01-01T00:00:00.000Z',
      ownerUserId: 'u1',
    },
    {
      memoryId: 'm3',
      projectId: 'p2',
      tenantId: 't1',
      source: 'note',
      version: 1,
      content: '其他项目',
      ownerUserId: 'u2',
    },
    {
      memoryId: 'm4',
      projectId: 'p1',
      tenantId: 't1',
      source: 'note',
      version: 1,
      content: '已撤权',
      revoked: true,
      ownerUserId: 'u1',
    },
  ];

  it('filters by project/tenant/expiry/revoke and authorizes mutations', () => {
    const visible = filterProjectMemoriesForContext({
      items,
      projectId: 'p1',
      tenantId: 't1',
      now: new Date('2026-11-30T00:00:00.000Z'),
    });
    expect(visible.map((item) => item.memoryId)).toEqual(['m1']);
    expect(
      authorizeMemoryMutation({
        actorUserId: 'u1',
        item: items[0]!,
        action: 'delete',
        isProjectAdmin: false,
      }),
    ).toBe(true);
    expect(
      authorizeMemoryMutation({
        actorUserId: 'u9',
        item: items[0]!,
        action: 'delete',
        isProjectAdmin: false,
      }),
    ).toBe(false);
  });
});
