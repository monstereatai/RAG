import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeShopSyncLiveReceipt } from './shop-live-receipt';

describe('shop-live-receipt', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'shop-receipt-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes passed receipt for live sync with records', () => {
    const out = writeShopSyncLiveReceipt({
      connectorId: 'shop-a',
      mode: 'live',
      recordCount: 2,
      syncedAt: '2026-12-01T00:00:00.000Z',
      evidenceDir: dir,
    });
    expect(out).toBe(join(dir, 'shop-sync-live-receipt.json'));
    const body = JSON.parse(readFileSync(out!, 'utf8'));
    expect(body.status).toBe('passed');
    expect(body.recordCount).toBe(2);
    expect(body.connectorId).toBe('shop-a');
  });

  it('skips mock mode and empty pages', () => {
    expect(
      writeShopSyncLiveReceipt({
        connectorId: 'shop-a',
        mode: 'mock',
        recordCount: 3,
        syncedAt: new Date().toISOString(),
        evidenceDir: dir,
      }),
    ).toBeNull();
    expect(
      writeShopSyncLiveReceipt({
        connectorId: 'shop-a',
        mode: 'live',
        recordCount: 0,
        syncedAt: new Date().toISOString(),
        evidenceDir: dir,
      }),
    ).toBeNull();
  });
});
