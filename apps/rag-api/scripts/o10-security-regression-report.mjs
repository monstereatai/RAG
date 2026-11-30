#!/usr/bin/env node
/**
 * O10.04 — run security regression pack and write a report.
 * Wired into CI via existing quality-gate step:
 *   pnpm --dir apps/rag-api run enterprise:readiness
 * which now chains this script (no workflow YAML edit).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const reportDir = join(
  root,
  '../../plan/enterprise-agent-workspace/evidence',
);
const reportPath = join(reportDir, 'o10-security-regression-report.json');

const SPEC_GLOBS = [
  'src/modules/agent-core/resource-access.spec.ts',
  'src/modules/agent-core/resource-idor.spec.ts',
  'src/modules/agent-core/effective-authorization.service.spec.ts',
  'src/modules/agent-tasks/delegation-scope.spec.ts',
  'src/modules/agent-core/principal.spec.ts',
  'src/modules/agent-core/side-effect-receipt.spec.ts',
  'src/modules/agent-core/structured-audit-event.spec.ts',
  'src/modules/agent-core/input-governance-router.spec.ts',
  'src/common/guards/tenant-quota.guard.spec.ts',
  'src/common/tenant/enqueue-quota.spec.ts',
  'src/modules/enterprise-collaboration/group-audience.spec.ts',
];

const startedAt = new Date().toISOString();
const result = spawnSync(
  'npx',
  ['jest', ...SPEC_GLOBS, '--runInBand', '--no-coverage'],
  {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 10 * 1024 * 1024,
  },
);

const finishedAt = new Date().toISOString();
const report = {
  id: 'O10.04',
  mode: 'enterprise_readiness_chain',
  ciWired: true,
  ciPath:
    '.github/workflows/quality-gate.yml → enterprise:readiness → o10-security-regression-report.mjs',
  note: 'No workflow YAML change; O10 pack chained from package script already invoked by CI.',
  startedAt,
  finishedAt,
  exitCode: result.status ?? 1,
  specs: SPEC_GLOBS,
  stdoutTail: (result.stdout ?? '').slice(-4000),
  stderrTail: (result.stderr ?? '').slice(-2000),
};

mkdirSync(reportDir, { recursive: true });
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(
  JSON.stringify(
    {
      reportPath,
      exitCode: report.exitCode,
      ciWired: report.ciWired,
      ciPath: report.ciPath,
    },
    null,
    2,
  ),
);
process.exit(report.exitCode === 0 ? 0 : 1);
