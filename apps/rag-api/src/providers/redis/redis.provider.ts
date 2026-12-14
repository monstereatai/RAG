import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/**
 * Redis Provider
 *
 * 提供基础的 KV 缓存读写与删除能力。
 * 若连接失败或未配置 Redis，会自动禁用，不阻断系统启动。
 */
@Injectable()
export class RedisProvider implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisProvider.name);
  private client!: Redis;
  private enabled = false;
  private configured = false;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const url = this.config.get<string>('redis.url');
    if (!url) {
      this.logger.warn('Redis URL is not configured. Redis cache is disabled.');
      return;
    }
    this.configured = true;

    try {
      this.client = new Redis(url, {
        maxRetriesPerRequest: 3,
        connectTimeout: 5000,
        retryStrategy(times) {
          if (times > 3) {
            return null; // 停止重试，防止阻塞
          }
          return Math.min(times * 100, 2000);
        },
      });

      this.client.on('connect', () => {
        this.enabled = true;
        this.logger.log(`Redis connected successfully.`);
      });

      this.client.on('error', (err) => {
        this.logger.warn(`Redis connection error: ${err.message}`);
        this.enabled = false;
      });
    } catch (err) {
      this.logger.warn(
        `Redis initialization failed: ${(err as Error).message}`,
      );
      this.enabled = false;
    }
  }

  onModuleDestroy() {
    if (this.client) {
      this.client.disconnect();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isConfigured(): boolean {
    return this.configured;
  }

  /**
   * 读取缓存
   */
  async get(key: string): Promise<string | null> {
    if (!this.enabled) return null;
    try {
      return await this.client.get(key);
    } catch (err) {
      this.logger.warn(
        `Redis GET failed for key=${key}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** 读取持久化状态的严格版本；命令失败不能被伪装成“没有数据”。 */
  async getRequired(key: string): Promise<string | null> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      return await this.client.get(key);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Atomically updates a durable value only if it still matches the value read by the caller. */
  async compareAndSetRequired(
    key: string,
    expectedValue: string | null,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const updated = await this.client.eval(
        "local current = redis.call('get', KEYS[1]); if (ARGV[1] == '1' and current == false) or (ARGV[1] == '0' and current == ARGV[2]) then redis.call('set', KEYS[1], ARGV[3], 'EX', ARGV[4]); return 1 end; return 0",
        1,
        key,
        expectedValue === null ? '1' : '0',
        expectedValue ?? '',
        value,
        String(Math.max(1, Math.trunc(ttlSeconds))),
      );
      return Number(updated) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** 单调递增的严格计数，用于生成分布式租约 fencing token。 */
  async incrementRequired(key: string): Promise<number> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      return Number(await this.client.incr(key));
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async setRequiredOrThrow(
    key: string,
    value: string,
    ttlSeconds?: number,
  ): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      if (ttlSeconds) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async setIfAbsentRequired(
    key: string,
    value: string,
    ttlSeconds?: number,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = ttlSeconds
        ? await this.client.set(key, value, 'EX', ttlSeconds, 'NX')
        : await this.client.set(key, value, 'NX');
      return result === 'OK';
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Persist the running state and its expiring active lease in one transaction. */
  async acquireDurableExecutionRequired(
    legacyKey: string,
    stateKey: string,
    leaseKey: string,
    runningMarker: string,
    leaseSeconds: number,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "if redis.call('exists', KEYS[1]) == 0 and redis.call('exists', KEYS[2]) == 0 and redis.call('exists', KEYS[3]) == 0 then redis.call('set', KEYS[2], ARGV[1]); redis.call('set', KEYS[3], ARGV[1], 'EX', ARGV[2]); return 1 end; return 0",
        3,
        legacyKey,
        stateKey,
        leaseKey,
        runningMarker,
        String(Math.max(1, Math.trunc(leaseSeconds))),
      );
      return Number(result) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async compareAndDeleteRequired(
    key: string,
    expectedValue: string,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const deleted = await this.client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        key,
        expectedValue,
      );
      return Number(deleted) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async compareAndExpireRequired(
    key: string,
    expectedValue: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const renewed = await this.client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('expire', KEYS[1], ARGV[2]) else return 0 end",
        1,
        key,
        expectedValue,
        String(Math.max(1, Math.trunc(ttlSeconds))),
      );
      return Number(renewed) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Transition a state only while its matching active lease is still held. */
  async compareAndTransitionWithLeaseRequired(
    stateKey: string,
    leaseKey: string,
    expectedState: string,
    expectedLease: string,
    nextState: string,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] and redis.call('get', KEYS[2]) == ARGV[2] then redis.call('set', KEYS[1], ARGV[3]); redis.call('del', KEYS[2]); return 1 end; return 0",
        2,
        stateKey,
        leaseKey,
        expectedState,
        expectedLease,
        nextState,
      );
      return Number(result) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Atomically persist a durable terminal state and a time-limited result payload. */
  async compareAndTransitionWithLeaseAndResultRequired(
    stateKey: string,
    leaseKey: string,
    resultKey: string,
    expectedState: string,
    expectedLease: string,
    nextState: string,
    resultValue: string,
    resultTtlSeconds: number,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] and redis.call('get', KEYS[2]) == ARGV[2] then redis.call('set', KEYS[1], ARGV[3]); redis.call('set', KEYS[3], ARGV[4], 'EX', ARGV[5]); redis.call('del', KEYS[2]); return 1 end; return 0",
        3,
        stateKey,
        leaseKey,
        resultKey,
        expectedState,
        expectedLease,
        nextState,
        resultValue,
        String(Math.max(1, Math.trunc(resultTtlSeconds))),
      );
      return Number(result) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** CAS a state after its active lease has expired; never changes a live lease. */
  async compareAndSetWithLeaseMissingRequired(
    stateKey: string,
    leaseKey: string,
    receiptKey: string,
    expectedState: string,
    nextState: string,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] and redis.call('exists', KEYS[2]) == 0 and redis.call('exists', KEYS[3]) == 0 then redis.call('set', KEYS[1], ARGV[2]); return 1 end; return 0",
        3,
        stateKey,
        leaseKey,
        receiptKey,
        expectedState,
        nextState,
      );
      return Number(result) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Write a terminal marker only while both state and lease are absent. */
  async setStateIfMissingWithLeaseMissingRequired(
    stateKey: string,
    leaseKey: string,
    receiptKey: string,
    nextState: string,
  ): Promise<boolean> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "if redis.call('exists', KEYS[1]) == 0 and redis.call('exists', KEYS[2]) == 0 and redis.call('exists', KEYS[3]) == 0 then redis.call('set', KEYS[1], ARGV[1]); return 1 end; return 0",
        3,
        stateKey,
        leaseKey,
        receiptKey,
        nextState,
      );
      return Number(result) === 1;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Delete a matching expired state and write its release receipt atomically. */
  async compareAndDeleteWithReceiptAndLeaseMissingRequired(
    stateKey: string,
    expectedState: string,
    leaseKey: string,
    receiptKey: string,
    receiptValue: string,
  ): Promise<'applied' | 'already_applied' | 'mismatch'> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "local current = redis.call('get', KEYS[1]); local lease = redis.call('exists', KEYS[2]); local receipt = redis.call('get', KEYS[3]); if current == ARGV[1] and lease == 0 and not receipt then redis.call('del', KEYS[1]); redis.call('set', KEYS[3], ARGV[2]); return 1 end; if not current and lease == 0 and receipt == ARGV[2] then return 2 end; return 0",
        3,
        stateKey,
        leaseKey,
        receiptKey,
        expectedState,
        receiptValue,
      );
      if (Number(result) === 1) return 'applied';
      if (Number(result) === 2) return 'already_applied';
      return 'mismatch';
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Write a release receipt only while state and lease are both absent. */
  async setReceiptIfStateAndLeaseMissingRequired(
    stateKey: string,
    leaseKey: string,
    receiptKey: string,
    receiptValue: string,
  ): Promise<'applied' | 'already_applied' | 'mismatch'> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const result = await this.client.eval(
        "local state = redis.call('exists', KEYS[1]); local lease = redis.call('exists', KEYS[2]); local receipt = redis.call('get', KEYS[3]); if state == 0 and lease == 0 and not receipt then redis.call('set', KEYS[3], ARGV[1]); return 1 end; if state == 0 and lease == 0 and receipt == ARGV[1] then return 2 end; return 0",
        3,
        stateKey,
        leaseKey,
        receiptKey,
        receiptValue,
      );
      if (Number(result) === 1) return 'applied';
      if (Number(result) === 2) return 'already_applied';
      return 'mismatch';
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /** Atomic checkpoint publication. TTL=0 means durable until explicit deletion. */
  async commitCheckpointRequired(input: {
    threadId: string;
    checkpointId: string;
    checkpointJson: string;
    metadataJson: string;
    timestampMs: number;
    ttlSeconds: number;
  }): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    if (!Number.isFinite(input.timestampMs) || input.ttlSeconds < 0 || !Number.isInteger(input.ttlSeconds)) {
      throw new Error('invalid checkpoint timestamp or TTL');
    }
    const script = `
      local ttl = tonumber(ARGV[4])
      local function put(key, val)
        if ttl > 0 then redis.call('SET', key, val, 'EX', ttl)
        else redis.call('SET', key, val); redis.call('PERSIST', key) end
      end
      -- Redis Lua is atomic against other clients, but is NOT a rollback transaction.
      -- Reject corrupt key types/index pointers before any write takes place.
      local indexType = redis.call('TYPE', KEYS[4]).ok
      local pointerType = redis.call('TYPE', KEYS[3]).ok
      if indexType ~= 'none' and indexType ~= 'zset' then
        return redis.error_reply('checkpoint index key has unexpected type')
      end
      if pointerType ~= 'none' and pointerType ~= 'string' then
        return redis.error_reply('checkpoint latest pointer has unexpected type')
      end
      local latest = redis.call('GET', KEYS[3])
      local oldScore = latest and redis.call('ZSCORE', KEYS[4], latest)
      if latest and not oldScore then
        return redis.error_reply('checkpoint latest pointer is not indexed')
      end
      put(KEYS[1], ARGV[1])
      put(KEYS[2], ARGV[2])
      redis.call('ZADD', KEYS[4], tonumber(ARGV[3]), ARGV[5])
      if ttl > 0 then redis.call('EXPIRE', KEYS[4], ttl)
      else redis.call('PERSIST', KEYS[4]) end
      if not oldScore or tonumber(ARGV[3]) >= tonumber(oldScore) then
        put(KEYS[3], ARGV[5])
      end
      return 1
    `;
    try {
      await this.client.eval(script, 4,
        `checkpoint:${input.threadId}:${input.checkpointId}`,
        `checkpoint:metadata:${input.threadId}:${input.checkpointId}`,
        `checkpoint:latest:${input.threadId}`,
        `thread:${input.threadId}`,
        input.checkpointJson, input.metadataJson,
        String(input.timestampMs), String(input.ttlSeconds), input.checkpointId,
      );
    } catch (err) { this.enabled = false; throw err; }
  }

  /** Pending writes for one LangGraph task are either all visible or absent. */
  async commitCheckpointWritesRequired(input: {
    threadId: string;
    checkpointId: string;
    taskId: string;
    entries: string[];
    ttlSeconds: number;
  }): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    if (input.entries.length === 0) return;
    if (input.ttlSeconds < 0 || !Number.isInteger(input.ttlSeconds)) throw new Error('invalid checkpoint TTL');
    const keys = input.entries.map((_, idx) =>
      `writes:${input.threadId}:${input.checkpointId}:${input.taskId}:${idx}`);
    const script = `
      local ttl = tonumber(ARGV[1])
      for i = 1, #KEYS do
        if ttl > 0 then redis.call('SET', KEYS[i], ARGV[i + 1], 'EX', ttl)
        else redis.call('SET', KEYS[i], ARGV[i + 1]); redis.call('PERSIST', KEYS[i]) end
      end
      return #KEYS
    `;
    try {
      await this.client.eval(script, keys.length, ...keys,
        String(input.ttlSeconds), ...input.entries);
    } catch (err) { this.enabled = false; throw err; }
  }

  async zrangeRequired(
    key: string,
    start: number,
    stop: number,
    direction?: 'REV',
  ): Promise<string[]> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      return direction === 'REV'
        ? await this.client.zrange(key, start, stop, 'REV')
        : await this.client.zrange(key, start, stop);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async zaddRequired(
    key: string,
    score: number,
    member: string,
  ): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      await this.client.zadd(key, score, member);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async zremRequired(key: string, ...members: string[]): Promise<number> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    if (members.length === 0) return 0;
    try {
      return await this.client.zrem(key, ...members);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async delRequired(key: string): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      await this.client.del(key);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async saddRequired(key: string, ...members: string[]): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      if (members.length) await this.client.sadd(key, ...members);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async smembersRequired(key: string): Promise<string[]> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      return await this.client.smembers(key);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async sremRequired(key: string, ...members: string[]): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      if (members.length) await this.client.srem(key, ...members);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async expireRequired(key: string, seconds: number): Promise<void> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      await this.client.expire(key, seconds);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  async keysRequired(pattern: string): Promise<string[]> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      return await this.client.keys(pattern);
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }

  /**
   * 读取并删除（GETDEL，Redis >= 6.2），用于激活 token / 验证码等
   * 「一次性消费」场景：读取即删除，避免二次使用。
   * 服务端版本过低不支持 GETDEL 时使用 Lua 原子读删；不能降级为分离的
   * GET + DEL，否则并发请求可能重复消费一次性 token。Redis 不可用返回 null，
   * 由调用方按「token 不存在」处理。
   */
  async getdel(key: string): Promise<string | null> {
    if (!this.enabled) return null;
    try {
      return await this.client.getdel(key);
    } catch (err) {
      this.logger.warn(
        `Redis GETDEL failed for key=${key}: ${(err as Error).message}`,
      );
      try {
        return (await this.client.eval(
          "local value = redis.call('get', KEYS[1]); if value then redis.call('del', KEYS[1]); end; return value",
          1,
          key,
        )) as string | null;
      } catch (fallbackErr) {
        this.logger.warn(
          `Redis GET+DEL fallback failed for key=${key}: ${(fallbackErr as Error).message}`,
        );
        return null;
      }
    }
  }

  /**
   * 写入缓存（支持 TTL 过期时间）
   */
  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.enabled) return;
    try {
      if (ttlSeconds) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
    } catch (err) {
      this.logger.warn(
        `Redis SET failed for key=${key}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * 写入一个安全边界要求必须成功的 key。
   * 普通缓存可以容忍 Redis 故障，但一次性票据和幂等完成标记不能在
   * “调用已经发生、结果却没有落盘”时继续宣称成功。
   */
  async setRequired(
    key: string,
    value: string,
    ttlSeconds?: number,
  ): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      if (ttlSeconds) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `Redis required SET failed for key=${key}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Redis 原子固定窗口计数。用于租户级限流与成本预算，返回当前计数和窗口剩余毫秒数。
   * Redis 不可用时返回 null，由上层按生产 fail-closed／开发降级策略处理。
   */
  async incrementWindow(
    key: string,
    ttlMs: number,
    amount = 1,
  ): Promise<{ value: number; ttlMs: number } | null> {
    if (!this.enabled) return null;
    try {
      const result = (await this.client.eval(
        "local value = redis.call('incrby', KEYS[1], ARGV[1]); if value == tonumber(ARGV[1]) then redis.call('pexpire', KEYS[1], ARGV[2]); end; return {value, redis.call('pttl', KEYS[1])}",
        1,
        key,
        String(amount),
        String(Math.max(1, Math.trunc(ttlMs))),
      )) as [number | string, number | string];
      return { value: Number(result[0]), ttlMs: Number(result[1]) };
    } catch (err) {
      this.logger.warn(
        `Redis INCR window failed for key=${key}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * 在固定窗口内原子预留额度。超出 limit 时不修改计数，避免“拒绝请求仍消耗预算”。
   * Redis 不可用返回 null，由上层按生产 fail-closed／开发降级策略处理。
   */
  async reserveWindow(
    key: string,
    ttlMs: number,
    amount: number,
    limit: number,
  ): Promise<{ allowed: boolean; value: number; ttlMs: number } | null> {
    if (!this.enabled) return null;
    try {
      const result = (await this.client.eval(
        "local current = tonumber(redis.call('get', KEYS[1]) or '0'); local amount = tonumber(ARGV[1]); local limit = tonumber(ARGV[2]); local ttl = redis.call('pttl', KEYS[1]); if current + amount > limit then return {0, current, ttl}; end; local value = redis.call('incrby', KEYS[1], ARGV[1]); if current == 0 then redis.call('pexpire', KEYS[1], ARGV[3]); ttl = tonumber(ARGV[3]); else ttl = redis.call('pttl', KEYS[1]); end; return {1, value, ttl}",
        1,
        key,
        String(Math.max(1, Math.trunc(amount))),
        String(Math.max(0, Math.trunc(limit))),
        String(Math.max(1, Math.trunc(ttlMs))),
      )) as [number | string, number | string, number | string];
      return {
        allowed: Number(result[0]) === 1,
        value: Number(result[1]),
        ttlMs: Number(result[2]),
      };
    } catch (err) {
      this.logger.warn(
        `Redis RESERVE window failed for key=${key}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * 仅在 key 不存在时写入，用于跨实例任务锁；调用方可在未取得锁时跳过本轮非关键任务。
   */
  async setIfAbsent(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
      return result === 'OK';
    } catch (err) {
      this.logger.warn(
        `Redis SET NX failed for key=${key}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /**
   * 删除缓存
   */
  async del(key: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.client.del(key);
    } catch (err) {
      this.logger.warn(
        `Redis DEL failed for key=${key}: ${(err as Error).message}`,
      );
    }
  }

  /** 仅删除自己持有的锁，避免租约过期后误删其他实例的新锁。 */
  async releaseLock(key: string, value: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.client.eval(
        'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
        1,
        key,
        value,
      );
    } catch (err) {
      this.logger.warn(
        `Redis release lock failed for key=${key}: ${(err as Error).message}`,
      );
    }
  }

  /** 仅在仍由当前实例持有时续租，避免长任务超过租约后被另一实例并行推进。 */
  async renewLock(
    key: string,
    value: string,
    seconds: number,
  ): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      const result = await this.client.eval(
        'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("expire", KEYS[1], ARGV[2]) else return 0 end',
        1,
        key,
        value,
        String(seconds),
      );
      return Number(result) === 1;
    } catch (err) {
      this.logger.warn(
        `Redis renew lock failed for key=${key}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  async zrange(
    key: string,
    start: number,
    stop: number,
    direction?: 'REV',
  ): Promise<string[]> {
    if (!this.enabled) return [];
    try {
      if (direction === 'REV') {
        return await this.client.zrange(key, start, stop, 'REV');
      }
      return await this.client.zrange(key, start, stop);
    } catch (err) {
      this.logger.warn(
        `Redis ZRANGE failed for key=${key}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  async zadd(key: string, score: number, member: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.client.zadd(key, score, member);
    } catch (err) {
      this.logger.warn(
        `Redis ZADD failed for key=${key}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * 设置 key 过期时间（秒）
   */
  async expire(key: string, seconds: number): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.client.expire(key, seconds);
    } catch (err) {
      this.logger.warn(
        `Redis EXPIRE failed for key=${key}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * 删除并返回有序集合中指定排名范围的成员
   */
  async zremrangebyrank(
    key: string,
    start: number,
    stop: number,
  ): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.client.zremrangebyrank(key, start, stop);
    } catch (err) {
      this.logger.warn(
        `Redis ZREMRANGEBYRANK failed for key=${key}: ${(err as Error).message}`,
      );
    }
  }

  async keys(pattern: string): Promise<string[]> {
    if (!this.enabled) return [];
    try {
      return await this.client.keys(pattern);
    } catch (err) {
      this.logger.warn(
        `Redis KEYS failed for pattern=${pattern}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  /**
   * 使用 SCAN 分批遍历键，避免在生产 Redis 上执行阻塞性的 KEYS。
   */
  async scan(pattern: string): Promise<string[]> {
    if (!this.enabled) return [];
    try {
      const matched: string[] = [];
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.client.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          500,
        );
        cursor = nextCursor;
        matched.push(...keys);
      } while (cursor !== '0');
      return matched;
    } catch (err) {
      this.logger.warn(
        `Redis SCAN failed for pattern=${pattern}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  /** 与 scan 相同但保留错误语义，持久化恢复不能把 Redis 故障当成空队列。 */
  async scanRequired(pattern: string): Promise<string[]> {
    if (!this.enabled) throw new Error('Redis is unavailable');
    try {
      const matched: string[] = [];
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.client.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          500,
        );
        cursor = nextCursor;
        matched.push(...keys);
      } while (cursor !== '0');
      return matched;
    } catch (err) {
      this.enabled = false;
      throw err;
    }
  }
}
