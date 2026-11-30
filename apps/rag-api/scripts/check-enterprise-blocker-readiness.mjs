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
    if (m && m[2].trim()) out[m[1]] = true;
  }
  // Alias used in some WeCom docs / older examples
  if (out.WECOM_ENCODING_AES_KEY && !out.WECOM_AES_KEY) {
    out.WECOM_AES_KEY = true;
  }
  return out;
}

function dingtalkInboundReady(env) {
  return Boolean(
    env.DINGTALK_CLIENT_ID &&
      env.DINGTALK_CLIENT_SECRET &&
      env.DINGTALK_TEST_CONVERSATION_ID,
  );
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

const env = loadEnv();
const docker = dockerOk();
const driver = docker ? storageDriver() : null;

const items = [
  {
    id: 'H11.01',
    unlockableNow: Boolean(env.SHOP_SECRET_REF),
    reason: env.SHOP_SECRET_REF
      ? 'SHOP_SECRET_REF present'
      : 'shop/competitor test credentials pending',
    readyLocally: existsSync(
      join(
        ragApi,
        '../../plan/enterprise-agent-workspace/h11-shop-auth-scopes.md',
      ),
    ),
  },
  {
    id: 'J05.05',
    unlockableNow: dingtalkInboundReady(env),
    reason: dingtalkInboundReady(env)
      ? 'inbound bot + test conversation present'
      : env.DINGTALK_CLIENT_ID
        ? 'ClientId present but Secret and/or DINGTALK_TEST_CONVERSATION_ID missing'
        : 'inbound ClientId/Secret/testConversation missing (outbound webhook only)',
  },
  {
    id: 'J06.05',
    unlockableNow: dingtalkInboundReady(env),
    reason:
      'outbound live markdown/card verified; inbound long-task/sessionWebhook needs full dingtalk inbound set',
  },
  {
    id: 'J08.05',
    unlockableNow: wecomInboundReady(env),
    reason: wecomInboundReady(env)
      ? 'wecom inbound full set present'
      : 'wecom needs CORP_ID+SECRET+TOKEN+AES_KEY+TEST_CHAT_ID',
  },
  {
    id: 'J09.05',
    unlockableNow: wecomInboundReady(env),
    reason: wecomInboundReady(env)
      ? 'wecom inbound full set present'
      : 'wecom needs CORP_ID+SECRET+TOKEN+AES_KEY+TEST_CHAT_ID',
  },
  {
    id: 'J17.*',
    unlockableNow: dingtalkInboundReady(env) && wecomInboundReady(env),
    reason: 'needs both platforms full inbound live creds + test orgs',
  },
  {
    id: 'O15.03',
    unlockableNow: dingtalkInboundReady(env) && wecomInboundReady(env),
    reason:
      'adapter contracts ready; live enterprise cases need both IM full inbound sets',
    readyLocally: true,
  },
];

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
    DINGTALK_INBOUND: dingtalkInboundReady(env),
    WECOM_INBOUND: wecomInboundReady(env),
    SHOP_SECRET_REF: Boolean(env.SHOP_SECRET_REF),
  },
  resolved,
  unlockableNow: items.filter((i) => i.unlockableNow).map((i) => i.id),
  stillBlocked: items.filter((i) => !i.unlockableNow).map((i) => i.id),
  items,
};

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'blocker-readiness.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ out, unlockableNow: report.unlockableNow, stillBlocked: report.stillBlocked }, null, 2));
