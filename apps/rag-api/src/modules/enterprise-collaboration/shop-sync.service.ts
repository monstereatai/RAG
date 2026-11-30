/**
 * Nest glue for ShopSyncEngine (H11). Live mode fail-closed without SHOP_SECRET_REF.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ShopSyncEngine,
  type ShopSyncMode,
  type ShopSyncSnapshot,
} from './shop-sync-engine';

@Injectable()
export class ShopSyncService implements OnModuleInit {
  private readonly logger = new Logger(ShopSyncService.name);
  private readonly engine = new ShopSyncEngine();
  private bound = false;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const connectorId = this.config.get<string>('shopSync.connectorId') ?? '';
    const secretRef = this.config.get<string>('shopSync.secretRef') ?? '';
    if (!connectorId || !secretRef.startsWith('secret://')) {
      this.logger.log(
        'shop-sync disabled (SHOP_CONNECTOR_ID / SHOP_SECRET_REF missing)',
      );
      return;
    }
    this.engine.bind({
      tenantId: 'bootstrap',
      connectorId,
      secretRef,
      enabled: true,
    });
    this.bound = true;
    this.logger.log(`shop-sync bound connector=${connectorId}`);
  }

  getStatus() {
    const connectorId = this.config.get<string>('shopSync.connectorId') ?? '';
    const secretRef = this.config.get<string>('shopSync.secretRef') ?? '';
    return {
      bound: this.bound,
      connectorId: connectorId || null,
      secretRefPresent: secretRef.startsWith('secret://'),
      liveCredentialsPresent: secretRef.startsWith('secret://'),
    };
  }

  syncPage(input: {
    tenantId: string;
    mode?: ShopSyncMode;
    cursor?: string;
    pageSize?: number;
  }): ShopSyncSnapshot {
    const connectorId = this.config.get<string>('shopSync.connectorId') ?? '';
    const secretRef = this.config.get<string>('shopSync.secretRef') ?? '';
    if (!connectorId || !secretRef.startsWith('secret://')) {
      return {
        kind: 'realtime',
        source: connectorId || 'unconfigured',
        syncedAt: new Date().toISOString(),
        records: [],
        errors: [
          {
            code: 'live_credentials_missing',
            message: 'SHOP_SECRET_REF / SHOP_CONNECTOR_ID pending owner',
          },
        ],
      };
    }
    if (!this.bound) {
      this.engine.bind({
        tenantId: input.tenantId,
        connectorId,
        secretRef,
        enabled: true,
      });
      this.bound = true;
    } else {
      try {
        this.engine.getState(input.tenantId, connectorId);
      } catch {
        this.engine.bind({
          tenantId: input.tenantId,
          connectorId,
          secretRef,
          enabled: true,
        });
      }
    }
    const mode = input.mode ?? 'live';
    return this.engine.syncPage({
      tenantId: input.tenantId,
      connectorId,
      mode,
      page: {
        cursor: input.cursor ?? '',
        pageSize: input.pageSize ?? 20,
      },
      liveCredentialsPresent: secretRef.startsWith('secret://'),
    });
  }
}
