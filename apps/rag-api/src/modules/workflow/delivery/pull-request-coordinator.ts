import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ProductionGitProviderService } from '../production-git-provider.service';
import { DeliveryStateStore } from './delivery-store';
import { appendEvent } from './delivery.helpers';
import type {
  DeliveryPullRequest,
  DeliveryRecord,
  DeliveryView,
} from './delivery.types';

export interface CreateDeliveryPullRequestInput {
  confirmCreatePullRequest: boolean;
  title?: string;
  body?: string;
}

function toPullRequest(
  record: DeliveryRecord,
  pr: Awaited<ReturnType<ProductionGitProviderService['createPullRequest']>>,
  actorUserId: string,
  repositoryId: string,
  repositoryFullName: string,
): DeliveryPullRequest {
  return {
    provider: pr.provider,
    repositoryId,
    repositoryFullName,
    number: pr.number,
    url: pr.url,
    state: pr.state,
    merged: pr.merged,
    mergeable: pr.mergeable,
    conflict: pr.conflict,
    headBranch: pr.headBranch,
    baseBranch: pr.baseBranch,
    ...(record.candidate?.commit ? { commit: record.candidate.commit } : {}),
    ...(pr.headSha ? { headSha: pr.headSha } : {}),
    createdBy: actorUserId,
    createdAt: new Date().toISOString(),
    refreshedAt: new Date().toISOString(),
  };
}

/**
 * PR/MR 只在人工 Review 与独立 CI 通过后按显式确认创建；幂等复用同分支 open PR；
 * 不自动合并，merge check 只做合并前门禁，不产生远端合并副作用。
 */
@Injectable()
export class DeliveryPullRequestCoordinator {
  constructor(
    private readonly store: DeliveryStateStore,
    private readonly gitProvider: ProductionGitProviderService | undefined,
  ) {}

  private assertEligible(record: DeliveryRecord) {
    if (
      record.status !== 'accepted' ||
      record.review?.decision !== 'approved'
    ) {
      throw new ConflictException('只有人工审核通过的候选才能创建 PR。');
    }
    if (
      !record.candidate ||
      record.review.candidateDigest !== record.candidate.digest
    ) {
      throw new ConflictException('审核记录与当前候选不一致。');
    }
    if (record.ci?.status !== 'passed') {
      throw new ConflictException('独立 CI 尚未通过，不能创建 PR。');
    }
    if (record.spec.source?.kind !== 'repository') {
      throw new ConflictException(
        'artifact 来源候选没有远端仓库，不能创建 PR。',
      );
    }
    if (!record.candidate.commit || !record.candidate.branch) {
      throw new ConflictException('候选缺少真实提交或任务分支，不能创建 PR。');
    }
    if (!this.gitProvider) {
      throw new ServiceUnavailableException('Git Provider 未配置。');
    }
    if (record.pullRequest?.state === 'merged') {
      throw new ConflictException('PR 已合并。');
    }
  }

  async create(
    threadId: string,
    input: CreateDeliveryPullRequestInput,
    actorUserId: string,
  ): Promise<void> {
    if (input.confirmCreatePullRequest !== true) {
      throw new BadRequestException(
        '创建 PR/MR 需要显式 confirmCreatePullRequest=true 确认。',
      );
    }
    const record = await this.store.get(threadId);
    if (!record) throw new ConflictException('交付状态不存在。');
    this.assertEligible(record);
    const source = record.spec.source;
    if (source?.kind !== 'repository') {
      throw new ConflictException('当前 Spec 不是仓库来源。');
    }
    const gitProvider = this.gitProvider!;
    const repository = await gitProvider.resolveRepository(
      source.provider,
      source.repositoryId,
    );
    const candidate = record.candidate!;
    const pr = await gitProvider.createPullRequest({
      repository,
      headBranch: candidate.branch!,
      baseBranch: repository.defaultBranch,
      title:
        input.title?.trim().slice(0, 200) ||
        `Delivery ${candidate.candidateId}: ${record.spec.changeId}`,
      body:
        input.body?.trim().slice(0, 10_000) ||
        `Spec: ${record.spec.digest}\nCandidate: ${candidate.digest}\nCommit: ${candidate.commit}`,
      ...(candidate.commit ? { commit: candidate.commit } : {}),
    });
    await this.store.mutate(threadId, (current) => {
      if (!current || current.candidate?.digest !== candidate.digest) {
        throw new ConflictException('候选已变化，PR 结果已过期。');
      }
      return {
        ...current,
        pullRequest: toPullRequest(
          current,
          pr,
          actorUserId,
          repository.id,
          repository.fullName,
        ),
        events: appendEvent(
          current.events,
          'pull_request.created',
          {
            provider: pr.provider,
            number: pr.number,
            url: pr.url,
            headBranch: pr.headBranch,
            baseBranch: pr.baseBranch,
            commit: candidate.commit ?? null,
          },
          actorUserId,
        ),
      };
    });
  }

