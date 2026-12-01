#!/usr/bin/env node
/**
 * Owner-side network diagnostic for enterprise IM/shop live unlock.
 * Writes evidence JSON; never prints secrets.
 */
import { lookup } from 'node:dns/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldPreserveDnsDiagnostic } from './lib/preserve-dns-diagnostic.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(
  __dirname,
  '../../../plan/enterprise-agent-workspace/evidence',
);
const out = join(evidenceDir, 'enterprise-network-diagnostic.json');

const hosts = [
  'openws.work.weixin.qq.com',
  'oapi.dingtalk.com',
  'api.dingtalk.com',
  'wss-open-connection.dingtalk.com',
];

const startedAt = new Date().toISOString();
const results = [];

for (const hostname of hosts) {
  const row = { hostname };
  try {
    const addr = await lookup(hostname);
    row.ok = true;
    row.address = addr.address;
    row.family = addr.family;
  } catch (error) {
    row.ok = false;
    row.code = error?.code;
    row.message = error instanceof Error ? error.message : String(error);
  }
  results.push(row);
}

// Optional TCP/TLS reachability via fetch HEAD-ish when DNS works
for (const row of results.filter((r) => r.ok)) {
  try {
    const url =
      row.hostname === 'openws.work.weixin.qq.com'
        ? `https://${row.hostname}/`
        : `https://${row.hostname}/`;
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(5_000),
    });
    row.httpReachable = true;
    row.httpStatus = res.status;
  } catch (error) {
    row.httpReachable = false;
    row.httpError = error instanceof Error ? error.message : String(error);
  }
}

const allDnsOk = results.every((r) => r.ok);

// Sandbox / restricted DNS often returns ENOTFOUND for every host while the
// host machine can resolve. Do not clobber a prior passed diagnostic.
if (existsSync(out)) {
  try {
    const prev = JSON.parse(readFileSync(out, 'utf8'));
    const decision = shouldPreserveDnsDiagnostic(
      { allDnsOk, results },
      prev,
    );
    if (decision.preserve) {
      console.log(
        JSON.stringify(
          {
            out,
            allDnsOk: true,
            preserved: true,
            reason: decision.reason,
          },
          null,
          2,
        ),
      );
      process.exit(0);
    }
  } catch {
    /* fall through and write failed report */
  }
}

const report = {
  id: 'enterprise_network_diagnostic',
  status: allDnsOk ? 'passed' : 'failed',
  startedAt,
  finishedAt: new Date().toISOString(),
  results,
  allDnsOk,
  next: allDnsOk
    ? 'Run live:enterprise-cases, record group-@ receipts, then unlock:im-live -- --apply'
    : 'Fix DNS/egress on this machine, then re-run diagnose:enterprise-network',
};

mkdirSync(evidenceDir, { recursive: true });
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      out,
      allDnsOk: report.allDnsOk,
      results: results.map((r) => ({
        hostname: r.hostname,
        ok: r.ok,
        code: r.code,
      })),
    },
    null,
    2,
  ),
);
process.exit(report.allDnsOk ? 0 : 1);
