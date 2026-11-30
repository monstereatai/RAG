/**
 * O09.03 — lightweight quota probe for task enqueue / mid-run checks.
 * Callers pass current counters; this helper only decides allow vs defer.
 */
export interface EnqueueQuotaSnapshot {
  requestCount: number;
  requestLimit: number;
  budgetUsedCents?: number;
  budgetLimitCents?: number;
  windowRemainingMs?: number;
}

export interface EnqueueQuotaDecision {
  allowed: boolean;
  reason?: 'rate' | 'budget';
  retryAfterSeconds?: number;
}

export function decideEnqueueQuota(
  snapshot: EnqueueQuotaSnapshot,
): EnqueueQuotaDecision {
  if (snapshot.requestCount >= snapshot.requestLimit) {
    return {
      allowed: false,
      reason: 'rate',
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((snapshot.windowRemainingMs ?? 60_000) / 1000),
      ),
    };
  }
  const budgetLimit = snapshot.budgetLimitCents ?? 0;
  if (
    budgetLimit > 0 &&
    (snapshot.budgetUsedCents ?? 0) >= budgetLimit
  ) {
    return {
      allowed: false,
      reason: 'budget',
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((snapshot.windowRemainingMs ?? 3_600_000) / 1000),
      ),
    };
  }
  return { allowed: true };
}
