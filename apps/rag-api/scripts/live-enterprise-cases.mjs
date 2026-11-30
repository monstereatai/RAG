#!/usr/bin/env node
/**
 * O15.03 / J17 — real enterprise case harness (not mock).
 * Runs credential-gated smokes and records pass/fail/blocked per case.
 * Never prints secrets. Does not mark JSONL verified (use unlock:im-live --apply).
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

const cases = [
  {
    id: 'dingtalk_outbound_markdown',
    related: ['J06.05'],
    script: 'smoke:dingtalk:outbound',
    evidence: 'dingtalk-outbound-live-smoke.json',
  },
  {
    id: 'dingtalk_stream_open',
    related: ['J05.05', 'J06.05', 'J17.02'],
    script: 'smoke:dingtalk:stream',
    evidence: 'dingtalk-stream-open-live-smoke.json',
  },
  {
    id: 'wecom_aibot_subscribe',
    related: ['J08.05', 'J09.05', 'J17.03'],
    script: 'smoke:wecom:aibot',
    evidence: 'wecom-aibot-subscribe-live-smoke.json',
  },
  {
    id: 'shop_sync',
    related: ['H11.01'],
    script: 'smoke:shop-sync',
    evidence: 'shop-sync-live-smoke.json',
  },
];

function readEvidence(file) {
  const p = join(evidenceDir, file);
  if (!existsSync(p)) return { status: 'missing' };
  try {
    const body = JSON.parse(readFileSync(p, 'utf8'));
    return {
      status: body.status ?? 'unknown',
      errmsg: body.errmsg ?? body.error ?? body.blocker,
      errcode: body.errcode,
    };
  } catch (error) {
    return {
      status: 'invalid_json',
      errmsg: error instanceof Error ? error.message : 'parse_failed',
    };
  }
}

const startedAt = new Date().toISOString();
const results = [];

for (const c of cases) {
  const started = Date.now();
  const run = spawnSync('npm', ['run', c.script], {
    cwd: ragApi,
    encoding: 'utf8',
    env: process.env,
    timeout: 60_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  const evidence = readEvidence(c.evidence);
  results.push({
    id: c.id,
    related: c.related,
    script: c.script,
    exitCode: run.status ?? 1,
    ms: Date.now() - started,
    evidence,
  });
}

const summary = {
  passed: results.filter((r) => r.evidence.status === 'passed').length,
  blocked: results.filter((r) => r.evidence.status === 'blocked').length,
  failed: results.filter(
    (r) =>
      r.evidence.status === 'failed' ||
      r.evidence.status === 'missing' ||
      r.evidence.status === 'invalid_json',
  ).length,
  other: results.filter(
    (r) =>
      !['passed', 'blocked', 'failed', 'missing', 'invalid_json'].includes(
        r.evidence.status,
      ),
  ).length,
};

const report = {
  id: 'live_enterprise_cases',
  title: '真实测试企业用例（O15.03 / J17）',
  startedAt,
  finishedAt: new Date().toISOString(),
  summary,
  results,
  actionCardPriorEvidence: readEvidence(
    'dingtalk-outbound-actioncard-live-smoke.json',
  ),
  rule: 'passed only when live smoke evidence status=passed; mock ≠ live',
};

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'live-enterprise-cases.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);

const md = [
  '# 真实测试企业用例结果',
  '',
  `执行：${report.startedAt} → ${report.finishedAt}`,
  '',
  `汇总：passed **${summary.passed}** / blocked **${summary.blocked}** / failed **${summary.failed}** / other **${summary.other}**`,
  '',
  '| 用例 | 关联 | 证据状态 | 说明 |',
  '| --- | --- | --- | --- |',
  ...results.map((r) => {
    const note = (r.evidence.errmsg || r.evidence.errcode || '').toString();
    return `| ${r.id} | ${r.related.join(',')} | ${r.evidence.status} | ${note.replace(/\|/g, '/')} |`;
  }),
  '',
  `历史 actionCard live：\`${report.actionCardPriorEvidence.status}\``,
  '',
  '机器可读：`plan/enterprise-agent-workspace/evidence/live-enterprise-cases.json`',
  '',
];
writeFileSync(
  join(
    ragApi,
    '../../plan/enterprise-agent-workspace/live-enterprise-cases.md',
  ),
  md.join('\n'),
);

console.log(
  JSON.stringify(
    { out, summary, cases: results.map((r) => ({ id: r.id, status: r.evidence.status })) },
    null,
    2,
  ),
);
process.exit(summary.failed > 0 && summary.passed === 0 ? 1 : 0);
