import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { ChangeSpec } from './runtime';
import { DeliveryStateStore } from './delivery-store';
import { appendEvent } from './delivery.helpers';
import type {
  DeliveryAcceptanceItem,
  DeliveryBusinessAcceptance,
  DeliveryCandidate,
  DeliveryDeployment,
  DeliveryRecord,
} from './delivery.types';

export interface DecideAcceptanceInput {
  acceptanceId: string;
  decision: 'passed' | 'rejected';
  comment?: string;
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * 从当前候选的 CI 报告、测试部署冒烟和人工 Review 生成逐项证据引用。
 * 每个验收项独立记录通过与驳回；不把人工代码 Review 当成业务验收。
 */
export function buildAcceptanceItems(
  spec: ChangeSpec,
  candidate: DeliveryCandidate | null,
  ciEvidence: Array<{
    name: string;
    evidenceId: string;
    acceptanceIds?: string[];
  }>,
  deployment: DeliveryDeployment | null,
  reviewId?: string | null,
): DeliveryAcceptanceItem[] {
  return spec.acceptanceIds.map((acceptanceId) => {
    const evidenceIds = [
      ...ciEvidence
        .filter(
          (item) =>
            !item.acceptanceIds?.length ||
            item.acceptanceIds.includes(acceptanceId),
        )
        .map((item) => item.evidenceId),
      ...(deployment?.smoke?.status === 'passed'
        ? [`deployment:${deployment.deploymentId}:smoke`]
        : []),
      ...(reviewId ? [`review:${reviewId}`] : []),
    ];
    return {
      acceptanceId,
      status: 'pending',
      ...(candidate
        ? {
            candidateDigest: candidate.digest,
            revision: candidate.revision,
          }
        : {}),
      evidenceIds: [...new Set(evidenceIds)],
    } satisfies DeliveryAcceptanceItem;
  });
}

function acceptanceReady(record: DeliveryRecord): boolean {
  return Boolean(
    record.status === 'accepted' &&
    record.candidate &&
    record.review?.decision === 'approved' &&
    record.review.candidateDigest === record.candidate.digest &&
    record.ci?.status === 'passed' &&
    record.deployment &&
    record.deployment.candidateDigest === record.candidate.digest &&
    record.deployment.status === 'deployed' &&
    record.deployment.smoke.status === 'passed' &&
    !record.archivedAt,
  );
}

/**
 * 业务验收：必须已人工代码审核 + 独立 CI 通过 + 测试部署冒烟通过；
 * 逐项通过/驳回；驳回产生定向 repair 批次并进入 rework，全部通过才可归档。
 */
@Injectable()
export class DeliveryAcceptanceCoordinator {
  constructor(private readonly store: DeliveryStateStore) {}

  private mapEvidence(record: DeliveryRecord) {
    return (record.ci?.reports ?? []).map((report) => ({
      name: report.name,
      evidenceId: report.evidenceId,
      ...(report.acceptanceIds?.length
        ? { acceptanceIds: report.acceptanceIds }
        : {}),
    }));
  }

  private ensureAcceptance(record: DeliveryRecord): DeliveryBusinessAcceptance {
    const expected = record.spec.acceptanceIds;
    const existing = record.businessAcceptance;
    if (existing && existing.items.length === expected.length) {
      return existing;
    }
    const items = buildAcceptanceItems(
      record.spec,
      record.candidate,
      this.mapEvidence(record),
      record.deployment ?? null,
      record.review?.reviewId,
    ).map((item) => {
      const prior = existing?.items.find(
        (candidate) => candidate.acceptanceId === item.acceptanceId,
      );
      return prior
        ? {
            ...item,
            status:
              prior.status === 'needs_retest'
                ? ('needs_retest' as const)
                : prior.status,
            ...(prior.decidedBy ? { decidedBy: prior.decidedBy } : {}),
            ...(prior.decidedAt ? { decidedAt: prior.decidedAt } : {}),
            ...(prior.comment ? { comment: prior.comment } : {}),
            ...(prior.candidateDigest
              ? { candidateDigest: prior.candidateDigest }
              : {}),
            ...(prior.revision ? { revision: prior.revision } : {}),
          }
        : item;
    });
    return { status: 'pending', items };
  }

