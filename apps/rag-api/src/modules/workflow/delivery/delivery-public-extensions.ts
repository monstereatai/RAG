import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import type { DeliveryCiCoordinator, CiCallbackAck } from './ci-coordinator';
import type { DeliveryDeploymentCoordinator } from './deployment-coordinator';
import type { DeliveryAcceptanceCoordinator } from './acceptance-coordinator';
import type { DeliveryPullRequestCoordinator } from './pull-request-coordinator';
import type { DeliveryStateStore } from './delivery-store';
import type { ProductionProjectWorkspaceService } from '../production-project-workspace.service';
import {
  buildDeliveryObservability,
  type DeliveryObservabilityView,
} from './delivery-observability';
import { applySupervisorRound } from './supervisor';
import { asError, appendEvent, buildDeliveryView } from './delivery.helpers';
import type { DeliveryView } from './delivery.types';
import type { LoadedContext } from './delivery.helpers';
import type {
  StartDeliveryDeploymentDto,
  RollbackDeliveryDeploymentDto,
  DecideBusinessAcceptanceDto,
  CreateDeliveryPullRequestDto,
} from './production-delivery.dto';

/**
 * 交付公共扩展动作（Supervisor、observability、部署、验收、归档、PR、CI 回调）。
 * 单独成类以保持 delivery.service.ts 在 1000 行约束内；状态/协调器由主服务注入。
 */
