#!/usr/bin/env node
/**
 * Owner-side IM live unlock: run readiness + smokes, then promote JSONL only
 * when BOTH connectivity smoke AND real group-@ receipt are passed.
 *
 * Subscribe/stream-open alone is NOT enough for J05.05/J08.05 (源清单要求真群 @).
 *
 * Usage (from apps/rag-api, working DNS required):
 *   npm run diagnose:enterprise-network
 *   npm run unlock:im-live
 *   # after real group @:
 *   npm run record:im-group-at -- --channel=wecom --file=./receipt.json
 *   npm run unlock:im-live -- --apply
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
      errmsg: body.errmsg ?? body.error ?? body.blocker,
      respondSent: body.respondSent,
      allDnsOk: body.allDnsOk,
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
    if (!row || row.status === 'verified') continue;
    row.status = 'verified';
    row.updatedAt = now;
    row.evidence = [...new Set([...(row.evidence || []), evidenceNote])];
    changed.push(id);
  }
  if (changed.length) {
    writeFileSync(
      jsonlPath,
      `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`,
    );
  }
  return changed;
}

const diagnose = runNpm('diagnose:enterprise-network');
const readiness = runNpm('check:blocker-readiness');
const wecomSmoke = runNpm('smoke:wecom:aibot');
const dingtalkSmoke = runNpm('smoke:dingtalk:stream');
const shopSmoke = runNpm('smoke:shop-sync');

const network = readSmoke('enterprise-network-diagnostic.json');
const wecomConnect = readSmoke('wecom-aibot-subscribe-live-smoke.json');
const wecomGroupAt = readSmoke('wecom-group-at-live.json');
const dingtalkConnect = readSmoke('dingtalk-stream-open-live-smoke.json');
const dingtalkGroupAt = readSmoke('dingtalk-group-at-live.json');
const dingtalkOutboundCard = readSmoke(
  'dingtalk-outbound-actioncard-live-smoke.json',
);
const shopEvidence = readSmoke('shop-sync-live-smoke.json');

const wecomReady =
  wecomConnect.status === 'passed' && wecomGroupAt.status === 'passed';
const dingtalkReady =
  dingtalkConnect.status === 'passed' && dingtalkGroupAt.status === 'passed';
const dingtalkReplyReady =
  dingtalkReady &&
  (dingtalkGroupAt.respondSent === true ||
    dingtalkOutboundCard.status === 'passed');
const wecomReplyReady = wecomReady && wecomGroupAt.respondSent === true;

const promotions = {
  wecomReceive: [],
  wecomReply: [],
  dingtalkReceive: [],
  dingtalkReply: [],
  shop: [],
  skipped: [],
};

if (apply) {
  if (wecomReady) {
    promotions.wecomReceive = promote(
      ['J08.05'],
      `wecom subscribe+group-at live passed (${wecomConnect.file}, ${wecomGroupAt.file})`,
    );
  } else {
    promotions.skipped.push({
      ids: ['J08.05'],
      reason: `need wecom subscribe=${wecomConnect.status} AND group-at=${wecomGroupAt.status}`,
    });
  }
  if (wecomReplyReady && wecomGroupAt.respondSent === true) {
    promotions.wecomReply = promote(
      ['J09.05'],
      `wecom group-at respondSent=true (${wecomGroupAt.file})`,
    );
  } else if (wecomReady) {
    promotions.skipped.push({
      ids: ['J09.05'],
      reason: 'group-at present but respondSent!=true',
    });
  }

  if (dingtalkReady) {
    promotions.dingtalkReceive = promote(
      ['J05.05'],
      `dingtalk stream+group-at live passed (${dingtalkConnect.file}, ${dingtalkGroupAt.file})`,
    );
  } else {
    promotions.skipped.push({
      ids: ['J05.05'],
      reason: `need stream=${dingtalkConnect.status} AND group-at=${dingtalkGroupAt.status}`,
    });
  }
  if (dingtalkReplyReady) {
    promotions.dingtalkReply = promote(
      ['J06.05'],
      `dingtalk group-at/outbound reply evidence passed`,
    );
  }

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
  diagnoseExitCode: diagnose.exitCode,
  readinessExitCode: readiness.exitCode,
  networkAllDnsOk: network.allDnsOk === true,
  gates: {
    wecomConnect: wecomConnect.status,
    wecomGroupAt: wecomGroupAt.status,
    wecomRespondSent: wecomGroupAt.respondSent === true,
    dingtalkConnect: dingtalkConnect.status,
    dingtalkGroupAt: dingtalkGroupAt.status,
    dingtalkOutboundCard: dingtalkOutboundCard.status,
    shop: shopEvidence.status,
  },
  smokes: { wecomSmoke, dingtalkSmoke, shopSmoke },
  promotions,
  note: apply
    ? 'JSONL updated only when connect smoke AND group-at receipt both passed'
    : 'dry-run; record group-at receipts then re-run with --apply',
};

if (
  apply &&
  (promotions.wecomReceive.length ||
    promotions.dingtalkReceive.length ||
    promotions.wecomReply.length ||
    promotions.dingtalkReply.length)
) {
  runNpm('test:chapter6-im');
  runNpm('sync:enterprise-parents');
}

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'unlock-enterprise-im-live.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      out,
      apply,
      networkAllDnsOk: report.networkAllDnsOk,
      gates: report.gates,
      promotions,
    },
    null,
    2,
  ),
);

process.exit(report.networkAllDnsOk ? 0 : 1);
