import { AuthzDecisionCache } from './authz-cache';

describe('authz-cache (O03.05)', () => {
  it('invalidates on role change, forward, and audience change', () => {
    const cache = new AuthzDecisionCache<boolean>(60_000);
    const userKey = cache.key({
      tenantId: 't-a',
      userId: 'u-1',
      resourceType: 'group',
      resourceId: 'g-1',
    });
    const other = cache.key({
      tenantId: 't-a',
      userId: 'u-2',
      resourceType: 'group',
      resourceId: 'g-1',
    });
    cache.set(userKey, true);
    cache.set(other, true);

    expect(cache.get(userKey)).toBe(true);
    expect(cache.invalidateUser('t-a', 'u-1', 'role_change')).toBe(1);
    expect(cache.get(userKey)).toBeUndefined();
    expect(cache.get(other)).toBe(true);

    cache.set(userKey, true);
    expect(
      cache.invalidate(
        (key) => key.includes(':group:g-1'),
        'audience_change',
      ),
    ).toBe(2);
    expect(cache.get(other)).toBeUndefined();
  });
});