  async refresh(threadId: string, actorUserId: string): Promise<void> {
    const record = await this.store.get(threadId);
    if (!record?.pullRequest) throw new ConflictException('当前没有 PR/MR。');
    this.assertEligible(record);
    const source = record.spec.source;
    if (source?.kind !== 'repository') {
      throw new ConflictException('当前 Spec 不是仓库来源。');
    }
    const repository = await this.gitProvider!.resolveRepository(
      source.provider,
      source.repositoryId,
    );
    const fresh = await this.gitProvider!.refreshPullRequest(
      repository,
      record.pullRequest.number,
      {
        headBranch: record.pullRequest.headBranch,
        baseBranch: record.pullRequest.baseBranch,
      },
    );
    await this.store.mutate(threadId, (current) => {
      if (
        !current?.pullRequest ||
        current.candidate?.digest !== record.candidate?.digest
      ) {
        throw new ConflictException('PR 已过期。');
      }
      return {
        ...current,
        pullRequest: {
          ...current.pullRequest,
          state: fresh.state,
          merged: fresh.merged,
          mergeable: fresh.mergeable,
          conflict: fresh.conflict,
          ...(fresh.headSha ? { headSha: fresh.headSha } : {}),
          refreshedAt: new Date().toISOString(),
        },
        events: appendEvent(
          current.events,
          'pull_request.refreshed',
          {
            number: fresh.number,
            state: fresh.state,
            mergeable: fresh.mergeable,
            conflict: fresh.conflict,
          },
          actorUserId,
        ),
      };
    });
  }

  async assertMergeReady(
    threadId: string,
    actorUserId?: string,
  ): Promise<DeliveryView['mergeCheck']> {
    void actorUserId;
    const record = await this.store.get(threadId);
    if (!record) throw new ConflictException('交付状态不存在。');
    const blockers: string[] = [];
    if (
      record.status !== 'accepted' ||
      record.review?.decision !== 'approved'
    ) {
      blockers.push('当前候选未通过人工代码审核');
    }
    if (
      !record.candidate ||
      record.review?.candidateDigest !== record.candidate.digest
    ) {
      blockers.push('审核记录与当前候选不一致');
    }
    if (record.ci?.status !== 'passed') blockers.push('独立 CI 未通过');
    if (!record.pullRequest) {
      blockers.push('尚未创建 PR/MR');
    } else {
      const pr = record.pullRequest;
      if (pr.state !== 'open') blockers.push('PR/MR 不是 open 状态');
      if (pr.merged) blockers.push('PR/MR 已合并');
      if (pr.conflict) blockers.push('PR/MR 存在合并冲突');
      if (pr.mergeable === false && !pr.conflict)
        blockers.push('PR/MR 不可合并');
      if (
        record.candidate?.commit &&
        pr.headSha &&
        pr.headSha !== record.candidate.commit
      ) {
        blockers.push('PR/MR head SHA 与当前候选提交不一致');
      }
    }
    if (record.archivedAt) blockers.push('交付已归档');
    return {
      ready: blockers.length === 0,
      blockers,
      candidateDigest: record.candidate?.digest ?? null,
      ...(record.candidate?.commit ? { commit: record.candidate.commit } : {}),
      ...(record.pullRequest?.url
        ? { pullRequestUrl: record.pullRequest.url }
        : {}),
    };
  }
}
