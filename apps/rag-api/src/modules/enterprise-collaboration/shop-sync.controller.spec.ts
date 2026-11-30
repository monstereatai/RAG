import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ShopSyncController } from './shop-sync.controller';
import { ShopSyncService } from './shop-sync.service';

class AllowGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    req.user = { userId: 'u1', tenantId: 't1' };
    return true;
  }
}

describe('ShopSyncController HTTP surface (H11)', () => {
  let app: INestApplication | undefined;
  let map: Record<string, string>;

  beforeEach(async () => {
    map = {};
    const moduleRef = await Test.createTestingModule({
      controllers: [ShopSyncController],
      providers: [
        ShopSyncService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => map[key] ?? '',
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(AllowGuard)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('reports unbound status without SHOP_SECRET_REF', async () => {
    const res = await request(app!.getHttpServer()).get(
      '/channels/shop-sync/status',
    );
    expect(res.status).toBe(200);
    expect(res.body.bound).toBe(false);
    expect(res.body.secretRefPresent).toBe(false);
  });

  it('syncPage fail-closes with live_credentials_missing when unbound', async () => {
    const res = await request(app!.getHttpServer())
      .post('/channels/shop-sync/sync')
      .send({ mode: 'live', pageSize: 5 });
    expect([200, 201]).toContain(res.status);
    expect(res.body.records).toEqual([]);
    expect(res.body.errors?.[0]?.code).toBe('live_credentials_missing');
  });

  it('syncPage returns records when vault ref configured (sandbox engine)', async () => {
    map['shopSync.connectorId'] = 'shop-a';
    map['shopSync.secretRef'] = 'secret://vault/shop-a';
    const res = await request(app!.getHttpServer())
      .post('/channels/shop-sync/sync')
      .send({ mode: 'sandbox', pageSize: 5 });
    expect([200, 201]).toContain(res.status);
    expect(res.body.errors ?? []).toEqual([]);
    expect(Array.isArray(res.body.records)).toBe(true);
  });
});
