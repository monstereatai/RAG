import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';

const GIT_PREFIX = 'git -c core.hooksPath=/dev/null -c core.fsmonitor=false';
const GIT_IDENTITY =
  "-c user.name='Agent Ops' -c user.email='agent-ops@localhost'";
const EXCLUDED_PATHS = [
  ':(exclude,glob)**/node_modules/**',
  ':(exclude,glob)**/dist/**',
  ':(exclude,glob)**/.env',
  ':(exclude,glob)**/.env.*',
  ':(exclude,glob)**/.npmrc',
  ':(exclude,glob)**/*.pem',
  ':(exclude,glob)**/*.key',
  ':(exclude,glob)**/*.p12',
];
const EXCLUDE_PATTERNS = [
  'node_modules/',
  'dist/',
  '.env',
  '.env.*',
  '.npmrc',
  '*.pem',
  '*.key',
  '*.p12',
  '.DS_Store',
];
const BASELINE_FILE = '.git/agent-delivery-base';

export interface GitCommandResult {
  output: string;
  exitCode: number | null;
}

export type GitCommandRunner = (command: string) => Promise<GitCommandResult>;

export interface PrepareCandidateGitInput {
  sourceKind: 'artifact' | 'repository';
  baseCommit: string;
  threadId: string;
  attempt: number;
  branch?: string;
}

export interface PreparedCandidateGit {
  branch: string;
  baseCommit: string;
  resumed: boolean;
  createdBaseline: boolean;
}

export interface CommittedCandidateGit {
  branch: string;
  commit: string;
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function deliveryBranchName(threadId: string, attempt: number) {
  const normalized = threadId.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 80);
  const branch = `codex/delivery-${normalized || 'workflow'}-a${attempt}`;
  if (
    !/^[a-zA-Z0-9._/-]{1,160}$/.test(branch) ||
    branch.includes('..') ||
    branch.startsWith('/') ||
    branch.endsWith('/')
  ) {
    throw new BadRequestException('Invalid delivery branch name.');
  }
  return branch;
}

function assertBranchName(branch: string) {
  if (
    !/^[a-zA-Z0-9._/-]{1,160}$/.test(branch) ||
    branch.includes('..') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.lock')
  ) {
    throw new BadRequestException('Invalid delivery branch name.');
  }
  return branch;
}

async function mustRun(
  run: GitCommandRunner,
  command: string,
  message: string,
) {
  const result = await run(command);
  if (result.exitCode !== 0) {
    throw new ConflictException(
      `${message}: ${result.output.trim().slice(-500) || 'git command failed'}`,
    );
  }
  return result.output;
}

function parseSha(output: string, label: string) {
  const sha = output.match(/[a-f0-9]{40,64}/i)?.[0]?.toLowerCase();
  if (!sha) throw new ConflictException(`Invalid ${label} commit identifier.`);
  return sha;
}

/**
 * 在隔离工作区内固定基线并创建本次 attempt 的任务分支。
 *
 * - repository 来源：以 Spec 的 baseCommit 为基线；同一 attempt 重试时可从
 *   当前分支的既有进度恢复，但必须证明 base 是 HEAD 的祖先。
 * - artifact 来源：首次执行时初始化本地 Git 仓库并提交 ZIP 基线，基线保存在
 *   .git/agent-delivery-base；后续 attempt 用新分支从同一基线恢复，旧分支保留。
 * 这里只创建分支与提交，不做 push/PR 等远端副作用。
 */
