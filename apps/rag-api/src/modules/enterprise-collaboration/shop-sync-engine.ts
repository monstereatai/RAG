/**
 * H11.02–H11.05 — shop/competitor incremental sync (mock/sandbox; live gated).
 */

export type ShopSyncMode = 'mock' | 'sandbox' | 'live';

export interface ShopSyncCursor {
  cursor: string;
  pageSize: number;
}

export interface ShopRecord {
  externalId: string;
  payload: Record<string, unknown>;
  observedAt: string;
}

export interface ShopSyncSnapshot {
  kind: 'realtime' | 'historical';
  source: string;
  syncedAt: string;
  records: ShopRecord[];
  errors: Array<{ externalId?: string; code: string; message: string }>;
  nextCursor?: string;
}

export interface ShopSyncState {
  connectorId: string;
  tenantId: string;
  cursor?: string;
  lastSyncedAt?: string;
  enabled: boolean;
  secretRef: string;
  secretVersion: number;
}

export class ShopRateLimiter {
  private readonly window = new Map<string, number[]>();

  constructor(private readonly maxPerMinute: number) {}

  assertAllowed(key: string, nowMs = Date.now()): void {
    const cut = nowMs - 60_000;
    const hits = (this.window.get(key) ?? []).filter((t) => t > cut);
    if (hits.length >= this.maxPerMinute) {
      throw new Error('shop_rate_limited');
    }
    hits.push(nowMs);
    this.window.set(key, hits);
  }
}

export class ShopSyncEngine {
  private readonly states = new Map<string, ShopSyncState>();
  private readonly seen = new Set<string>();
  private readonly limiter = new ShopRateLimiter(30);

  private key(tenantId: string, connectorId: string) {
    return `${tenantId}::${connectorId}`;
  }

  bind(state: Omit<ShopSyncState, 'secretVersion'> & { secretVersion?: number }): ShopSyncState {
    if (!state.secretRef.startsWith('secret://')) {
      throw new Error('shop_secret_must_be_ref');
    }
    const existing = this.states.get(this.key(state.tenantId, state.connectorId));
    const next: ShopSyncState = {
      ...state,
      secretVersion: (existing?.secretVersion ?? 0) + 1,
      enabled: state.enabled,
    };
    this.states.set(this.key(state.tenantId, state.connectorId), next);
    return next;
  }

  rotateSecret(
    tenantId: string,
    connectorId: string,
    secretRef: string,
  ): ShopSyncState {
    const state = this.require(tenantId, connectorId);
    if (!secretRef.startsWith('secret://')) {
      throw new Error('shop_secret_must_be_ref');
    }
    state.secretRef = secretRef;
    state.secretVersion += 1;
    return state;
  }

  revoke(tenantId: string, connectorId: string): void {
    const state = this.require(tenantId, connectorId);
    state.enabled = false;
  }

  /**
   * Pull one page. Live mode without credentials fails closed.
   * Partial page failures are recorded without aborting successful rows.
   */
  syncPage(input: {
    tenantId: string;
    connectorId: string;
    mode: ShopSyncMode;
    page: ShopSyncCursor;
    fixtureRecords?: ShopRecord[];
    failIds?: string[];
    liveCredentialsPresent?: boolean;
    kind?: 'realtime' | 'historical';
  }): ShopSyncSnapshot {
    const state = this.require(input.tenantId, input.connectorId);
    if (!state.enabled) {
      throw new Error('shop_sync_revoked');
    }
    this.limiter.assertAllowed(this.key(input.tenantId, input.connectorId));

    if (input.mode === 'live' && !input.liveCredentialsPresent) {
      return {
        kind: input.kind ?? 'realtime',
        source: state.connectorId,
        syncedAt: new Date().toISOString(),
        records: [],
        errors: [
          {
            code: 'live_credentials_missing',
            message: 'official shop/competitor credentials pending owner',
          },
        ],
      };
    }

    const pageRecords = (input.fixtureRecords ?? []).slice(
      0,
      Math.max(1, input.page.pageSize),
    );
    const records: ShopRecord[] = [];
    const errors: ShopSyncSnapshot['errors'] = [];
    const fail = new Set(input.failIds ?? []);

    for (const record of pageRecords) {
      const dedupeKey = `${state.connectorId}:${record.externalId}`;
      if (this.seen.has(dedupeKey)) continue;
      if (fail.has(record.externalId)) {
        errors.push({
          externalId: record.externalId,
          code: 'partial_sync_failed',
          message: 'row failed; others continue',
        });
        continue;
      }
      this.seen.add(dedupeKey);
      records.push(record);
    }

    const nextCursor =
      pageRecords.length >= input.page.pageSize
        ? `${input.page.cursor || '0'}:${pageRecords.length}`
        : undefined;
    state.cursor = nextCursor;
    state.lastSyncedAt = new Date().toISOString();

    return {
      kind: input.kind ?? 'realtime',
      source: state.connectorId,
      syncedAt: state.lastSyncedAt,
      records,
      errors,
      nextCursor,
    };
  }

  getState(tenantId: string, connectorId: string): ShopSyncState {
    return { ...this.require(tenantId, connectorId) };
  }

  private require(tenantId: string, connectorId: string): ShopSyncState {
    const state = this.states.get(this.key(tenantId, connectorId));
    if (!state) throw new Error('shop_sync_unbound');
    return state;
  }
}
