import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import JSZip from 'jszip';
import { Sandbox, SandboxApiException } from '@alibaba-group/opensandbox';
import { createHash, randomBytes } from 'node:crypto';
import { URL } from 'node:url';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { RedisProvider } from '../../providers/redis/redis.provider';
import { ProductionWorkflowService } from './production-workflow.service';
import {
  ProductionGitProviderService,
  type ProductionGitProvider,
  type ProductionGitRepository,
} from './production-git-provider.service';
import {
  DEV_SERVER_READY_INTERVAL_MS,
  DEV_SERVER_READY_TIMEOUT_MS,
  MAX_COMMAND_LENGTH,
  MAX_COMMAND_OUTPUT_BYTES,
  MAX_DEV_COMMAND_LENGTH,
  MAX_EXPORT_BYTES,
  MAX_SEED_FILES,
  MAX_SEED_ZIP_BYTES,
  MAX_SINGLE_FILE_BYTES,
  PREVIEW_TICKET_TTL_SECONDS,
  PREVIEW_UPSTREAM_TIMEOUT_MS,
  WORKSPACE_ROOT,
  WORKSPACE_TTL_SECONDS,
  type SandboxCommandOutput,
  type PreviewTicketRecord,
  type WorkspaceRecord,
  type WorkspaceDeliveryVerification,
  type WorkspaceVerificationResult,
} from './production-project-workspace.shared';
import {
  ProductionProjectWorkspaceSupport,
  WorkspaceTaskLeaseLostError,
} from './production-project-workspace.support';
import {
  StartDevServerInput,
  WorkspaceCommandResult,
  WorkspaceDevServerStatus,
  WorkspacePreviewRequest,
  WorkspacePreviewTicket,
  WorkspaceProxyResponse,
  WorkspaceStatus,
} from './production-project-workspace.dto';
import {
  COMMAND_LOG_TTL_SECONDS,
  appendCommandLogEntry,
  assertSoftDiskUsage,
  commandLogKey,
  parseDiskLimitToBytes,
  type WorkspaceCommandLogEntry,
} from './workspace-command-log';

@Injectable()
export class ProductionProjectWorkspaceService extends ProductionProjectWorkspaceSupport {
  constructor(
    protected readonly config: ConfigService,
    protected readonly redis: RedisProvider,
    private readonly workflow: ProductionWorkflowService,
    protected readonly artifacts: ArtifactsService,
    private readonly gitProviders: ProductionGitProviderService,
  ) {
    super();
  }

  async getStatus(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<WorkspaceStatus> {
    this.assertIdentity(threadId, userId);
    const key = this.workspaceKey(threadId, userId, tenantId);
    const record = await this.readWorkspace(key, threadId, userId, tenantId);
    if (!record) return { ready: false, projectRoot: null, active: false };
    if (record.expiresAt <= Date.now()) {
      return { ...this.toStatus(record, false), expired: true };
    }
    try {
      const sandbox = await this.connectSandbox(record.sandboxId);
      await sandbox.close();
      return this.toStatus(record, true);
    } catch {
      return this.toStatus(record, false);
    }
  }

  async resumeWorkspace(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<WorkspaceStatus> {
    this.assertIdentity(threadId, userId);
    return this.withWorkspaceTaskLease(threadId, userId, tenantId, async () => {
      await this.workflow.codingContext(threadId, userId, tenantId);
      const { record, sandbox } = await this.getActiveWorkspace(
        threadId,
        userId,
        tenantId,
      );
      try {
        await this.assertWorkspaceTaskLease();
        return this.toStatus(record);
      } finally {
        await sandbox.close();
      }
    });
  }

  async startWorkspace(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string | undefined,
    role: 'frontend' | 'backend' | 'qa' = 'frontend',
    task: 'code' | 'verify' = role === 'qa' ? 'verify' : 'code',
    strictRole = false,
    repositorySelection?: {
      provider: ProductionGitProvider;
      repositoryId: string;
    },
  ): Promise<WorkspaceStatus> {
    this.assertIdentity(threadId, userId);
    const selectedArtifactId = artifactId?.trim() || undefined;
    if (selectedArtifactId && selectedArtifactId.length > 64) {
      throw new BadRequestException('artifactId is invalid.');
    }
    if (!selectedArtifactId && !repositorySelection) {
      throw new BadRequestException(
        'Select a generated code ZIP or a Git repository.',
      );
    }
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.startWorkspace(
          threadId,
          userId,
          tenantId,
          selectedArtifactId,
          role,
          task,
          strictRole,
          repositorySelection,
        ),
      );
    }
    await this.assertWorkspaceTaskLease();
    const workflowContext = await this.workflow.codingContext(
      threadId,
      userId,
      tenantId,
    );
    const artifact = selectedArtifactId
      ? await this.artifacts.getStudioVersion(
          selectedArtifactId,
          userId,
          threadId,
        )
      : undefined;
    if (artifact) {
      this.assertArtifactTenant(artifact, tenantId);
      if (
        artifact.status !== 'ready' ||
        artifact.kind !== 'code' ||
        !artifact.filename.toLowerCase().endsWith('.zip') ||
        !this.artifactMatchesRole(
          artifact.metadata,
          role,
          artifact.sourceText,
        ) ||
        (strictRole &&
          !this.agentRoleMatchesScope(
            workflowContext.selectedRoles,
            artifact.metadata,
            role,
            task,
          ))
      ) {
        throw new BadRequestException(
          'Workspace requires a ready code ZIP artifact.',
        );
      }
    }

    if (
      Boolean(repositorySelection?.provider) !==
      Boolean(repositorySelection?.repositoryId)
    ) {
      throw new BadRequestException(
        'provider and repositoryId must be provided together.',
      );
    }
    const key = this.workspaceKey(threadId, userId, tenantId);
    return this.withWorkspaceLock(key, 'start', async () => {
      const existing = await this.readWorkspace(
        key,
        threadId,
        userId,
        tenantId,
      );
      if (existing) {
        if (selectedArtifactId && existing.artifactId !== selectedArtifactId) {
          throw new ConflictException(
            '先导出当前工作区 ZIP，再显式销毁后切换产物。',
          );
        }
        if (
          repositorySelection &&
          (existing.repository?.provider !== repositorySelection.provider ||
            existing.repository?.id !== repositorySelection.repositoryId)
        ) {
          throw new ConflictException(
            '先导出当前工作区 ZIP，再显式销毁后切换代码仓库。',
          );
        }
        if (existing.expiresAt <= Date.now()) {
          throw new ConflictException(
            'Workspace has expired. Export it if available, then explicitly destroy it before restarting.',
          );
        }
        const sandbox = await this.connectSandbox(existing.sandboxId);
        await sandbox.close();
        return this.toStatus(existing);
      }

      const repository = repositorySelection
        ? await this.gitProviders.resolveRepository(
            repositorySelection.provider,
            repositorySelection.repositoryId,
          )
        : undefined;
      const branch = repository ? this.workspaceBranch(threadId) : undefined;

      const archive = selectedArtifactId
        ? await this.artifacts.getStudioVersionFile(
            selectedArtifactId,
            userId,
            threadId,
          )
        : undefined;
      if (archive && archive.body.length > MAX_SEED_ZIP_BYTES) {
        throw new BadRequestException('Code ZIP exceeds the allowed size.');
      }
      const files = archive ? await this.unpackSeedZip(archive.body) : [];
      if (
        archive &&
        artifact &&
        !this.backendArchiveManifestIsValid(artifact.metadata, files)
      ) {
        throw new BadRequestException(
          'NestJS 后端 ZIP 缺少可运行的 package scripts 或入口文件。',
        );
      }
      const sandbox = await this.createSandbox(threadId, userId, tenantId);
      try {
        await this.assertWorkspaceTaskLease();
        await sandbox.files.createDirectories([{ path: WORKSPACE_ROOT }]);
        if (repository && branch) {
          const branchRef = `refs/heads/${branch}`;
          const execution = await sandbox.commands.run(
            [
              `git -c core.hooksPath=/dev/null clone --depth 1 --branch ${this.shellQuote(repository.defaultBranch)} -- ${this.shellQuote(repository.cloneUrl)} .`,
              `if git -c core.hooksPath=/dev/null ls-remote --exit-code --heads origin ${this.shellQuote(branchRef)} >/dev/null 2>&1; then git -c core.hooksPath=/dev/null fetch --depth 1 origin ${this.shellQuote(branchRef)}:${this.shellQuote(`refs/remotes/origin/${branch}`)} && git -c core.hooksPath=/dev/null switch --track -c ${this.shellQuote(branch)} ${this.shellQuote(`origin/${branch}`)}; else status=$?; if [ "$status" -ne 2 ]; then exit "$status"; fi; git -c core.hooksPath=/dev/null switch -c ${this.shellQuote(branch)}; fi`,
            ].join(' && '),
            {
              workingDirectory: WORKSPACE_ROOT,
              timeoutSeconds: 180,
              envs: this.gitProviders.cloneEnvironment(repository),
            },
          );
          if ((execution as SandboxCommandOutput).exitCode !== 0) {
            throw new BadGatewayException(
              `${repository.provider} repository clone or branch creation failed.`,
            );
          }
        } else if (files.length) {
          await sandbox.files.writeFiles(files);
        }
        const workspaceArtifact =
          artifact ??
          (repository
            ? await this.createRepositorySeedArtifact({
                sandbox,
                repository,
                userId,
                tenantId,
                threadId,
                role,
                selectedRoles: workflowContext.selectedRoles,
                strictRole,
                branch: branch ?? this.workspaceBranch(threadId),
              })
            : undefined);
        if (!workspaceArtifact) {
          throw new BadRequestException(
            'A Git repository is required when no code ZIP is selected.',
          );
        }
        await this.assertWorkspaceTaskLease();
        const record: WorkspaceRecord = {
          version: 1,
          tenantId: tenantId ?? null,
          ownerUserId: userId,
          threadId,
          sandboxId: sandbox.id,
          artifactId: workspaceArtifact.id,
          role,
          ...(repository && branch
            ? {
                repository: {
                  ...repository,
                  branch,
                },
              }
            : {}),
          createdAt: new Date().toISOString(),
          expiresAt: Date.now() + WORKSPACE_TTL_SECONDS * 1000,
          devServer: null,
        };
        await this.saveWorkspace(key, record);
        return this.toStatus(record);
      } catch (error) {
        try {
          await sandbox.kill();
        } finally {
          await sandbox.close();
        }
        throw error;
      }
    });
  }

