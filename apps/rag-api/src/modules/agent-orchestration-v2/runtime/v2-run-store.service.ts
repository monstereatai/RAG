import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { RedisProvider } from '../../../providers/redis/redis.provider';
import type {
  V2ActorContext,
  V2RunRecord,
} from '../contracts/orchestration-v2.types';

const RUN_TTL_SECONDS = 60 * 60 * 24 * 90;

@Injectable()
export class V2RunStoreService {
  private readonly saveQueues = new Map<string, Promise<void>>();

  constructor(private readonly redis: RedisProvider) {}

  async create(run: V2RunRecord): Promise<void> {
    this.requireRedis();
    for (const taskState of Object.values(run.taskStates)) {
      await this.redis.setRequiredOrThrow(
        this.taskKey(run.runId, taskState.task.taskId),
        JSON.stringify(taskState),
        RUN_TTL_SECONDS,
      );
    }
    await this.redis.setRequiredOrThrow(
      this.planKey(run.plan.planId),
      JSON.stringify(run.plan),
      RUN_TTL_SECONDS,
    );
    await this.redis.setRequiredOrThrow(
      this.checkpointKey(run.runId),
      JSON.stringify(run),
      RUN_TTL_SECONDS,
    );
    const created = await this.redis.setIfAbsentRequired(
      this.runKey(run.runId),
      JSON.stringify(run),
      RUN_TTL_SECONDS,
    );
    if (!created) throw new ConflictException('V2 Run ID 已存在');
  }

  async save(run: V2RunRecord): Promise<void> {
    const previous = this.saveQueues.get(run.runId) ?? Promise.resolve();
    const write = previous.catch(() => undefined).then(() => this.persist(run));
    this.saveQueues.set(run.runId, write);
    try {
      await write;
    } finally {
      if (this.saveQueues.get(run.runId) === write)
        this.saveQueues.delete(run.runId);
    }
  }

  private async persist(run: V2RunRecord): Promise<void> {
    this.requireRedis();
    run.updatedAt = new Date().toISOString();
    const serialized = JSON.stringify(run);
    await this.redis.setRequiredOrThrow(
      this.planKey(run.plan.planId),
      JSON.stringify(run.plan),
      RUN_TTL_SECONDS,
    );
    for (const taskState of Object.values(run.taskStates)) {
      await this.redis.setRequiredOrThrow(
        this.taskKey(run.runId, taskState.task.taskId),
        JSON.stringify(taskState),
        RUN_TTL_SECONDS,
      );
    }
    await this.redis.setRequiredOrThrow(
      this.checkpointKey(run.runId),
      serialized,
      RUN_TTL_SECONDS,
    );
    await this.redis.setRequiredOrThrow(
      this.runKey(run.runId),
      serialized,
      RUN_TTL_SECONDS,
    );
  }

  async get(runId: string, actor?: V2ActorContext): Promise<V2RunRecord> {
    this.requireRedis();
    const raw = await this.redis.getRequired(this.runKey(runId));
    if (!raw) throw new NotFoundException('V2 Run 不存在');
    let run: V2RunRecord;
    try {
      run = JSON.parse(raw) as V2RunRecord;
    } catch {
      throw new ConflictException('V2 Run 状态损坏，拒绝读取或恢复');
    }
    if (run.entryVersion !== 'v2' || run.runId !== runId || !run.plan?.planId) {
      throw new ConflictException('V2 Run 身份或版本不匹配');
    }
    if (
      actor &&
      (run.userId !== actor.userId || run.tenantId !== actor.tenantId)
    ) {
      throw new NotFoundException('V2 Run 不存在');
    }
    return run;
  }

  async acquireRunLock(
    runId: string,
    ttlSeconds: number,
  ): Promise<string | null> {
    this.requireRedis();
    const token = randomUUID();
    const acquired = await this.redis.setIfAbsentRequired(
      this.lockKey(runId),
      token,
      ttlSeconds,
    );
    return acquired ? token : null;
  }

  async releaseRunLock(runId: string, token: string): Promise<void> {
    if (!this.redis.isEnabled()) return;
    await this.redis.compareAndDeleteRequired(this.lockKey(runId), token);
  }

