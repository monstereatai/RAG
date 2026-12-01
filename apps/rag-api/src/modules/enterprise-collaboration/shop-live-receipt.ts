/**
 * Best-effort desensitized live shop-sync receipt for unlock:im-live / H11.01.
 * Never writes secret refs or payloads.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ShopLiveReceiptInput {
  connectorId: string;
  mode: string;
  recordCount: number;
  syncedAt: string;
  notes?: string;
  evidenceDir?: string;
}

export function writeShopSyncLiveReceipt(
  input: ShopLiveReceiptInput,
): string | null {
  const connectorId = String(input.connectorId || '').trim();
  const mode = String(input.mode || '').trim();
  const recordCount = Number(input.recordCount);
  if (!connectorId || mode !== 'live') return null;
  if (!Number.isFinite(recordCount) || recordCount < 1) return null;

  const evidenceDir =
    input.evidenceDir ??
    join(process.cwd(), '../../plan/enterprise-agent-workspace/evidence');

  const report = {
    id: 'shop_sync_live_receipt',
    status: 'passed' as const,
    recordedAt: new Date().toISOString(),
    connectorId,
    mode: 'live' as const,
    recordCount,
    syncedAt: String(input.syncedAt || new Date().toISOString()),
    notes: input.notes
      ? String(input.notes).slice(0, 500)
      : 'auto_from_nest_live_sync',
  };

  try {
    mkdirSync(evidenceDir, { recursive: true });
    const out = join(evidenceDir, 'shop-sync-live-receipt.json');
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    return out;
  } catch {
    return null;
  }
}
