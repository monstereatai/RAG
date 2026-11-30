import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = resolve(packageRoot, '../..');

function sourceRootFrom(start) {
  let current = start;
  while (current !== dirname(current)) {
    if (
      existsSync(join(current, 'packages/client/tsdown.client.ts'))
      && existsSync(join(current, 'packages/typert/generator/lib/types/index.js'))
    ) return current;
    current = dirname(current);
  }
}

function findDshSourceRoot() {
  const configured = process.env.DSH_SOURCE_ROOT;
  const installed = join(homedir(), '.dsh/profiles/node_modules/@deepseek-ai/dsh-client-ui-layout');
  const candidates = [
    configured,
    resolve(workspaceRoot, 'desktop/deepseek-harness'),
    existsSync(installed) ? sourceRootFrom(realpathSync(installed)) : undefined,
  ].filter((value) => typeof value === 'string' && value.length > 0);
  for (const candidate of candidates) {
    const root = sourceRootFrom(resolve(candidate));
    if (root) return root;
  }
  throw new Error('Build the RAG desktop workspace first, or set DSH_SOURCE_ROOT to a built DeepSeek Harness checkout.');
}

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: packageRoot, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const dshSourceRoot = findDshSourceRoot();
const generatorUrl = pathToFileURL(join(dshSourceRoot, 'packages/typert/generator/lib/types/index.js'));
const { WorkspaceTypertGenerator, writePackageArtifacts } = await import(generatorUrl.href);

function generateRemoteArtifacts() {
  const stageRoot = mkdtempSync(join(tmpdir(), 'rag-agent-ops-typert-'));
  const stagePackageRoot = join(stageRoot, 'packages/dsh-agent-ops');
  const stageSourceRoot = join(stagePackageRoot, 'src');
  const stageOutput = join(stagePackageRoot, 'lib');
  const sourceFiles = [
    'agent-ops-config.ts',
    'types.ts',
    'agent-ops-api-client.ts',
    'agent-ops-remote.ts',
    'typert-compat.ts',
  ];

  try {
    mkdirSync(stageSourceRoot, { recursive: true });
    copyFileSync(join(packageRoot, 'package.json'), join(stagePackageRoot, 'package.json'));
    for (const file of sourceFiles) {
      copyFileSync(join(packageRoot, 'src', file), join(stageSourceRoot, file));
    }
    writeFileSync(join(stageSourceRoot, 'index.ts'), `
import type { Context } from '@deepseek-ai/cordis';
import { AgentOpsRemoteService } from './agent-ops-remote.js';

declare module '@deepseek-ai/cordis' {
  interface Context {
    ragAgentOps: AgentOpsRemoteService;
  }
}

export { AgentOpsRemoteService } from './agent-ops-remote.js';
export type { Config } from './agent-ops-config.js';
export type * from './types.js';
`);
    writeFileSync(join(stagePackageRoot, 'tsconfig.host.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2024',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        composite: true,
        declaration: true,
        declarationMap: true,
        outDir: 'lib/types',
        rootDir: 'src',
        skipLibCheck: true,
        noEmitOnError: true,
      },
      files: [
        'src/index.ts',
        ...sourceFiles.map((file) => `src/${file}`),
      ],
    }, null, 2));
    writeFileSync(join(stageRoot, 'tsconfig.host.json'), JSON.stringify({
      files: [],
      references: [{ path: './packages/dsh-agent-ops/tsconfig.host.json' }],
    }, null, 2));
    symlinkSync(join(packageRoot, 'node_modules'), join(stageRoot, 'node_modules'), 'dir');

    const artifacts = new WorkspaceTypertGenerator(stageRoot)
      .generate(['@rag-platform/dsh-agent-ops'], ['host']);
    if (artifacts.length !== 1 || artifacts[0].remote === undefined) {
      throw new Error('Typert did not emit the Agent Ops Host and Remote artifacts.');
    }
    writePackageArtifacts(stagePackageRoot, artifacts);
    mkdirSync(join(packageRoot, 'lib'), { recursive: true });
    for (const file of [
      'typert.host.js',
      'typert.host.d.ts',
      'typert.remote-client.js',
      'typert.remote-client.d.ts',
      'typert.remote-client.d.ts.map',
    ]) {
      copyFileSync(join(stageOutput, file), join(packageRoot, 'lib', file));
    }
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

generateRemoteArtifacts();

const buildEnv = { ...process.env, DSH_SOURCE_ROOT: dshSourceRoot };
run('pnpm', ['exec', 'tsc', '-b', 'tsconfig.json'], buildEnv);
run('pnpm', ['exec', 'tsdown'], buildEnv);