export async function prepareCandidateGit(
  run: GitCommandRunner,
  input: PrepareCandidateGitInput,
): Promise<PreparedCandidateGit> {
  const branch = input.branch
    ? assertBranchName(input.branch)
    : deliveryBranchName(input.threadId, input.attempt);
  const inside = await run(`${GIT_PREFIX} rev-parse --is-inside-work-tree`);

  if (input.sourceKind === 'repository') {
    if (inside.exitCode !== 0) {
      throw new ConflictException(
        'Git repository workspace is not a Git checkout.',
      );
    }
    const baseCommit = input.baseCommit.trim().toLowerCase();
    if (!/^[a-f0-9]{7,64}$/.test(baseCommit)) {
      throw new BadRequestException('Spec baseCommit is not a valid Git SHA.');
    }
    const baseExists = await run(
      `${GIT_PREFIX} cat-file -e ${shellQuote(`${baseCommit}^{commit}`)}`,
    );
    if (baseExists.exitCode !== 0) {
      const fetched = await run(
        `${GIT_PREFIX} fetch --depth=1 origin ${shellQuote(baseCommit)}`,
      );
      if (fetched.exitCode !== 0) {
        throw new ConflictException(
          'Spec baseCommit is not available in the isolated repository.',
        );
      }
    }
    const current = (
      await run(`${GIT_PREFIX} symbolic-ref --short HEAD`)
    ).output.trim();
    if (current === branch) {
      const ancestor = await run(
        `${GIT_PREFIX} merge-base --is-ancestor ${shellQuote(baseCommit)} HEAD`,
      );
      if (ancestor.exitCode !== 0) {
        throw new ConflictException(
          'Existing task branch is not based on the approved baseCommit.',
        );
      }
      return {
        branch,
        baseCommit,
        resumed: true,
        createdBaseline: false,
      };
    }
    await mustRun(
      run,
      `${GIT_PREFIX} checkout -f -B ${shellQuote(branch)} ${shellQuote(baseCommit)} && ${GIT_PREFIX} clean -fd`,
      'Could not create task branch from the approved baseCommit',
    );
    return {
      branch,
      baseCommit,
      resumed: false,
      createdBaseline: false,
    };
  }

  // artifact 来源：首次以 ZIP 当前内容作为不可变基线；重复 attempt 从保存的基线切新分支。
  if (inside.exitCode !== 0) {
    const baseBranch = `codex/delivery-base-${createHash('sha256')
      .update(input.threadId)
      .digest('hex')
      .slice(0, 12)}`;
    const excludeCommand = EXCLUDE_PATTERNS.map(
      (pattern) => `printf '%s\\n' ${shellQuote(pattern)} >> .git/info/exclude`,
    ).join(' && ');
    const created = await mustRun(
      run,
      [
        `${GIT_PREFIX} init -q`,
        `${GIT_PREFIX} symbolic-ref HEAD ${shellQuote(`refs/heads/${baseBranch}`)}`,
        excludeCommand,
        `${GIT_PREFIX} add -A -- .`,
        `${GIT_PREFIX} ${GIT_IDENTITY} commit -q -m ${shellQuote('Agent Ops delivery baseline')}`,
        `git rev-parse HEAD > ${BASELINE_FILE}`,
        'git rev-parse HEAD',
        `${GIT_PREFIX} switch -q -c ${shellQuote(branch)}`,
      ].join(' && '),
      'Could not initialize the artifact Git baseline',
    );
    return {
      branch,
      baseCommit: parseSha(created, 'artifact baseline'),
      resumed: false,
      createdBaseline: true,
    };
  }

  const baselineRes = await run(`cat ${BASELINE_FILE} 2>/dev/null || true`);
  const baseCommit = baselineRes.output.trim().toLowerCase();
  if (!/^[a-f0-9]{40,64}$/.test(baseCommit)) {
    throw new ConflictException(
      'Artifact workspace is missing its trusted Git baseline.',
    );
  }
  const current = (
    await run(`${GIT_PREFIX} symbolic-ref --short HEAD`)
  ).output.trim();
  if (current === branch) {
    const ancestor = await run(
      `${GIT_PREFIX} merge-base --is-ancestor ${shellQuote(baseCommit)} HEAD`,
    );
    if (ancestor.exitCode !== 0) {
      throw new ConflictException(
        'Existing task branch is not based on the artifact baseline.',
      );
    }
    return {
      branch,
      baseCommit,
      resumed: true,
      createdBaseline: false,
    };
  }
  await mustRun(
    run,
    `${GIT_PREFIX} checkout -f -B ${shellQuote(branch)} ${shellQuote(baseCommit)} && ${GIT_PREFIX} clean -fd`,
    'Could not create a clean branch from the artifact baseline',
  );
  return {
    branch,
    baseCommit,
    resumed: false,
    createdBaseline: false,
  };
}

/** 将当前已验证的工作区差异提交为为可复现的候选提交；不 push、不合并。 */
export async function commitCandidateGit(
  run: GitCommandRunner,
  input: { branch: string; message: string },
): Promise<CommittedCandidateGit> {
  const branch = assertBranchName(input.branch);
  const actualBranch = (
    await run(`${GIT_PREFIX} symbolic-ref --short HEAD`)
  ).output.trim();
  if (actualBranch !== branch) {
    throw new ConflictException(
      'Workspace branch changed before candidate commit.',
    );
  }
  const excludes = EXCLUDED_PATHS.map(shellQuote).join(' ');
  const staged = await mustRun(
    run,
    `${GIT_PREFIX} add -A -- . ${excludes}`,
    'Could not stage candidate changes',
  );
  void staged;
  const diff = await run(`${GIT_PREFIX} diff --cached --quiet HEAD`);
  let head: string;
  if (diff.exitCode === 1) {
    const message =
      input.message.trim().slice(0, 200) || 'Agent Ops delivery update';
    const committed = await mustRun(
      run,
      `${GIT_PREFIX} ${GIT_IDENTITY} commit -q -m ${shellQuote(message)} && git rev-parse HEAD`,
      'Could not commit the candidate changes',
    );
    head = parseSha(committed, 'candidate');
  } else if (diff.exitCode === 0) {
    head = parseSha(
      await mustRun(
        run,
        'git rev-parse HEAD',
        'Could not read the candidate commit',
      ),
      'candidate',
    );
  } else {
    throw new ConflictException('Could not inspect candidate index state.');
  }
  return { branch, commit: head };
}
