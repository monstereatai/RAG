#!/usr/bin/env node
/**
 * Live DingTalk *outbound* webhook smoke (signed robot).
 * Does NOT cover inbound bot @ routing (still needs ClientId/Secret).
 */
import { createHmac } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = join(__dirname, '../.env');
const evidenceDir = join(
  __dirname,
  '../../../plan/enterprise-agent-workspace/evidence',
);

function loadEnv(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const env = loadEnv(envPath);
const webhookUrl = env.DINGTALK_WEBHOOK_URL ?? '';
const secret = env.DINGTALK_SECRET ?? '';

const report = {
  id: 'dingtalk_outbound_live_smoke',
  startedAt: new Date().toISOString(),
  inboundBotCredsPresent: Boolean(
    env.DINGTALK_CLIENT_ID && env.DINGTALK_CLIENT_SECRET,
  ),
};

if (!webhookUrl || !secret) {
  report.status = 'blocked';
  report.blocker = 'DINGTALK_WEBHOOK_URL/SECRET missing';
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, 'dingtalk-outbound-live-smoke.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

const timestamp = Date.now();
const sign = encodeURIComponent(
  createHmac('sha256', secret)
    .update(`${timestamp}\n${secret}`)
    .digest('base64'),
);
const url = `${webhookUrl}&timestamp=${timestamp}&sign=${sign}`;

const body = {
  msgtype: 'markdown',
  markdown: {
    title: 'RAG outbound smoke',
    text: `**[RAG] DingTalk outbound live smoke**\n\n- at: ${new Date().toISOString()}\n- purpose: chapter6/notify evidence (outbound only)`,
  },
};

try {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  const result = await response.json();
  report.finishedAt = new Date().toISOString();
  report.httpStatus = response.status;
  report.errcode = result?.errcode;
  report.errmsg = result?.errmsg;
  report.status =
    response.ok && result?.errcode === 0 ? 'passed' : 'failed';
  // never persist webhook URL/secret
  report.webhookHost = new URL(webhookUrl).host;
} catch (error) {
  report.finishedAt = new Date().toISOString();
  report.status = 'failed';
  report.error = error instanceof Error ? error.message : String(error);
}

mkdirSync(evidenceDir, { recursive: true });
writeFileSync(
  join(evidenceDir, 'dingtalk-outbound-live-smoke.json'),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log(JSON.stringify(report, null, 2));
process.exit(report.status === 'passed' ? 0 : 1);
