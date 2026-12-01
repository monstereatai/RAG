#!/usr/bin/env node
/**
 * Live DingTalk Stream gateway open smoke (ClientId + Secret).
 * Never prints secret values. Writes evidence JSON only.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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
const clientId = env.DINGTALK_CLIENT_ID || '';
const clientSecret = env.DINGTALK_CLIENT_SECRET || '';
const report = {
  id: 'dingtalk_stream_open_live_smoke',
  startedAt: new Date().toISOString(),
  clientIdPresent: Boolean(clientId),
  clientSecretPresent: Boolean(clientSecret),
};

if (!clientId || !clientSecret) {
  report.status = 'blocked';
  report.blocker =
    'DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET missing (outbound webhook alone is not enough)';
  report.remediation = [
    '开放平台 → 企业内部应用/机器人 → 事件订阅选 Stream',
    '复制 AppKey/AppSecret → apps/rag-api/.env 的 DINGTALK_CLIENT_ID/CLIENT_SECRET',
    '订阅 topic /v1.0/im/bot/messages/get，并填 DINGTALK_TEST_CONVERSATION_ID',
    '重跑 npm run smoke:dingtalk:stream → 再 npm run start:dev 常驻 Stream',
  ];
  report.docs = {
    receive:
      'https://open.dingtalk.com/document/dingstart/robot-receive-message',
  };
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, 'dingtalk-stream-open-live-smoke.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    JSON.stringify(
      {
        out: 'blocked',
        status: report.status,
        remediation: report.remediation,
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

const started = Date.now();
try {
  const res = await fetch(
    'https://api.dingtalk.com/v1.0/gateway/connections/open',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        clientId,
        clientSecret,
        ua: 'rag-api-dingtalk-stream-smoke/1.0.0',
        subscriptions: [
          { type: 'CALLBACK', topic: '/v1.0/im/bot/messages/get' },
        ],
      }),
    },
  );
  report.durationMs = Date.now() - started;
  report.httpStatus = res.status;
  if (!res.ok) {
    report.status = 'failed';
    report.errmsg = `http_${res.status}`;
  } else {
    const body = await res.json();
    report.endpointPresent = Boolean(body.endpoint);
    report.ticketPresent = Boolean(body.ticket);
    report.status =
      body.endpoint && body.ticket ? 'passed' : 'failed';
    if (report.status === 'failed') {
      report.errmsg = 'missing_endpoint_or_ticket';
    }
  }
} catch (error) {
  report.durationMs = Date.now() - started;
  report.status = 'failed';
  report.errmsg = error instanceof Error ? error.message : 'open_failed';
}

report.finishedAt = new Date().toISOString();
mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'dingtalk-stream-open-live-smoke.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    { out, status: report.status, durationMs: report.durationMs },
    null,
    2,
  ),
);
process.exit(report.status === 'passed' ? 0 : 1);
