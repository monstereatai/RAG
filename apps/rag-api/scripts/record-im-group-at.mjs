#!/usr/bin/env node
/**
 * Record a real group @ live receipt (J05.05 / J08.05).
 * Does not invent events — owner supplies a desensitized receipt JSON.
 *
 * Usage:
 *   node scripts/record-im-group-at.mjs --channel=wecom --file=./receipt.json
 *   node scripts/record-im-group-at.mjs --channel=dingtalk --file=./receipt.json
 *
 * Required receipt fields:
 *   channel, transport, externalMessageId, externalUserId, text, observedAt
 * Optional: externalGroupId, respondSent, taskId, runId, notes
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(
  __dirname,
  '../../../plan/enterprise-agent-workspace/evidence',
);

const args = process.argv.slice(2);
const channelArg = args.find((a) => a.startsWith('--channel='));
const fileArg = args.find((a) => a.startsWith('--file='));
const channel = (channelArg?.slice('--channel='.length) || '').toLowerCase();
const file = fileArg ? resolve(fileArg.slice('--file='.length)) : '';

if (!['wecom', 'dingtalk'].includes(channel) || !file) {
  console.error(
    JSON.stringify({
      error: 'usage',
      usage:
        'node scripts/record-im-group-at.mjs --channel=wecom|dingtalk --file=receipt.json',
    }),
  );
  process.exit(2);
}

if (!existsSync(file)) {
  console.error(JSON.stringify({ error: 'file_missing', file }));
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, 'utf8'));
const required = [
  'externalMessageId',
  'externalUserId',
  'externalGroupId',
  'text',
  'observedAt',
  'transport',
];
const missing = required.filter((k) => !raw[k]);
if (missing.length) {
  console.error(JSON.stringify({ error: 'receipt_incomplete', missing }));
  process.exit(2);
}
const expectedTransport =
  channel === 'wecom' ? 'wecom_aibot_ws' : 'dingtalk_stream';
if (raw.transport !== expectedTransport) {
  console.error(
    JSON.stringify({
      error: 'live_transport_required',
      expected: expectedTransport,
    }),
  );
  process.exit(2);
}
const msgid = String(raw.externalMessageId);
if (/fixture|placeholder|example/i.test(msgid) || msgid.includes('MSGID_FROM_CALLBACK')) {
  console.error(
    JSON.stringify({
      error: 'placeholder_receipt_rejected',
      hint: 'Use a real desensitized msgid from live callback, not the example template',
    }),
  );
  process.exit(2);
}

const report = {
  id: `${channel}_group_at_live`,
  channel,
  transport: expectedTransport,
  status: 'passed',
  recordedAt: new Date().toISOString(),
  externalMessageId: String(raw.externalMessageId),
  externalUserId: String(raw.externalUserId),
  externalGroupId: raw.externalGroupId ? String(raw.externalGroupId) : undefined,
  textPresent: Boolean(String(raw.text || '').trim()),
  textLength: String(raw.text || '').trim().length,
  observedAt: String(raw.observedAt),
  respondSent: Boolean(raw.respondSent),
  taskId: raw.taskId ? String(raw.taskId) : undefined,
  runId: raw.runId ? String(raw.runId) : undefined,
  notes: raw.notes ? String(raw.notes).slice(0, 500) : undefined,
  // never store raw free-text content (may contain secrets/PII)
};

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, `${channel}-group-at-live.json`);
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ out, status: report.status, channel }, null, 2));
