import { runCommerceOpsSkill } from './commerce-ops-skills';

describe('commerce-ops-skills (H12)', () => {
  it('defines I/O and blocks live execution without credentials', () => {
    const blocked = runCommerceOpsSkill({
      skillId: 'budget_advice',
      shopId: 's1',
      payload: { budget: 100 },
    });
    expect(blocked.status).toBe('blocked_credentials');
    const ok = runCommerceOpsSkill(
      {
        skillId: 'inventory_alert',
        shopId: 's1',
        payload: { sku: 'x' },
      },
      { hasLiveCredentials: true },
    );
    expect(ok.status).toBe('ok');
    expect(ok.output.shopId).toBe('s1');
  });
});
