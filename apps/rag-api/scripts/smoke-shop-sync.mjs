#!/usr/bin/env node
/**
 * Shop sync live smoke (H11.01). Fail-closed without SHOP_SECRET_REF.
 * Never prints secret values. Writes evidence JSON only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const evidenceDir = join(
  ragApi,
  '../../plan/enterprise-agent-workspace/evidence',
);

function loadEnv() {
  const p = join(ragApi, '.env');
  const out = {};
  if (!existsSync(p)) return out;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

const env = loadEnv();
const connectorId = env.SHOP_CONNECTOR_ID || '';
const secretRef = env.SHOP_SECRET_REF || '';
const report = {
  id: 'shop_sync_live_smoke',
  startedAt: new Date().toISOString(),
  connectorIdPresent: Boolean(connectorId),
  secretRefPresent: Boolean(secretRef),
  secretRefIsVault: secretRef.startsWith('secret://'),
};

if (!connectorId || !secretRef.startsWith('secret://')) {
  report.status = 'blocked';
  report.blocker =
    'SHOP_CONNECTOR_ID and SHOP_SECRET_REF (secret://...) required; plaintext keys rejected';
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, 'shop-sync-live-smoke.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify({ status: report.status, blocker: report.blocker }, null, 2));
  process.exit(2);
}

// Live HTTP against a real shop API is platform-specific; with vault ref only we
// record credentials-ready and require owner-confirmed sync receipt for full pass.
report.status = 'credentials_ready_awaiting_live_sync';
report.note =
  'Vault ref present. Run Nest POST /channels/shop-sync/sync in live mode and archive receipt to mark H11.01 verified.';
report.finishedAt = new Date().toISOString();
mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'shop-sync-live-smoke.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ out, status: report.status }, null, 2));
process.exit(0);
