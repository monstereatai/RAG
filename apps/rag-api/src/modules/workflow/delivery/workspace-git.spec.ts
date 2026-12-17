/* eslint-disable @typescript-eslint/require-await */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConflictException } from '@nestjs/common';
import {
  commitCandidateGit,
  deliveryBranchName,
  prepareCandidateGit,
} from './workspace-git';

const ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
};

function inDir(cwd: string, ...args: string[]) {
  return (
    spawnSync('git', ['-C', cwd, ...args], {
      env: ENV,
      encoding: 'utf8',
    }).stdout ?? ''
  ).trim();
}

function makeRunner(cwd: string) {
  return async (command: string) => {
    const result = spawnSync('/bin/sh', ['-c', command], {
      cwd,
      env: ENV,
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    return {
      output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
      exitCode: result.status,
    };
  };
}

describe('workspace Git candidates', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'delivery-git-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('creates an immutable artifact baseline, preserves it across attempts and commits real SHAs', async () => {
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });
    writeFileSync(join(root, 'package.json'), '{"name":"fixture"}');
    writeFileSync(join(root, 'src', 'a.ts'), 'export const version = 1;\n');
    writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'deps');
    writeFileSync(join(root, 'dist', 'old.js'), 'generated');
    writeFileSync(join(root, '.env'), 'SECRET=not-tracked');
    const run = makeRunner(root);

    const first = await prepareCandidateGit(run, {
      sourceKind: 'artifact',
      baseCommit: 'artifact-id',
      threadId: 'thread-1',
      attempt: 1,
    });
    expect(first).toMatchObject({
      branch: deliveryBranchName('thread-1', 1),
      resumed: false,
      createdBaseline: true,
    });
    expect(first.baseCommit).toMatch(/^[a-f0-9]{40}$/);
    expect(inDir(root, 'branch', '--show-current')).toBe(first.branch);
    expect(inDir(root, 'rev-parse', 'HEAD')).toBe(first.baseCommit);
    const tree = inDir(root, 'ls-tree', '-r', '--name-only', 'HEAD').split(
      '\n',
    );
    expect(tree).toEqual(expect.arrayContaining(['package.json', 'src/a.ts']));
    expect(tree.some((path) => path.includes('node_modules'))).toBe(false);
    expect(tree.some((path) => path.startsWith('dist/'))).toBe(false);
    expect(tree).not.toContain('.env');

    writeFileSync(join(root, 'src', 'a.ts'), 'export const version = 2;\n');
    writeFileSync(join(root, 'test.ts'), 'export const tested = true;\n');
    const committed = await commitCandidateGit(run, {
      branch: first.branch,
      message: 'attempt 1 candidate',
    });
    expect(committed.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(committed.commit).not.toBe(first.baseCommit);
    expect(inDir(root, 'show', `${committed.commit}:src/a.ts`)).toContain(
      'version = 2',
    );
    expect(inDir(root, 'show', `${committed.commit}:test.ts`)).toContain(
      'tested = true',
    );

    const second = await prepareCandidateGit(run, {
      sourceKind: 'artifact',
      baseCommit: 'artifact-id',
      threadId: 'thread-1',
      attempt: 2,
    });
    expect(second.baseCommit).toBe(first.baseCommit);
    expect(second.branch).not.toBe(first.branch);
    expect(second.resumed).toBe(false);
    expect(inDir(root, 'show', `${first.branch}:src/a.ts`)).toContain(
      'version = 2',
    );
    // 第二次从基线建立新分支，旧候选提交仍可审计，工作树回到基线内容。
    expect(inDir(root, 'show', `HEAD:src/a.ts`)).toContain('version = 1');
    expect(inDir(root, 'show', `${first.branch}:src/a.ts`)).toContain(
      'version = 2',
    );

    const resumed = await prepareCandidateGit(run, {
      sourceKind: 'artifact',
      baseCommit: 'artifact-id',
      threadId: 'thread-1',
      attempt: 2,
    });
    expect(resumed.resumed).toBe(true);
    expect(resumed.branch).toBe(second.branch);
  });

  it('pins a repository worktree to the Spec baseCommit and rejects unavailable bases', async () => {
    inDir(root, 'init', '-q', '--initial-branch=main');
    inDir(root, 'config', 'user.email', 'fixture@example.test');
    inDir(root, 'config', 'user.name', 'Fixture');
    writeFileSync(join(root, 'work.txt'), 'base\n');
    inDir(root, 'add', 'work.txt');
    inDir(root, 'commit', '-qm', 'base');
    const base = inDir(root, 'rev-parse', 'HEAD');
    writeFileSync(join(root, 'work.txt'), 'next\n');
    inDir(root, 'add', 'work.txt');
    inDir(root, 'commit', '-qm', 'next');
    const run = makeRunner(root);

    const prepared = await prepareCandidateGit(run, {
      sourceKind: 'repository',
      baseCommit: base,
      threadId: 'thread-1',
      attempt: 1,
    });
    expect(prepared.baseCommit).toBe(base);
    expect(prepared.resumed).toBe(false);
    expect(inDir(root, 'rev-parse', 'HEAD')).toBe(base);
    expect(inDir(root, 'show', `${prepared.branch}:work.txt`)).toBe('base');

    writeFileSync(join(root, 'work.txt'), 'candidate\n');
    const committed = await commitCandidateGit(run, {
      branch: prepared.branch,
      message: 'candidate',
    });
    expect(committed.commit).not.toBe(base);
    expect(inDir(root, 'show', `${committed.commit}:work.txt`)).toBe(
      'candidate',
    );
    await expect(
      commitCandidateGit(run, {
        branch: 'codex/other-branch',
        message: 'wrong branch',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      prepareCandidateGit(run, {
        sourceKind: 'repository',
        baseCommit: 'f'.repeat(40),
        threadId: 'thread-1',
        attempt: 2,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
