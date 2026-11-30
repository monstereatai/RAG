import { ConfigService } from '@nestjs/config';
import { ShopSyncService } from './shop-sync.service';

function configWith(map: Record<string, string>): ConfigService {
  return {
    get: (key: string) => map[key] ?? '',
  } as ConfigService;
}

describe('ShopSyncService (Nest H11 glue)', () => {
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
});
