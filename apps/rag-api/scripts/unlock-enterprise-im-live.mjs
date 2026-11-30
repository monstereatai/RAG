#!/usr/bin/env node
/**
 * Owner-side IM live unlock: run readiness + smokes, then promote JSONL only
 * when live evidence status=passed. Never marks verified on unit tests alone.
 *
 * Usage (from apps/rag-api, network must resolve openws / api.dingtalk.com):
 *   npm run unlock:im-live
 *   npm run unlock:im-live -- --apply
 *
 * Without --apply: report only. With --apply: update implementation-subtasks.jsonl
 * for J08.05/J09.05 (wecom) and/or J05.05/J06.05 (dingtalk stream) when smoke passed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const evidenceDir = join(
  ragApi,
  '../../plan/enterprise-agent-workspace/evidence',
);
const jsonlPath = join(
  ragApi,
  '../../plan/enterprise-agent-workspace/implementation-subtasks.jsonl',
);
const apply = process.argv.includes('--apply');

function runNpm(script) {
  const started = Date.now();
  const result = spawnSync('npm', ['run', script], {
    cwd: ragApi,
    encoding: 'utf8',
    env: process.env,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    script,
    exitCode: result.status ?? 1,
    ms: Date.now() - started,
    stdoutTail: (result.stdout ?? '').slice(-800),
    stderrTail: (result.stderr ?? '').slice(-400),
  };
}

function readSmoke(fileName) {
  const p = join(evidenceDir, fileName);
  if (!existsSync(p)) return { file: fileName, status: 'missing' };
  try {
    const body = JSON.parse(readFileSync(p, 'utf8'));
    return {
      file: fileName,
      status: body.status ?? 'unknown',
      errmsg: body.errmsg,
      blocker: body.blocker,
    };
  } catch (error) {
    return {
      file: fileName,
      status: 'invalid_json',
      errmsg: error instanceof Error ? error.message : 'parse_failed',
    };
  }
}

function promote(ids, evidenceNote) {
  const rows = readFileSync(jsonlPath, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const now = new Date().toISOString();
  const changed = [];
  for (const id of ids) {
    const row = rows.find((r) => r.id === id);
    if (!row) continue;
    if (row.status === 'verified') continue;
    row.status = 'verified';
    row.updatedAt = now;
    row.evidence = [...new Set([...(row.evidence || []), evidenceNote])];
    changed.push(id);
  }
  if (changed.length) {
    writeFileSync(jsonlPath, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  }
  return changed;
}

const readiness = runNpm('check:blocker-readiness');
const wecomSmoke = runNpm('smoke:wecom:aibot');
const dingtalkSmoke = runNpm('smoke:dingtalk:stream');
const shopSmoke = runNpm('smoke:shop-sync');

const wecomEvidence = readSmoke('wecom-aibot-subscribe-live-smoke.json');
const dingtalkEvidence = readSmoke('dingtalk-stream-open-live-smoke.json');
const shopEvidence = readSmoke('shop-sync-live-smoke.json');

const promotions = { wecom: [], dingtalk: [], shop: [] };
if (apply) {
  if (wecomEvidence.status === 'passed') {
    promotions.wecom = promote(
      ['J08.05', 'J09.05'],
      `live wecom aibot subscribe smoke passed (${wecomEvidence.file})`,
    );
  }
  if (dingtalkEvidence.status === 'passed') {
    promotions.dingtalk = promote(
      ['J05.05', 'J06.05'],
      `live dingtalk stream open smoke passed (${dingtalkEvidence.file})`,
    );
  }
  // Shop: credentials_ready alone is not full H11.01; require explicit passed.
  if (shopEvidence.status === 'passed') {
    promotions.shop = promote(
      ['H11.01'],
      `live shop sync smoke passed (${shopEvidence.file})`,
    );
  }
}

const report = {
  id: 'unlock_enterprise_im_live',
  startedAt: new Date().toISOString(),
  apply,
  readinessExitCode: readiness.exitCode,
  smokes: {
    wecom: { ...wecomSmoke, evidence: wecomEvidence },
    dingtalk: { ...dingtalkSmoke, evidence: dingtalkEvidence },
    shop: { ...shopSmoke, evidence: shopEvidence },
  },
  promotions,
  note: apply
    ? 'JSONL updated only for smokes with status=passed'
    : 'dry-run; re-run with --apply after live smokes pass',
};

if (apply && (promotions.wecom.length || promotions.dingtalk.length)) {
  runNpm('test:chapter6-im');
}

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'unlock-enterprise-im-live.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      out,
      apply,
      wecom: wecomEvidence.status,
      dingtalk: dingtalkEvidence.status,
      shop: shopEvidence.status,
      promotions,
    },
    null,
    2,
  ),
);

const anyFailedSmoke =
  (wecomEvidence.status !== 'passed' &&
    wecomEvidence.status !== 'blocked' &&
    wecomEvidence.status !== 'missing') ||
  (dingtalkEvidence.status !== 'passed' &&
    dingtalkEvidence.status !== 'blocked' &&
    dingtalkEvidence.status !== 'missing');
process.exit(anyFailedSmoke && wecomEvidence.status === 'failed' ? 1 : 0);