  async decide(
    threadId: string,
    input: DecideAcceptanceInput,
    actorUserId: string,
  ): Promise<void> {
    const comment = input.comment?.trim().slice(0, 2_000) ?? '';
    if (!input.acceptanceId?.trim()) {
      throw new BadRequestException('acceptanceId is required.');
    }
    if (input.decision !== 'passed' && input.decision !== 'rejected') {
      throw new BadRequestException('验收决定无效。');
    }
    let rejectedId: string | undefined;
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (!acceptanceReady(current)) {
        throw new ConflictException(
          '需要当前候选通过人工 Review、独立 CI 与测试部署冒烟后才能业务验收。',
        );
      }
      const acceptance = this.ensureAcceptance(current);
      const item = acceptance.items.find(
        (entry) => entry.acceptanceId === input.acceptanceId,
      );
      if (!item) throw new BadRequestException('验收项不在当前 Spec 范围内。');
      const now = new Date().toISOString();
      const candidate = current.candidate!;
      if (input.decision === 'passed') {
        const items = acceptance.items.map((entry) =>
          entry.acceptanceId === input.acceptanceId
            ? {
                ...entry,
                status: 'passed' as const,
                decidedBy: actorUserId,
                decidedAt: now,
                comment,
                candidateDigest: candidate.digest,
                revision: candidate.revision,
                evidenceIds: item.evidenceIds,
              }
            : entry,
        );
        const allPassed = items.every((entry) => entry.status === 'passed');
        return {
          ...current,
          businessAcceptance: {
            status: allPassed ? ('passed' as const) : ('in_progress' as const),
            items,
            updatedAt: now,
          },
          events: appendEvent(
            current.events,
            'acceptance.decided',
            {
              acceptanceId: input.acceptanceId,
              decision: 'passed',
              comment,
              candidateDigest: candidate.digest,
              revision: candidate.revision,
            },
            actorUserId,
          ),
        };
      }
      rejectedId = input.acceptanceId;
      const affected = acceptance.items
        .filter(
          (entry) =>
            entry.acceptanceId === input.acceptanceId ||
            entry.status === 'pending' ||
            entry.status === 'needs_retest',
        )
        .map((entry) => entry.acceptanceId);
      const items = acceptance.items.map((entry) =>
        affected.includes(entry.acceptanceId)
          ? {
              ...entry,
              status: 'needs_retest' as const,
              decidedBy: actorUserId,
              decidedAt: now,
              comment,
              candidateDigest: candidate.digest,
              revision: candidate.revision,
            }
          : entry,
      );
      const repair = {
        repairId: `repair:${sha256(
          `${threadId}:${candidate.digest}:acceptance:${input.acceptanceId}:${current.attempt.current}`,
        ).slice(0, 32)}`,
        kind: 'acceptance' as const,
        reason: `验收项 ${input.acceptanceId} 被驳回${
          comment ? `：${comment}` : ''
        }`,
        acceptanceIds: affected,
        candidateDigest: candidate.digest,
        attempt: current.attempt.current,
        status: 'queued' as const,
        createdAt: now,
      };
      const remaining = current.attempt.current < current.attempt.max;
      const deployments = (current.deployments ?? []).map((deployment) =>
        deployment.deploymentId === current.deployment?.deploymentId
          ? { ...deployment, status: 'stale' as const }
          : deployment,
      );
      return {
        ...current,
        status: remaining ? 'rework_required' : 'blocked',
        candidate: current.candidate
          ? { ...current.candidate, status: 'rejected' as const }
          : null,
        candidates: current.candidates.map((item) =>
          item.candidateId === candidate.candidateId
            ? { ...item, status: 'rejected' as const }
            : item,
        ),
        deployment: current.deployment
          ? { ...current.deployment, status: 'stale' as const }
          : null,
        deployments,
        businessAcceptance: {
          status: 'rejected',
          items,
          updatedAt: now,
          rejectedCount: (acceptance.rejectedCount ?? 0) + 1,
        },
        repairBatches: [...(current.repairBatches ?? []), repair].slice(-50),
        rework: remaining
          ? {
              round: current.attempt.current,
              maxRounds: current.attempt.max,
              reason: repair.reason,
            }
          : null,
        review: null,
        error: repair.reason,
        events: appendEvent(
          current.events,
          'acceptance.rejected',
          {
            acceptanceId: input.acceptanceId,
            comment,
            affected,
            repairId: repair.repairId,
            candidateDigest: candidate.digest,
            attempt: current.attempt.current,
          },
          actorUserId,
        ),
      };
    });
    void rejectedId;
  }

  async archive(threadId: string, actorUserId: string): Promise<void> {
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (current.archivedAt || current.archive) {
        throw new ConflictException('交付已归档。');
      }
      if (!acceptanceReady(current)) {
        throw new ConflictException(
          '当前候选未完成人工审核、独立 CI 或测试部署冒烟，不能归档。',
        );
      }
      const acceptance = this.ensureAcceptance(current);
      const expected = current.spec.acceptanceIds;
      const byId = new Map(
        acceptance.items.map((item) => [item.acceptanceId, item]),
      );
      const missing = expected.filter(
        (id) => byId.get(id)?.status !== 'passed',
      );
      if (missing.length) {
        throw new ConflictException(
          `仍有未通过的必验项，不能归档：${missing.join('、')}`,
        );
      }
      const candidate = current.candidate!;
      const archivedAt = new Date().toISOString();
      const snapshot = {
        candidateDigest: candidate.digest,
        commit: candidate.commit ?? null,
        revision: candidate.revision,
        reviewId: current.review!.reviewId,
        ciBatchId: current.ci?.batchId ?? null,
        deploymentId: current.deployment?.deploymentId ?? null,
        acceptanceIds: expected,
        acceptance: acceptance.items.map((item) => ({
          acceptanceId: item.acceptanceId,
          status: item.status,
          decidedBy: item.decidedBy ?? null,
          decidedAt: item.decidedAt ?? null,
          comment: item.comment ?? null,
          evidenceIds: item.evidenceIds,
        })),
      };
      return {
        ...current,
        businessAcceptance: {
          ...acceptance,
          status: 'passed',
          updatedAt: archivedAt,
        },
        archive: {
          archiveId: `archive:${sha256(
            `${threadId}:${candidate.digest}:${archivedAt}`,
          ).slice(0, 32)}`,
          archivedAt,
          candidateDigest: candidate.digest,
          ...(candidate.commit ? { commit: candidate.commit } : {}),
          revision: candidate.revision,
          reviewId: current.review!.reviewId,
          ...(current.ci?.batchId ? { ciBatchId: current.ci.batchId } : {}),
          ...(current.deployment
            ? { deploymentId: current.deployment.deploymentId }
            : {}),
          acceptanceIds: [...expected],
          digest: sha256(JSON.stringify(snapshot)),
        },
        archivedAt,
        events: appendEvent(
          current.events,
          'delivery.archived',
          {
            archiveDigest: sha256(JSON.stringify(snapshot)),
            candidateDigest: candidate.digest,
            acceptanceIds: expected,
          },
          actorUserId,
        ),
      };
    });
  }
}