  async renewRunLock(
    runId: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    this.requireRedis();
    return this.redis.compareAndExpireRequired(
      this.lockKey(runId),
      token,
      ttlSeconds,
    );
  }

  async requestCancellation(runId: string, reason: string): Promise<void> {
    this.requireRedis();
    await this.redis.setRequiredOrThrow(
      this.cancelKey(runId),
      reason.slice(0, 500),
      60 * 60 * 24,
    );
  }

  async cancellationReason(runId: string): Promise<string | null> {
    this.requireRedis();
    return this.redis.getRequired(this.cancelKey(runId));
  }

  async clearCancellation(runId: string): Promise<void> {
    this.requireRedis();
    await this.redis.delRequired(this.cancelKey(runId));
  }

  idempotencyKey(actor: V2ActorContext, key: string): string {
    return `agent:v2:idempotency:${createHash('sha256')
      .update(`${actor.tenantId}:${actor.userId}:${key}`)
      .digest('hex')}`;
  }

  async lookupIdempotency(
    actor: V2ActorContext,
    key: string,
    requestHash: string,
  ): Promise<string | null> {
    this.requireRedis();
    const redisKey = this.idempotencyKey(actor, key);
    const raw = await this.redis.getRequired(redisKey);
    if (!raw) return null;
    let record: { runId?: string; requestHash?: string };
    try {
      record = JSON.parse(raw) as { runId?: string; requestHash?: string };
    } catch {
      throw new ConflictException('V2 幂等记录损坏');
    }
    if (record.requestHash !== requestHash || !record.runId) {
      throw new ConflictException('idempotencyKey 已用于不同的 V2 请求');
    }
    return record.runId;
  }

  async claimIdempotency(
    actor: V2ActorContext,
    key: string,
    requestHash: string,
    runId: string,
  ): Promise<boolean> {
    this.requireRedis();
    const redisKey = this.idempotencyKey(actor, key);
    const value = JSON.stringify({ runId, requestHash });
    const claimed = await this.redis.setIfAbsentRequired(redisKey, value, 120);
    if (claimed) return true;
    const existing = await this.lookupIdempotency(actor, key, requestHash);
    if (existing === runId) return true;
    return false;
  }

  async finalizeIdempotency(
    actor: V2ActorContext,
    key: string,
    requestHash: string,
    runId: string,
  ): Promise<void> {
    this.requireRedis();
    const redisKey = this.idempotencyKey(actor, key);
    const raw = await this.redis.getRequired(redisKey);
    if (!raw) throw new ConflictException('V2 幂等声明已过期');
    const record = JSON.parse(raw) as { runId?: string; requestHash?: string };
    if (record.runId !== runId || record.requestHash !== requestHash) {
      throw new ConflictException('V2 幂等声明不匹配');
    }
    await this.redis.setRequiredOrThrow(redisKey, raw, RUN_TTL_SECONDS);
  }

  async releaseIdempotency(
    actor: V2ActorContext,
    key: string,
    runId: string,
  ): Promise<void> {
    this.requireRedis();
    const redisKey = this.idempotencyKey(actor, key);
    const raw = await this.redis.getRequired(redisKey);
    if (!raw) return;
    let record: { runId?: string };
    try {
      record = JSON.parse(raw) as { runId?: string };
    } catch {
      throw new ConflictException('V2 幂等记录损坏');
    }
    if (record.runId === runId) {
      await this.redis.compareAndDeleteRequired(redisKey, raw);
    }
  }

  private requireRedis(): void {
    if (!this.redis.isEnabled())
      throw new Error('V2 Agent Runtime 需要可用的 Redis');
  }

  private runKey(runId: string) {
    return `agent:v2:run:${runId}`;
  }

  private planKey(planId: string) {
    return `agent:v2:plan:${planId}`;
  }

  private taskKey(runId: string, taskId: string) {
    return `agent:v2:task:${runId}:${taskId}`;
  }

  private checkpointKey(runId: string) {
    return `agent:v2:checkpoint:${runId}`;
  }

  private lockKey(runId: string) {
    return `agent:v2:lock:${runId}`;
  }

  private cancelKey(runId: string) {
    return `agent:v2:cancel:${runId}`;
  }
}
