import { ConflictException, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { CodingTask } from './coding-harness';
import { DeliveryStateStore } from './delivery-store';
import { appendEvent, asError, sha256 } from './delivery.helpers';
import type { DeliveryRecord } from './delivery.types';
import { deliveryBranchName } from './workspace-git';
import type {
  ProductionWorkflowJob,
  ProductionWorkflowQueueService,
} from '../production-workflow-queue.service';

export const DELIVERY_LEASE_TTL_MS = 60_000;
export const DELIVERY_HEARTBEAT_MS = 15_000;
export const DELIVERY_RECOVERY_INTERVAL_MS = 60_000;

type DeliveryAttemptJob = Extract<
  ProductionWorkflowJob,
  { operation: 'delivery_attempt' }
>;

export function deliveryAttemptJobId(
  threadId: string,
  attemptId: string,
  recoveryCount = 0,
) {
  const digest = sha256(`${threadId}:${attemptId}:${recoveryCount}`).slice(
    0,
    32,
  );
  return `production-workflow-delivery_attempt-${digest}`;
}

export function codingTaskFromRecord(
  record: DeliveryRecord,
): CodingTask | null {
  const coding = record.coding;
  if (!coding?.instruction) return null;
  return {
    runId: coding.runId,
    taskId: coding.taskId,
    threadId: record.threadId,
    ownerUserId: record.ownerUserId,
    ...(record.tenantId ? { tenantId: record.tenantId } : {}),
    role: coding.role,
    attempt: record.attempt.current,
    branchName: deliveryBranchName(record.threadId, record.attempt.current),
    spec: record.spec,
    workspaceId: `delivery:${record.threadId}:${record.attempt.current}`,
    leaseId: coding.attemptId,
    allowedTools: ['workspace_agent_command'],
    artifactIds: record.spec.sources
      .map((source) => source.artifactId)
      .filter((id): id is string => Boolean(id)),
    instruction: coding.instruction,
    ...(coding.feedback ? { feedback: coding.feedback } : {}),
  };
}

export type ExecuteDeliveryAttempt = (
  record: DeliveryRecord,
  task: CodingTask,
  controller: AbortController,
  leaseId: string,
) => Promise<void>;

/**
 * 把编码 attempt 接入现有 BullMQ 队列，并以记录内租约做多实例互斥。
 * 状态先落 Redis 再入队；重启扫描会为无活跃任务的 coding 记录补投递；
 * 旧 Worker 使用过期的 leaseId 写回时会被 runAttempt 的校验拒绝。
 */
export class DeliveryAttemptDispatcher {
  private readonly active = new Map<
    string,
    { attemptId: string; controller: AbortController }
  >();
  private recoveryTimer?: NodeJS.Timeout;

  constructor(
    private readonly store: DeliveryStateStore,
    private readonly queue: ProductionWorkflowQueueService | undefined,
    private readonly executeAttempt: ExecuteDeliveryAttempt,
    private readonly logger: Logger,
  ) {}

  isQueueEnabled(): boolean {
    return Boolean(this.queue?.isEnabled());
  }

  initialize(options: { recover?: boolean } = {}): void {
    if (!this.queue) return;
    this.queue.registerDeliveryProcessor((job) => this.handleJob(job));
    if (!this.queue.isEnabled() || options.recover === false) return;
    void this.recoverPendingAttempts().catch((error) => {
      this.logger.warn(
        `delivery attempt recovery failed: ${asError(error).message}`,
      );
    });
    this.recoveryTimer = setInterval(() => {
      void this.recoverPendingAttempts().catch((error) => {
        this.logger.warn(
          `delivery attempt recovery failed: ${asError(error).message}`,
        );
      });
    }, DELIVERY_RECOVERY_INTERVAL_MS);
    this.recoveryTimer.unref?.();
  }

  shutdown(): void {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    this.recoveryTimer = undefined;
    for (const active of this.active.values()) active.controller.abort();
    this.active.clear();
  }

  abort(threadId: string, attemptId?: string): void {
    const active = this.active.get(threadId);
    if (active && (!attemptId || active.attemptId === attemptId)) {
      active.controller.abort();
    }
  }

  /**
   * 在 startAttempt 已保存 coding 状态后调用。jobId 可重复入队（BullMQ 去重）；
   * 如果队列在此进程不可用，返回 false 由调用方走本地降级。
   */
  async dispatch(record: DeliveryRecord, task: CodingTask): Promise<boolean> {
    if (!this.queue?.isEnabled() || !record.coding) return false;
    const attemptId = record.coding.attemptId;
    const recoveryCount = record.coding.recoveryCount ?? 0;
    const jobId = deliveryAttemptJobId(
      record.threadId,
      attemptId,
      recoveryCount,
    );
    await this.store.mutate(record.threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'coding' ||
        current.coding?.attemptId !== attemptId
      ) {
        return current;
      }
      return {
        ...current,
        coding: {
          ...current.coding,
          status: 'queued',
          dispatchMode: 'queue',
          jobId,
          instruction: task.instruction,
          ...(task.feedback ? { feedback: task.feedback } : {}),
        },
      };
    });
    const queued = await this.queue.enqueue({
      id: jobId,
      operation: 'delivery_attempt',
      threadId: record.threadId,
      userId: record.ownerUserId,
      ...(record.tenantId ? { tenantId: record.tenantId } : {}),
      attemptId,
      specDigest: record.spec.digest,
    });
    if (queued) {
      await this.store.mutate(record.threadId, (current) => {
        if (!current) throw new ConflictException('交付状态不存在。');
        if (
          current.status !== 'coding' ||
          current.coding?.attemptId !== attemptId
        ) {
          return current;
        }
        return {
          ...current,
          events: appendEvent(current.events, 'coding.queued', {
            attempt: record.attempt.current,
            attemptId,
            jobId,
          }),
        };
      });
    }
    return queued;
  }

  async markDispatchFailure(
    threadId: string,
    attemptId: string,
    message: string,
  ): Promise<void> {
    await this.store.mutate(threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'coding' ||
        current.coding?.attemptId !== attemptId
      ) {
        return current;
      }
      return {
        ...current,
        status: 'blocked',
        coding: {
          ...current.coding,
          status: 'failed',
          completedAt: new Date().toISOString(),
          error: message.slice(0, 2_000),
        },
        error: message.slice(0, 2_000),
        events: appendEvent(current.events, 'coding.dispatch_failed', {
          attempt: current.attempt.current,
          attemptId,
          error: message.slice(0, 500),
        }),
      };
    });
  }

  private async handleJob(job: DeliveryAttemptJob): Promise<void> {
    if (this.active.has(job.threadId)) return;
    const leaseId = randomUUID();
    const leaseOwner = `${process.pid}:${randomUUID()}`;
    let acquired: DeliveryRecord | null = null;
    let leaseBusy = false;
    await this.store.mutate(job.threadId, (current) => {
      if (!current) throw new ConflictException('交付状态不存在。');
      if (
        current.status !== 'coding' ||
        !current.coding ||
        current.coding.attemptId !== job.attemptId ||
        current.spec.digest !== job.specDigest
      ) {
        return current;
      }
      const leaseStillValid =
        Boolean(current.coding.leaseExpiresAt) &&
        (current.coding.leaseExpiresAt ?? 0) > Date.now() &&
        current.coding.leaseOwner !== leaseOwner;
      if (leaseStillValid) {
        leaseBusy = true;
        return current;
      }
      acquired = {
        ...current,
        coding: {
          ...current.coding,
          status: 'running',
          leaseId,
          leaseOwner,
          leaseExpiresAt: Date.now() + DELIVERY_LEASE_TTL_MS,
          heartbeatAt: new Date().toISOString(),
        },
      };
      return acquired;
    });
    if (!acquired) {
      if (leaseBusy) {
        throw new Error('delivery attempt lease is held by another worker');
      }
      return;
    }
    const record = acquired;
    const task = codingTaskFromRecord(record);
    if (!task) {
      throw new Error('delivery attempt is missing its persisted task input');
    }
    const controller = new AbortController();
    this.active.set(job.threadId, {
      attemptId: job.attemptId,
      controller,
    });
    const heartbeat = setInterval(() => {
      void this.heartbeat(job.threadId, job.attemptId, leaseId, controller);
    }, DELIVERY_HEARTBEAT_MS);
    heartbeat.unref?.();
    try {
      await this.executeAttempt(record, task, controller, leaseId);
    } catch (error) {
      this.logger.error(
        `delivery ${job.threadId} queued attempt failed: ${
          asError(error).message
        }`,
      );
    } finally {
      clearInterval(heartbeat);
      if (this.active.get(job.threadId)?.attemptId === job.attemptId) {
        this.active.delete(job.threadId);
      }
    }
  }

  private async heartbeat(
    threadId: string,
    attemptId: string,
    leaseId: string,
    controller: AbortController,
  ): Promise<void> {
    let lost = false;
    try {
      await this.store.mutate(threadId, (current) => {
        if (!current) throw new ConflictException('交付状态不存在。');
        if (
          current.status !== 'coding' ||
          current.coding?.attemptId !== attemptId ||
          current.coding.leaseId !== leaseId
        ) {
          lost = true;
          return current;
        }
        return {
          ...current,
          coding: {
            ...current.coding,
            leaseExpiresAt: Date.now() + DELIVERY_LEASE_TTL_MS,
            heartbeatAt: new Date().toISOString(),
          },
        };
      });
    } catch {
      lost = true;
    }
    if (lost) controller.abort();
  }

  /**
   * 启动/周期补偿：状态已落库但入队前宕机（无 jobId/队列 job 不存在）、
   * Worker 停止后租约过期的记录重新入队；同一 recoveryCount 的 jobId 幂等。
   */
  async recoverPendingAttempts(): Promise<number> {
    if (!this.queue?.isEnabled()) return 0;
    const threadIds = await this.store.listThreadIds();
    let recovered = 0;
    for (const threadId of threadIds) {
      if (this.active.has(threadId)) continue;
      const record = await this.store.get(threadId);
      if (!record || record.status !== 'coding' || !record.coding) continue;
      const coding = record.coding;
      if (coding.leaseExpiresAt && coding.leaseExpiresAt > Date.now()) {
        continue;
      }
      if (coding.jobId) {
        const state = await this.queue.jobState(coding.jobId).catch(() => null);
        if (
          state === 'waiting' ||
          state === 'active' ||
          state === 'delayed' ||
          state === 'prioritized'
        ) {
          continue;
        }
      }
      const recoveryCount = (coding.recoveryCount ?? 0) + 1;
      const jobId = deliveryAttemptJobId(
        threadId,
        coding.attemptId,
        recoveryCount,
      );
      const updated = await this.store.mutate(threadId, (current) => {
        if (!current) throw new ConflictException('交付状态不存在。');
        if (
          current.status !== 'coding' ||
          current.coding?.attemptId !== coding.attemptId
        ) {
          return current;
        }
        return {
          ...current,
          coding: {
            ...current.coding,
            recoveryCount,
            jobId,
            dispatchMode: 'queue',
            status: 'queued',
          },
          events: appendEvent(current.events, 'coding.recovered', {
            attempt: current.attempt.current,
            attemptId: current.coding.attemptId,
            recoveryCount,
            jobId,
          }),
        };
      });
      if (!updated || updated.status !== 'coding') continue;
      const queued = await this.queue.enqueue({
        id: jobId,
        operation: 'delivery_attempt',
        threadId,
        userId: record.ownerUserId,
        ...(record.tenantId ? { tenantId: record.tenantId } : {}),
        attemptId: coding.attemptId,
        specDigest: record.spec.digest,
      });
      if (queued) recovered += 1;
    }
    return recovered;
  }
}
