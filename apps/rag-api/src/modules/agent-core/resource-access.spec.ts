import {
  assertOwnerOrSameTenantOwner,
  assertResourceAccess,
  assertResourcePresent,
  assertSameTenant,
  ResourceAccessDeniedError,
} from './resource-access';

describe('resource-access (O02.02)', () => {
  const actor = { userId: 'u-1', tenantId: 't-a' };

  it('blocks cross-tenant and non-owner access', () => {
    expect(() =>
      assertSameTenant(actor, {
        type: 'thread',
        id: 'th-1',
        tenantId: 't-b',
      }, 'read'),
    ).toThrow(ResourceAccessDeniedError);

    expect(() =>
      assertOwnerOrSameTenantOwner(
        actor,
        { type: 'artifact', id: 'a-1', tenantId: 't-a', ownerUserId: 'u-2' },
        'download',
      ),
    ).toThrow(/他人资源/);

    expect(() =>
      assertResourceAccess(
        actor,
        { type: 'document', id: 'd-1', tenantId: 't-a', ownerUserId: 'u-2' },
        'delete',
      ),
    ).toThrow(ResourceAccessDeniedError);

    expect(() =>
      assertResourceAccess(
        actor,
        { type: 'project', id: 'p-1', tenantId: 't-a' },
        'list',
      ),
    ).not.toThrow();
  });

  it('hides deleted resources behind a not-found denial', () => {
    expect(() =>
      assertResourcePresent(false, actor, {
        type: 'attachment',
        id: 'att-1',
        tenantId: 't-a',
      }, 'read'),
    ).toThrow(/not found/);
  });
});
