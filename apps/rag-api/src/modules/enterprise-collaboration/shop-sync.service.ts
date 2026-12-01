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
import { writeShopSyncLiveReceipt } from './shop-live-receipt';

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
    const secretRefPresent = secretRef.startsWith('secret://');
    const missing: string[] = [];
    if (!connectorId) missing.push('SHOP_CONNECTOR_ID');
    if (!secretRefPresent) missing.push('SHOP_SECRET_REF');
    return {
      bound: this.bound,
      connectorId: connectorId || null,
      secretRefPresent,
      liveCredentialsPresent: secretRefPresent && Boolean(connectorId),
      missing,
      unlockHint:
        missing.length === 0
          ? 'run npm run smoke:shop-sync then unlock:im-live --apply'
          : 'fill SHOP_CONNECTOR_ID + secret:// SHOP_SECRET_REF (see h11-shop-auth-scopes.md)',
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
    const snapshot = this.engine.syncPage({
      tenantId: input.tenantId,
      connectorId,
      mode,
      page: {
        cursor: input.cursor ?? '',
        pageSize: input.pageSize ?? 20,
      },
      liveCredentialsPresent: secretRef.startsWith('secret://'),
    });
    // Only archive when live returned rows — empty pages must not fake H11.01.
    if (
      mode === 'live' &&
      snapshot.records.length > 0 &&
      !snapshot.errors.some((e) => e.code === 'live_credentials_missing')
    ) {
      const receipt = writeShopSyncLiveReceipt({
        connectorId,
        mode: 'live',
        recordCount: snapshot.records.length,
        syncedAt: snapshot.syncedAt,
      });
      if (receipt) {
        this.logger.log(
          `shop-sync live receipt archived records=${snapshot.records.length}`,
        );
      }
    }
    return snapshot;
  }
}
