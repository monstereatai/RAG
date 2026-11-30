import { decideEnqueueQuota } from './enqueue-quota';

describe('enqueue-quota (O09.03)', () => {
  it('defers when rate or budget is exhausted', () => {
    expect(
      decideEnqueueQuota({
        requestCount: 10,
        requestLimit: 10,
        windowRemainingMs: 15_000,
      }),
    ).toEqual({
      allowed: false,
      reason: 'rate',
      retryAfterSeconds: 15,
    });

    expect(
      decideEnqueueQuota({
        requestCount: 1,
        requestLimit: 60,
        budgetUsedCents: 100,
        budgetLimitCents: 100,
      }),
    ).toMatchObject({ allowed: false, reason: 'budget' });

    expect(
      decideEnqueueQuota({ requestCount: 1, requestLimit: 60 }),
    ).toEqual({ allowed: true });
  });
});
