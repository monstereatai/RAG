#!/usr/bin/env node
/**
 * Live WeCom intelligent-bot subscribe smoke (BotID + Secret).
 * Never prints secret values. Writes evidence JSON only.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { loadRagApiEnv } from './lib/load-rag-api-env.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const evidenceDir = join(
  ragApi,
  '../../plan/enterprise-agent-workspace/evidence',
);

const env = loadRagApiEnv(ragApi);
const botId = env.WECOM_BOT_ID || '';
const secret = env.WECOM_BOT_SECRET || '';
const wsUrl = env.WECOM_BOT_WS_URL || 'wss://openws.work.weixin.qq.com';
const report = {
  id: 'wecom_aibot_subscribe_live_smoke',
  startedAt: new Date().toISOString(),
  botIdPresent: Boolean(botId),
  botIdPrefix: botId ? botId.slice(0, 6) : undefined,
  botIdLen: botId ? botId.length : 0,
  secretPresent: Boolean(secret),
  secretLen: secret ? secret.length : 0,
  wsUrl,
  docs: {
    help: 'https://open.work.weixin.qq.com/help2/pc/cat?doc_id=21661',
    developer: 'https://developer.work.weixin.qq.com/document/path/101463',
  },
};

if (!botId || !secret) {
  report.status = 'blocked';
  report.blocker = 'WECOM_BOT_ID / WECOM_BOT_SECRET missing';
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, 'wecom-aibot-subscribe-live-smoke.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

const reqId = randomUUID();
const started = Date.now();

await new Promise((resolve) => {
  const ws = new WebSocket(wsUrl);
  const timer = setTimeout(() => {
    report.status = 'failed';
    report.errmsg = 'subscribe_timeout';
    report.durationMs = Date.now() - started;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    resolve();
  }, 15_000);

  ws.on('open', () => {
    ws.send(
      JSON.stringify({
        cmd: 'aibot_subscribe',
        headers: { req_id: reqId },
        body: { bot_id: botId, secret },
      }),
    );
  });

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(String(data));
      if (
        msg.headers?.req_id === reqId ||
        (typeof msg.errcode === 'number' && !msg.cmd)
      ) {
        clearTimeout(timer);
        report.finishedAt = new Date().toISOString();
        report.durationMs = Date.now() - started;
        report.errcode = msg.errcode;
        report.errmsg = msg.errmsg;
        report.status = msg.errcode === 0 ? 'passed' : 'failed';
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        resolve();
      }
    } catch (error) {
      clearTimeout(timer);
      report.status = 'failed';
      report.errmsg = error instanceof Error ? error.message : 'bad_json';
      report.durationMs = Date.now() - started;
      resolve();
    }
  });

  ws.on('error', (err) => {
    clearTimeout(timer);
    report.status = 'failed';
    report.errmsg = err?.message || 'ws_error';
    report.durationMs = Date.now() - started;
    resolve();
  });
});

if (report.errcode === 853000) {
  report.remediation = [
    '管理后台 → 智能机器人 → API模式 → 选「长连接」（勿用接收消息URL）',
    '重新复制 BotID + 长连接专用 Secret（不是 Token/EncodingAESKey）',
    '覆盖 apps/rag-api/.env 的 WECOM_BOT_ID / WECOM_BOT_SECRET 后重跑本 smoke',
    'errcode=0 后再 npm run start:dev，在群里 @ 机器人',
  ];
}

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'wecom-aibot-subscribe-live-smoke.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      out,
      status: report.status,
      errcode: report.errcode,
      errmsg: report.errmsg,
      durationMs: report.durationMs,
      remediation: report.remediation,
    },
    null,
    2,
  ),
);
process.exit(report.status === 'passed' ? 0 : 1);
