import {
  ShopSyncEngine,
  type ShopRecord,
} from './shop-sync-engine';

describe('ShopSyncEngine (H11.02–H11.05)', () => {
  const fixture = (n: number): ShopRecord[] =>
    Array.from({ length: n }, (_, i) => ({
      externalId: `sku-${i}`,
      payload: { price: i * 10 },
      observedAt: '2026-03-20T00:00:00.000Z',
    }));

  it('binds secret refs only and rotates/revokes without plaintext', () => {
    const engine = new ShopSyncEngine();
    expect(() =>
      engine.bind({
        tenantId: 't1',
        connectorId: 'shop-a',
        enabled: true,
        secretRef: 'plain-key',
      }),
    ).toThrow(/shop_secret_must_be_ref/);

    const bound = engine.bind({
      tenantId: 't1',
      connectorId: 'shop-a',
      enabled: true,
      secretRef: 'secret://vault/shop-a',
    });
    expect(bound.secretVersion).toBe(1);

    const rotated = engine.rotateSecret(
      't1',
      'shop-a',
      'secret://vault/shop-a-v2',
    );
    expect(rotated.secretVersion).toBe(2);
    expect(rotated.secretRef).toBe('secret://vault/shop-a-v2');

    engine.revoke('t1', 'shop-a');
    expect(() =>
      engine.syncPage({
        tenantId: 't1',
        connectorId: 'shop-a',
        mode: 'mock',
        page: { cursor: '', pageSize: 10 },
        fixtureRecords: fixture(1),
      }),
    ).toThrow(/shop_sync_revoked/);
  });

  it('paginates with cursor and dedupes across pages', () => {
    const engine = new ShopSyncEngine();
    engine.bind({
      tenantId: 't1',
      connectorId: 'shop-a',
      enabled: true,
      secretRef: 'secret://vault/shop-a',
    });

    const page1 = engine.syncPage({
      tenantId: 't1',
      connectorId: 'shop-a',
      mode: 'mock',
      page: { cursor: '', pageSize: 2 },
      fixtureRecords: fixture(2),
      kind: 'realtime',
    });
    expect(page1.records).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = engine.syncPage({
      tenantId: 't1',
      connectorId: 'shop-a',
      mode: 'mock',
      page: { cursor: page1.nextCursor!, pageSize: 2 },
      fixtureRecords: [...fixture(2), ...fixture(2).slice(0, 1)],
      kind: 'historical',
    });
    // first two are deduped; only new ones if any — fixture reuse → 0 new
    expect(page2.records).toHaveLength(0);
    expect(page2.kind).toBe('historical');
  });

  it('records partial failures without aborting successful rows', () => {
    const engine = new ShopSyncEngine();
    engine.bind({
      tenantId: 't1',
      connectorId: 'shop-a',
      enabled: true,
      secretRef: 'secret://vault/shop-a',
    });

    const snap = engine.syncPage({
      tenantId: 't1',
      connectorId: 'shop-a',
      mode: 'sandbox',
      page: { cursor: '', pageSize: 5 },
      fixtureRecords: fixture(3),
      failIds: ['sku-1'],
    });
    expect(snap.records.map((r) => r.externalId)).toEqual(['sku-0', 'sku-2']);
    expect(snap.errors).toEqual([
      expect.objectContaining({
        externalId: 'sku-1',
        code: 'partial_sync_failed',
      }),
    ]);
  });

  it('fails closed for live mode without credentials', () => {
    const engine = new ShopSyncEngine();
    engine.bind({
      tenantId: 't1',
      connectorId: 'shop-a',
      enabled: true,
      secretRef: 'secret://vault/shop-a',
    });
    const snap = engine.syncPage({
      tenantId: 't1',
      connectorId: 'shop-a',
      mode: 'live',
      page: { cursor: '', pageSize: 10 },
      fixtureRecords: fixture(2),
      liveCredentialsPresent: false,
    });
    expect(snap.records).toHaveLength(0);
    expect(snap.errors[0]?.code).toBe('live_credentials_missing');
  });

  it('enforces rate limit', () => {
    const engine = new ShopSyncEngine();
    engine.bind({
      tenantId: 't1',
      connectorId: 'shop-a',
      enabled: true,
      secretRef: 'secret://vault/shop-a',
    });
    for (let i = 0; i < 30; i += 1) {
      engine.syncPage({
        tenantId: 't1',
        connectorId: 'shop-a',
        mode: 'mock',
        page: { cursor: String(i), pageSize: 1 },
        fixtureRecords: [
          {
            externalId: `r-${i}`,
            payload: {},
            observedAt: '2026-03-20T00:00:00.000Z',
          },
        ],
      });
    }
    expect(() =>
      engine.syncPage({
        tenantId: 't1',
        connectorId: 'shop-a',
        mode: 'mock',
        page: { cursor: 'x', pageSize: 1 },
        fixtureRecords: [
          {
            externalId: 'r-overflow',
            payload: {},
            observedAt: '2026-03-20T00:00:00.000Z',
          },
        ],
      }),
    ).toThrow(/shop_rate_limited/);
  });
});
