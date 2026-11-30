#!/usr/bin/env node
/**
 * H05.03 — read-only probe for OpenSandbox hard disk quota.
 * Soft application-layer `du` budget is enforced in ProductionProjectWorkspaceService.
 * This script only reports whether Docker HostConfig exposes a real disk/storage limit.
 *
 * Exit codes:
 *   0 = soft budget path documented; hard quota evidence recorded (forced or not)
 *   2 = OpenSandbox / Docker unavailable (blocked, not a fake pass)
 */
import { execFileSync } from 'node:child_process';

function sh(cmd) {
  try {
    return execFileSync('bash', ['-lc', cmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    return error?.stdout?.toString?.() ?? '';
  }
}

const docker = sh('docker info --format "{{.Driver}}" 2>/dev/null');
if (!docker) {
  console.error('BLOCKED: docker unavailable; cannot inspect overlay disk enforcement');
  process.exit(2);
}

console.log(
  JSON.stringify(
    {
      date: new Date().toISOString(),
      storageDriver: docker,
      softBudget: 'apps/rag-api assertSoftDiskBudget (du vs opensandbox.diskLimit)',
      hardQuota:
        docker.includes('overlay')
          ? 'NOT_VERIFIED — overlay2 does not apply StorageOpt size by default; do not claim hard disk quota'
          : 'inspect HostConfig.StorageOpt on a live sandbox container before claiming hard quota',
    },
    null,
    2,
  ),
);
process.exit(0);
