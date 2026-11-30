#!/usr/bin/env node
/**
 * N09.05 — probe signing/notarization material. Never claims unsigned as passed.
 * Does not start Docker. Writes evidence only.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(
  __dirname,
  '../../../plan/enterprise-agent-workspace/evidence',
);

function envSet(name) {
  const v = process.env[name];
  return Boolean(v && String(v).trim());
}

function hasCodesignIdentity() {
  try {
    const out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return /[0-9]+\)/.test(out) && !/0 valid identities found/i.test(out);
  } catch {
    return false;
  }
}

const macIdentity = process.platform === 'darwin' ? hasCodesignIdentity() : false;
const windowsCert = envSet('CSC_LINK') || envSet('WINDOWS_CERTIFICATE_THUMBPRINT');
const appleNotary =
  envSet('APPLE_ID') || envSet('APPLE_API_KEY') || envSet('NOTARYTOOL_KEYCHAIN_PROFILE');

const report = {
  id: 'n09_05_signing_probe',
  checkedAt: new Date().toISOString(),
  platform: process.platform,
  macCodesignIdentityPresent: macIdentity,
  windowsCertEnvPresent: windowsCert,
  appleNotaryEnvPresent: appleNotary,
  unitContracts: 'desktop/deepseek-harness/apps/desktop/tests/primary-runtime-signing.spec.ts',
  status: 'blocked',
  blocker:
    'real OS install/upgrade/failure evidence requires owner signing certs; probe does not claim pass',
};

if (macIdentity && windowsCert && appleNotary) {
  report.status = 'credentials_present_awaiting_os_install_run';
  report.blocker =
    'certs appear present; still need recorded real OS install/upgrade/failure artifacts';
}

mkdirSync(evidenceDir, { recursive: true });
const out = join(evidenceDir, 'n09-signing-probe.json');
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ out, status: report.status, blocker: report.blocker }, null, 2));
process.exit(report.status === 'blocked' ? 2 : 0);