  listGitProviders() {
    return this.gitProviders.getProviders();
  }

  listGitRepositories(provider: ProductionGitProvider) {
    return this.gitProviders.listRepositories(provider);
  }

  async pushWorkspaceBranch(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    confirmPush: boolean,
    includeWorkingChanges = false,
  ): Promise<{
    provider: ProductionGitProvider;
    repository: string;
    branch: string;
    commit: string;
    pushed: boolean;
  }> {
    this.assertIdentity(threadId, userId);
    if (confirmPush !== true) {
      throw new BadRequestException(
        'Explicitly confirm pushing the workspace branch.',
      );
    }
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.pushWorkspaceBranch(
          threadId,
          userId,
          tenantId,
          confirmPush,
          includeWorkingChanges,
        ),
      );
    }
    await this.assertWorkspaceTaskLease();
    const { record, sandbox } = await this.getActiveWorkspace(
      threadId,
      userId,
      tenantId,
    );
    try {
      const repository = record.repository;
      if (!repository) {
        throw new BadRequestException(
          'The current workspace is not connected to a Git repository.',
        );
      }
      if (
        repository.branch !== this.workspaceBranch(threadId) ||
        repository.branch === repository.defaultBranch
      ) {
        throw new ConflictException(
          'Only the assigned workspace branch can be pushed.',
        );
      }
      const runGit = async (
        command: string,
        envs: Record<string, string> = {},
      ) => {
        await this.assertWorkspaceTaskLease();
        const result = (await sandbox.commands.run(command, {
          workingDirectory: WORKSPACE_ROOT,
          timeoutSeconds: 180,
          envs,
        })) as SandboxCommandOutput;
        await this.assertWorkspaceTaskLease();
        return result;
      };
      const stdout = (result: SandboxCommandOutput) =>
        (result.logs?.stdout ?? []).map((line) => line.text ?? '').join('');
      const expectedRemote = this.shellQuote(repository.cloneUrl);
      const branchRef = `refs/heads/${repository.branch}`;
      const defaultBranchRef = `refs/heads/${repository.defaultBranch}`;
      const git = 'git -c core.hooksPath=/dev/null -c core.fsmonitor=false';
      const workingPaths =
        "-- . ':(exclude,glob)**/node_modules/**' ':(exclude,glob)**/.env' ':(exclude,glob)**/.env.*' ':(exclude,glob)**/.npmrc' ':(exclude,glob)**/*.pem' ':(exclude,glob)**/*.key' ':(exclude,glob)**/*.p12'";
      const workingStatus = `${git} status --porcelain=v1 --untracked-files=all ${workingPaths}`;
      const cleanIndex = `${git} diff --cached --quiet HEAD || exit 42`;
      const inspectBranch = [
        `test "$(git symbolic-ref -q HEAD)" = ${this.shellQuote(branchRef)}`,
        `test "$(git config --get-all remote.origin.url)" = ${expectedRemote}`,
        `test "$(git remote get-url --push --all origin)" = ${expectedRemote}`,
        'test -z "$(git config --get-all remote.origin.pushurl || true)"',
        'test "$(git config --bool --get remote.origin.mirror || true)" != true',
        'test -z "$(git config --get-regexp \'^url\\..*\\.(insteadof|pushinsteadof)$\' || true)"',
        ...[
          'MERGE_HEAD',
          'CHERRY_PICK_HEAD',
          'REVERT_HEAD',
          'rebase-merge',
          'rebase-apply',
        ].map((name) => `test ! -e "$(git rev-parse --git-path ${name})"`),
      ];
      const inspected = await runGit(
        [
          ...inspectBranch,
          `(${cleanIndex})`,
          'git rev-parse --verify HEAD',
          'git rev-parse --short HEAD',
          workingStatus,
        ].join(' && '),
      );
      if (inspected.exitCode === 42) {
        throw new ConflictException(
          'The Git index already has staged changes. Commit them separately before pushing.',
        );
      }
      if (inspected.exitCode !== 0) {
        throw new ConflictException(
          'The workspace branch, remote configuration, or Git operation has changed.',
        );
      }
      const [head, shortHead, ...statusLines] = stdout(inspected)
        .trimEnd()
        .split(/\r?\n/);
      if (
        !/^[a-f0-9]{40,64}$/i.test(head) ||
        !/^[a-f0-9]{7,40}$/i.test(shortHead)
      ) {
        throw new BadGatewayException(
          'Workspace did not return a valid Git commit identifier.',
        );
      }
      const hasWorkingChanges = statusLines.some(
        (line) => line.trim().length > 0,
      );
      if (hasWorkingChanges && includeWorkingChanges !== true) {
        throw new ConflictException(
          'Confirm committing the unstaged workspace changes before pushing.',
        );
      }
      const credentials = this.gitProviders.cloneEnvironment(repository);
      const remote = await runGit(
        `${git} -c credential.helper= ls-remote --heads ${expectedRemote} ${this.shellQuote(branchRef)} ${this.shellQuote(defaultBranchRef)}`,
        credentials,
      );
      if (remote.exitCode !== 0) {
        throw new BadGatewayException(
          `${repository.provider} could not inspect the workspace branch.`,
        );
      }
      const refs = new Map<string, string>(
        stdout(remote)
          .split(/\r?\n/)
          .map((line) => line.trim().split(/\s+/))
          .filter(([sha, ref]) => /^[a-f0-9]{40,64}$/i.test(sha) && !!ref)
          .map(([sha, ref]) => [ref, sha]),
      );
      const remoteBranch = refs.get(branchRef);
      if (remoteBranch && remoteBranch !== head) {
        const ancestor = await runGit(
          `git merge-base --is-ancestor ${remoteBranch} ${head}`,
        );
        if (ancestor.exitCode !== 0) {
          throw new ConflictException(
            'The remote workspace branch has diverged. Synchronize it before pushing.',
          );
        }
      }
      const result = {
        provider: repository.provider,
        repository: repository.fullName,
        branch: repository.branch,
      };
      if (
        !hasWorkingChanges &&
        (remoteBranch === head ||
          (!remoteBranch && refs.get(defaultBranchRef) === head))
      ) {
        return { ...result, commit: shortHead, pushed: false };
      }

      let commit = head;
      let shortCommit = shortHead;
      if (hasWorkingChanges) {
        const prepared = await runGit(
          [
            ...inspectBranch,
            `test "$(git rev-parse --verify HEAD)" = ${head}`,
            `(${cleanIndex})`,
            `${git} add -A ${workingPaths}`,
            `if ! ${git} diff --cached --quiet HEAD; then ${git} -c user.name='Agent Ops' -c user.email='agent-ops@localhost' commit --quiet -m 'Agent Ops workflow update'; fi`,
            'git rev-parse --verify HEAD',
            'git rev-parse --short HEAD',
          ].join(' && '),
        );
        if (prepared.exitCode !== 0) {
          throw new ConflictException(
            'The workspace changed or its changes could not be committed.',
          );
        }
        [commit, shortCommit] = stdout(prepared).trimEnd().split(/\r?\n/);
        if (
          !/^[a-f0-9]{40,64}$/i.test(commit) ||
          !/^[a-f0-9]{7,40}$/i.test(shortCommit)
        ) {
          throw new BadGatewayException(
            'Workspace did not return a valid Git commit identifier.',
          );
        }
        if (
          commit === head &&
          (remoteBranch === head ||
            (!remoteBranch && refs.get(defaultBranchRef) === head))
        ) {
          return { ...result, commit: shortCommit, pushed: false };
        }
      }
      const push = await runGit(
        [
          ...inspectBranch,
          `test "$(git rev-parse --verify HEAD)" = ${commit}`,
          `(${cleanIndex})`,
          `status=$(${workingStatus}) && test -z "$status"`,
          `${git} -c credential.helper= push --quiet --no-follow-tags --recurse-submodules=no -- ${expectedRemote} ${this.shellQuote(`${commit}:${branchRef}`)}`,
        ].join(' && '),
        credentials,
      );
      if (push.exitCode !== 0) {
        throw new BadGatewayException(
          `${repository.provider} could not push the workspace branch. Check workspace state, repository write permission, and remote branch history.`,
        );
      }
      return { ...result, commit: shortCommit, pushed: true };
    } finally {
      await sandbox.close();
    }
  }

  private workspaceBranch(threadId: string): string {
    const normalized = threadId.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 80);
    return `codex/${normalized || 'workflow'}`;
  }

  private shellQuote(value: string): string {
    return `'${value.replace(/'/g, `'\\''`)}'`;
  }

  private async createRepositorySeedArtifact(input: {
    sandbox: Sandbox;
    repository: ProductionGitRepository;
    userId: string;
    tenantId?: string;
    threadId: string;
    role: 'frontend' | 'backend' | 'qa';
    selectedRoles: string[];
    strictRole: boolean;
    branch: string;
  }) {
    const codingRoles = input.selectedRoles.filter(
      (role): role is 'frontend' | 'backend' =>
        role === 'frontend' || role === 'backend',
    );
    const artifactRole =
      input.role === 'qa'
        ? (codingRoles[0] ??
          (input.selectedRoles.includes('qa') ? 'qa' : undefined))
        : input.role;
    if (
      !artifactRole ||
      (input.strictRole && !input.selectedRoles.includes(input.role)) ||
      (input.role === 'qa' && !input.selectedRoles.includes('qa')) ||
      (input.role === 'qa' &&
        codingRoles.length > 0 &&
        !input.selectedRoles.includes(artifactRole))
    ) {
      throw new BadRequestException(
        'The selected Git repository role is outside the workflow scope.',
      );
    }

    const versions = await this.artifacts.listStudioVersions(
      input.userId,
      input.threadId,
    );
    const repositoryBaselines = versions
      .filter(
        (item) =>
          item.status === 'ready' &&
          item.metadata?.target === 'git-repository' &&
          item.metadata.sourceProvider === input.repository.provider &&
          item.metadata.sourceRepositoryId === input.repository.id &&
          item.metadata.sourceBranch === input.branch,
      )
      .sort(
        (left, right) =>
          (Number(left.metadata?.version) || 0) -
          (Number(right.metadata?.version) || 0),
      );
    const originalBaseline = repositoryBaselines[0];
    const safeName = input.repository.name
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(0, 80);
    const nextVersion =
      Math.max(
        0,
        ...versions
          .filter((item) => item.metadata?.target === 'git-repository')
          .map((item) => Number(item.metadata?.version) || 0),
      ) + 1;
    if (originalBaseline) {
      const existingArtifact = await this.artifacts.getStudioVersion(
        originalBaseline.id,
        input.userId,
        input.threadId,
      );
      this.assertArtifactTenant(existingArtifact, input.tenantId);
      const metadata = this.parseArtifactMetadata(existingArtifact.metadata);
      const existingRoles = Array.isArray(metadata.roles)
        ? metadata.roles.filter(
            (role): role is string => typeof role === 'string',
          )
        : metadata.role === 'frontend' || metadata.role === 'backend'
          ? [metadata.role]
          : [];
      const requestedRoles = [...codingRoles].sort();
      if (
        JSON.stringify([...existingRoles].sort()) ===
        JSON.stringify(requestedRoles)
      ) {
        return existingArtifact;
      }
      const source = await this.artifacts.getStudioVersionFile(
        existingArtifact.id,
        input.userId,
        input.threadId,
      );
      return this.artifacts.createStudioVersion({
        ownerUserId: input.userId,
        tenantId: input.tenantId,
        threadId: input.threadId,
        title: `Git 仓库基线 · ${input.repository.fullName}`,
        kind: 'code',
        filename: `${safeName || 'repository'}-baseline-v${nextVersion}.zip`,
        sourceText: existingArtifact.sourceText,
        body: source.body,
        contentType: 'application/zip',
        metadata: {
          ...metadata,
          target: 'git-repository',
          role: artifactRole,
          roles: requestedRoles,
          version: nextVersion,
          sourceProvider: input.repository.provider,
          sourceRepositoryId: input.repository.id,
          sourceRepositoryName: input.repository.fullName,
          sourceBranch: input.branch,
        },
      });
    }

    const entries = await input.sandbox.files.listDirectory({
      path: WORKSPACE_ROOT,
      depth: 32,
    });
    if (entries.length > MAX_SEED_FILES * 2) {
      throw new BadRequestException(
        'Git repository contains too many files for a workspace baseline.',
      );
    }
    const zip = new JSZip();
    const paths: string[] = [];
    let totalBytes = 0;
    for (const file of entries) {
      const path = this.workspaceRelativePath(file.path);
      if (
        !path ||
        file.type === 'directory' ||
        file.type === 'symlink' ||
        (file.type && file.type !== 'file') ||
        this.isIgnoredWorkspacePath(path)
      ) {
        continue;
      }
      if (typeof file.size === 'number' && file.size > MAX_SINGLE_FILE_BYTES) {
        throw new BadRequestException(
          'Git repository file exceeds the workspace baseline limit.',
        );
      }
      const bytes = Buffer.from(await input.sandbox.files.readBytes(file.path));
      totalBytes += bytes.length;
      if (
        bytes.length > MAX_SINGLE_FILE_BYTES ||
        totalBytes > MAX_EXPORT_BYTES ||
        paths.length >= MAX_SEED_FILES
      ) {
        throw new BadRequestException(
          'Git repository exceeds the workspace baseline size limit.',
        );
      }
      zip.file(path, bytes);
      paths.push(path);
    }
    if (!paths.length) {
      throw new BadRequestException('Git repository has no exportable files.');
    }
    const body = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
    });
    if (body.length > MAX_SEED_ZIP_BYTES) {
      throw new BadRequestException(
        'Git repository workspace baseline exceeds the ZIP size limit.',
      );
    }
    return this.artifacts.createStudioVersion({
      ownerUserId: input.userId,
      tenantId: input.tenantId,
      threadId: input.threadId,
      title: `Git 仓库基线 · ${input.repository.fullName}`,
      kind: 'code',
      filename: `${safeName || 'repository'}-baseline-v${nextVersion}.zip`,
      sourceText: JSON.stringify({
        source: 'git-repository',
        provider: input.repository.provider,
        repository: input.repository.fullName,
        defaultBranch: input.repository.defaultBranch,
        files: paths,
      }),
      body,
      contentType: 'application/zip',
      metadata: {
        target: 'git-repository',
        role: artifactRole,
        roles: [...codingRoles].sort(),
        version: nextVersion,
        sourceProvider: input.repository.provider,
        sourceRepositoryId: input.repository.id,
        sourceRepositoryName: input.repository.fullName,
        sourceBranch: input.branch,
        defaultBranch: input.repository.defaultBranch,
      },
    });
  }

  async validateCodingArtifact(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    role: 'frontend' | 'backend' | 'qa' = 'frontend',
    task: 'code' | 'verify' = role === 'qa' ? 'verify' : 'code',
    strictRole = false,
  ): Promise<
    Awaited<ReturnType<ProductionWorkflowService['codingContext']>> & {
      artifactMetadata: string | null;
    }
  > {
    this.assertIdentity(threadId, userId);
    if (!artifactId || artifactId.length > 64) {
      throw new BadRequestException('artifactId is invalid.');
    }
    const workflowContext = await this.workflow.codingContext(
      threadId,
      userId,
      tenantId,
    );
    const artifact = await this.artifacts.getStudioVersion(
      artifactId,
      userId,
      threadId,
    );
    this.assertArtifactTenant(artifact, tenantId);
    if (
      artifact.status !== 'ready' ||
      artifact.kind !== 'code' ||
      !artifact.filename.toLowerCase().endsWith('.zip') ||
      !this.artifactMatchesRole(artifact.metadata, role, artifact.sourceText) ||
      (strictRole &&
        !this.agentRoleMatchesScope(
          workflowContext.selectedRoles,
          artifact.metadata,
          role,
          task,
        ))
    ) {
      throw new BadRequestException(
        'Workspace requires a ready generated code ZIP artifact.',
      );
    }
    return { ...workflowContext, artifactMetadata: artifact.metadata };
  }

  async assertWorkspaceReady(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    role: 'frontend' | 'backend' | 'qa' = 'frontend',
    task: 'code' | 'verify' = role === 'qa' ? 'verify' : 'code',
    strictRole = false,
  ): Promise<void> {
    await this.validateCodingArtifact(
      threadId,
      userId,
      tenantId,
      artifactId,
      role,
      task,
      strictRole,
    );
    const { record, sandbox } = await this.getActiveWorkspace(
      threadId,
      userId,
      tenantId,
    );
    try {
      if (record.artifactId !== artifactId) {
        throw new ConflictException(
          'Workspace does not match the requested ZIP artifact.',
        );
      }
    } finally {
      await sandbox.close();
    }
  }

  async verifyWorkspace(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    signal?: AbortSignal,
    role: 'frontend' | 'backend' | 'qa' = 'frontend',
    task: 'code' | 'verify' = role === 'qa' ? 'verify' : 'code',
    strictRole = false,
  ): Promise<WorkspaceVerificationResult> {
    this.assertIdentity(threadId, userId);
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.verifyWorkspace(
          threadId,
          userId,
          tenantId,
          artifactId,
          signal,
          role,
          task,
          strictRole,
        ),
      );
    }
    await this.assertWorkspaceTaskLease();
    const { diff, scripts, manifestError, filesSha256 } =
      await this.inspectWorkspace(
        threadId,
        userId,
        tenantId,
        artifactId,
        role,
        task,
        strictRole,
      );
    const checks: Record<
      'lint' | 'test' | 'build',
      {
        status: 'passed' | 'failed' | 'not_applicable' | 'not_run';
        command: string | null;
        exitCode: number | null;
        output: string;
        outputTruncated?: boolean;
        reason?: string;
      }
    > = {
      lint: {
        status: 'not_applicable',
        command: null,
        exitCode: null,
        output: '',
        reason: 'package.json 未声明 lint 脚本。',
      },
      test: {
        status: 'not_applicable',
        command: null,
        exitCode: null,
        output: '',
        reason: 'package.json 未声明 test 脚本。',
      },
      build: {
        status: 'not_applicable',
        command: null,
        exitCode: null,
        output: '',
        reason: 'package.json 未声明 build 脚本。',
      },
    };

    if (manifestError) {
      for (const name of ['lint', 'test', 'build'] as const) {
        checks[name] = {
          status: 'failed',
          command: null,
          exitCode: null,
          output: '',
          reason: manifestError,
        };
      }
    } else {
      for (const name of ['lint', 'test', 'build'] as const) {
        if (!scripts[name]) continue;
        const command = `npm run ${name}`;
        if (signal?.aborted) {
          checks[name] = {
            status: 'not_run',
            command,
            exitCode: null,
            output: '',
            reason: '任务已取消，未运行此检查。',
          };
          continue;
        }
        try {
          const result = await this.runCommand(
            threadId,
            userId,
            tenantId,
            command,
            240,
            signal,
          );
          checks[name] = {
            status:
              result.exitCode === 0 && !result.timedOut ? 'passed' : 'failed',
            command,
            exitCode: result.exitCode,
            output: result.output,
            outputTruncated: result.outputTruncated,
            ...(result.timedOut ? { reason: '命令超时。' } : {}),
          };
        } catch (error) {
          checks[name] = {
            status: signal?.aborted ? 'not_run' : 'failed',
            command,
            exitCode: null,
            output: '',
            reason:
              error instanceof Error
                ? error.message.slice(0, 500)
                : String(error).slice(0, 500),
          };
        }
      }
    }

    return {
      checkedAt: new Date().toISOString(),
      source: { baseArtifactId: artifactId, filesSha256 },
      diff,
      checks,
    };
  }

  private async inspectWorkspace(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    role: 'frontend' | 'backend' | 'qa',
    task: 'code' | 'verify',
    strictRole: boolean,
  ) {
    this.assertIdentity(threadId, userId);
    const workflowContext = await this.validateCodingArtifact(
      threadId,
      userId,
      tenantId,
      artifactId,
      role,
      task,
      strictRole,
    );
    const { record, sandbox } = await this.getActiveWorkspace(
      threadId,
      userId,
      tenantId,
    );
    try {
      if (record.artifactId !== artifactId) {
        throw new ConflictException(
          'Workspace does not match the requested ZIP artifact.',
        );
      }
      const source = await this.artifacts.getStudioVersionFile(
        artifactId,
        userId,
        threadId,
      );
      const seedFiles = await this.unpackSeedZip(source.body);
      if (
        !this.backendArchiveManifestIsValid(
          workflowContext.artifactMetadata,
          seedFiles,
        )
      ) {
        throw new BadRequestException(
          'NestJS 后端 ZIP 缺少可运行的 package scripts 或入口文件。',
        );
      }
      const target = this.parseArtifactMetadata(
        workflowContext.artifactMetadata,
      ).target;
      const excluded = this.usesGeneratedDist(target);
      const seed = new Map<string, Buffer>();
      for (const file of seedFiles) {
        const path = this.workspaceRelativePath(file.path);
        if (!path || this.isIgnoredWorkspacePath(path, excluded)) continue;
        seed.set(path, Buffer.from(file.data));
      }
      const current = await this.readWorkspaceSnapshot(
        sandbox,
        'verification',
        excluded,
      );

      let scripts: Partial<Record<'lint' | 'test' | 'build', string>> = {};
      let manifestError: string | undefined;
      const packageFile = current.get('package.json');
      if (packageFile) {
        try {
          const packageJson = JSON.parse(packageFile.toString('utf8')) as {
            scripts?: unknown;
          };
          if (
            !packageJson.scripts ||
            typeof packageJson.scripts !== 'object' ||
            Array.isArray(packageJson.scripts)
          ) {
            scripts = {};
          } else {
            const declared = packageJson.scripts as Record<string, unknown>;
            for (const name of ['lint', 'test', 'build'] as const) {
              const value = declared[name];
              if (typeof value === 'string' && value.trim()) {
                scripts[name] = value;
              } else if (value !== undefined) {
                manifestError = `package.json 的 ${name} 脚本定义无效。`;
              }
            }
          }
        } catch {
          manifestError = 'package.json 无法解析，确定性验收未运行。';
        }
      }

      const diff = this.inspectArtifactDiff(seed, current);
      return {
        diff,
        scripts,
        manifestError,
        filesSha256: this.workspaceFilesSha256(current),
      };
    } finally {
      await sandbox.close();
    }
  }

  private inspectArtifactDiff(
    seed: Map<string, Buffer>,
    current: Map<string, Buffer>,
  ): WorkspaceVerificationResult['diff'] {
    const hash = (data: Buffer) =>
      createHash('sha256').update(data).digest('hex');
    const added = [...current.keys()]
      .filter((path) => !seed.has(path))
      .sort()
      .map((path) => ({ path, sha256: hash(current.get(path)!) }));
    const deleted = [...seed.keys()]
      .filter((path) => !current.has(path))
      .sort()
      .map((path) => ({ path, sha256: hash(seed.get(path)!) }));
    const modified = [...current.keys()]
      .filter(
        (path) =>
          seed.has(path) && hash(current.get(path)!) !== hash(seed.get(path)!),
      )
      .sort()
      .map((path) => ({
        path,
        seedSha256: hash(seed.get(path)!),
        workspaceSha256: hash(current.get(path)!),
      }));
    return { added, modified, deleted };
  }

  private async readWorkspaceSnapshot(
    sandbox: Sandbox,
    purpose: 'verification' | 'export',
    excludeGeneratedDist: boolean,
  ): Promise<Map<string, Buffer>> {
    const entries = await sandbox.files.listDirectory({
      path: WORKSPACE_ROOT,
      depth: 32,
    });
    const files = new Map<string, Buffer>();
    let totalBytes = 0;
    for (const entry of entries) {
      await this.assertWorkspaceTaskLease();
      const path = this.workspaceRelativePath(entry.path);
      if (
        !path ||
        (entry.type && entry.type !== 'file') ||
        this.isIgnoredWorkspacePath(path, excludeGeneratedDist)
      ) {
        continue;
      }
      // node_modules / dist / .git 等忽略项不进入候选，也不占用验证文件配额；
      // 否则真实 npm install 后会因目录项总数而误判工作区超限。
      if (files.size >= MAX_SEED_FILES * 2) {
        throw new BadRequestException(
          `Workspace contains too many files for ${purpose}.`,
        );
      }
      if (
        typeof entry.size === 'number' &&
        entry.size > MAX_SINGLE_FILE_BYTES
      ) {
        throw new BadRequestException(
          `Workspace file exceeds the ${purpose} size limit.`,
        );
      }
      const bytes = Buffer.from(await sandbox.files.readBytes(entry.path));
      totalBytes += bytes.length;
      if (
        bytes.length > MAX_SINGLE_FILE_BYTES ||
        totalBytes > MAX_EXPORT_BYTES ||
        files.size >= MAX_SEED_FILES ||
        files.has(path)
      ) {
        throw new BadRequestException(
          `Workspace exceeds the ${purpose} size limit.`,
        );
      }
      files.set(path, bytes);
    }
    return files;
  }

  private workspaceFilesSha256(files: Map<string, Buffer>): string {
    const entries = [...files.keys()]
      .sort()
      .map((path) => [
        path,
        createHash('sha256').update(files.get(path)!).digest('hex'),
      ]);
    return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  }

  private usesGeneratedDist(target: unknown): boolean {
    return (
      target === 'vue-page' ||
      target === 'react-page' ||
      target === 'vue-dashboard' ||
      target === 'react-dashboard' ||
      target === 'nestjs-api'
    );
  }

  private isIgnoredWorkspacePath(
    path: string,
    excludeGeneratedDist = false,
  ): boolean {
    const parts = path.split('/');
    return (
      (excludeGeneratedDist && parts.length > 1 && parts[0] === 'dist') ||
      parts.some((part) => part === 'node_modules' || part === '.git')
    );
  }

  private parseArtifactMetadata(
    rawMetadata: string | null,
  ): Record<string, unknown> {
    try {
      const parsed = JSON.parse(rawMetadata ?? '{}') as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  private artifactMatchesRole(
    rawMetadata: string | null,
    role: 'frontend' | 'backend' | 'qa',
    sourceText: string,
  ): boolean {
    let metadata: Record<string, unknown>;
    try {
      metadata = JSON.parse(rawMetadata ?? '{}') as Record<string, unknown>;
    } catch {
      return false;
    }
    const target = metadata.target;
    const frontendTargets = [
      'vue-page',
      'react-page',
      'vue-dashboard',
      'react-dashboard',
    ];
    if (target === 'git-repository') {
      const repositoryRoles = Array.isArray(metadata.roles)
        ? metadata.roles.filter(
            (item): item is 'frontend' | 'backend' =>
              item === 'frontend' || item === 'backend',
          )
        : metadata.role === 'frontend' || metadata.role === 'backend'
          ? [metadata.role]
          : [];
      return role === 'qa'
        ? repositoryRoles.length > 0 || metadata.role === 'qa'
        : repositoryRoles.includes(role);
    }
    const matchesRole =
      role === 'frontend'
        ? frontendTargets.includes(String(target))
        : role === 'backend'
          ? target === 'nestjs-api'
          : frontendTargets.includes(String(target)) || target === 'nestjs-api';
    if (!matchesRole) return false;
    if (target !== 'nestjs-api') return true;
    try {
      const source = JSON.parse(sourceText) as {
        framework?: unknown;
        files?: unknown;
      };
      return (
        source.framework === 'nestjs' &&
        source.files !== null &&
        typeof source.files === 'object' &&
        !Array.isArray(source.files) &&
        this.nestJsFilesManifestIsValid(source.files as Record<string, unknown>)
      );
    } catch {
      return false;
    }
  }

  private backendArchiveManifestIsValid(
    rawMetadata: string | null,
    files: Array<{ path: string; data: Uint8Array }>,
  ): boolean {
    let target: unknown;
    try {
      target = (JSON.parse(rawMetadata ?? '{}') as Record<string, unknown>)
        .target;
    } catch {
      return false;
    }
    if (target !== 'nestjs-api') return true;
    const normalizedFiles = new Map<string, string>();
    for (const file of files) {
      const path = this.workspaceRelativePath(file.path);
      if (!path || normalizedFiles.has(path)) return false;
      normalizedFiles.set(path, Buffer.from(file.data).toString('utf8'));
    }
    return this.nestJsFilesManifestIsValid(Object.fromEntries(normalizedFiles));
  }

  private nestJsFilesManifestIsValid(files: Record<string, unknown>): boolean {
    try {
      const packageJson = JSON.parse(String(files['package.json'])) as {
        scripts?: Record<string, unknown>;
      };
      const scripts = packageJson.scripts ?? {};
      return (
        [
          'src/main.ts',
          'src/app.module.ts',
          'src/app.controller.ts',
          'src/app.service.ts',
          'src/dto/create-task.dto.ts',
          'test/app.service.test.js',
        ].every((path) => typeof files[path] === 'string') &&
        ['start', 'start:dev', 'build', 'lint', 'test'].every(
          (name) =>
            typeof scripts[name] === 'string' &&
            (scripts[name] as string).trim().length > 0,
        )
      );
    } catch {
      return false;
    }
  }

  private agentRoleMatchesScope(
    selectedRoles: string[],
    rawMetadata: string | null,
    role: 'frontend' | 'backend' | 'qa',
    task: 'code' | 'verify',
  ): boolean {
    let metadata: Record<string, unknown>;
    try {
      metadata = JSON.parse(rawMetadata ?? '{}') as Record<string, unknown>;
    } catch {
      return false;
    }
    const target = metadata.target;
    const repositoryCodeRoles = Array.isArray(metadata.roles)
      ? metadata.roles.filter(
          (item): item is 'frontend' | 'backend' =>
            item === 'frontend' || item === 'backend',
        )
      : metadata.role === 'frontend' || metadata.role === 'backend'
        ? [metadata.role]
        : [];
    const artifactRoles =
      target === 'git-repository'
        ? repositoryCodeRoles.length
          ? repositoryCodeRoles
          : metadata.role === 'qa'
            ? ['qa']
            : []
        : target === 'nestjs-api'
          ? ['backend']
          : [
                'vue-page',
                'react-page',
                'vue-dashboard',
                'react-dashboard',
              ].includes(String(target))
            ? ['frontend']
            : [];
    if (!artifactRoles.length) return false;
    if (role === 'qa' && task === 'verify') {
      return (
        selectedRoles.includes('qa') &&
        artifactRoles.some((artifactRole) =>
          selectedRoles.includes(artifactRole),
        )
      );
    }
    return (
      task === 'code' &&
      artifactRoles.includes(role) &&
      role !== 'qa' &&
      selectedRoles.includes(role)
    );
  }

  async runCommand(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    command: string,
    timeoutSeconds = 120,
    signal?: AbortSignal,
  ): Promise<WorkspaceCommandResult> {
    this.assertIdentity(threadId, userId);
    const normalizedCommand = this.validateCommand(command, MAX_COMMAND_LENGTH);
    const boundedTimeout = this.validateTimeout(timeoutSeconds);
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.runCommand(
          threadId,
          userId,
          tenantId,
          normalizedCommand,
          boundedTimeout,
          signal,
        ),
      );
    }
    await this.assertWorkspaceTaskLease();
    const { sandbox } = await this.getActiveWorkspace(
      threadId,
      userId,
      tenantId,
    );
    const startedAt = Date.now();
    const controller = new AbortController();
    const leaseSignal = this.workspaceTaskLeaseSignal();
    const forwardCallerAbort = () => controller.abort(signal?.reason);
    const forwardLeaseAbort = () => controller.abort(leaseSignal?.reason);
    if (signal?.aborted) forwardCallerAbort();
    else signal?.addEventListener('abort', forwardCallerAbort, { once: true });
    if (leaseSignal?.aborted) forwardLeaseAbort();
    else
      leaseSignal?.addEventListener('abort', forwardLeaseAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, boundedTimeout * 1000);
    let execution: SandboxCommandOutput | undefined;
    let streamedOutput = '';
    let streamedOutputTruncated = false;
    const appendOutput = (text: string) => {
      const current = Buffer.from(streamedOutput);
      const chunk = Buffer.from(text);
      if (current.length + chunk.length > MAX_COMMAND_OUTPUT_BYTES) {
        streamedOutputTruncated = true;
      }
      streamedOutput = Buffer.concat([current, chunk])
        .subarray(-MAX_COMMAND_OUTPUT_BYTES)
        .toString();
    };
    try {
      execution = await sandbox.commands.run(
        normalizedCommand,
        {
          workingDirectory: WORKSPACE_ROOT,
          timeoutSeconds: boundedTimeout,
        },
        {
          onStdout: (message) => appendOutput(message.text),
          onStderr: (message) => appendOutput(message.text),
          skipAccumulation: true,
        },
        controller.signal,
      );
    } catch (error) {
      if (signal?.aborted && !timedOut) throw error;
      if (!timedOut) throw new BadGatewayException('Sandbox command failed.');
      appendOutput(`\nCommand timed out after ${boundedTimeout} seconds.`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardCallerAbort);
      leaseSignal?.removeEventListener('abort', forwardLeaseAbort);
      await sandbox.close();
    }
    await this.assertWorkspaceTaskLease();
    const output = execution ? this.commandOutput(execution) : streamedOutput;
    const outputTruncated =
      streamedOutputTruncated ||
      (execution ? this.commandOutputWasTruncated(execution) : false);
    const result: WorkspaceCommandResult = {
      command: normalizedCommand,
      output: this.truncateOutput(output || streamedOutput),
      outputTruncated,
      exitCode: execution?.exitCode ?? null,
      durationMs: Date.now() - startedAt,
      timedOut,
    };
    await this.recordCommandLog(threadId, userId, tenantId, result);
    return result;
  }

  async listCommandLogs(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<WorkspaceCommandLogEntry[]> {
    this.assertIdentity(threadId, userId);
    return this.readCommandLogs(threadId, userId, tenantId);
  }

  async startDevServer(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    input: StartDevServerInput,
  ): Promise<WorkspaceDevServerStatus> {
    this.assertIdentity(threadId, userId);
    if (
      !Number.isInteger(input?.port) ||
      input.port < 1024 ||
      input.port > 65535
    ) {
      throw new BadRequestException(
        'port must be an integer from 1024 to 65535.',
      );
    }
    const command = this.validateCommand(
      input.command ?? `npm run dev -- --host 0.0.0.0 --port ${input.port}`,
      MAX_DEV_COMMAND_LENGTH,
    );
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.startDevServer(threadId, userId, tenantId, {
          ...input,
          command,
        }),
      );
    }
    await this.assertWorkspaceTaskLease();
    const key = this.workspaceKey(threadId, userId, tenantId);
    return this.withWorkspaceLock(key, 'dev-server', async () => {
      const workspace = await this.getActiveWorkspace(
        threadId,
        userId,
        tenantId,
      );
      const { record, sandbox } = workspace;
      let startedCommandId: string | undefined;
      try {
        if (record.devServer) {
          const previousStatus = await sandbox.commands.getCommandStatus(
            record.devServer.commandId,
          );
          if (previousStatus.running === undefined) {
            throw new BadGatewayException(
              'Existing dev server status is unknown.',
            );
          }
          if (previousStatus.running) {
            await sandbox.commands.interrupt(record.devServer.commandId);
            await this.assertWorkspaceTaskLease();
          }
          await this.assertWorkspaceTaskLease();
          await this.saveWorkspace(workspace.key, {
            ...record,
            devServer: null,
          });
        }
        const execution = (await sandbox.commands.run(command, {
          workingDirectory: WORKSPACE_ROOT,
          background: true,
        })) as SandboxCommandOutput;
        await this.assertWorkspaceTaskLease();
        if (!execution.id) {
          throw new BadGatewayException(
            'OpenSandbox did not return a background command id.',
          );
        }
        startedCommandId = execution.id;
        await this.waitForDevServerReady(sandbox, startedCommandId, input.port);
        await this.assertWorkspaceTaskLease();
        const devServer = {
          commandId: execution.id,
          port: input.port,
          startedAt: new Date().toISOString(),
        };
        const updated = { ...record, devServer };
        await this.assertWorkspaceTaskLease();
        await this.saveWorkspace(workspace.key, updated);
        return { status: 'running', ...devServer };
      } catch (error) {
        try {
          if (startedCommandId)
            await sandbox.commands.interrupt(startedCommandId);
        } catch {
          // Preserve the original failure; the short-lived sandbox remains the cleanup boundary.
        }
        if (
          error instanceof BadGatewayException ||
          error instanceof WorkspaceTaskLeaseLostError
        ) {
          throw error;
        }
        throw new BadGatewayException(
          'Sandbox dev server could not be started.',
        );
      } finally {
        await sandbox.close();
      }
    });
  }

  async stopDevServer(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<{ stopped: boolean }> {
    this.assertIdentity(threadId, userId);
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.stopDevServer(threadId, userId, tenantId),
      );
    }
    await this.assertWorkspaceTaskLease();
    const key = this.workspaceKey(threadId, userId, tenantId);
    return this.withWorkspaceLock(key, 'dev-server', async () => {
      const {
        key: workspaceKey,
        record,
        sandbox,
      } = await this.getActiveWorkspace(threadId, userId, tenantId);
      try {
        if (!record.devServer) return { stopped: false };
        const commandStatus = await sandbox.commands.getCommandStatus(
          record.devServer.commandId,
        );
        await this.assertWorkspaceTaskLease();
        if (commandStatus.running === undefined) {
          throw new BadGatewayException('Dev server status is unknown.');
        }
        if (commandStatus.running) {
          await sandbox.commands.interrupt(record.devServer.commandId);
          await this.assertWorkspaceTaskLease();
        }
        const updated = { ...record, devServer: null };
        await this.assertWorkspaceTaskLease();
        await this.saveWorkspace(workspaceKey, updated);
        return { stopped: true };
      } catch (error) {
        if (error instanceof WorkspaceTaskLeaseLostError) throw error;
        throw new BadGatewayException(
          'Sandbox dev server could not be stopped.',
        );
      } finally {
        await sandbox.close();
      }
    });
  }

  async issuePreviewTicket(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    port: number,
  ): Promise<WorkspacePreviewTicket> {
    this.assertIdentity(threadId, userId);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new BadRequestException(
        'port must be an integer from 1024 to 65535.',
      );
    }
    const {
      key: workspaceKey,
      record,
      sandbox,
    } = await this.getActiveWorkspace(threadId, userId, tenantId);
    try {
      if (!record.devServer || record.devServer.port !== port) {
        throw new ConflictException(
          'No dev server is registered on that port.',
        );
      }
      const commandStatus = await sandbox.commands.getCommandStatus(
        record.devServer.commandId,
      );
      if (!commandStatus.running) {
        throw new ConflictException('The dev server is not running.');
      }
      await sandbox.getEndpointUrl(port);
      const ticket = randomBytes(32).toString('base64url');
      const ticketRecord: PreviewTicketRecord = {
        version: 1,
        workspaceKey,
        tenantId: tenantId ?? null,
        ownerUserId: userId,
        threadId,
        sandboxId: record.sandboxId,
        port,
        commandId: record.devServer.commandId,
        expiresAt: Date.now() + PREVIEW_TICKET_TTL_SECONDS * 1000,
      };
      await this.redis.setRequiredOrThrow(
        this.previewKey(ticket),
        JSON.stringify(ticketRecord),
        PREVIEW_TICKET_TTL_SECONDS,
      );
      return { ticket, expiresInSeconds: PREVIEW_TICKET_TTL_SECONDS };
    } finally {
      await sandbox.close();
    }
  }

  async proxyPreview(
    ticket: string,
    threadId: string,
    request: WorkspacePreviewRequest,
  ): Promise<WorkspaceProxyResponse> {
    if (!ticket || !/^[A-Za-z0-9_-]{40,50}$/.test(ticket)) {
      throw new NotFoundException('Preview ticket not found.');
    }
    if (!threadId || threadId.length > 128) {
      throw new BadRequestException('threadId is invalid.');
    }
    const method = request?.method;
    if (method !== 'GET' && method !== 'HEAD') {
      throw new BadRequestException('Preview proxy accepts GET and HEAD only.');
    }
    const ticketJson = await this.readRequired(this.previewKey(ticket));
    const ticketRecord = this.parseTicket(ticketJson);
    if (
      ticketRecord.threadId !== threadId ||
      ticketRecord.expiresAt <= Date.now()
    ) {
      throw new NotFoundException('Preview ticket not found.');
    }
    const workspaceJson = await this.readRequired(ticketRecord.workspaceKey);
    const workspace = this.parseWorkspace(
      workspaceJson,
      ticketRecord.threadId,
      ticketRecord.ownerUserId,
      ticketRecord.tenantId ?? undefined,
    );
    if (
      !workspace ||
      workspace.expiresAt <= Date.now() ||
      workspace.sandboxId !== ticketRecord.sandboxId ||
      !workspace.devServer ||
      workspace.devServer.commandId !== ticketRecord.commandId ||
      workspace.devServer.port !== ticketRecord.port
    ) {
      throw new NotFoundException('Preview ticket not found.');
    }
    const path = this.validatePreviewPath(request.path);
    const query = this.serializeQuery(request.query);
    const sandbox = await this.connectSandbox(ticketRecord.sandboxId);
    const controller = new AbortController();
    const forwardAbort = () => controller.abort(request.signal?.reason);
    if (request.signal?.aborted) forwardAbort();
    else
      request.signal?.addEventListener('abort', forwardAbort, { once: true });
    const timeout = setTimeout(
      () => controller.abort(new Error('Preview request timed out.')),
      PREVIEW_UPSTREAM_TIMEOUT_MS,
    );
    try {
      const endpoint = await sandbox.getEndpoint(ticketRecord.port);
      const upstreamUrl = this.buildEndpointUrl(
        await sandbox.getEndpointUrl(ticketRecord.port),
        path,
      );
      upstreamUrl.search = query;
      // Never follow redirects from untrusted code running in the sandbox.
      // This keeps the proxy bound to the SDK-issued endpoint and prevents SSRF.
      const headers = this.previewRequestHeaders(
        request.headers,
        endpoint.headers,
      );
      const response = await fetch(upstreamUrl, {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      const body =
        method === 'HEAD'
          ? Buffer.alloc(0)
          : await this.readResponseBody(response, controller.signal);
      return {
        status: response.status,
        headers: this.previewResponseHeaders(response.headers, body.length),
        body,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      throw new BadGatewayException('Sandbox preview request failed.');
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener('abort', forwardAbort);
      await sandbox.close();
    }
  }

  async exportWorkspace(
    threadId: string,
    userId: string,
    tenantId?: string,
    task?: {
      taskId: string;
      role: 'frontend' | 'backend';
      parentRunId: string | null;
      traceId: string;
      verification?: WorkspaceDeliveryVerification;
    },
  ): Promise<Awaited<ReturnType<ArtifactsService['createStudioVersion']>>> {
    this.assertIdentity(threadId, userId);
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.exportWorkspace(threadId, userId, tenantId, task),
      );
    }
    await this.assertWorkspaceTaskLease();
    await this.workflow.codingContext(threadId, userId, tenantId);
    if (task) {
      const existing = (
        await this.artifacts.listStudioVersions(userId, threadId)
      ).find(
        (item) =>
          item.status === 'ready' &&
          item.metadata?.codingTaskId === task.taskId &&
          !item.metadata.restoredFromArtifactId,
      );
      if (existing) {
        const existingRecord = await this.artifacts.getStudioVersion(
          existing.id,
          userId,
          threadId,
        );
        if ((existingRecord.tenantId ?? null) === (tenantId ?? null)) {
          const proof = task.verification;
          if (
            proof &&
            (existing.metadata?.sourceArtifactId !==
              proof.source.baseArtifactId ||
              existing.metadata?.verifiedFilesSha256 !==
                proof.source.filesSha256 ||
              existing.metadata?.verificationChecksSha256 !==
                proof.checksSha256)
          ) {
            throw new ConflictException(
              '现有交付包与本次源码或检查结果不一致。',
            );
          }
          return existing;
        }
      }
    }
    const { record, sandbox } = await this.getActiveWorkspace(
      threadId,
      userId,
      tenantId,
    );
    try {
      await this.assertSoftDiskBudget(sandbox);
      const sourceArtifact = await this.artifacts.getStudioVersion(
        record.artifactId,
        userId,
        threadId,
      );
      this.assertArtifactTenant(sourceArtifact, tenantId);
      const sourceMetadata = this.parseArtifactMetadata(
        sourceArtifact.metadata,
      );
      const target =
        typeof sourceMetadata.target === 'string'
          ? sourceMetadata.target
          : 'workspace-export';
      const proof = task?.verification;
      const files = await this.readWorkspaceSnapshot(
        sandbox,
        'export',
        !!proof && this.usesGeneratedDist(target),
      );
      if (
        proof &&
        (record.artifactId !== proof.source.baseArtifactId ||
          this.workspaceFilesSha256(files) !== proof.source.filesSha256)
      ) {
        throw new ConflictException(
          '工作区源码在检查后发生变化，请重新检查后交付。',
        );
      }
      const zip = new JSZip();
      const sourceFiles: Record<string, string> = {};
      for (const [path, bytes] of files) {
        zip.file(path, bytes);
        sourceFiles[path] = bytes.toString('utf8');
      }
      const fileCount = files.size;
      const body = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
      });
      const existingVersions = await this.artifacts.listStudioVersions(
        userId,
        threadId,
      );
      const version =
        Math.max(
          0,
          ...existingVersions
            .filter((item) => item.metadata?.target === target)
            .map((item) => Number(item.metadata?.version) || 0),
        ) + 1;
      const framework =
        typeof sourceMetadata.framework === 'string'
          ? sourceMetadata.framework
          : 'unknown';
      await this.assertWorkspaceTaskLease();
      const artifact = await this.artifacts.createStudioVersion({
        ownerUserId: userId,
        tenantId,
        threadId,
        title: `工作区导出 v${version}`,
        kind: 'code',
        filename: `workspace-export-v${version}.zip`,
        sourceText: JSON.stringify({
          framework,
          files: sourceFiles,
          sourceWorkspaceArtifactId: record.artifactId,
          exportedAt: new Date().toISOString(),
          fileCount,
        }),
        body,
        contentType: 'application/zip',
        metadata: {
          ...sourceMetadata,
          target,
          version,
          parentArtifactId: record.artifactId,
          sourceArtifactId: record.artifactId,
          restoredFromArtifactId: undefined,
          fileCount,
          sourceEdited: true,
          verifiedFilesSha256: proof?.source.filesSha256,
          verificationChecksSha256: proof?.checksSha256,
          verifiedAt: proof?.checkedAt,
          deliveryZipSha256: proof
            ? createHash('sha256').update(body).digest('hex')
            : undefined,
          codingTaskId: task?.taskId,
          role: task?.role ?? sourceMetadata.role,
          taskType: task ? 'code' : undefined,
          parentRunId: task?.parentRunId,
          traceId: task?.traceId,
        },
      });
      return artifact;
    } finally {
      await sandbox.close();
    }
  }

  async destroyWorkspace(
    threadId: string,
    userId: string,
    tenantId?: string,
    confirmDiscard = false,
  ): Promise<{ destroyed: boolean }> {
    this.assertIdentity(threadId, userId);
    if (confirmDiscard !== true) {
      throw new ConflictException(
        'Explicitly confirm discarding the current workspace before destroying it.',
      );
    }
    if (!this.hasWorkspaceTaskLease(threadId, userId, tenantId)) {
      return this.withWorkspaceTaskLease(threadId, userId, tenantId, () =>
        this.destroyWorkspace(threadId, userId, tenantId, confirmDiscard),
      );
    }
    await this.assertWorkspaceTaskLease();
    const key = this.workspaceKey(threadId, userId, tenantId);
    const record = await this.readWorkspace(key, threadId, userId, tenantId);
    if (!record) return { destroyed: false };
    let sandbox: Sandbox;
    try {
      sandbox = await this.connectSandbox(record.sandboxId, true, true);
    } catch (error) {
      if (error instanceof SandboxApiException && error.statusCode === 404) {
        await this.redis.delRequired(key);
        await this.clearCommandLogs(threadId, userId, tenantId);
        return { destroyed: true };
      }
      throw error;
    }
    try {
      await sandbox.kill();
      await this.redis.delRequired(key);
      await this.clearCommandLogs(threadId, userId, tenantId);
      return { destroyed: true };
    } catch {
      throw new BadGatewayException(
        'Sandbox workspace could not be destroyed.',
      );
    } finally {
      await sandbox.close();
    }
  }

  private async createSandbox(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<Sandbox> {
    const connectionConfig = this.connectionConfig();
    const image = this.config.get<string>('opensandbox.image');
    if (!image) {
      throw new ServiceUnavailableException(
        'OpenSandbox image is not configured.',
      );
    }
    try {
      return await Sandbox.create({
        connectionConfig,
        image,
        timeoutSeconds: WORKSPACE_TTL_SECONDS,
        readyTimeoutSeconds: 120,
        secureAccess:
          this.config.get<boolean>('opensandbox.secureAccess') ?? true,
        resource: {
          cpu: this.config.get<string>('opensandbox.cpuLimit') ?? '2',
          memory: this.config.get<string>('opensandbox.memoryLimit') ?? '4Gi',
          disk: this.config.get<string>('opensandbox.diskLimit') ?? '8Gi',
        },
        networkPolicy: {
          defaultAction: 'deny',
          egress: (
            this.config.get<string[]>('opensandbox.egressAllowlist') ?? []
          ).map((target) => ({ action: 'allow' as const, target })),
        },
        metadata: {
          purpose: 'rag-project-workspace',
          thread: this.hash(threadId).slice(0, 24),
          owner: this.hash(userId).slice(0, 24),
          tenant: this.hash(tenantId ?? '').slice(0, 24),
        },
      });
    } catch {
      throw new ServiceUnavailableException(
        'OpenSandbox could not create a workspace.',
      );
    }
  }

  private async waitForDevServerReady(
    sandbox: Sandbox,
    commandId: string,
    port: number,
  ): Promise<void> {
    const deadline = Date.now() + DEV_SERVER_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      let status: { running?: boolean } | undefined;
      try {
        status = await sandbox.commands.getCommandStatus(commandId);
      } catch {
        await this.wait(DEV_SERVER_READY_INTERVAL_MS);
        continue;
      }
      if (status.running === false) {
        throw new BadGatewayException(
          'Dev server exited before becoming ready.',
        );
      }
      if (status.running === true) {
        try {
          const endpoint = await sandbox.getEndpoint(port);
          const endpointUrl = this.buildEndpointUrl(
            await sandbox.getEndpointUrl(port),
            '',
          );
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 1_000);
          try {
            await fetch(endpointUrl, {
              method: 'HEAD',
              headers: new Headers(endpoint.headers ?? {}),
              redirect: 'manual',
              signal: controller.signal,
            });
            return;
          } finally {
            clearTimeout(timeout);
          }
        } catch {
          // The process is running but has not bound its HTTP port yet.
        }
      }
      await this.wait(DEV_SERVER_READY_INTERVAL_MS);
    }
    throw new BadGatewayException(
      'Dev server did not become ready within 20 seconds.',
    );
  }

  private async connectSandbox(
    sandboxId: string,
    skipHealthCheck = false,
    preserveNotFound = false,
  ): Promise<Sandbox> {
    try {
      return await Sandbox.connect({
        connectionConfig: this.connectionConfig(),
        sandboxId,
        readyTimeoutSeconds: 30,
        skipHealthCheck,
      });
    } catch (error) {
      if (
        preserveNotFound &&
        error instanceof SandboxApiException &&
        error.statusCode === 404
      ) {
        throw error;
      }
      throw new ServiceUnavailableException(
        'OpenSandbox workspace is unavailable.',
      );
    }
  }

  private connectionConfig() {
    const domain = this.config.get<string>('opensandbox.domain')?.trim();
    const protocol = this.sandboxProtocol();
    if (!domain || (protocol !== 'http' && protocol !== 'https')) {
      throw new ServiceUnavailableException('OpenSandbox is not configured.');
    }
    const apiKey = this.config.get<string>('opensandbox.apiKey');
    return {
      domain,
      protocol,
      ...(apiKey ? { apiKey } : {}),
      useServerProxy: true,
      requestTimeoutSeconds: 30,
      disableMetrics: true,
    };
  }

  private async getActiveWorkspace(
    threadId: string,
    userId: string,
    tenantId?: string,
  ) {
    const key = this.workspaceKey(threadId, userId, tenantId);
    const record = await this.readWorkspace(key, threadId, userId, tenantId);
    if (!record) throw new NotFoundException('Workspace has not been started.');
    if (record.expiresAt <= Date.now()) {
      throw new ConflictException(
        'Workspace has expired. Explicitly destroy it before starting a new workspace.',
      );
    }
    const sandbox = await this.connectSandbox(record.sandboxId);
    return { key, record, sandbox };
  }

  private async saveWorkspace(
    key: string,
    record: WorkspaceRecord,
  ): Promise<void> {
    await this.redis.setRequiredOrThrow(
      key,
      JSON.stringify(record),
      Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000)),
    );
  }

  private async recordCommandLog(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    result: WorkspaceCommandResult,
  ): Promise<void> {
    const key = commandLogKey(threadId, userId, tenantId);
    const existing = await this.readCommandLogs(threadId, userId, tenantId);
    const next = appendCommandLogEntry(existing, {
      at: new Date().toISOString(),
      command: result.command,
      output: result.output,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      outputTruncated: result.outputTruncated,
      durationMs: result.durationMs,
    });
    this.assertRedis();
    await this.redis.setRequiredOrThrow(
      key,
      JSON.stringify(next),
      COMMAND_LOG_TTL_SECONDS,
    );
  }

  private async readCommandLogs(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<WorkspaceCommandLogEntry[]> {
    const raw = await this.readRequired(
      commandLogKey(threadId, userId, tenantId),
    );
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as WorkspaceCommandLogEntry[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private async clearCommandLogs(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<void> {
    this.assertRedis();
    await this.redis.delRequired(commandLogKey(threadId, userId, tenantId));
  }

  /**
   * Soft application-layer disk budget using `du`. Does NOT prove Docker overlay2 hard quota.
   */
  private async assertSoftDiskBudget(sandbox: Sandbox): Promise<void> {
    const limitLabel =
      this.config.get<string>('opensandbox.diskLimit') ?? '8Gi';
    if (parseDiskLimitToBytes(limitLabel) === undefined) return;
    try {
      const execution = await sandbox.commands.run(
        `du -sb ${WORKSPACE_ROOT} | awk '{print $1}'`,
        { workingDirectory: WORKSPACE_ROOT, timeoutSeconds: 30 },
      );
      const text = this.commandOutput(execution).trim();
      const usedBytes = Number(text.split(/\s+/)[0] ?? '');
      if (!Number.isFinite(usedBytes)) return;
      assertSoftDiskUsage({ usedBytes, limitLabel });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('soft_disk_exceeded:')
      ) {
        throw new ConflictException(
          `工作区已超过软磁盘限额（${limitLabel}）；请清理后导出。`,
        );
      }
      // Soft check best-effort; hard quota remains unverified on overlay2.
    }
  }

  private async readWorkspace(
    key: string,
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<WorkspaceRecord | null> {
    const raw = await this.readRequired(key);
    return this.parseWorkspace(raw, threadId, userId, tenantId);
  }

  private async readRequired(key: string): Promise<string | null> {
    this.assertRedis();
    try {
      return await this.redis.getRequired(key);
    } catch {
      throw new ServiceUnavailableException(
        'Workspace state storage is unavailable.',
      );
    }
  }

  private parseWorkspace(
    raw: string | null,
    threadId: string,
    userId: string,
    tenantId?: string,
  ): WorkspaceRecord | null {
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as WorkspaceRecord;
      if (
        value.version !== 1 ||
        value.threadId !== threadId ||
        value.ownerUserId !== userId ||
        value.tenantId !== (tenantId ?? null) ||
        typeof value.sandboxId !== 'string' ||
        typeof value.artifactId !== 'string' ||
        typeof value.createdAt !== 'string' ||
        typeof value.expiresAt !== 'number' ||
        !(
          value.devServer === null ||
          (typeof value.devServer?.commandId === 'string' &&
            Number.isInteger(value.devServer.port) &&
            typeof value.devServer.startedAt === 'string')
        )
      ) {
        throw new Error('invalid workspace record');
      }
      return value;
    } catch {
      throw new ServiceUnavailableException('Workspace state is invalid.');
    }
  }

  private parseTicket(raw: string | null): PreviewTicketRecord {
    if (!raw) throw new NotFoundException('Preview ticket not found.');
    try {
      const value = JSON.parse(raw) as PreviewTicketRecord;
      if (
        value.version !== 1 ||
        typeof value.workspaceKey !== 'string' ||
        typeof value.ownerUserId !== 'string' ||
        typeof value.threadId !== 'string' ||
        typeof value.sandboxId !== 'string' ||
        !Number.isInteger(value.port) ||
        typeof value.commandId !== 'string' ||
        typeof value.expiresAt !== 'number'
      ) {
        throw new Error('invalid ticket');
      }
      return value;
    } catch {
      throw new NotFoundException('Preview ticket not found.');
    }
  }
}
