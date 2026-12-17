import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DeliveryDeploymentProvider } from './deployment.service';
import { DeliveryStateStore } from './delivery-store';
import { appendEvent, asError } from './delivery.helpers';
import type {
  DeliveryDeployment,
  DeliveryDeploymentSmoke,
  DeliveryRecord,
} from './delivery.types';

export interface StartDeploymentInput {
  environment?: string;
  requestId?: string;
}

export interface RollbackDeploymentInput {
  confirmRollback: boolean;
  reason?: string;
}

function deploymentIdFor(
  threadId: string,
  candidateDigest: string,
  requestId: string,
) {
  return `deploy:${createHash('sha256')
    .update(`${threadId}:${candidateDigest}:${requestId}`)
    .digest('hex')
    .slice(0, 32)}`;
}

function safeEnvironment(value: string | undefined, fallback: string) {
  const environment = (value ?? fallback).trim();
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(environment)) {
    throw new BadRequestException('测试环境名称无效。');
  }
  return environment;
}

/**
 * 测试部署状态机：只接受已人工 Review 且独立 CI 通过的当前候选；
 * requestId 幂等；超时先对账再重试；冒烟失败不进入验收；回滚必须显式授权。
 */
@Injectable()
export class DeliveryDeploymentCoordinator {
  constructor(
    private readonly store: DeliveryStateStore,
    private readonly provider: DeliveryDeploymentProvider | undefined,
    private readonly logger: Logger,
  ) {}

  private assertReady(record: DeliveryRecord) {
    if (record.status !== 'accepted') {
      throw new ConflictException(
        '只有人工代码审核通过的候选才能部署到测试环境。',
      );
    }
    if (!record.review || record.review.decision !== 'approved') {
      throw new ConflictException('候选尚未通过人工代码审核。');
    }
    if (
      !record.candidate ||
      record.review.candidateDigest !== record.candidate.digest
    ) {
      throw new ConflictException('审核记录与当前候选不一致。');
    }
    if (!record.ci || record.ci.status !== 'passed') {
      throw new ConflictException('独立 CI 尚未通过当前候选，不能部署。');
    }
    if (record.archivedAt) {
      throw new ConflictException('交付已归档，不能再次部署。');
    }
  }

  async deploy(
    threadId: string,
    input: StartDeploymentInput,
    actorUserId: string,
  ): Promise<void> {
    const current = await this.store.get(threadId);
    if (!current) throw new ConflictException('交付状态不存在。');
    this.assertReady(current);
    if (!this.provider || !this.provider.isConfigured()) {
      throw new ServiceUnavailableException(
        '测试环境部署适配器未配置（DELIVERY_DEPLOY_URL）。',
      );
    }
    const provider = this.provider;
    const candidate = current.candidate!;
    const requestId = (input.requestId?.trim() || 'auto').slice(0, 128);
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(requestId)) {
      throw new BadRequestException('requestId 格式无效。');
    }
    const environment = safeEnvironment(
      input.environment,
      provider instanceof Object && 'getDefaultEnvironment' in provider
        ? ((
            provider as { getDefaultEnvironment?: () => string }
          ).getDefaultEnvironment?.() ?? 'test')
        : 'test',
    );

    // 相同候选已有部署时：先看是否同 requestId，再看是否需要对账，绝不重复部署。
    const existing = current.deployment;
    if (existing && existing.candidateDigest === candidate.digest) {
      if (existing.requestId === requestId) return;
      if (existing.status === 'deploying' || existing.status === 'timed_out') {
        await this.reconcileInternal(threadId, existing, actorUserId);
        return;
      }
      if (existing.status === 'deployed' || existing.status === 'failed') {
        throw new ConflictException(
          '当前候选已有测试部署；如需重试请使用新的 requestId 或先回滚。',
        );
      }
    }

