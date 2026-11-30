/**
 * J14 — outbound channel delivery outbox (retry delivery only, never re-exec business).
 */

export type OutboxDeliveryStatus =
  | 'sending'
  | 'success'
  | 'failed'
  | 'unknown'
  | 'dead';

export interface OutboxRecord {
  idempotencyKey: string;
  businessReceiptId: string;
  channel: string;
  payloadHash: string;
  status: OutboxDeliveryStatus;
  externalMessageId?: string;
  attempts: number;
  nextAttemptAt?: string;
  lastError?: string;
}

export interface OutboxRetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_OUTBOX_RETRY: OutboxRetryPolicy = {
  maxAttempts: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

export class ChannelDeliveryOutbox {
  private readonly records = new Map<string, OutboxRecord>();

  enqueue(input: {
    idempotencyKey: string;
    businessReceiptId: string;
    channel: string;
    payloadHash: string;
  }): OutboxRecord {
    const existing = this.records.get(input.idempotencyKey);
    if (existing) return existing;
    const record: OutboxRecord = {
      ...input,
      status: 'sending',
      attempts: 0,
    };
    this.records.set(input.idempotencyKey, record);
    return record;
  }

  markSuccess(idempotencyKey: string, externalMessageId: string): OutboxRecord {
    const record = this.require(idempotencyKey);
    record.status = 'success';
    record.externalMessageId = externalMessageId;
    record.lastError = undefined;
    return record;
  }

  markUnknown(idempotencyKey: string, reason: string): OutboxRecord {
    const record = this.require(idempotencyKey);
    record.status = 'unknown';
    record.lastError = reason;
    return record;
  }

  /**
   * Rate-limit / timeout failures bump attempts; business side stays done.
   * Does not re-run business write — only schedules delivery retry.
   */
  scheduleRetry(
    idempotencyKey: string,
    error: { code: 'rate_limited' | 'timeout' | 'unavailable' | string },
    policy: OutboxRetryPolicy = DEFAULT_OUTBOX_RETRY,
    nowMs = Date.now(),
  ): OutboxRecord {
    const record = this.require(idempotencyKey);
    record.attempts += 1;
    record.lastError = error.code;
    if (record.attempts >= policy.maxAttempts) {
      record.status = 'dead';
      record.nextAttemptAt = undefined;
      return record;
    }
    const delay = Math.min(
      policy.maxDelayMs,
      policy.baseDelayMs * 2 ** (record.attempts - 1),
    );
    const jitter =
      error.code === 'rate_limited' ? Math.floor(delay * 0.5) : 0;
    record.status = 'failed';
    record.nextAttemptAt = new Date(nowMs + delay + jitter).toISOString();
    return record;
  }

  manualResend(idempotencyKey: string): OutboxRecord {
    const record = this.require(idempotencyKey);
    if (record.status === 'success') return record;
    record.status = 'sending';
    record.nextAttemptAt = undefined;
    return record;
  }

  get(idempotencyKey: string): OutboxRecord | undefined {
    return this.records.get(idempotencyKey);
  }

  private require(idempotencyKey: string): OutboxRecord {
    const record = this.records.get(idempotencyKey);
    if (!record) throw new Error('outbox_missing');
    return record;
  }
}
