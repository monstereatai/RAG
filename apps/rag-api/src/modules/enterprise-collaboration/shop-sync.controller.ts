import { Controller, Get, Post, Body, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { ShopSyncService } from './shop-sync.service';
import type { ShopSyncMode } from './shop-sync-engine';

@Controller('channels/shop-sync')
@UseGuards(JwtAuthGuard)
export class ShopSyncController {
  constructor(private readonly shopSync: ShopSyncService) {}

  @Get('status')
  status() {
    return this.shopSync.getStatus();
  }

  @Post('sync')
  sync(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: { mode?: ShopSyncMode; cursor?: string; pageSize?: number },
  ) {
    const tenantId = String(user.tenantId ?? user.userId ?? 'default');
    return this.shopSync.syncPage({
      tenantId,
      mode: body?.mode,
      cursor: body?.cursor,
      pageSize: body?.pageSize,
    });
  }
}
