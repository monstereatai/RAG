import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import JSZip from 'jszip';
import { Sandbox } from '@alibaba-group/opensandbox';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProductionProjectWorkspaceService } from './production-project-workspace.service';
import type { ProductionGitRepository } from './production-git-provider.service';
import {
  MAX_SINGLE_FILE_BYTES,
  WORKSPACE_LOCK_WAIT_MS,
} from './production-project-workspace.shared';

const identityKey = (
  tenantId: string | undefined,
  userId: string,
  threadId: string,
) =>
  `workspace:project:v1:${createHash('sha256')
    .update(JSON.stringify([tenantId ?? null, userId, threadId]))
    .digest('hex')}`;

const workspaceRecord = (
  threadId = 'thread-1',
  userId = 'owner-1',
  tenantId: string | null = 'tenant-1',
) => ({
  version: 1,
  threadId,
  ownerUserId: userId,
  tenantId,
  sandboxId: 'sandbox-1',
  artifactId: 'artifact-1',
  createdAt: new Date().toISOString(),
  expiresAt: Date.now() + 60_000,
  devServer: null as null | {
    commandId: string;
    port: number;
    startedAt: string;
  },
});

describe('ProductionProjectWorkspaceService', () => {
  const redisValues = new Map<string, string>();
  const redisLocks = new Set<string>();
  const redisLockTokens = new Map<string, string>();
  const redisFenceValues = new Map<string, number>();
  let sandbox: ReturnType<typeof makeSandbox>;
  let service: ProductionProjectWorkspaceService;
  let redis: Record<string, jest.Mock>;
  let artifacts: Record<string, jest.Mock>;
  let createdStudioVersionInput: Record<string, unknown> | undefined;
  let createSandbox: jest.SpyInstance;
  let connectSandbox: jest.SpyInstance;
  let gitProviders: Record<string, jest.Mock>;
  let workflow: { codingContext: jest.Mock };

  async function makeArchive(path = 'src/main.ts', content = 'export {};') {
    return new JSZip()
      .file(path, content)
      .generateAsync({ type: 'nodebuffer' });
  }

  function makeSandbox() {
    return {
      id: 'sandbox-1',
      files: {
        createDirectories: jest.fn().mockResolvedValue(undefined),
        writeFiles: jest.fn().mockResolvedValue(undefined),
        listDirectory: jest.fn().mockResolvedValue([]),
        readBytes: jest.fn().mockResolvedValue(Buffer.from('')),
      },
      commands: {
        run: jest.fn().mockResolvedValue({ id: 'command-1', exitCode: 0 }),
        interrupt: jest.fn().mockResolvedValue(undefined),
        getCommandStatus: jest.fn().mockResolvedValue({ running: true }),
      },
      getEndpoint: jest.fn().mockResolvedValue({
        endpoint: 'preview.example.test:43000',
        headers: { 'x-sandbox-token': 'opaque-token' },
      }),
      getEndpointUrl: jest
        .fn()
        .mockResolvedValue('http://preview.example.test:43000'),
      kill: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
    };
  }

  function setup() {
    redisValues.clear();
    redisLocks.clear();
    redisLockTokens.clear();
    redisFenceValues.clear();
    createdStudioVersionInput = undefined;
    sandbox = makeSandbox();
    redis = {
      isEnabled: jest.fn(() => true),
      getRequired: jest.fn((key: string) =>
        Promise.resolve(
          redisLockTokens.get(key) ??
            redisValues.get(key) ??
            (redisFenceValues.has(key)
              ? String(redisFenceValues.get(key))
              : null),
        ),
      ),
      incrementRequired: jest.fn((key: string) => {
        const value = (redisFenceValues.get(key) ?? 0) + 1;
        redisFenceValues.set(key, value);
        return Promise.resolve(value);
      }),
      setIfAbsentRequired: jest.fn((key: string, value: string) => {
        if (redisLocks.has(key)) return Promise.resolve(false);
        redisLocks.add(key);
        redisLockTokens.set(key, value);
        return Promise.resolve(true);
      }),
      releaseLock: jest.fn((key: string, value: string) => {
        if (redisLockTokens.get(key) === value) {
          redisLocks.delete(key);
          redisLockTokens.delete(key);
        }
        return Promise.resolve();
      }),
      renewLock: jest.fn((key: string, value: string) =>
        Promise.resolve(redisLockTokens.get(key) === value),
      ),
      setRequiredOrThrow: jest.fn((key: string, value: string) => {
        redisValues.set(key, value);
        return Promise.resolve();
      }),
      delRequired: jest.fn((key: string) => {
        redisValues.delete(key);
        return Promise.resolve();
      }),
      expireRequired: jest.fn().mockResolvedValue(undefined),
    };
    artifacts = {
      listStudioVersions: jest.fn().mockResolvedValue([]),
      getStudioVersion: jest.fn((id: string) =>
        Promise.resolve({
          id,
          tenantId: 'tenant-1',
          ownerUserId: 'owner-1',
          threadId: 'thread-1',
          status: 'ready',
          kind: 'code',
          filename: `${id}.zip`,
          metadata: JSON.stringify({
            studio: 'production',
            target: 'vue-page',
            framework: 'vue',
          }),
        }),
      ),
      getStudioVersionFile: jest.fn(async () => ({
        body: await makeArchive(),
      })),
      createStudioVersion: jest.fn((input: Record<string, unknown>) => {
        createdStudioVersionInput = input;
        return Promise.resolve({
          id: 'artifact-export-1',
          status: 'ready',
          ...input,
        });
      }),
    };
    const configValues: Record<string, unknown> = {
      'opensandbox.domain': 'opensandbox.test:8090',
      'opensandbox.protocol': 'http',
      'opensandbox.apiKey': 'unit-test-key',
      'opensandbox.image': 'workspace-node:test',
      'opensandbox.cpuLimit': '2',
      'opensandbox.memoryLimit': '4Gi',
      'opensandbox.diskLimit': '8Gi',
      'opensandbox.egressAllowlist': ['registry.npmjs.org'],
    };
    const config = { get: jest.fn((key: string) => configValues[key]) };
    workflow = {
      codingContext: jest.fn().mockResolvedValue({ threadId: 'thread-1' }),
    };
    gitProviders = {
      getProviders: jest.fn().mockReturnValue([]),
      listRepositories: jest.fn().mockResolvedValue([]),
      resolveRepository: jest.fn(),
      cloneEnvironment: jest.fn().mockReturnValue({}),
    };
    service = new ProductionProjectWorkspaceService(
      config as never,
      redis as never,
      workflow as never,
      artifacts as never,
      gitProviders as never,
    );
    createSandbox = jest
      .spyOn(Sandbox, 'create')
      .mockResolvedValue(sandbox as never);
    connectSandbox = jest
      .spyOn(Sandbox, 'connect')
      .mockResolvedValue(sandbox as never);
    return { config, workflow };
  }

  beforeEach(() => {
    jest.restoreAllMocks();
    setup();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('isolates workspace state by tenant, owner, and thread', async () => {
    const archive = await makeArchive();
    artifacts.getStudioVersionFile.mockResolvedValue({ body: archive });
    await service.startWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
    );

    await expect(
      service.getStatus('thread-1', 'owner-2', 'tenant-1'),
    ).resolves.toMatchObject({
      active: false,
      ready: false,
      projectRoot: null,
    });
    await expect(
      service.getStatus('thread-1', 'owner-1', 'tenant-2'),
    ).resolves.toMatchObject({
      active: false,
    });
    await expect(
      service.getStatus('thread-2', 'owner-1', 'tenant-1'),
    ).resolves.toMatchObject({
      active: false,
    });
    expect(
      redisValues.has(identityKey('tenant-1', 'owner-1', 'thread-1')),
    ).toBe(true);
    expect(connectSandbox).not.toHaveBeenCalled();
  });

  it('clones the selected repository and creates an isolated workflow branch', async () => {
    const repository: ProductionGitRepository = {
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    gitProviders.resolveRepository.mockResolvedValue(repository);
    gitProviders.cloneEnvironment.mockReturnValue({ GIT_CONFIG_COUNT: '1' });

    await service.startWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
      'frontend',
      'code',
      false,
      { provider: 'github', repositoryId: '42' },
    );

    expect(sandbox.commands.run).toHaveBeenCalledWith(
      expect.stringContaining(
        "git -c core.hooksPath=/dev/null clone --depth 1 --branch 'main' -- 'https://github.com/team/web.git' .",
      ),
      expect.objectContaining({
        workingDirectory: '/root/workspace',
        envs: { GIT_CONFIG_COUNT: '1' },
      }),
    );
    expect(sandbox.commands.run.mock.calls[0]?.[0]).toContain(
      'fetch --depth 1 origin',
    );
    expect(sandbox.commands.run.mock.calls[0]?.[0]).toContain(
      'switch --track -c',
    );
    expect(sandbox.files.writeFiles).not.toHaveBeenCalled();
    const status = await service.getStatus('thread-1', 'owner-1', 'tenant-1');
    expect(status.repository).toEqual({
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      webUrl: 'https://github.com/team/web',
      defaultBranch: 'main',
      branch: 'codex/thread-1',
    });
    expect(status.repository).not.toHaveProperty('cloneUrl');
  });

  it('starts directly from a Git repository and creates a scoped baseline ZIP', async () => {
    const repository: ProductionGitRepository = {
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    workflow.codingContext.mockResolvedValueOnce({
      threadId: 'thread-1',
      selectedRoles: ['frontend', 'backend', 'qa'],
    });
    gitProviders.resolveRepository.mockResolvedValue(repository);
    sandbox.files.listDirectory.mockResolvedValue([
      {
        path: '/root/workspace/package.json',
        type: 'file',
        size: 25,
      },
    ]);
    sandbox.files.readBytes.mockResolvedValue(
      Buffer.from('{"scripts":{"build":"npm run build"}}'),
    );

    await expect(
      service.startWorkspace(
        'thread-1',
        'owner-1',
        'tenant-1',
        undefined,
        'frontend',
        'code',
        true,
        { provider: 'github', repositoryId: '42' },
      ),
    ).resolves.toMatchObject({
      ready: true,
      role: 'frontend',
      artifactId: 'artifact-export-1',
    });

    expect(artifacts.getStudioVersionFile).not.toHaveBeenCalled();
    expect(createdStudioVersionInput).toMatchObject({
      kind: 'code',
      contentType: 'application/zip',
      metadata: {
        target: 'git-repository',
        role: 'frontend',
        roles: ['backend', 'frontend'],
        sourceRepositoryId: '42',
        sourceBranch: 'codex/thread-1',
      },
    });
  });

  it('allows QA-only workflows to start a Git repository workspace', async () => {
    const repository: ProductionGitRepository = {
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    workflow.codingContext.mockResolvedValueOnce({
      threadId: 'thread-1',
      selectedRoles: ['qa'],
    });
    gitProviders.resolveRepository.mockResolvedValue(repository);
    sandbox.files.listDirectory.mockResolvedValue([
      { path: '/root/workspace/package.json', type: 'file', size: 10 },
    ]);
    sandbox.files.readBytes.mockResolvedValue(Buffer.from('{}'));

    await expect(
      service.startWorkspace(
        'thread-1',
        'owner-1',
        'tenant-1',
        undefined,
        'qa',
        'verify',
        true,
        { provider: 'github', repositoryId: '42' },
      ),
    ).resolves.toMatchObject({ ready: true, role: 'qa' });
    expect(createdStudioVersionInput).toMatchObject({
      metadata: { target: 'git-repository', role: 'qa', roles: [] },
    });
    expect(
      (service as any).agentRoleMatchesScope(
        ['qa'],
        JSON.stringify({ target: 'git-repository', role: 'qa', roles: [] }),
        'qa',
        'verify',
      ),
    ).toBe(true);
  });

  it('reuses the original Git baseline when recreating a workspace branch', async () => {
    const repository: ProductionGitRepository = {
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    const metadata = {
      studio: 'production',
      target: 'git-repository',
      role: 'frontend',
      roles: ['backend', 'frontend'],
      version: 1,
      sourceProvider: 'github',
      sourceRepositoryId: '42',
      sourceBranch: 'codex/thread-1',
    };
    const baseline = {
      id: 'baseline-1',
      status: 'ready',
      metadata,
    };
    artifacts.listStudioVersions.mockResolvedValueOnce([baseline]);
    artifacts.getStudioVersion.mockResolvedValueOnce({
      id: baseline.id,
      tenantId: 'tenant-1',
      ownerUserId: 'owner-1',
      threadId: 'thread-1',
      status: 'ready',
      kind: 'code',
      filename: 'web-baseline-v1.zip',
      sourceText: '{"files":["package.json"]}',
      metadata: JSON.stringify(metadata),
    });

    await expect(
      (service as any).createRepositorySeedArtifact({
        sandbox,
        repository,
        userId: 'owner-1',
        tenantId: 'tenant-1',
        threadId: 'thread-1',
        role: 'backend',
        selectedRoles: ['frontend', 'backend', 'qa'],
        strictRole: true,
        branch: 'codex/thread-1',
      }),
    ).resolves.toMatchObject({ id: baseline.id });
    expect(sandbox.files.listDirectory).not.toHaveBeenCalled();
    expect(artifacts.createStudioVersion).not.toHaveBeenCalled();
  });

  it('pushes the isolated branch only after explicit confirmation', async () => {
    const repository: ProductionGitRepository = {
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    gitProviders.resolveRepository.mockResolvedValue(repository);
    gitProviders.cloneEnvironment.mockReturnValue({ GIT_CONFIG_COUNT: '10' });
    const archive = await makeArchive();
    artifacts.getStudioVersionFile.mockResolvedValue({ body: archive });

    await service.startWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
      'frontend',
      'code',
      false,
      { provider: 'github', repositoryId: '42' },
    );

    await expect(
      service.pushWorkspaceBranch(
        'thread-1',
        'owner-1',
        'tenant-1',
        false,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(sandbox.commands.run).toHaveBeenCalledTimes(1);

    const head = 'a'.repeat(40);
    const base = 'b'.repeat(40);
    sandbox.commands.run
      .mockResolvedValueOnce({
        exitCode: 0,
        logs: { stdout: [{ text: `${head}\n${head.slice(0, 7)}\n` }] },
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        logs: { stdout: [{ text: `${base}\trefs/heads/main\n` }] },
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        logs: { stdout: [{ text: `${head.slice(0, 7)}\n` }] },
      });
    await expect(
      service.pushWorkspaceBranch(
        'thread-1',
        'owner-1',
        'tenant-1',
        true,
      ),
    ).resolves.toEqual({
      provider: 'github',
      repository: 'team/web',
      branch: 'codex/thread-1',
      commit: head.slice(0, 7),
      pushed: true,
    });

    const [prepareCommand, prepareOptions] = sandbox.commands.run.mock.calls[1];
    expect(prepareCommand).toContain('git symbolic-ref -q HEAD');
    expect(prepareCommand).toContain('diff --cached --quiet HEAD');
    expect(prepareCommand).not.toContain('add -A');
    expect(prepareCommand).not.toContain('reset');
    expect(prepareCommand).toContain('remote.origin.url');
    expect(prepareCommand).toContain('remote get-url --push --all origin');
    expect(prepareCommand).toContain('pushinsteadof');
    expect(prepareCommand).toContain('remote.origin.pushurl');
    expect(prepareCommand).toContain("':(exclude,glob)**/.env.*'");
    expect(prepareCommand).not.toContain('git push');
    expect(prepareOptions.envs).toEqual({});
    const [pushCommand, pushOptions] = sandbox.commands.run.mock.calls[3];
    expect(pushCommand).toContain(
      'core.hooksPath=/dev/null -c core.fsmonitor=false -c credential.helper= push --quiet',
    );
    expect(pushCommand).toContain('https://github.com/team/web.git');
    expect(pushCommand).not.toContain('--force');
    expect(pushCommand).toContain(`${head}:refs/heads/codex/thread-1`);
    expect(pushOptions.envs).toEqual({ GIT_CONFIG_COUNT: '10' });
  });

  it('keeps Git changes intact unless separately authorized and never overwrites a diverged ref', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rag-git-push-'));
    const workspace = join(root, 'workspace');
    const origin = join(root, 'origin.git');
    const peer = join(root, 'peer');
    mkdirSync(workspace);
    const env = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-C', cwd, ...args], {
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    const commit = (cwd: string, message: string) =>
      git(
        cwd,
        '-c',
        'user.email=fixture@example.test',
        '-c',
        'user.name=Fixture',
        'commit',
        '-qm',
        message,
      );
    git(workspace, 'init', '-q', '--initial-branch=main');
    const sample = join(workspace, 'work.txt');
    writeFileSync(sample, 'base\n');
    git(workspace, 'add', 'work.txt');
    commit(workspace, 'base');
    const initialHead = git(workspace, 'rev-parse', 'HEAD');
    git(root, 'clone', '-q', '--bare', workspace, origin);
    git(workspace, 'remote', 'add', 'origin', origin);
    git(workspace, 'checkout', '-qb', 'codex/thread-1');
    const remoteWorkspace = () =>
      git(
        origin,
        'for-each-ref',
        '--format=%(objectname)',
        'refs/heads/codex/thread-1',
      );
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify({
        ...workspaceRecord(),
        repository: {
          id: 'isolated',
          provider: 'github',
          name: 'fixture',
          fullName: 'fixture/workspace',
          defaultBranch: 'main',
          branch: 'codex/thread-1',
          cloneUrl: origin,
        },
      }),
    );
    gitProviders.cloneEnvironment.mockReturnValue({});
    sandbox.commands.run.mockImplementation((command: string) => {
      const result = spawnSync('/bin/sh', ['-c', command], {
        env,
        cwd: workspace,
        encoding: 'utf8',
      });
      if (result.error) throw result.error;
      return Promise.resolve({
        exitCode: result.status,
        logs: { stdout: [{ text: result.stdout }] },
      });
    });
    const push = (confirm: boolean, include?: boolean) =>
      service.pushWorkspaceBranch(
        'thread-1',
        'owner-1',
        'tenant-1',
        confirm,
        include,
      );

    writeFileSync(sample, 'staged\n');
    git(workspace, 'add', 'work.txt');
    await expect(push(false, true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.pushWorkspaceBranch(
        'thread-1',
        'other-owner',
        'tenant-1',
        true,
        true,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(sandbox.commands.run).not.toHaveBeenCalled();
    await expect(push(true, true)).rejects.toThrow(
      'already has staged changes',
    );
    expect(git(workspace, 'show', ':work.txt')).toBe('staged');
    expect(git(workspace, 'rev-parse', 'HEAD')).toBe(initialHead);
    expect(remoteWorkspace()).toBe('');

    commit(workspace, 'existing user commit');
    const userHead = git(workspace, 'rev-parse', 'HEAD');
    writeFileSync(sample, 'working\n');
    await expect(push(true)).rejects.toThrow('Confirm committing the unstaged');
    expect(git(workspace, 'rev-parse', 'HEAD')).toBe(userHead);
    expect(git(workspace, 'diff', '--cached', '--name-only')).toBe('');
    expect(readFileSync(sample, 'utf8')).toBe('working\n');
    expect(remoteWorkspace()).toBe('');
    await expect(push(true, true)).resolves.toMatchObject({
      pushed: true,
      branch: 'codex/thread-1',
    });
    const pushedHead = git(workspace, 'rev-parse', 'HEAD');
    expect(remoteWorkspace()).toBe(pushedHead);
    expect(git(origin, 'rev-parse', 'refs/heads/main')).toBe(initialHead);
    expect(git(origin, 'show', 'refs/heads/codex/thread-1:work.txt')).toBe(
      'working',
    );

    git(root, 'clone', '-q', '--branch', 'codex/thread-1', origin, peer);
    writeFileSync(join(peer, 'work.txt'), 'remote successor\n');
    git(peer, 'add', 'work.txt');
    commit(peer, 'remote successor');
    git(peer, 'push', '-q', 'origin', 'codex/thread-1');
    const remoteSuccessor = remoteWorkspace();
    writeFileSync(sample, 'local pending\n');
    await expect(push(true, true)).rejects.toThrow(
      'remote workspace branch has diverged',
    );
    expect(remoteWorkspace()).toBe(remoteSuccessor);
    expect(git(workspace, 'rev-parse', 'HEAD')).toBe(pushedHead);
    expect(git(workspace, 'diff', '--cached', '--name-only')).toBe('');
    expect(readFileSync(sample, 'utf8')).toBe('local pending\n');

    git(workspace, 'checkout', '-qb', 'unexpected-local-branch');
    await expect(push(true, true)).rejects.toThrow('workspace branch, remote configuration');
    expect(remoteWorkspace()).toBe(remoteSuccessor);
    expect(git(workspace, 'rev-parse', 'HEAD')).toBe(pushedHead);
  });

  it('does not create a remote branch when the repository has no changes', async () => {
    const repository: ProductionGitRepository = {
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    gitProviders.resolveRepository.mockResolvedValue(repository);
    gitProviders.cloneEnvironment.mockReturnValue({ GIT_CONFIG_COUNT: '10' });
    const archive = await makeArchive();
    artifacts.getStudioVersionFile.mockResolvedValue({ body: archive });
    await service.startWorkspace(
      'thread-1', 'owner-1', 'tenant-1', 'artifact-1', 'frontend', 'code', false,
      { provider: 'github', repositoryId: '42' },
    );

    const head = 'a'.repeat(40);
    sandbox.commands.run
      .mockResolvedValueOnce({
        exitCode: 0,
        logs: { stdout: [{ text: `${head}\n${head.slice(0, 7)}\n` }] },
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        logs: { stdout: [{ text: `${head}\trefs/heads/main\n` }] },
      });

    await expect(
      service.pushWorkspaceBranch('thread-1', 'owner-1', 'tenant-1', true),
    ).resolves.toEqual({
      provider: 'github',
      repository: 'team/web',
      branch: 'codex/thread-1',
      commit: head.slice(0, 7),
      pushed: false,
    });
    expect(sandbox.commands.run).toHaveBeenCalledTimes(3);
  });

  it('keeps committed Git branch changes in the verification diff', async () => {
    const seed = new Map([
      ['package.json', Buffer.from('base package')],
      ['removed.ts', Buffer.from('removed file')],
    ]);
    const current = new Map([
      ['package.json', Buffer.from('updated package')],
      ['new.ts', Buffer.from('new file')],
    ]);

    const diff = (service as any).inspectArtifactDiff(seed, current);

    expect(diff).toEqual({
      added: [
        {
          path: 'new.ts',
          sha256: createHash('sha256').update('new file').digest('hex'),
        },
      ],
      modified: [
        {
          path: 'package.json',
          seedSha256: createHash('sha256').update('base package').digest('hex'),
          workspaceSha256: createHash('sha256').update('updated package').digest('hex'),
        },
      ],
      deleted: [
        {
          path: 'removed.ts',
          sha256: createHash('sha256').update('removed file').digest('hex'),
        },
      ],
    });
  });

  it('rejects a backend artifact whose source does not contain a runnable NestJS manifest', async () => {
    artifacts.getStudioVersion.mockResolvedValueOnce({
      id: 'artifact-1',
      tenantId: 'tenant-1',
      ownerUserId: 'owner-1',
      threadId: 'thread-1',
      status: 'ready',
      kind: 'code',
      filename: 'nestjs-api-v1.zip',
      metadata: JSON.stringify({ studio: 'production', target: 'nestjs-api' }),
      sourceText: JSON.stringify({ framework: 'react', files: {} }),
    });

    await expect(
      service.validateCodingArtifact(
        'thread-1',
        'owner-1',
        'tenant-1',
        'artifact-1',
        'backend',
        'code',
      ),
    ).rejects.toThrow('ready generated code ZIP');
  });

  it('requires both QA and source-role approval for an explicit verification task', async () => {
    const workflow = (
      service as unknown as {
        workflow: { codingContext: jest.Mock };
      }
    ).workflow;
    const backendFiles = {
      'package.json': JSON.stringify({
        scripts: {
          start: 'node dist/main.js',
          'start:dev': 'tsx watch src/main.ts',
          build: 'tsc -p tsconfig.json',
          lint: 'tsc --noEmit -p tsconfig.json',
          test: 'npm run build && node --test test/*.test.js',
        },
      }),
      'src/main.ts': 'export {};',
      'src/app.module.ts': 'export {};',
      'src/app.controller.ts': 'export {};',
      'src/app.service.ts': 'export {};',
      'src/dto/create-task.dto.ts': 'export {};',
      'test/app.service.test.js': 'test',
    };
    artifacts.getStudioVersion.mockResolvedValue({
      id: 'artifact-1',
      tenantId: 'tenant-1',
      ownerUserId: 'owner-1',
      threadId: 'thread-1',
      status: 'ready',
      kind: 'code',
      filename: 'nestjs-api-v1.zip',
      metadata: JSON.stringify({ studio: 'production', target: 'nestjs-api' }),
      sourceText: JSON.stringify({ framework: 'nestjs', files: backendFiles }),
    });
    workflow.codingContext
      .mockResolvedValueOnce({
        threadId: 'thread-1',
        runId: 'parent-run',
        selectedRoles: ['backend', 'qa'],
      })
      .mockResolvedValueOnce({
        threadId: 'thread-1',
        selectedRoles: ['backend'],
      });

    await expect(
      service.validateCodingArtifact(
        'thread-1',
        'owner-1',
        'tenant-1',
        'artifact-1',
        'qa',
        'verify',
        true,
      ),
    ).resolves.toMatchObject({
      runId: 'parent-run',
      artifactMetadata: expect.stringContaining('nestjs-api'),
    });
    await expect(
      service.validateCodingArtifact(
        'thread-1',
        'owner-1',
        'tenant-1',
        'artifact-1',
        'qa',
        'verify',
        true,
      ),
    ).rejects.toThrow('ready generated code ZIP');
  });

  it('rejects a backend ZIP missing the actual package scripts before creating a sandbox', async () => {
    const backendFiles = {
      'package.json': JSON.stringify({ scripts: { build: 'tsc' } }),
      'src/main.ts': 'export {};',
      'src/app.module.ts': 'export {};',
      'src/app.controller.ts': 'export {};',
      'src/app.service.ts': 'export {};',
      'src/dto/create-task.dto.ts': 'export {};',
      'test/app.service.test.js': 'test',
    };
    const validSourceFiles = {
      ...backendFiles,
      'package.json': JSON.stringify({
        scripts: {
          start: 'node dist/main.js',
          'start:dev': 'tsx watch src/main.ts',
          build: 'tsc -p tsconfig.json',
          lint: 'tsc --noEmit -p tsconfig.json',
          test: 'npm run build && node --test test/*.test.js',
        },
      }),
    };
    const archive = await new JSZip()
      .file('package.json', backendFiles['package.json'])
      .file('src/main.ts', backendFiles['src/main.ts'])
      .file('src/app.module.ts', backendFiles['src/app.module.ts'])
      .file('src/app.controller.ts', backendFiles['src/app.controller.ts'])
      .file('src/app.service.ts', backendFiles['src/app.service.ts'])
      .file('src/dto/create-task.dto.ts', backendFiles['src/dto/create-task.dto.ts'])
      .file('test/app.service.test.js', backendFiles['test/app.service.test.js'])
      .generateAsync({ type: 'nodebuffer' });
    artifacts.getStudioVersion.mockResolvedValueOnce({
      id: 'artifact-1',
      tenantId: 'tenant-1',
      ownerUserId: 'owner-1',
      threadId: 'thread-1',
      status: 'ready',
      kind: 'code',
      filename: 'nestjs-api-v1.zip',
      metadata: JSON.stringify({ studio: 'production', target: 'nestjs-api' }),
      sourceText: JSON.stringify({ framework: 'nestjs', files: validSourceFiles }),
    });
    artifacts.getStudioVersionFile.mockResolvedValueOnce({ body: archive });

    await expect(
      service.startWorkspace(
        'thread-1',
        'owner-1',
        'tenant-1',
        'artifact-1',
        'backend',
        'code',
      ),
    ).rejects.toThrow('ZIP 缺少可运行的 package scripts');
    expect(createSandbox).not.toHaveBeenCalled();
  });

  it('starts a workspace from a valid NestJS ZIP with absolute sandbox paths', async () => {
    const backendFiles = {
      'package.json': JSON.stringify({
        scripts: {
          start: 'node dist/main.js',
          'start:dev': 'tsx watch src/main.ts',
          build: 'tsc -p tsconfig.json',
          lint: 'tsc --noEmit -p tsconfig.json',
          test: 'npm run build && node --test test/*.test.js',
        },
      }),
      'src/main.ts': 'export {};',
      'src/app.module.ts': 'export {};',
      'src/app.controller.ts': 'export {};',
      'src/app.service.ts': 'export {};',
      'src/dto/create-task.dto.ts': 'export {};',
      'test/app.service.test.js': 'test',
    };
    const archive = await new JSZip()
      .file('package.json', backendFiles['package.json'])
      .file('src/main.ts', backendFiles['src/main.ts'])
      .file('src/app.module.ts', backendFiles['src/app.module.ts'])
      .file('src/app.controller.ts', backendFiles['src/app.controller.ts'])
      .file('src/app.service.ts', backendFiles['src/app.service.ts'])
      .file('src/dto/create-task.dto.ts', backendFiles['src/dto/create-task.dto.ts'])
      .file('test/app.service.test.js', backendFiles['test/app.service.test.js'])
      .generateAsync({ type: 'nodebuffer' });
    artifacts.getStudioVersion.mockResolvedValueOnce({
      id: 'artifact-1',
      tenantId: 'tenant-1',
      ownerUserId: 'owner-1',
      threadId: 'thread-1',
      status: 'ready',
      kind: 'code',
      filename: 'nestjs-api-v1.zip',
      metadata: JSON.stringify({ studio: 'production', target: 'nestjs-api' }),
      sourceText: JSON.stringify({ framework: 'nestjs', files: backendFiles }),
    });
    artifacts.getStudioVersionFile.mockResolvedValueOnce({ body: archive });

    await expect(
      service.startWorkspace(
        'thread-1',
        'owner-1',
        'tenant-1',
        'artifact-1',
        'backend',
        'code',
      ),
    ).resolves.toMatchObject({ ready: true, artifactId: 'artifact-1' });

    expect(createSandbox).toHaveBeenCalledTimes(1);
    expect(sandbox.files.writeFiles).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ path: '/root/workspace/package.json' }),
        expect.objectContaining({ path: '/root/workspace/src/main.ts' }),
      ]),
    );
  });

  it('applies CPU, memory, and disk limits when creating a workspace', async () => {
    await service.startWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
    );

    expect(createSandbox).toHaveBeenCalledWith(
      expect.objectContaining({
        secureAccess: true,
        resource: { cpu: '2', memory: '4Gi', disk: '8Gi' },
      }),
    );
  });

  it('does not replace a workspace seeded from another artifact', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );

    await expect(
      service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-2'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createSandbox).not.toHaveBeenCalled();
    expect(redis.setRequiredOrThrow).not.toHaveBeenCalled();
  });

  it('reconnects the same artifact without reseeding the modified workspace', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );

    await expect(
      service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1'),
    ).resolves.toMatchObject({ ready: true, artifactId: 'artifact-1' });
    expect(connectSandbox).toHaveBeenCalledTimes(1);
    expect(createSandbox).not.toHaveBeenCalled();
    expect(sandbox.files.writeFiles).not.toHaveBeenCalled();
  });

  it('serializes concurrent workspace starts for the same owner and thread', async () => {
    const archive = await makeArchive();
    artifacts.getStudioVersionFile.mockResolvedValue({ body: archive });

    const results = await Promise.all([
      service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1'),
      service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1'),
    ]);

    expect(results).toHaveLength(2);
    expect(results.every((result) => result.ready)).toBe(true);
    expect(createSandbox).toHaveBeenCalledTimes(1);
    expect(redisLocks.size).toBe(0);
  });

  it('serializes tasks per workspace while allowing other workspaces to run concurrently', async () => {
    let releaseFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const calls: string[] = [];

    const first = service.withWorkspaceTaskLease(
      'thread-1',
      'owner-1',
      'tenant-1',
      async () => {
        calls.push('first-start');
        markFirstStarted();
        await firstGate;
        calls.push('first-end');
      },
    );
    await firstStarted;

    const second = service.withWorkspaceTaskLease(
      'thread-1',
      'owner-1',
      'tenant-1',
      async () => {
        calls.push('second');
      },
    );
    const otherWorkspace = service.withWorkspaceTaskLease(
      'thread-2',
      'owner-1',
      'tenant-1',
      async () => {
        calls.push('other-workspace');
      },
    );

    await otherWorkspace;
    expect(calls).toEqual(['first-start', 'other-workspace']);
    releaseFirst();
    await Promise.all([first, second]);
    expect(calls).toEqual([
      'first-start',
      'other-workspace',
      'first-end',
      'second',
    ]);
    expect(redisLocks.size).toBe(0);
  });

  it('rejects a stale task after another worker takes over an expired lease', async () => {
    let releaseFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const leaseKey = `${identityKey('tenant-1', 'owner-1', 'thread-1')}:task-execution-lease`;
    const first = service.withWorkspaceTaskLease(
      'thread-1',
      'owner-1',
      'tenant-1',
      async () => {
        markFirstStarted();
        await firstGate;
        await service.withWorkspaceTaskLease(
          'thread-1',
          'owner-1',
          'tenant-1',
          async () => undefined,
        );
      },
    );
    await firstStarted;
    redisLocks.delete(leaseKey);
    redisLockTokens.delete(leaseKey);

    await service.withWorkspaceTaskLease(
      'thread-1',
      'owner-1',
      'tenant-1',
      async () => undefined,
    );
    releaseFirst();
    await expect(first).rejects.toThrow('Workspace task lease was lost.');
    expect(redisLocks.size).toBe(0);
  });

  it('stops waiting for a busy workspace without releasing another task lease', async () => {
    const leaseKey = `${identityKey('tenant-1', 'owner-1', 'thread-1')}:task-execution-lease`;
    redisLocks.add(leaseKey);
    redisLockTokens.set(leaseKey, 'another-task');
    const operation = jest.fn();

    jest.useFakeTimers();
    try {
      const pending = expect(
        service.withWorkspaceTaskLease('thread-1', 'owner-1', 'tenant-1', operation),
      ).rejects.toBeInstanceOf(ConflictException);
      await jest.advanceTimersByTimeAsync(WORKSPACE_LOCK_WAIT_MS);
      await pending;
      expect(operation).not.toHaveBeenCalled();
      expect(redisLockTokens.get(leaseKey)).toBe('another-task');
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects unsafe ZIP paths before creating a sandbox', async () => {
    const archive = await makeArchive('../escape.ts', 'unsafe');
    artifacts.getStudioVersionFile.mockResolvedValue({ body: archive });

    await expect(
      service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createSandbox).not.toHaveBeenCalled();
  });

  it('rejects oversized source files before opening a decompression stream', async () => {
    const archive = await new JSZip()
      .file('assembly.txt', Buffer.alloc(MAX_SINGLE_FILE_BYTES + 1, 65))
      .generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    artifacts.getStudioVersionFile.mockResolvedValue({ body: archive });
    const entry = (await JSZip.loadAsync(archive)).file('assembly.txt')!;
    const prototype = Object.getPrototypeOf(entry) as JSZip.JSZipObject;
    const stream = jest
      .spyOn(prototype, 'nodeStream')
      .mockImplementation(() => {
        throw new Error('Oversized file should not be read.');
      });
    try {
      await expect(
        service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1'),
      ).rejects.toThrow('Code ZIP contains an oversized file.');
      expect(stream).not.toHaveBeenCalled();
      expect(createSandbox).not.toHaveBeenCalled();
    } finally {
      stream.mockRestore();
    }
  });

  it('preserves empty files and rejects ZIP data damaged in storage', async () => {
    const contents = 'test fixture file body';
    const archive = await new JSZip()
      .file('empty.ts', '')
      .file('sample.ts', contents)
      .generateAsync({ type: 'nodebuffer', compression: 'STORE' });
    const damaged = Buffer.from(archive);
    damaged[archive.indexOf(contents)] = 33;
    artifacts.getStudioVersionFile
      .mockResolvedValueOnce({ body: damaged })
      .mockResolvedValueOnce({ body: archive });

    await expect(
      service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1'),
    ).rejects.toThrow('Code ZIP contains an invalid file entry.');
    expect(createSandbox).not.toHaveBeenCalled();
    await service.startWorkspace('thread-1', 'owner-1', 'tenant-1', 'artifact-1');
    expect(sandbox.files.writeFiles).toHaveBeenCalledWith([
      { path: '/root/workspace/empty.ts', data: Buffer.alloc(0) },
      { path: '/root/workspace/sample.ts', data: Buffer.from(contents) },
    ]);
  });

  it('rejects invalid commands and clamps command output to 16 KiB', async () => {
    await expect(
      service.runCommand('thread-1', 'owner-1', 'tenant-1', 'x'.repeat(4097)),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.runCommand('thread-1', 'owner-1', 'tenant-1', 'npm test', 241),
    ).rejects.toBeInstanceOf(BadRequestException);

    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    sandbox.commands.run.mockImplementation(
      async (
        _command,
        _options,
        handlers: {
          onStdout(event: { text: string; timestamp: number }): Promise<void>;
        },
      ) => {
        await handlers.onStdout({ text: 'x'.repeat(20_000), timestamp: 1 });
        return { logs: { stdout: [], stderr: [] }, exitCode: 0 };
      },
    );
    const result = await service.runCommand(
      'thread-1',
      'owner-1',
      'tenant-1',
      'npm test',
      30,
    );
    expect(result).toMatchObject({
      command: 'npm test',
      exitCode: 0,
      timedOut: false,
      outputTruncated: true,
    });
    expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(16 * 1024);
    // H05.02 command log persists truncated output; workspace identity key is unchanged.
    expect(redis.setRequiredOrThrow).toHaveBeenCalledWith(
      'workspace:cmdlog:v1:tenant-1:owner-1:thread-1',
      expect.stringContaining('"outputTruncated":true'),
      expect.any(Number),
    );
    expect(
      redis.setRequiredOrThrow.mock.calls.some(
        (call: [string, ...unknown[]]) =>
          call[0] === identityKey('tenant-1', 'owner-1', 'thread-1'),
      ),
    ).toBe(false);
  });

  it('aborts a timed out command and reports the timeout', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    sandbox.commands.run.mockImplementation(
      (_command, _options, _handlers, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    jest.useFakeTimers();
    const run = service.runCommand(
      'thread-1',
      'owner-1',
      'tenant-1',
      'npm test',
      1,
    );
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(run).resolves.toMatchObject({
      timedOut: true,
      exitCode: null,
    });
    expect(sandbox.close).toHaveBeenCalled();
  });

  it('returns running only after the dev server endpoint responds', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 404 }));

    await expect(
      service.startDevServer('thread-1', 'owner-1', 'tenant-1', { port: 5173 }),
    ).resolves.toMatchObject({
      status: 'running',
      port: 5173,
      commandId: 'command-1',
    });
    const saved = JSON.parse(
      redisValues.get(identityKey('tenant-1', 'owner-1', 'thread-1'))!,
    ) as ReturnType<typeof workspaceRecord>;
    expect(saved.devServer?.commandId).toBe('command-1');
    expect(fetchSpy).toHaveBeenCalledWith(
      new URL('http://preview.example.test:43000/'),
      expect.objectContaining({ method: 'HEAD', redirect: 'manual' }),
    );
  });

  it('interrupts a dev command that exits before its endpoint is ready', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    sandbox.commands.getCommandStatus.mockResolvedValue({ running: false });

    await expect(
      service.startDevServer('thread-1', 'owner-1', 'tenant-1', {
        port: 5173,
        command: 'npm run dev',
      }),
    ).rejects.toBeInstanceOf(Error);
    expect(sandbox.commands.interrupt).toHaveBeenCalledWith('command-1');
    const persistedWorkspace = JSON.parse(
      redisValues.get(identityKey('tenant-1', 'owner-1', 'thread-1'))!,
    ) as unknown as { devServer: unknown };
    expect(persistedWorkspace.devServer).toBeNull();
  });

  it('binds short lived preview tickets to their thread and rejects traversal', async () => {
    const record = {
      ...workspaceRecord(),
      devServer: {
        commandId: 'command-1',
        port: 5173,
        startedAt: new Date().toISOString(),
      },
    };
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(record),
    );
    const { ticket, expiresInSeconds } = await service.issuePreviewTicket(
      'thread-1',
      'owner-1',
      'tenant-1',
      5173,
    );
    expect(expiresInSeconds).toBe(300);
    await expect(
      service.proxyPreview(ticket, 'thread-2', {
        method: 'GET',
        path: '',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.proxyPreview(ticket, 'thread-1', {
        method: 'GET',
        path: '%2e%2e/secrets',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const key = identityKey('tenant-1', 'owner-1', 'thread-1');
    redisValues.set(key, JSON.stringify({
      ...record,
      devServer: { ...record.devServer, commandId: 'new-command-same-port' },
    }));
    await expect(
      service.proxyPreview(ticket, 'thread-1', { method: 'GET', path: '' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    redisValues.set(key, JSON.stringify({ ...record, expiresAt: Date.now() - 1 }));
    await expect(
      service.proxyPreview(ticket, 'thread-1', { method: 'GET', path: '' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    redisValues.set(key, JSON.stringify(record));
    const ticketEntry = [...redisValues.entries()].find(([key]) =>
      key.startsWith('workspace:preview:v1:'),
    );
    expect(ticketEntry).toBeDefined();
    const expired = JSON.parse(ticketEntry![1]) as { expiresAt: number };
    expired.expiresAt = Date.now() - 1;
    redisValues.set(ticketEntry![0], JSON.stringify(expired));
    await expect(
      service.proxyPreview(ticket, 'thread-1', {
        method: 'GET',
        path: '',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not follow preview redirects to an untrusted host', async () => {
    const record = {
      ...workspaceRecord(),
      devServer: {
        commandId: 'command-1',
        port: 5173,
        startedAt: new Date().toISOString(),
      },
    };
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(record),
    );
    const { ticket } = await service.issuePreviewTicket(
      'thread-1',
      'owner-1',
      'tenant-1',
      5173,
    );
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          location: 'http://169.254.169.254/latest/meta-data',
          'cache-control': 'public, max-age=3600',
        },
      }),
    );
    jest.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);

    const response = await service.proxyPreview(ticket, 'thread-1', {
      method: 'GET',
      path: 'index.html',
      query: 'mode=preview',
      headers: { accept: 'text/html' },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ redirect: 'manual', method: 'GET' }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.location).toBeUndefined();
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['content-security-policy']).toContain('sandbox');
  });

  it('aborts the sandbox preview fetch when the caller disconnects', async () => {
    const record = {
      ...workspaceRecord(),
      devServer: {
        commandId: 'command-1',
        port: 5173,
        startedAt: new Date().toISOString(),
      },
    };
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(record),
    );
    const { ticket } = await service.issuePreviewTicket(
      'thread-1',
      'owner-1',
      'tenant-1',
      5173,
    );
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const fetchMock = jest.fn(
      (_url: URL | RequestInfo, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new Error('aborted')),
            {
              once: true,
            },
          );
          markStarted();
        }),
    );
    jest.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
    const caller = new AbortController();
    const proxyRequest = service.proxyPreview(ticket, 'thread-1', {
      method: 'GET',
      path: 'index.html',
      signal: caller.signal,
    });

    await started;
    caller.abort();

    await expect(proxyRequest).rejects.toMatchObject({
      message: 'Sandbox preview request failed.',
    });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(sandbox.close).toHaveBeenCalled();
  });

  it('exports workspace source through artifact storage and requires discard confirmation', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    sandbox.files.listDirectory.mockResolvedValue([
      { path: '/root/workspace/src/main.ts', type: 'file', size: 10 },
      {
        path: '/root/workspace/node_modules/pkg/index.js',
        type: 'file',
        size: 20,
      },
      { path: '/root/workspace/.git/config', type: 'file', size: 20 },
      { path: '/root/workspace/src/outside.ts', type: 'symlink', size: 10 },
      { path: '/root/workspace-escape/secrets.txt', type: 'file', size: 10 },
      { path: '/root/workspace/src/../outside.ts', type: 'file', size: 10 },
    ]);
    sandbox.files.readBytes.mockResolvedValue(Buffer.from('export {};'));

    await expect(
      service.destroyWorkspace('thread-1', 'owner-1', 'tenant-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    const artifact = await service.exportWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
    );
    const input = createdStudioVersionInput;
    if (
      !input ||
      !(input.body instanceof Buffer) ||
      typeof input.filename !== 'string' ||
      !input.metadata ||
      typeof input.metadata !== 'object'
    ) {
      throw new Error('Expected a complete exported workspace artifact.');
    }
    const exported = await JSZip.loadAsync(input.body);
    expect(Object.keys(exported.files)).toEqual(['src/', 'src/main.ts']);
    expect(sandbox.files.readBytes).toHaveBeenCalledTimes(1);
    expect(sandbox.files.readBytes).toHaveBeenCalledWith(
      '/root/workspace/src/main.ts',
    );
    expect(input.filename).toMatch(/^workspace-export-v\d+\.zip$/);
    expect(input.metadata.target).toBe('vue-page');
    expect(input.metadata.parentArtifactId).toBe('artifact-1');
    expect(JSON.parse(String(input.sourceText))).toMatchObject({
      framework: 'vue',
      files: { 'src/main.ts': 'export {};' },
    });
    expect(artifact.status).toBe('ready');

    await expect(
      service.destroyWorkspace('thread-1', 'owner-1', 'tenant-1', true),
    ).resolves.toEqual({ destroyed: true });
    expect(sandbox.kill).toHaveBeenCalledTimes(1);
    expect(
      redisValues.has(identityKey('tenant-1', 'owner-1', 'thread-1')),
    ).toBe(false);
  });

  it('reuses the output Artifact for a retried Coding Task', async () => {
    const existing = {
      id: 'artifact-coding-task-1',
      status: 'ready',
      metadata: { codingTaskId: 'coding-task-1' },
    };
    artifacts.listStudioVersions.mockResolvedValueOnce([existing]);
    artifacts.getStudioVersion.mockResolvedValueOnce({ tenantId: 'tenant-1' });

    await expect(
      service.exportWorkspace(
        'thread-1',
        'owner-1',
        'tenant-1',
        {
          taskId: 'coding-task-1',
          role: 'backend',
          parentRunId: 'workflow-run-1',
          traceId: 'coding-run-1',
        },
      ),
    ).resolves.toMatchObject({ id: 'artifact-coding-task-1' });
    expect(artifacts.createStudioVersion).not.toHaveBeenCalled();
    expect(createSandbox).not.toHaveBeenCalled();
  });

  it('compares workspace file hashes and preserves each declared verification exit code', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    const seed = await new JSZip()
      .file('package.json', JSON.stringify({ scripts: { lint: 'lint', test: 'test', build: 'build' } }))
      .file('src/main.ts', 'seed source')
      .generateAsync({ type: 'nodebuffer' });
    artifacts.getStudioVersionFile.mockResolvedValue({ body: seed });
    const contents = new Map<string, Buffer>([
      ['/root/workspace/package.json', Buffer.from(JSON.stringify({ scripts: { lint: 'lint', test: 'test', build: 'build' } }))],
      ['/root/workspace/src/main.ts', Buffer.from('modified source')],
      ['/root/workspace/src/new.ts', Buffer.from('new source')],
    ]);
    sandbox.files.listDirectory.mockResolvedValue([
      { path: '/root/workspace/package.json', type: 'file', size: 80 },
      { path: '/root/workspace/src/main.ts', type: 'file', size: 15 },
      { path: '/root/workspace/src/new.ts', type: 'file', size: 10 },
    ]);
    sandbox.files.readBytes.mockImplementation(async (path: string) => contents.get(path)!);
    sandbox.commands.run
      .mockResolvedValueOnce({ exitCode: 0, logs: { stdout: [{ text: 'lint ok' }] } })
      .mockResolvedValueOnce({ exitCode: 2, logs: { stderr: [{ text: 'test failed' }] } })
      .mockResolvedValueOnce({ exitCode: 0, logs: { stdout: [{ text: 'build ok' }] } });

    const result = await service.verifyWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
    );

    expect(result.diff.added.map((file) => file.path)).toEqual(['src/new.ts']);
    expect(result.diff.modified.map((file) => file.path)).toEqual(['src/main.ts']);
    expect(result.diff.deleted).toEqual([]);
    expect(result.checks).toMatchObject({
      lint: { status: 'passed', command: 'npm run lint', exitCode: 0 },
      test: { status: 'failed', command: 'npm run test', exitCode: 2 },
      build: { status: 'passed', command: 'npm run build', exitCode: 0 },
    });
    expect(sandbox.commands.run).toHaveBeenCalledTimes(3);
  });

  it('marks missing package scripts as not applicable instead of passed', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    const seed = await new JSZip()
      .file('src/main.ts', 'same source')
      .generateAsync({ type: 'nodebuffer' });
    artifacts.getStudioVersionFile.mockResolvedValue({ body: seed });
    sandbox.files.listDirectory.mockResolvedValue([
      { path: '/root/workspace/src/main.ts', type: 'file', size: 11 },
    ]);
    sandbox.files.readBytes.mockResolvedValue(Buffer.from('same source'));

    const result = await service.verifyWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
    );

    expect(result.diff).toEqual({ added: [], modified: [], deleted: [] });
    expect(Object.values(result.checks).map((check) => check.status)).toEqual([
      'not_applicable',
      'not_applicable',
      'not_applicable',
    ]);
    expect(sandbox.commands.run).not.toHaveBeenCalled();
  });

  it('delivers only the checked source bytes and refuses a changed workspace', async () => {
    redisValues.set(
      identityKey('tenant-1', 'owner-1', 'thread-1'),
      JSON.stringify(workspaceRecord()),
    );
    const manifest = JSON.stringify({ scripts: { build: 'vite build' } });
    artifacts.getStudioVersionFile.mockResolvedValue({
      body: await new JSZip()
        .file('package.json', manifest)
        .file('src/app.ts', 'old')
        .generateAsync({ type: 'nodebuffer' }),
    });
    const path = '/root/workspace/src/app.ts';
    const contents: Record<string, Buffer> = {
      [path]: Buffer.from('checked'),
      '/root/workspace/package.json': Buffer.from(manifest),
    };
    sandbox.files.listDirectory.mockImplementation(() =>
      Promise.resolve(
        Object.keys(contents).map((name) => ({ path: name, type: 'file' })),
      ),
    );
    sandbox.files.readBytes.mockImplementation((name: string) =>
      Promise.resolve(contents[name]),
    );
    sandbox.commands.run.mockImplementation(() => {
      contents['/root/workspace/dist/app.js'] = Buffer.from('generated');
      return Promise.resolve({ exitCode: 0 });
    });

    const result = await service.verifyWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
    );
    if (!result.source) throw new Error('Expected a checked source snapshot');
    const checksSha256 = 'b'.repeat(64);
    const task = {
      taskId: 'coding-task-1',
      role: 'frontend' as const,
      parentRunId: 'workflow-run-1',
      traceId: 'coding-run-1',
      verification: {
        source: result.source,
        checkedAt: result.checkedAt,
        checksSha256,
      },
    };
    expect(result.checks.build.status).toBe('passed');

    contents[path] = Buffer.from('changed after check');
    await expect(
      service.exportWorkspace('thread-1', 'owner-1', 'tenant-1', task),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(artifacts.createStudioVersion).not.toHaveBeenCalled();

    contents[path] = Buffer.from('checked');
    await service.exportWorkspace('thread-1', 'owner-1', 'tenant-1', task);
    const body = createdStudioVersionInput?.body;
    if (!Buffer.isBuffer(body)) throw new Error('Expected ZIP bytes');
    const exported = await JSZip.loadAsync(body);
    await expect(exported.file('src/app.ts')!.async('string')).resolves.toBe(
      'checked',
    );
    expect(exported.file('dist/app.js')).toBeNull();
    expect(createdStudioVersionInput?.metadata).toMatchObject({
      sourceArtifactId: 'artifact-1',
      verifiedFilesSha256: result.source.filesSha256,
      verificationChecksSha256: checksSha256,
      deliveryZipSha256: createHash('sha256').update(body).digest('hex'),
    });
  });
});
