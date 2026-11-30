/**
 * O03.05 — permission decision cache with explicit invalidation triggers.
 * In-process only; production may swap for Redis with the same key shape.
 */
export interface AuthzCacheEntry<T> {
  value: T;
  expiresAt: number;
}

export type AuthzInvalidationReason =
  | 'role_change'
  | 'forward'
  | 'cross_dept_delegation'
  | 'audience_change'
  | 'manual';

export class AuthzDecisionCache<T> {
  private readonly store = new Map<string, AuthzCacheEntry<T>>();

  constructor(private readonly ttlMs = 30_000) {}

  key(parts: {
    tenantId: string;
    userId: string;
    resourceType?: string;
    resourceId?: string;
  }): string {
    return [
      parts.tenantId,
      parts.userId,
      parts.resourceType ?? '*',
      parts.resourceId ?? '*',
    ].join(':');
  }

  get(cacheKey: string): T | undefined {
    const entry = this.store.get(cacheKey);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(cacheKey);
      return undefined;
    }
    return entry.value;
  }

  set(cacheKey: string, value: T): void {
    this.store.set(cacheKey, {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  invalidate(
    predicate: (cacheKey: string) => boolean,
    _reason: AuthzInvalidationReason,
  ): number {
    let removed = 0;
    for (const cacheKey of [...this.store.keys()]) {
      if (predicate(cacheKey)) {
        this.store.delete(cacheKey);
        removed += 1;
      }
    }
    return removed;
  }

  invalidateUser(tenantId: string, userId: string, reason: AuthzInvalidationReason): number {
    const prefix = `${tenantId}:${userId}:`;
    return this.invalidate((cacheKey) => cacheKey.startsWith(prefix), reason);
  }
}
