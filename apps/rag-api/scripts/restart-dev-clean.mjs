#!/usr/bin/env node
/**
 * Clean Nest start:dev for IM live (WeCom aibot / DingTalk Stream).
 * Avoids watch-mode EADDRINUSE when a prior process still holds PORT.
 *
 * Usage (from apps/rag-api):
 *   npm run start:dev:clean
 */
import { spawn, execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const port = String(process.env.PORT || 3000);

function sh(cmd) {
  try {
    execSync(cmd, { stdio: 'ignore', shell: true });
  } catch {
    /* ignore */
  }
}

// Stop prior nest watch / compiled main holders (best-effort).
sh(`pkill -f "nest start --watch" || true`);
sh(`pkill -f "node.*rag-api.*dist/main" || true`);
sh(`pkill -f "node.*apps/rag-api/dist" || true`);

if (process.platform === 'darwin' || process.platform === 'linux') {
  sh(
    `lsof -tiTCP:${port} -sTCP:LISTEN 2>/dev/null | while read p; do kill -9 "$p" 2>/dev/null || true; done`,
  );
}

// Brief settle so the OS releases the listen socket.
sh('sleep 1');

// Clear stale dist race (nest watch ENOTEMPTY on rmdir) then rebuild once.
sh(`rm -rf "${join(ragApi, 'dist')}"`);
try {
  execSync('npm run build', { cwd: ragApi, stdio: 'inherit' });
} catch {
  console.error(
    JSON.stringify({
      action: 'start:dev:clean',
      ok: false,
      error: 'build_failed',
    }),
  );
  process.exit(1);
}

console.log(
  JSON.stringify({
    action: 'start:dev:clean',
    port,
    note: 'prior listeners cleared; dist rebuilt; launching nest start --watch',
  }),
);

const child = spawn('npm', ['run', 'start:dev'], {
  cwd: ragApi,
  env: process.env,
  stdio: 'inherit',
  detached: false,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.exit(1);
  }
  process.exit(code ?? 1);
});