export abstract class DeliveryPublicExtensions {
  protected abstract readonly store: DeliveryStateStore;
  protected abstract readonly ciFlow: DeliveryCiCoordinator;
  protected abstract readonly deploymentFlow: DeliveryDeploymentCoordinator;
  protected abstract readonly acceptanceFlow: DeliveryAcceptanceCoordinator;
  protected abstract readonly pullRequestFlow: DeliveryPullRequestCoordinator;
  protected abstract readonly workspace?: ProductionProjectWorkspaceService;
  protected abstract loadContext(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<LoadedContext>;
  protected requireApplicable(loaded: LoadedContext): void {
    if (!loaded.codingRoles.length) {
      throw new ConflictException(
        '该工作流没有前端/后端数字工程师岗位，不适用代码交付。',
      );
    }
  }

  protected throwStale(): void {
    throw new ConflictException(
      '工作流交付物已更新，旧 Spec 与候选已失效，请重新提出 Spec。',
    );
  }

  async get(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    return buildDeliveryView(
      await this.loadContext(threadId, actorUserId, tenantId),
    );
  }

  async applySupervisorRound(
    threadId: string,
    input: Record<string, unknown>,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (!record?.supervisor?.session) {
      throw new ConflictException('当前交付没有待处理的 Supervisor 调查会话。');
    }
    let decision;
    try {
      decision = applySupervisorRound(record.supervisor.session, {
        findings: input.findings as never,
        ...(input.usage !== undefined ? { usage: input.usage as never } : {}),
        ...(input.requirementClear !== undefined
          ? { requirementClear: input.requirementClear as boolean }
          : {}),
        ...(input.tasks !== undefined ? { tasks: input.tasks as never } : {}),
      });
    } catch (error) {
      throw new BadRequestException(asError(error).message);
    }
    const now = new Date().toISOString();
    await this.store.mutate(threadId, (current) => {
      if (!current?.supervisor?.session) {
        throw new ConflictException(
          '当前交付没有待处理的 Supervisor 调查会话。',
        );
      }
      if (
        current.supervisor.session.digest !== record.supervisor!.session!.digest
      ) {
        throw new ConflictException('Supervisor 会话已变化，请刷新后重试。');
      }
      return {
        ...current,
        supervisor: {
          ...current.supervisor,
          session: decision.session,
          investigation:
            'investigation' in decision ? decision.investigation : null,
          updatedAt: now,
        },
        events: appendEvent(
          current.events,
          'supervisor.round',
          {
            outcome: decision.outcome,
            decisionId: decision.decisionId,
            sessionId: decision.session.sessionId,
            sessionStatus: decision.session.status,
            ...(decision.outcome === 'plan_ready'
              ? { planId: decision.plan.planId }
              : {}),
          },
          actorUserId,
        ),
      };
    });
    return this.get(threadId, actorUserId, tenantId);
  }

  async getObservability(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryObservabilityView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (!loaded.record) throw new ConflictException('交付状态不存在。');
    return buildDeliveryObservability(loaded.record, {
      actorUserId,
      tenantId: loaded.workflow.tenantId ?? 'legacy',
      permissions: ['observability:read', 'observability:replay'],
    });
  }

  async handleCiCallback(
    threadId: string,
    signature: string | undefined,
    payload: unknown,
  ): Promise<CiCallbackAck> {
    return this.ciFlow.handleCallback(threadId, signature, payload);
  }

  async candidateDiff(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<import('./delivery.types').DeliveryCandidateDiff> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    const candidate = record?.candidate;
    if (!record || !candidate) {
      throw new ConflictException('当前没有已生成的候选版本。');
    }
    if (
      !candidate.commit ||
      !candidate.baseCommit ||
      !/^[a-f0-9]{7,64}$/i.test(candidate.commit) ||
      !/^[a-f0-9]{7,64}$/i.test(candidate.baseCommit)
    ) {
      throw new ConflictException(
        '当前候选缺少可比较的 Git 基线或提交 SHA（旧 artifact 记录可能未采集）。',
      );
    }
    if (!this.workspace) {
      throw new ConflictException('工作区服务不可用，无法读取候选代码 Diff。');
    }
    const sourcePaths = candidate.changedPaths.filter(
      (path) =>
        !/(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(path) &&
        /^[A-Za-z0-9_./-]+$/.test(path),
    );
    const diffTargets = sourcePaths.length ? sourcePaths.join(' ') : '.';
    const command = `git -c core.hooksPath=/dev/null diff --no-color --find-renames ${candidate.baseCommit.toLowerCase()} ${candidate.commit.toLowerCase()} -- ${diffTargets} | base64 -w0`;
    const result = await this.workspace.runCommand(
      threadId,
      record.ownerUserId,
      record.tenantId,
      command,
      30,
    );
    if (result.exitCode !== 0) {
      throw new BadGatewayException(
        `读取候选 Git Diff 失败：${result.output.slice(-500) || 'git diff failed'}`,
      );
    }
    let diff = result.output.slice(0, 60_000);
    if (!result.outputTruncated) {
      try {
        const decoded = Buffer.from(
          result.output.replace(/\s+/g, ''),
          'base64',
        ).toString('utf8');
        if (decoded) diff = decoded.slice(0, 60_000);
      } catch {
        // 保留原始输出作为降级。
      }
    }
    return {
      candidateDigest: candidate.digest,
      commit: candidate.commit.toLowerCase(),
      baseCommit: candidate.baseCommit.toLowerCase(),
      ...(candidate.branch ? { branch: candidate.branch } : {}),
      diff,
      ...(result.outputTruncated ? { outputTruncated: true } : {}),
    };
  }

  async retryCi(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    const record = loaded.record;
    if (
      !record?.candidate ||
      !record.ci ||
      !['blocked', 'rework_required'].includes(record.status) ||
      !['failed', 'incomplete', 'infra_error'].includes(record.ci.status) ||
      record.candidate.digest !== record.ci.candidateDigest
    ) {
      throw new ConflictException('当前候选没有可局部重试的失败独立 CI 批次。');
    }
    const candidate = record.candidate;
    const ciState = this.ciFlow.createState(
      candidate,
      record.spec,
      (record.ci.attempts ?? 0) + 1,
    );
    await this.store.mutate(threadId, (current) => {
      if (
        !current?.candidate ||
        current.candidate.digest !== candidate.digest
      ) {
        throw new ConflictException('候选已变化，不能重试旧 CI。');
      }
      return {
        ...current,
        status: 'ci_pending',
        ci: ciState,
        review: null,
        rework: null,
        error: '',
        events: appendEvent(
          current.events,
          'ci.retry_requested',
          {
            batchId: ciState.batchId,
            candidateDigest: candidate.digest,
            previousBatchId: record.ci?.batchId ?? null,
            previousStatus: record.ci?.status ?? null,
          },
          actorUserId,
        ),
      };
    });
    await this.ciFlow.trigger(
      threadId,
      record.spec,
      candidate,
      ciState,
      record.attempt.current < record.attempt.max,
    );
    return this.get(threadId, actorUserId, tenantId);
  }

  async deploy(
    threadId: string,
    dto: StartDeliveryDeploymentDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    if (!loaded.record) throw new ConflictException('交付状态不存在。');
    await this.deploymentFlow.deploy(threadId, dto, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async reconcileDeployment(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    await this.deploymentFlow.reconcile(threadId, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async rollbackDeployment(
    threadId: string,
    dto: RollbackDeliveryDeploymentDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    await this.deploymentFlow.rollback(threadId, dto, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async decideAcceptance(
    threadId: string,
    dto: DecideBusinessAcceptanceDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    await this.acceptanceFlow.decide(threadId, dto, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async archive(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    await this.acceptanceFlow.archive(threadId, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async createPullRequest(
    threadId: string,
    dto: CreateDeliveryPullRequestDto,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    await this.pullRequestFlow.create(threadId, dto, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async refreshPullRequest(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    await this.pullRequestFlow.refresh(threadId, actorUserId);
    return this.get(threadId, actorUserId, tenantId);
  }

  async mergeCheck(
    threadId: string,
    actorUserId: string,
    tenantId?: string,
  ): Promise<DeliveryView['mergeCheck']> {
    const loaded = await this.loadContext(threadId, actorUserId, tenantId);
    this.requireApplicable(loaded);
    if (loaded.stale) this.throwStale();
    return this.pullRequestFlow.assertMergeReady(threadId, actorUserId);
  }
}
