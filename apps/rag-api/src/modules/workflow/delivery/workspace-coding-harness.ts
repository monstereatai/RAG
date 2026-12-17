import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { AgentLoopService } from '../../agent-loop/agent-loop.service';
import { ProductionProjectWorkspaceAgentService } from '../production-project-workspace-agent.service';
import { ProductionProjectWorkspaceService } from '../production-project-workspace.service';
import type {
  CodingCheckResult,
  CodingHarness,
  CodingResult,
  CodingTask,
} from './coding-harness';
import {
  isPathWithinScope,
  verifySpec,
  type DeliveryLocalCheckName,
} from './runtime';
import {
  commitCandidateGit,
  deliveryBranchName,
  prepareCandidateGit,
} from './workspace-git';

const WORKSPACE_CHECK_NAMES: readonly DeliveryLocalCheckName[] = [
  'lint',
  'test',
  'build',
];

function checkStatus(
  value: 'passed' | 'failed' | 'not_applicable' | 'not_run',
): CodingCheckResult['status'] {
  if (value === 'passed' || value === 'failed') return value;
  return 'skipped';
}

/**
 * 现有 OpenSandbox / 工作区 Agent 的受控适配器。
 * 它不另造执行循环：启动隔离工作区 → 复用既有 Workspace Agent →
 * 服务端重新检查 diff 与命令结果 → 返回候选内容摘要。
 */
@Injectable()
export class WorkspaceCodingHarness implements CodingHarness {
  constructor(
    private readonly workspace: ProductionProjectWorkspaceService,
    private readonly workspaceAgent: ProductionProjectWorkspaceAgentService,
    @Optional() private readonly agentLoop?: AgentLoopService,
  ) {}

  async execute(task: CodingTask, signal: AbortSignal): Promise<CodingResult> {
    const spec = task.spec;
    if (!verifySpec(spec) || spec.changeId !== task.threadId) {
      throw new BadRequestException('已批准的 Change Spec 摘要无效。');
    }
    if (!task.instruction.trim() || task.instruction.length > 4_000) {
      throw new BadRequestException('编码任务指令无效。');
    }
    if (
      !spec.responsibilities.includes(task.role) ||
      (spec.executorRole && spec.executorRole !== task.role)
    ) {
      throw new BadRequestException('执行岗位不在已批准的 Spec 范围内。');
    }
    const source = spec.source;
    if (!source) {
      throw new BadRequestException(
        'Change Spec 未绑定隔离工作区来源，请重新提出 Spec。',
      );
    }
    signal.throwIfAborted();
    const cancelLoop = () => {
      if (!this.agentLoop || !task.runId) return;
      void this.agentLoop
        .requestCancellation({
          threadId: task.threadId,
          runId: task.runId,
          checkpointNamespace: 'agent-loop',
        })
        .catch(() => undefined);
    };
    signal.addEventListener('abort', cancelLoop, { once: true });
    try {
      const workspaceStatus =
        source.kind === 'artifact'
          ? await this.workspace.startWorkspace(
              task.threadId,
              task.ownerUserId,
              task.tenantId,
              source.artifactId,
              task.role,
              'code',
              true,
            )
          : await this.workspace.startWorkspace(
              task.threadId,
              task.ownerUserId,
              task.tenantId,
              undefined,
              task.role,
              'code',
              true,
              {
                provider: source.provider,
                repositoryId: source.repositoryId,
              },
            );
      signal.throwIfAborted();
      if (!workspaceStatus.artifactId) {
        throw new BadRequestException('隔离工作区没有可验证的基线产物。');
      }
      const runGit = async (command: string) => {
        const result = await this.workspace.runCommand(
          task.threadId,
          task.ownerUserId,
          task.tenantId,
          command,
          120,
          signal,
        );
        return { output: result.output, exitCode: result.exitCode };
      };
      const branchName =
        task.branchName ?? deliveryBranchName(task.threadId, task.attempt);
      const gitContext = await prepareCandidateGit(runGit, {
        sourceKind: source.kind,
        baseCommit: spec.baseCommit,
        threadId: task.threadId,
        attempt: task.attempt,
        branch: branchName,
      });
      signal.throwIfAborted();
      const run = await this.workspaceAgent.runWithExecutionOptions(
        task.threadId,
        task.ownerUserId,
        task.tenantId,
        workspaceStatus.artifactId,
        task.instruction,
        {
          runId: task.runId,
          taskId: task.taskId,
          resume: false,
          role: task.role,
          strictRole: true,
        },
      );
      signal.throwIfAborted();
      if (run.status !== 'completed') {
        throw new Error(
          `数字工程师执行未完成（${run.status}）：${run.summary || '未知终止原因'}`,
        );
      }
      const verification = await this.workspace.verifyWorkspace(
        task.threadId,
        task.ownerUserId,
        task.tenantId,
        workspaceStatus.artifactId,
        signal,
        task.role,
        'code',
        true,
      );
      signal.throwIfAborted();
      const changedPaths = [
        ...verification.diff.added,
        ...verification.diff.modified,
        ...verification.diff.deleted,
      ].map((item) => item.path);
      if (!changedPaths.length) {
        throw new BadRequestException('工作区没有产生可交付的源码变更。');
      }
      const outside = changedPaths.filter(
        (path) => !isPathWithinScope(path, spec.writePaths),
      );
      if (outside.length) {
        throw new BadRequestException(
          `实际变更超出已批准写入范围：${outside.slice(0, 5).join('、')}`,
        );
      }
      const checks = spec.requiredChecks.map((rawName) => {
        const name = rawName as DeliveryLocalCheckName;
        const check = WORKSPACE_CHECK_NAMES.includes(name)
          ? verification.checks[name]
          : undefined;
        if (!check) {
          return {
            name: rawName,
            status: 'skipped' as const,
            command: null,
            exitCode: null,
            output: `当前工作区检查器不支持 ${rawName}，需接入独立 CI 或补充适配器。`,
          };
        }
        return {
          name: rawName,
          status: checkStatus(check.status),
          command: check.command,
          exitCode: check.exitCode,
          output: [check.reason, check.output]
            .filter(Boolean)
            .join('\n')
            .slice(-4_000),
        };
      });
      const revision = verification.source?.filesSha256;
      if (!revision) {
        throw new ConflictException('工作区检查未返回源码内容摘要。');
      }
      const committed = await commitCandidateGit(runGit, {
        branch: gitContext.branch,
        message: `Agent Ops delivery ${spec.digest.slice(0, 12)} attempt ${task.attempt}`,
      });
      if (committed.commit === gitContext.baseCommit) {
        throw new ConflictException(
          '候选变更未形成新的 Git 提交，拒绝登记候选。',
        );
      }
      return {
        taskId: task.taskId,
        specDigest: spec.digest,
        revision,
        commit: committed.commit,
        branch: committed.branch,
        baseCommit: gitContext.baseCommit,
        changedPaths: [...new Set(changedPaths)].sort(),
        selfCheckReports: checks.map(
          (check) =>
            `${check.name}:${check.status}; command=${check.command ?? 'n/a'}; exit=${check.exitCode ?? 'n/a'}`,
        ),
        checks,
      };
    } finally {
      signal.removeEventListener('abort', cancelLoop);
    }
  }

  async cancel(task: CodingTask): Promise<void> {
    if (!this.agentLoop) return;
    await this.agentLoop
      .requestCancellation({
        threadId: task.threadId,
        runId: task.runId,
        checkpointNamespace: 'agent-loop',
      })
      .catch(() => undefined);
  }
}
