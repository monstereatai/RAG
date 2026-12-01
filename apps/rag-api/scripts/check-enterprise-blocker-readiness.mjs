#!/usr/bin/env node
/**
 * Report which of the 10 residual blockers can unlock from current env.
 * Aligns with im-inbound-readiness (full inbound set, fail-closed).
 * Never prints secret values. Does not start Docker services.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadRagApiEnv } from './lib/load-rag-api-env.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const evidenceDir = join(
  ragApi,
  '../../plan/enterprise-agent-workspace/evidence',
);

function loadEnv() {
  const raw = loadRagApiEnv(ragApi);
  /** @type {Record<string, true | string>} */
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    // Keep vault-shaped values for gate checks; never log them.
    if (key === 'SHOP_SECRET_REF') {
      out[key] = value;
    } else {
      out[key] = true;
    }
  }
  // Alias used in some WeCom docs / older examples
  if (out.WECOM_ENCODING_AES_KEY && !out.WECOM_AES_KEY) {
    out.WECOM_AES_KEY = true;
  }
  return out;
}

function shopCredentialsReady(env) {
  const ref = env.SHOP_SECRET_REF;
  return Boolean(
    env.SHOP_CONNECTOR_ID &&
      typeof ref === 'string' &&
      ref.startsWith('secret://'),
  );
}

function dingtalkClientReady(env) {
  return Boolean(env.DINGTALK_CLIENT_ID && env.DINGTALK_CLIENT_SECRET);
}

function wecomInboundReady(env) {
  // Intelligent-bot long connection (what this repo .env already uses)
  if (env.WECOM_BOT_ID && env.WECOM_BOT_SECRET) return true;
  // Legacy callback mode
  return Boolean(
    env.WECOM_CORP_ID &&
      env.WECOM_SECRET &&
      env.WECOM_TOKEN &&
      env.WECOM_AES_KEY &&
      env.WECOM_TEST_CHAT_ID,
  );
}

