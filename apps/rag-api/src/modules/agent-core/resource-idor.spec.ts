import {
  assertResourceAccess,
  assertResourcePresent,
  ResourceAccessDeniedError,
  type ResourceAccessAction,
} from './resource-access';

describe('resource IDOR suite (O02.04/O02.05)', () => {
  const owner = { userId: 'owner', tenantId: 't-a' };
  const attacker = { userId: 'attacker', tenantId: 't-a' };
  const crossTenant = { userId: 'owner', tenantId: 't-b' };
  const actions: ResourceAccessAction[] = [
    'list',
    'read',
    'download',
    'search',
    'approve',
    'delete',
    'write',
  ];

  it('checks every action server-side, not UI-only', () => {
    for (const action of actions) {
      expect(() =>
        assertResourceAccess(
          crossTenant,
          {
            type: 'thread',
            id: 'th-1',
            tenantId: 't-a',
            ownerUserId: 'owner',
          },
          action,
        ),
      ).toThrow(ResourceAccessDeniedError);
    }
  });

  it('blocks guessed ids, cross-tenant, and deleted resources', () => {
    expect(() =>
      assertResourceAccess(
        attacker,
        {
          type: 'artifact',
          id: 'guessed-999',
          tenantId: 't-a',
          ownerUserId: 'owner',
        },
        'download',
      ),
    ).toThrow(/他人资源/);

    expect(() =>
      assertResourcePresent(
        false,
        owner,
        { type: 'attachment', id: 'deleted-1', tenantId: 't-a' },
        'read',
      ),
    ).toThrow(/not found/);
  });
});
