import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisProvider } from '../../../providers/redis/redis.provider';
import type { DeliveryRecord } from './delivery.types';

const KEY_PREFIX = 'production:delivery:';
const LOCK_RETRY_MS = 50;
const LOCK_ATTEMPTS = 60;
const LOCK_TTL_SECONDS = 30;

/**
 * 交付控制面的持久状态。沿用 Redis，不新增数据库表；没有 Redis 时使用与
 * LangGraph MemorySaver 一致的进程内回退，生产多实例部署必须启用 Redis。
 */
@Injectable()
export class DeliveryStateStore {
  private readonly memory = new Map<string, string>();
  private readonly serial = new Map<string, Promise<unknown>>();

  constructor(private readonly redis: RedisProvider) {}

  private key(threadId: string) {
    return `${KEY_PREFIX}${threadId}`;
  }

  private parse(raw: string | null): DeliveryRecord | null {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as DeliveryRecord;
    } catch {
      throw new ConflictException('交付状态已损坏，无法继续读取。');
    }
  }

  async get(threadId: string): Promise<DeliveryRecord | null> {
    const raw = this.redis.isEnabled()
      ? await this.redis.getRequired(this.key(threadId))
      : (this.memory.get(this.key(threadId)) ?? null);
    return this.parse(raw);
  }

  /** 启动恢复扫描需要枚举所有 thread；仅用于 delivery key 前缀。 */
  async listThreadIds(): Promise<string[]> {
    if (this.redis.isEnabled()) {
      const keys = await this.redis.scan(`${KEY_PREFIX}*`);
      return keys
        .filter((key) => !key.startsWith(`${KEY_PREFIX}lock:`))
        .map((key) => key.slice(KEY_PREFIX.length))
        .filter(Boolean);
    }
    return [...this.memory.keys()]
      .filter((key) => key.startsWith(KEY_PREFIX) && !key.includes(':lock:'))
      .map((key) => key.slice(KEY_PREFIX.length));
  }

  async mutate(
    threadId: string,
    updater: (current: DeliveryRecord | null) => DeliveryRecord,
  ): Promise<DeliveryRecord> {
    return this.serialize(threadId, async () => {
      const run = async () => {
        const current = await this.get(threadId);
        const next = updater(current);
        next.updatedAt = new Date().toISOString();
        const raw = JSON.stringify(next);
        if (this.redis.isEnabled()) {
          await this.redis.setRequiredOrThrow(this.key(threadId), raw);
        } else {
          this.memory.set(this.key(threadId), raw);
        }
        return next;
      };
      if (!this.redis.isEnabled()) return run();

      const lockKey = `${KEY_PREFIX}lock:${threadId}`;
      const token = randomUUID();
      for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
        const acquired = await this.redis.setIfAbsent(
          lockKey,
          token,
          LOCK_TTL_SECONDS,
        );
        if (acquired) {
          try {
            return await run();
          } finally {
            await this.redis.releaseLock(lockKey, token);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      }
      throw new ConflictException('交付状态正在被其他请求更新，请稍后重试。');
    });
  }

  /** 同进程内先将同一 thread 的更新串行化，避免同步读写交错。 */
  private serialize<T>(threadId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.serial.get(threadId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.serial.set(threadId, tail);
    void tail.finally(() => {
      if (this.serial.get(threadId) === tail) this.serial.delete(threadId);
    });
    return run;
  }
}
