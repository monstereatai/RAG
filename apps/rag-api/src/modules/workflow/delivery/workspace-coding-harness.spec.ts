/* eslint-disable @typescript-eslint/require-await */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { WorkspaceCodingHarness } from './workspace-coding-harness';
import type { CodingTask } from './coding-harness';
import type { ChangeSpec } from './runtime';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
};

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function makeSpec(overrides: Partial<ChangeSpec> = {}): ChangeSpec {
  const body = {
    changeId: 'thread-1',
    revision: 2,
    handoffDigest: 'handoff',
    sources: [],
    baseCommit: 'artifact-1',
    acceptanceIds: ['AC-01'],
    writePaths: ['src'],
    requiredChecks: ['lint', 'test'],
    responsibilities: ['frontend'],
    source: { kind: 'artifact' as const, artifactId: 'artifact-1' },
    ...overrides,
  };
  return {
    ...body,
    digest: sha256(JSON.stringify(body)),
  } as ChangeSpec;
}

function makeTask(overrides: Partial<CodingTask> = {}): CodingTask {
  return {
    runId: 'run-1',
    taskId: 'task-1',
    threadId: 'thread-1',
    ownerUserId: 'owner-1',
    tenantId: 'tenant-1',
    role: 'frontend',
    attempt: 1,
    spec: makeSpec(),
    workspaceId: 'delivery:thread-1:1',
    leaseId: 'lease-1',
    allowedTools: ['workspace_agent_command'],
    artifactIds: [],
    instruction: '按已批准 Spec 修改 src。',
    ...overrides,
  };
}

function git(root: string, ...args: string[]) {
  return (
    spawnSync('git', ['-C', root, ...args], {
      env: GIT_ENV,
      encoding: 'utf8',
    }).stdout ?? ''
  ).trim();
}

