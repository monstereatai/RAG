/**
 * Load apps/rag-api/.env then .env.local (Nest-compatible override).
 * Never log values. Returns plain string map.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// scripts/lib → apps/rag-api
const ragApiRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');

function mergeFile(path, out) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    const v = m[2].trim().replace(/^["']|["']$/g, '');
    if (v) out[m[1]] = v;
  }
}

/** @returns {Record<string, string>} */
export function loadRagApiEnv(ragApi = ragApiRoot) {
  /** @type {Record<string, string>} */
  const out = {};
  mergeFile(join(ragApi, '.env'), out);
  mergeFile(join(ragApi, '.env.local'), out);
  return out;
}

export { ragApiRoot };
