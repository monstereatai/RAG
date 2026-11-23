import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function sourceRootFrom(start: string): string | undefined {
  let current = start;
  while (current !== dirname(current)) {
    if (
      existsSync(join(current, 'packages/client/tsdown.client.ts'))
      && existsSync(join(current, 'packages/typert/generator/lib/types/index.js'))
    ) return current;
    current = dirname(current);
  }
}

const configured = process.env.DSH_SOURCE_ROOT;
const installed = join(homedir(), '.dsh/profiles/node_modules/@deepseek-ai/dsh-client-ui-layout');
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dshSourceRoot = [
  configured,
  resolve(workspaceRoot, '../deepseek-harness'),
  existsSync(installed) ? sourceRootFrom(realpathSync(installed)) : undefined,
].map((candidate) => candidate ? sourceRootFrom(resolve(candidate)) : undefined)
  .find((candidate): candidate is string => Boolean(candidate));

if (!dshSourceRoot) throw new Error('Set DSH_SOURCE_ROOT to the DeepSeek Harness source checkout.');

const { clientBundle } = await import(pathToFileURL(join(dshSourceRoot, 'packages/client/tsdown.client.ts')).href);

export default clientBundle(import.meta.dirname, ['lib/types/index.js']);
