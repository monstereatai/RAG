import { decideGroupAudience } from '../../modules/enterprise-collaboration/group-audience';
import { decideEnqueueQuota } from './enqueue-quota';

describe('quota / audience peak (O09.05)', () => {
  it('does not broadcast to a large unauthorized group', () => {
    const members = Array.from({ length: 500 }, (_, index) => ({
      userId: `u-${index}`,
      canViewFull: index < 3,
    }));
    const decision = decideGroupAudience({
      members,
      body: '含敏感字段的群回复',
      preferPrivateWhenSparse: false,
    });
    expect(decision.delivery).toBe('filtered');
    expect(decision.visibleUserIds).toHaveLength(3);
    expect(decision.redactedUserIds).toHaveLength(497);
  });

  it('defers when budget exhausted under concurrent peak pressure', () => {
    const decisions = Array.from({ length: 20 }, () =>
      decideEnqueueQuota({
        requestCount: 59,
        requestLimit: 60,
        budgetUsedCents: 1000,
        budgetLimitCents: 1000,
      }),
    );
    expect(decisions.every((item) => item.allowed === false)).toBe(true);
    expect(decisions[0]?.reason).toBe('budget');
  });
});