    const deploymentId = deploymentIdFor(threadId, candidate.digest, requestId);
    const previousDeploymentId = [...(current.deployments ?? [])]
      .reverse()
      .find(
        (item) =>
          item.candidateDigest !== candidate.digest &&
          item.status === 'deployed',
      )?.deploymentId;
    const record: DeliveryDeployment = {
      deploymentId,
      provider: provider.name,
      environment,
      candidateDigest: candidate.digest,
      specDigest: candidate.specDigest,
      revision: candidate.revision,
      ...(candidate.commit ? { commit: candidate.commit } : {}),
      requestId,
      status: 'deploying',
      logs: [],
      smoke: { status: 'pending', checks: [] },
      startedAt: new Date().toISOString(),
      ...(previousDeploymentId ? { previousDeploymentId } : {}),
    };
    await this.persistDeployment(
      threadId,
      record,
      actorUserId,
      'deployment.requested',
    );
    await this.performDeploy(threadId, record, actorUserId);
  }

  private async persistDeployment(
    threadId: string,
    deployment: DeliveryDeployment,
    actorUserId: string,
    eventType: string,
    replaceCurrent = true,
  ): Promise<void> {
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      const deployments = current.deployments ?? [];
      const exists = deployments.some(
        (item) => item.deploymentId === deployment.deploymentId,
      );
      const nextHistory = exists
        ? deployments.map((item) =>
            item.deploymentId === deployment.deploymentId ? deployment : item,
          )
        : [...deployments, deployment].slice(-50);
      const isCurrent =
        !current.deployment ||
        current.deployment.deploymentId === deployment.deploymentId ||
        replaceCurrent;
      return {
        ...current,
        deployments: nextHistory,
        ...(isCurrent ? { deployment } : {}),
        events: appendEvent(
          current.events,
          eventType,
          {
            deploymentId: deployment.deploymentId,
            environment: deployment.environment,
            candidateDigest: deployment.candidateDigest,
            commit: deployment.commit ?? null,
            status: deployment.status,
            url: deployment.url ?? null,
          },
          actorUserId,
        ),
      };
    });
  }

  private async performDeploy(
    threadId: string,
    deployment: DeliveryDeployment,
    actorUserId: string,
  ): Promise<void> {
    let result;
    try {
      result = await this.provider!.deploy({
        deploymentId: deployment.deploymentId,
        requestId: deployment.requestId ?? 'auto',
        environment: deployment.environment,
        candidateDigest: deployment.candidateDigest,
        specDigest: deployment.specDigest,
        revision: deployment.revision,
        ...(deployment.commit ? { commit: deployment.commit } : {}),
        ...(deployment.previousDeploymentId
          ? { previousDeploymentId: deployment.previousDeploymentId }
          : {}),
      });
    } catch (error) {
      this.logger.warn(
        `deployment ${deployment.deploymentId} failed: ${
          asError(error).message
        }`,
      );
      result = {
        status: 'failed' as const,
        error: asError(error).message.slice(0, 2_000),
      };
    }
    if (result.status === 'timed_out') {
      const timedOut: DeliveryDeployment = {
        ...deployment,
        status: 'timed_out',
        logs: [...deployment.logs, ...(result.logs ?? [])].slice(-100),
        error: result.error ?? '部署请求超时，等待对账。',
        completedAt: new Date().toISOString(),
      };
      await this.persistDeployment(
        threadId,
        timedOut,
        actorUserId,
        'deployment.timed_out',
      );
      await this.reconcileInternal(threadId, timedOut);
      return;
    }
    await this.applyDeployResult(threadId, deployment, result, actorUserId);
  }

  private async applyDeployResult(
    threadId: string,
    deployment: DeliveryDeployment,
    result: Awaited<ReturnType<DeliveryDeploymentProvider['deploy']>>,
    actorUserId: string,
  ): Promise<void> {
    if (result.status === 'deployed' && result.url) {
      const deployed: DeliveryDeployment = {
        ...deployment,
        status: 'deployed',
        externalId: result.externalId ?? deployment.externalId,
        url: result.url,
        logUrl: result.logUrl ?? deployment.logUrl,
        logs: [...deployment.logs, ...(result.logs ?? [])].slice(-100),
        completedAt: new Date().toISOString(),
      };
      await this.persistDeployment(
        threadId,
        deployed,
        actorUserId,
        'deployment.deployed',
      );
      let smoke: DeliveryDeploymentSmoke;
      try {
        smoke = await this.provider!.smoke({
          url: result.url,
          candidateDigest: deployment.candidateDigest,
          deploymentId: deployment.deploymentId,
        });
      } catch (error) {
        smoke = {
          status: 'failed',
          checkedAt: new Date().toISOString(),
          checks: [
            { name: 'smoke', status: 'failed', output: asError(error).message },
          ],
        };
      }
      const withSmoke: DeliveryDeployment = {
        ...deployed,
        smoke,
        ...(smoke.status === 'failed'
          ? { status: 'failed' as const, error: '测试环境冒烟检查失败。' }
          : {}),
      };
      await this.persistDeployment(
        threadId,
        withSmoke,
        actorUserId,
        smoke.status === 'passed'
          ? 'deployment.smoke_passed'
          : 'deployment.smoke_failed',
      );
      return;
    }
    if (result.status === 'deploying') {
      await this.persistDeployment(
        threadId,
        {
          ...deployment,
          status: 'deploying',
          externalId: result.externalId ?? deployment.externalId,
          url: result.url ?? deployment.url,
          logUrl: result.logUrl ?? deployment.logUrl,
          logs: [...deployment.logs, ...(result.logs ?? [])].slice(-100),
          completedAt: undefined,
        },
        actorUserId,
        'deployment.pending',
      );
      return;
    }
    await this.persistDeployment(
      threadId,
      {
        ...deployment,
        status: 'failed',
        externalId: result.externalId ?? deployment.externalId,
        url: result.url ?? deployment.url,
        logs: [...deployment.logs, ...(result.logs ?? [])].slice(-100),
        error: result.error ?? '测试环境部署失败。',
        completedAt: new Date().toISOString(),
      },
      actorUserId,
      'deployment.failed',
    );
  }

  /** 超时后先查真实部署状态，只有对账为 deployed 才进行冒烟与验收。 */
  async reconcileInternal(
    threadId: string,
    deployment: DeliveryDeployment,
    actorUserId = 'system',
  ): Promise<void> {
    if (!this.provider) return;
    try {
      const result = await this.provider.reconcile({
        deploymentId: deployment.deploymentId,
        requestId: deployment.requestId ?? 'auto',
        environment: deployment.environment,
        candidateDigest: deployment.candidateDigest,
        specDigest: deployment.specDigest,
        revision: deployment.revision,
        ...(deployment.commit ? { commit: deployment.commit } : {}),
        ...(deployment.previousDeploymentId
          ? { previousDeploymentId: deployment.previousDeploymentId }
          : {}),
      });
      if (result.status === 'timed_out' || result.status === 'deploying') {
        await this.persistDeployment(
          threadId,
          {
            ...deployment,
            status: result.status === 'timed_out' ? 'timed_out' : 'deploying',
            externalId: result.externalId ?? deployment.externalId,
            url: result.url ?? deployment.url,
            logs: [...deployment.logs, ...(result.logs ?? [])].slice(-100),
            error:
              result.status === 'timed_out'
                ? (result.error ?? '部署仍在进行，需后续对账。')
                : deployment.error,
          },
          actorUserId,
          'deployment.reconciled',
        );
        return;
      }
      await this.applyDeployResult(threadId, deployment, result, actorUserId);
    } catch (error) {
      this.logger.warn(
        `deployment reconcile ${deployment.deploymentId} failed: ${
          asError(error).message
        }`,
      );
      await this.persistDeployment(
        threadId,
        { ...deployment, status: 'timed_out' },
        actorUserId,
        'deployment.reconcile_failed',
      );
    }
  }

  async reconcile(threadId: string, actorUserId: string): Promise<void> {
    const record = await this.store.get(threadId);
    if (!record?.deployment) {
      throw new ConflictException('当前没有测试部署。');
    }
    if (
      record.deployment.status !== 'deploying' &&
      record.deployment.status !== 'timed_out'
    ) {
      return;
    }
    await this.reconcileInternal(threadId, record.deployment, actorUserId);
  }

  async rollback(
    threadId: string,
    input: RollbackDeploymentInput,
    actorUserId: string,
  ): Promise<void> {
    if (input.confirmRollback !== true) {
      throw new BadRequestException('回滚需要显式 confirmRollback=true 确认。');
    }
    const record = await this.store.get(threadId);
    if (!record?.deployment) throw new ConflictException('当前没有测试部署。');
    const deployment = record.deployment;
    if (deployment.status === 'rolled_back') return;
    if (!this.provider || !this.provider.isConfigured()) {
      throw new ServiceUnavailableException('测试环境部署适配器未配置。');
    }
    if (!['deployed', 'failed'].includes(deployment.status)) {
      throw new ConflictException('当前部署状态不能回滚。');
    }
    const result = await this.provider.rollback({
      deploymentId: deployment.deploymentId,
      ...(deployment.url ? { url: deployment.url } : {}),
      candidateDigest: deployment.candidateDigest,
    });
    if (result.status !== 'rolled_back') {
      throw new ConflictException(result.error || '测试环境回滚失败。');
    }
    await this.persistDeployment(
      threadId,
      {
        ...deployment,
        status: 'rolled_back',
        rolledBackAt: new Date().toISOString(),
        rollbackActorUserId: actorUserId,
        rollbackReason: input.reason?.trim().slice(0, 500) || '人工授权回滚',
        logs: [...deployment.logs, ...(result.logs ?? [])].slice(-100),
        ...(result.url ? { url: result.url } : {}),
      },
      actorUserId,
      'deployment.rolled_back',
    );
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      const acceptance = current.businessAcceptance;
      if (!acceptance) return current;
      return {
        ...current,
        businessAcceptance: {
          ...acceptance,
          status: 'stale' as const,
          updatedAt: new Date().toISOString(),
        },
      };
    });
  }
}

export function buildDeploymentIdForTest(
  threadId: string,
  candidateDigest: string,
  requestId: string,
) {
  return deploymentIdFor(threadId, candidateDigest, requestId);
}
