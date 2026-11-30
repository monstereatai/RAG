#!/usr/bin/env node
/**
 * Sync parent status column in implementation-progress.md from JSONL children.
 * blocked child ⇒ parent blocked; all verified/N/A ⇒ verified; else leave as-is.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../../../plan/enterprise-agent-workspace');
const jsonlPath = join(root, 'implementation-subtasks.jsonl');
const mdPath = join(root, 'implementation-progress.md');

const rows = readFileSync(jsonlPath, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const parents = new Map();
for (const r of rows) {
  if (!parents.has(r.parent)) parents.set(r.parent, []);
  parents.get(r.parent).push(r.status);
}

const fixes = [];
const next = readFileSync(mdPath, 'utf8')
  .split('\n')
  .map((line) => {
    const m = line.match(
      /^\|\s*([A-Z]\d{2})\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|/,
    );
    if (!m) return line;
    const id = m[1].trim();
    const status = m[4].trim();
    const st = parents.get(id);
    if (!st?.length) return line;
    const blocked = st.some((s) => s === 'blocked');
    const allDone = st.every(
      (s) => s === 'verified' || s === 'not_applicable',
    );
    const expected = blocked ? 'blocked' : allDone ? 'verified' : null;
    if (!expected || expected === status) return line;
    fixes.push({ id, from: status, to: expected });
    return line.replace(`| ${status} |`, `| ${expected} |`);
  })
  .join('\n');

writeFileSync(mdPath, next.endsWith('\n') ? next : `${next}\n`);
console.log(JSON.stringify({ fixes, count: fixes.length }, null, 2));
