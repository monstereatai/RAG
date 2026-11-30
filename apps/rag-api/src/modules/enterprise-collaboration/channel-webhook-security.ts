import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * J03 — signature / replay guards for inbound channel webhooks.
 * Platform-specific crypto plugs into verifySignature; tests cover the policy.
 */
export function verifyHmacSha256Hex(input: {
  secret: string;
  body: string;
  signatureHex: string;
}): boolean {
  const digest = createHash('sha256')
    .update(`${input.secret}.${input.body}`)
    .digest('hex');
  const left = Buffer.from(digest, 'utf8');
  const right = Buffer.from(input.signatureHex, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function assertWebhookFreshness(input: {
  timestampMs: number;
  nowMs?: number;
  windowMs?: number;
}): void {
  const now = input.nowMs ?? Date.now();
  const windowMs = input.windowMs ?? 5 * 60_000;
  if (Math.abs(now - input.timestampMs) > windowMs) {
    throw new Error('webhook timestamp outside window');
  }
}

export class WebhookReplayGuard {
  private readonly seen = new Map<string, number>();

  constructor(private readonly ttlMs = 10 * 60_000) {}

  assertOnce(messageId: string, nowMs = Date.now()): void {
    for (const [key, expires] of this.seen) {
      if (expires <= nowMs) this.seen.delete(key);
    }
    const prev = this.seen.get(messageId);
    if (prev && prev > nowMs) {
      throw new Error('webhook replay rejected');
    }
    this.seen.set(messageId, nowMs + this.ttlMs);
  }
}

export function acceptThenEnqueue(input: {
  valid: boolean;
  enqueue: () => string;
}): { accepted: boolean; jobId?: string; reason?: string } {
  if (!input.valid) return { accepted: false, reason: 'invalid_event' };
  return { accepted: true, jobId: input.enqueue() };
}
