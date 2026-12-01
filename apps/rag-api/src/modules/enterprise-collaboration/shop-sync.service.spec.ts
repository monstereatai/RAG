import { ConfigService } from '@nestjs/config';
import * as shopLiveReceipt from './shop-live-receipt';
import { ShopSyncService } from './shop-sync.service';

function configWith(map: Record<string, string>): ConfigService {
  return {
    get: (key: string) => map[key] ?? '',
  } as ConfigService;
}

describe('ShopSyncService (Nest H11 glue)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('fail-closes sync when secret ref missing', () => {
    const svc = new ShopSyncService(configWith({}));
    svc.onModuleInit();
    expect(svc.getStatus().bound).toBe(false);
    const snap = svc.syncPage({ tenantId: 't1', mode: 'live' });
    expect(snap.records).toEqual([]);
    expect(snap.errors[0]?.code).toBe('live_credentials_missing');
  });

  it('binds and runs live page when SHOP_SECRET_REF present', () => {
    const svc = new ShopSyncService(
      configWith({
        'shopSync.connectorId': 'shop-a',
        'shopSync.secretRef': 'secret://vault/shop-a',
      }),
    );
    svc.onModuleInit();
    expect(svc.getStatus().bound).toBe(true);
    const snap = svc.syncPage({
      tenantId: 'bootstrap',
      mode: 'live',
      pageSize: 2,
    });
    expect(snap.source).toBe('shop-a');
    expect(snap.errors.some((e) => e.code === 'live_credentials_missing')).toBe(
      false,
    );
  });

  it('archives live receipt only when live page returns records', () => {
    const writeSpy = jest
      .spyOn(shopLiveReceipt, 'writeShopSyncLiveReceipt')
      .mockReturnValue('/tmp/shop-sync-live-receipt.json');
    const svc = new ShopSyncService(
      configWith({
        'shopSync.connectorId': 'shop-a',
        'shopSync.secretRef': 'secret://vault/shop-a',
      }),
    );
    svc.onModuleInit();
    const engine = (
      svc as unknown as {
        engine: {
          syncPage: (input: unknown) => unknown;
        };
      }
    ).engine;

    jest.spyOn(engine, 'syncPage').mockReturnValue({
      kind: 'realtime',
      source: 'shop-a',
      syncedAt: '2026-12-01T01:00:00.000Z',
      records: [
        {
          externalId: 'sku-1',
          payload: { title: 'x' },
          observedAt: '2026-12-01T01:00:00.000Z',
        },
      ],
      errors: [],
    });
    svc.syncPage({ tenantId: 'bootstrap', mode: 'live' });
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'shop-a',
        mode: 'live',
        recordCount: 1,
      }),
    );

    writeSpy.mockClear();
    jest.spyOn(engine, 'syncPage').mockReturnValue({
      kind: 'realtime',
      source: 'shop-a',
      syncedAt: '2026-12-01T01:00:00.000Z',
      records: [],
      errors: [],
    });
    svc.syncPage({ tenantId: 'bootstrap', mode: 'live' });
    expect(writeSpy).not.toHaveBeenCalled();
  });
});