function dockerOk() {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function storageDriver() {
  try {
    return execFileSync(
      'docker',
      ['info', '--format', '{{.Driver}}'],
      { encoding: 'utf8' },
    ).trim();
  } catch {
    return null;
  }
}

function readEvidenceStatus(fileName) {
  const p = join(evidenceDir, fileName);
  if (!existsSync(p)) return { status: 'missing' };
  try {
    const body = JSON.parse(readFileSync(p, 'utf8'));
    return {
      status: body.status ?? 'unknown',
      transport: body.transport,
      errcode: body.errcode,
      errmsg: body.errmsg ?? body.error,
      respondSent: body.respondSent === true,
    };
  } catch {
    return { status: 'invalid_json' };
  }
}

function loadVerifiedIds() {
  const p = join(
    ragApi,
    '../../plan/enterprise-agent-workspace/implementation-subtasks.jsonl',
  );
  const out = new Set();
  if (!existsSync(p)) return out;
  for (const line of readFileSync(p, 'utf8').trim().split('\n')) {
    try {
      const row = JSON.parse(line);
      if (row.status === 'verified') out.add(row.id);
    } catch {
      /* ignore */
    }
  }
  return out;
}

const env = loadEnv();
const docker = dockerOk();
const driver = docker ? storageDriver() : null;
const wecomSmoke = readEvidenceStatus('wecom-aibot-subscribe-live-smoke.json');
const wecomFieldsPresent = wecomInboundReady(env);
const wecomLiveOk = wecomSmoke.status === 'passed';
// Fields alone are not enough when the latest live smoke proves invalid creds.
const wecomUnlockable =
  wecomFieldsPresent &&
  (wecomSmoke.status === 'missing' || wecomLiveOk);
const wecomReason = !wecomFieldsPresent
  ? 'wecom needs WECOM_BOT_ID+SECRET (or CORP callback set)'
  : wecomLiveOk
    ? 'wecom bot fields + subscribe smoke passed'
    : wecomSmoke.status === 'missing'
      ? 'wecom bot fields present; run npm run smoke:wecom:aibot'
      : `wecom fields present but live smoke=${wecomSmoke.status}` +
        (wecomSmoke.errcode != null ? ` errcode=${wecomSmoke.errcode}` : '') +
        (wecomSmoke.errmsg ? ` (${String(wecomSmoke.errmsg).slice(0, 80)})` : '') +
        ' — rotate BotID/Secret';

const dingtalkGroupAt = readEvidenceStatus('dingtalk-group-at-live.json');
const shopReceipt = readEvidenceStatus('shop-sync-live-receipt.json');
const dingtalkUnlockable =
  dingtalkClientReady(env) &&
  (Boolean(env.DINGTALK_TEST_CONVERSATION_ID) ||
    dingtalkGroupAt.status === 'passed');
const dingtalkStreamRunnable = dingtalkClientReady(env);
const verifiedIds = loadVerifiedIds();
const wecomGroupAt = readEvidenceStatus('wecom-group-at-live.json');
const wecomLiveClosed =
  wecomLiveOk &&
  wecomGroupAt.status === 'passed' &&
  wecomGroupAt.transport === 'wecom_aibot_ws';
const dingtalkPromoteReady =
  dingtalkStreamRunnable &&
  dingtalkGroupAt.status === 'passed' &&
  dingtalkGroupAt.transport === 'dingtalk_stream';
const shopPromoteReady =
  shopCredentialsReady(env) && shopReceipt.status === 'passed';

const items = [
  {
    id: 'H11.01',
    credentialsPresent: shopCredentialsReady(env),
    promoteReady: shopPromoteReady,
    // unlockableNow = owner can start smoke/path (not yet --apply ready)
    unlockableNow: !verifiedIds.has('H11.01') && shopCredentialsReady(env),
    reason: verifiedIds.has('H11.01')
      ? 'already verified'
      : shopPromoteReady
        ? 'vault creds + shop-sync-live-receipt passed → unlock:im-live --apply'
        : shopCredentialsReady(env)
          ? 'SHOP_* present; need live sync records → shop-sync-live-receipt.json then unlock'
          : 'shop/competitor test credentials pending (CONNECTOR_ID + secret:// REF)',
    readyLocally: existsSync(
      join(
        ragApi,
        '../../plan/enterprise-agent-workspace/h11-shop-auth-scopes.md',
      ),
    ),
  },
  {
    id: 'J05.05',
    credentialsPresent: dingtalkStreamRunnable,
    promoteReady: dingtalkPromoteReady,
    unlockableNow: !verifiedIds.has('J05.05') && dingtalkStreamRunnable,
    reason: verifiedIds.has('J05.05')
      ? 'already verified'
      : dingtalkPromoteReady
        ? 'stream + group-at present → unlock:im-live --apply'
        : dingtalkUnlockable
          ? 'inbound Client + conversation evidence present; need group-at if missing'
          : dingtalkStreamRunnable
            ? 'ClientId/Secret present; smoke:dingtalk:stream → start:dev:clean → 真群 @（Nest 自动写 receipt）'
            : env.DINGTALK_CLIENT_ID
              ? 'ClientId present but CLIENT_SECRET missing'
              : 'inbound ClientId/Secret missing (outbound webhook only)',
  },
  {
    id: 'J06.05',
    credentialsPresent: dingtalkStreamRunnable,
    promoteReady:
      dingtalkPromoteReady &&
      (dingtalkGroupAt.respondSent === true ||
        readEvidenceStatus('dingtalk-outbound-actioncard-live-smoke.json')
          .status === 'passed'),
    unlockableNow: !verifiedIds.has('J06.05') && dingtalkStreamRunnable,
    reason: verifiedIds.has('J06.05')
      ? 'already verified'
      : 'outbound live markdown/card verified; inbound needs Stream ClientId/Secret + 真群 @ (respondSent or outbound card)',
  },
  {
    id: 'J08.05',
    alreadyVerified: verifiedIds.has('J08.05'),
    credentialsPresent: wecomFieldsPresent,
    promoteReady: wecomLiveClosed,
    unlockableNow: !verifiedIds.has('J08.05') && wecomUnlockable,
    reason: verifiedIds.has('J08.05')
      ? 'already verified (subscribe + group-at)'
      : wecomReason,
  },
  {
    id: 'J09.05',
    alreadyVerified: verifiedIds.has('J09.05'),
    credentialsPresent: wecomFieldsPresent,
    promoteReady: false,
    unlockableNow: !verifiedIds.has('J09.05') && wecomUnlockable,
    reason: verifiedIds.has('J09.05')
      ? 'already verified'
      : 'needs real query/intake/approval/write/analysis/reply workflow evidence; one reply receipt is insufficient',
  },
  {
    id: 'J17.*',
    alreadyVerified:
      verifiedIds.has('J17.01') &&
      verifiedIds.has('J17.02') &&
      verifiedIds.has('J17.05'),
    credentialsPresent: dingtalkStreamRunnable && wecomLiveClosed,
    promoteReady: false,
    unlockableNow:
      dingtalkStreamRunnable &&
      wecomLiveClosed &&
      !(
        verifiedIds.has('J17.01') &&
        verifiedIds.has('J17.02') &&
        verifiedIds.has('J17.05')
      ),
    reason: 'needs recorded full business closed-loop evidence for both platforms',
  },
  {
    id: 'O15.03',
    alreadyVerified: verifiedIds.has('O15.03'),
    credentialsPresent: dingtalkStreamRunnable && wecomLiveClosed,
    promoteReady: false,
    unlockableNow:
      !verifiedIds.has('O15.03') && dingtalkStreamRunnable && wecomLiveClosed,
    reason: verifiedIds.has('O15.03')
      ? 'already verified'
      : 'needs passed real enterprise workflow cases for both platforms',
    readyLocally: true,
  },
];

// Mark shop/dingtalk rows too for stillBlocked filtering.
for (const item of items) {
  if (item.alreadyVerified == null && verifiedIds.has(item.id)) {
    item.alreadyVerified = true;
  }
}

const resolved = [
  {
    id: 'O10.04',
    status: 'verified',
    note: 'chained via enterprise:readiness in existing quality-gate step',
  },
  {
    id: 'H05.03',
    status: 'verified',
    note: 'tenant/network/CPU-RAM/soft-disk/TTL/permissions verified; overlay2 hard disk residual only',
  },
  {
    id: 'J17.04',
    status: 'verified',
    note: 'duplicate/replay/outbox failure-mode contracts verified',
  },
  ...(wecomLiveClosed
    ? [
        {
          id: 'J08.05',
          status: 'verified',
          note: 'wecom subscribe + WebSocket group-at receipt',
        },
      ]
    : []),
  {
    id: 'N09.05',
    status: 'verified',
    note: 'local macOS install/runtime/failure + update contracts; owner waived production notarization',
  },
];

const report = {
  checkedAt: new Date().toISOString(),
  intake: 'plan/enterprise-agent-workspace/credential-intake.md',
  docker,
  storageDriver: driver,
  envFlags: {
    DINGTALK_WEBHOOK: Boolean(env.DINGTALK_WEBHOOK_URL),
    DINGTALK_CLIENT: dingtalkStreamRunnable,
    DINGTALK_INBOUND: dingtalkUnlockable,
    WECOM_INBOUND: wecomFieldsPresent,
    WECOM_LIVE_SMOKE: wecomSmoke.status,
    SHOP_CONNECTOR_ID: Boolean(env.SHOP_CONNECTOR_ID),
    SHOP_SECRET_REF_VAULT: shopCredentialsReady(env),
  },
  liveEvidence: {
    wecomAibotSubscribe: wecomSmoke,
    wecomGroupAt,
    dingtalkGroupAt,
  },
  nextOwnerActions: [
    !dingtalkStreamRunnable
      ? '填 DINGTALK_CLIENT_ID/CLIENT_SECRET → npm run smoke:dingtalk:stream → start:dev:clean → 真群 @（Nest 自动写 dingtalk-group-at-live.json）→ unlock:im-live --apply'
      : !dingtalkPromoteReady
        ? '钉钉 Client 已具备：保持 Nest Stream → 真群 @ → unlock:im-live --apply'
        : null,
    wecomUnlockable && !wecomLiveClosed
      ? '企微订阅 smoke 已通过：保持 aibot WebSocket → 真群 @ 并回复 → 写入 WebSocket 来源 receipt；完整业务闭环另行留证'
      : null,
    !verifiedIds.has('J09.05')
      ? 'J09.05 还需在企微真群走完查询、补录/审批、写入、分析和回复；单条 respondSent receipt 不足'
      : null,
    !shopCredentialsReady(env)
      ? '填 SHOP_CONNECTOR_ID + SHOP_SECRET_REF=secret://… → live sync 有记录（自动 receipt）→ unlock:im-live --apply'
      : shopReceipt.status !== 'passed'
        ? '店铺凭证已具备：跑 live sync 写出 shop-sync-live-receipt.json → unlock:im-live --apply'
        : null,
  ].filter(Boolean),
  resolved,
  unlockableNow: items.filter((i) => i.unlockableNow).map((i) => i.id),
  promoteReadyNow: items.filter((i) => i.promoteReady && !i.alreadyVerified).map((i) => i.id),
  stillBlocked: items
    .filter((i) => !i.unlockableNow && !i.alreadyVerified)
    .map((i) => i.id),
  items,
};

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'blocker-readiness.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      out,
      unlockableNow: report.unlockableNow,
      promoteReadyNow: report.promoteReadyNow,
      stillBlocked: report.stillBlocked,
      nextOwnerActions: report.nextOwnerActions,
    },
    null,
    2,
  ),
);
