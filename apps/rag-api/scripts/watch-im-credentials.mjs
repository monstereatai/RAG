#!/usr/bin/env node
/**
 * Poll apps/rag-api/.env(+.local) until DingTalk Stream or shop vault creds appear.
 * Missing creds → exit 1 (caller loops).
 * With --run-smokes: run connectivity smokes; on DingTalk success, spawn start:dev:clean
 * so Nest picks up Stream without a second manual step.
 * Never prints secret values.
 */
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRagApiEnv } from './lib/load-rag-api-env.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const runSmokes = process.argv.includes('--run-smokes');
const restartNest = !process.argv.includes('--no-restart');

function runNpm(script) {
  const result = spawnSync('npm', ['run', script], {
    cwd: ragApi,
    encoding: 'utf8',
    env: process.env,
    timeout: 90_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    script,
    exitCode: result.status ?? 1,
  };
}

function spawnDevClean() {
  const child = spawn('npm', ['run', 'start:dev:clean'], {
    cwd: ragApi,
    env: process.env,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return { spawned: true, pid: child.pid ?? null };
}

const env = loadRagApiEnv(ragApi);
const dt = Boolean(env.DINGTALK_CLIENT_ID && env.DINGTALK_CLIENT_SECRET);
const shop = Boolean(
  env.SHOP_CONNECTOR_ID &&
    typeof env.SHOP_SECRET_REF === 'string' &&
    env.SHOP_SECRET_REF.startsWith('secret://'),
);

if (!dt && !shop) {
  process.exit(1);
}

/** @type {Array<{script:string,exitCode:number}>} */
const smokes = [];
/** @type {{spawned:boolean,pid:number|null}|null} */
let nestRestart = null;
if (runSmokes) {
  if (dt) smokes.push(runNpm('smoke:dingtalk:stream'));
  if (shop) smokes.push(runNpm('smoke:shop-sync'));
  const dtSmokeOk = !dt || smokes.some(
    (s) => s.script === 'smoke:dingtalk:stream' && s.exitCode === 0,
  );
  if (dt && dtSmokeOk && restartNest) {
    nestRestart = spawnDevClean();
  }
}

const next = [];
if (dt) {
  if (!nestRestart?.spawned) {
    next.push('npm run start:dev:clean  # Nest Stream 常驻');
  } else {
    next.push('Nest start:dev:clean already spawned — wait for Stream subscribe');
  }
  next.push('真群 @ 机器人 → 自动写 dingtalk-group-at-live.json');
}
if (shop) {
  next.push(
    'POST live shop-sync → evidence/shop-sync-live-receipt.json status=passed',
  );
}
next.push('npm run unlock:im-live -- --apply');

console.log(
  'AGENT_LOOP_WAKE_imcreds ' +
    JSON.stringify({
      prompt:
        'Credentials detected. Smokes ran if --run-smokes. Complete group-at / shop receipt then unlock:im-live --apply. Do not fake live evidence.',
      dt,
      shop,
      smokes,
      nestRestart,
      next,
    }),
);
process.exit(0);