function createRoot() {
  const root = mkdtempSync(join(tmpdir(), 'delivery-harness-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'page.ts'), 'export const page = 1;\n');
  writeFileSync(join(root, 'package.json'), '{"name":"fixture"}');
  return root;
}

function initRepository(root: string) {
  git(root, 'init', '-q', '--initial-branch=main');
  git(root, 'config', 'user.email', 'fixture@example.test');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return git(root, 'rev-parse', 'HEAD');
}

function createWorkspace(
  root: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    startWorkspace: jest.fn().mockResolvedValue({
      ready: true,
      artifactId: 'seed-artifact',
    }),
    runCommand: jest.fn(
      async (
        _threadId: string,
        _userId: string,
        _tenantId: string,
        command: string,
      ) => {
        const result = spawnSync('/bin/sh', ['-c', command], {
          cwd: root,
          env: GIT_ENV,
          encoding: 'utf8',
        });
        if (result.error) throw result.error;
        return {
          command,
          output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
          outputTruncated: false,
          exitCode: result.status,
          durationMs: 10,
          timedOut: false,
        };
      },
    ),
    verifyWorkspace: jest.fn().mockResolvedValue({
      checkedAt: new Date().toISOString(),
      source: {
        baseArtifactId: 'seed-artifact',
        filesSha256: 'f'.repeat(64),
      },
      diff: {
        added: [{ path: 'src/a.ts', sha256: 'a'.repeat(64) }],
        modified: [
          {
            path: 'src/page.ts',
            seedSha256: 'b'.repeat(64),
            workspaceSha256: 'c'.repeat(64),
          },
        ],
        deleted: [],
      },
      checks: {
        lint: {
          status: 'passed',
          command: 'npm run lint',
          exitCode: 0,
          output: 'lint ok',
        },
        test: {
          status: 'passed',
          command: 'npm run test',
          exitCode: 0,
          output: 'test ok',
        },
        build: {
          status: 'not_applicable',
          command: null,
          exitCode: null,
          output: '',
          reason: 'package.json 未声明 build 脚本。',
        },
      },
    }),
    ...overrides,
  };
}

function createAgent(overrides: Record<string, unknown> = {}) {
  return {
    runWithExecutionOptions: jest.fn().mockResolvedValue({
      status: 'completed',
      summary: '完成变更',
      steps: [],
      toolCalls: 2,
    }),
    ...overrides,
  };
}

function createHarness(root: string, agent = createAgent()) {
  const workspace = createWorkspace(root);
  const harness = new WorkspaceCodingHarness(
    workspace as never,
    agent as never,
    undefined,
  );
  return { harness, workspace, agent };
}

describe('WorkspaceCodingHarness', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  beforeEach(() => {
    root = createRoot();
  });

  it('initializes a Git baseline for artifact work, verifies diff and returns a real commit SHA', async () => {
    const agent = createAgent({
      runWithExecutionOptions: jest.fn(async () => {
        writeFileSync(join(root, 'src', 'page.ts'), 'export const page = 2;\n');
        return {
          status: 'completed',
          summary: '完成变更',
          steps: [],
          toolCalls: 2,
        };
      }),
    });
    const { harness, workspace } = createHarness(root, agent);
    const task = makeTask();
    const result = await harness.execute(task, new AbortController().signal);
    expect(workspace.startWorkspace).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
      'frontend',
      'code',
      true,
    );
    expect(result).toMatchObject({
      taskId: 'task-1',
      specDigest: task.spec.digest,
      revision: 'f'.repeat(64),
      changedPaths: ['src/a.ts', 'src/page.ts'],
      checks: [
        {
          name: 'lint',
          status: 'passed',
          command: 'npm run lint',
          exitCode: 0,
        },
        {
          name: 'test',
          status: 'passed',
          command: 'npm run test',
          exitCode: 0,
        },
      ],
    });
    expect(result.branch).toContain('codex/delivery-thread-1-a1');
    expect(result.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(result.baseCommit).toMatch(/^[a-f0-9]{40}$/);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(result.commit);
    expect(git(root, 'branch', '--show-current')).toBe(result.branch);
    expect(result.selfCheckReports).toHaveLength(2);
  });

  it('pins a repository source to the approved baseCommit before calling the Agent', async () => {
    const base = initRepository(root);
    writeFileSync(join(root, 'src', 'page.ts'), 'export const page = 2;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'next');
    const spec = makeSpec({
      baseCommit: base,
      source: {
        kind: 'repository',
        provider: 'github',
        repositoryId: '12345',
      },
    });
    const agent = createAgent({
      runWithExecutionOptions: jest.fn(async () => {
        writeFileSync(join(root, 'src', 'page.ts'), 'export const page = 9;\n');
        return {
          status: 'completed',
          summary: '完成变更',
          steps: [],
          toolCalls: 2,
        };
      }),
    });
    const { harness } = createHarness(root, agent);
    const result = await harness.execute(
      makeTask({ spec }),
      new AbortController().signal,
    );
    expect(result.baseCommit).toBe(base);
    expect(result.branch).toContain('codex/delivery-thread-1-a1');
    expect(result.commit).not.toBe(base);
    expect(readFileSync(join(root, 'src', 'page.ts'), 'utf8')).toContain(
      'page = 9',
    );
    expect(agent.runWithExecutionOptions).toHaveBeenCalled();
  });

  it('rejects an unavailable baseCommit before invoking the Agent', async () => {
    initRepository(root);
    const spec = makeSpec({
      baseCommit: 'f'.repeat(40),
      source: {
        kind: 'repository',
        provider: 'github',
        repositoryId: '12345',
      },
    });
    const { harness, agent } = createHarness(root);
    await expect(
      harness.execute(makeTask({ spec }), new AbortController().signal),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(agent.runWithExecutionOptions).not.toHaveBeenCalled();
  });

  it('rejects an actual diff outside the approved write scope', async () => {
    const { harness, workspace } = createHarness(root);
    workspace.verifyWorkspace.mockResolvedValue({
      checkedAt: new Date().toISOString(),
      source: { baseArtifactId: 'seed-artifact', filesSha256: 'f'.repeat(64) },
      diff: {
        added: [{ path: 'lib/escape.ts', sha256: 'a'.repeat(64) }],
        modified: [],
        deleted: [],
      },
      checks: {
        lint: {
          status: 'passed',
          command: 'npm run lint',
          exitCode: 0,
          output: '',
        },
        test: {
          status: 'passed',
          command: 'npm run test',
          exitCode: 0,
          output: '',
        },
        build: {
          status: 'not_applicable',
          command: null,
          exitCode: null,
          output: '',
          reason: 'not declared',
        },
      },
    });
    await expect(
      harness.execute(makeTask(), new AbortController().signal),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(git(root, 'rev-parse', 'HEAD')).not.toContain('escape');
  });

  it('rejects when the Agent does not complete or the Spec has no source', async () => {
    const agent = createAgent({
      runWithExecutionOptions: jest.fn().mockResolvedValue({
        status: 'blocked',
        summary: '模型额度不足',
        steps: [],
        toolCalls: 0,
      }),
    });
    const { harness } = createHarness(root, agent);
    await expect(
      harness.execute(makeTask(), new AbortController().signal),
    ).rejects.toThrow('数字工程师执行未完成');

    const { harness: withoutSource } = createHarness(root);
    const spec = { ...makeSpec(), source: undefined };
    await expect(
      withoutSource.execute(makeTask({ spec }), new AbortController().signal),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
