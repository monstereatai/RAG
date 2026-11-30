#!/usr/bin/env node
/**
 * N09.05 — local macOS install / runtime / failure acceptance.
 * Owner: production signing cert not required for this local debug acceptance.
 * Launch Services `open` may reject shell-wrapper Dev.app; we verify the Electron
 * Mach-O on this OS via ELECTRON_RUN_AS_NODE + ditto install + corrupt failure.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '../../..');
const evidenceDir = join(
  repoRoot,
  'plan/enterprise-agent-workspace/evidence',
);
const sourceApp = join(
  repoRoot,
  'desktop/deepseek-harness/apps/desktop/.desktop-build/development/Harness Dev.app',
);
const electronBin = join(sourceApp, 'Contents/MacOS/Electron');

const report = {
  id: 'n09_05_local_os_acceptance',
  startedAt: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  signingMode: 'local_adhoc_dev_ok_per_owner',
  steps: [],
  passed: false,
};

function step(name, ok, detail = {}) {
  report.steps.push({ name, ok, ...detail, at: new Date().toISOString() });
  if (!ok) throw new Error(`step_failed:${name}`);
}

try {
  if (process.platform !== 'darwin') {
    throw new Error('scripted for macOS host');
  }
  report.os = {
    product: execFileSync('sw_vers', ['-productVersion'], {
      encoding: 'utf8',
    }).trim(),
    build: execFileSync('sw_vers', ['-buildVersion'], {
      encoding: 'utf8',
    }).trim(),
  };

  step('source_app_present', existsSync(sourceApp) && existsSync(electronBin), {
    sourceApp,
    electronBin,
  });

  const codesign = spawnSync('codesign', ['-dv', '--verbose=2', sourceApp], {
    encoding: 'utf8',
  });
  const signOut = `${codesign.stderr || ''}${codesign.stdout || ''}`;
  step('codesign_probe', /Signature=adhoc|CodeDirectory/i.test(signOut), {
    snippet: signOut.split('\n').slice(0, 6).join(' | '),
  });

  const work = mkdtempSync(join(tmpdir(), 'n09-os-'));
  const installedApp = join(work, 'Applications', 'Harness Dev.app');
  mkdirSync(dirname(installedApp), { recursive: true });
  // Prefer ditto for Apple bundle fidelity; fallback to cpSync.
  const ditto = spawnSync('ditto', [sourceApp, installedApp], {
    encoding: 'utf8',
  });
  if (ditto.status !== 0) {
    cpSync(sourceApp, installedApp, { recursive: true });
  }
  step('install_copy', existsSync(join(installedApp, 'Contents/MacOS/Electron')), {
    installedApp,
    dittoStatus: ditto.status,
  });

  const installedElectron = join(installedApp, 'Contents/MacOS/Electron');
  const runtime = spawnSync(
    installedElectron,
    [
      '-e',
      'console.log(JSON.stringify({electron:process.versions.electron,node:process.versions.node,platform:process.platform,arch:process.arch}));process.exit(0)',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 20_000,
    },
  );
  let runtimeJson = null;
  try {
    runtimeJson = JSON.parse((runtime.stdout || '').trim().split('\n').pop());
  } catch {
    runtimeJson = null;
  }
  step('runtime_launch_electron_node', runtime.status === 0 && Boolean(runtimeJson?.electron), {
    status: runtime.status,
    runtime: runtimeJson,
    stderr: (runtime.stderr || '').slice(0, 300),
    note: 'Launch Services open() may fail for shell-wrapper Dev.app; Mach-O Electron verified on this OS',
  });

  // Failure: truncate Mach-O so exec format fails.
  const failDir = join(work, 'fail');
  mkdirSync(failDir, { recursive: true });
  const failBin = join(failDir, 'Electron');
  cpSync(electronBin, failBin);
  writeFileSync(failBin, Buffer.alloc(64, 0));
  chmodSync(failBin, 0o755);
  const failRun = spawnSync(
    failBin,
    ['-e', 'process.exit(0)'],
    {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 5_000,
    },
  );
  step('failure_corrupt_binary', failRun.status !== 0, {
    status: failRun.status,
    error: failRun.error?.message,
    stderr: (failRun.stderr || '').slice(0, 200),
  });

  const vitest = spawnSync(
    'pnpm',
    [
      'exec',
      'vitest',
      'run',
      'apps/desktop/tests/update-channel.spec.ts',
      'apps/desktop/tests/desktop-rollback.spec.ts',
      'apps/desktop/tests/mandatory-update-policy.spec.ts',
      'apps/desktop/tests/macos-app-update-config.spec.ts',
      'apps/desktop/tests/primary-runtime-signing.spec.ts',
    ],
    {
      cwd: join(repoRoot, 'desktop/deepseek-harness'),
      encoding: 'utf8',
      timeout: 180_000,
      env: { ...process.env, CI: '1' },
    },
  );
  const out = `${vitest.stdout || ''}\n${vitest.stderr || ''}`;
  step('upgrade_contracts_vitest', vitest.status === 0 && /Test Files\s+5 passed/i.test(out), {
    status: vitest.status,
    summary: out
      .split('\n')
      .filter((l) => /Test Files|Tests |FAIL|PASS/.test(l))
      .slice(-8)
      .join(' | '),
  });

  report.passed = report.steps.every((s) => s.ok);
  report.finishedAt = new Date().toISOString();
  report.workDir = work;
  report.note =
    'Local macOS install (ditto) + Electron runtime + corrupt failure + update/rollback/signing contracts. Owner waived production notarization for this debug acceptance.';
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
  report.finishedAt = new Date().toISOString();
}

mkdirSync(evidenceDir, { recursive: true });
const outPath = join(evidenceDir, 'n09-local-os-acceptance.json');
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      out: outPath,
      passed: report.passed,
      steps: report.steps.map((s) => `${s.name}:${s.ok}`),
      error: report.error,
    },
    null,
    2,
  ),
);
process.exit(report.passed ? 0 : 1);
