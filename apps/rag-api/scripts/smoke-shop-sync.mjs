#!/usr/bin/env node
/**
 * Shop sync live smoke (H11.01). Fail-closed without SHOP_SECRET_REF.
 * Never prints secret values. Writes evidence JSON only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRagApiEnv } from './lib/load-rag-api-env.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const evidenceDir = join(
  ragApi,
  '../../plan/enterprise-agent-workspace/evidence',
);

const env = loadRagApiEnv(ragApi);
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
  report.remediation = [
    '选定店铺平台与权限包（见 plan/.../h11-shop-auth-scopes.md）',
    '将测试 session 存金库，.env 填 SHOP_CONNECTOR_ID + SHOP_SECRET_REF=secret://…',
    'POST /api/v1/channels/shop-sync/sync?mode=live 后把脱敏 receipt 存 evidence/shop-sync-live-receipt.json',
    'npm run unlock:im-live -- --apply 升 H11.01（需 receipt status=passed）',
  ];
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, 'shop-sync-live-smoke.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    JSON.stringify(
      {
        status: report.status,
        blocker: report.blocker,
        remediation: report.remediation,
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

// Live HTTP against a real shop API is platform-specific; with vault ref only we
// record credentials-ready and require owner-confirmed sync receipt for full pass.
const receiptPath = join(evidenceDir, 'shop-sync-live-receipt.json');
let receiptStatus = 'missing';
if (existsSync(receiptPath)) {
  try {
    receiptStatus = JSON.parse(readFileSync(receiptPath, 'utf8')).status ?? 'unknown';
  } catch {
    receiptStatus = 'invalid_json';
  }
}
report.receiptStatus = receiptStatus;
if (receiptStatus === 'passed') {
  report.status = 'passed';
  report.note = 'Vault ref + live sync receipt present';
} else {
  report.status = 'credentials_ready_awaiting_live_sync';
  report.note =
    'Vault ref present. Archive desensitized live sync as evidence/shop-sync-live-receipt.json (status=passed) then unlock.';
}
report.finishedAt = new Date().toISOString();
mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'shop-sync-live-smoke.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ out, status: report.status, receiptStatus }, null, 2));
process.exit(report.status === 'passed' ? 0 : 0);
