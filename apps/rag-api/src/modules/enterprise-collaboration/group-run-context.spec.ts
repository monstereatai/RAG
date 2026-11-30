import { buildGroupRunContext } from './group-run-context';

describe('group-run-context (E07)', () => {
  it('filters unauthorized history and respects budget', () => {
    const ctx = buildGroupRunContext({
      messageId: 'm1',
      maxChars: 400,
      maxItems: 2,
      snippets: [
        {
          id: 'cur',
          kind: 'current',
          text: '请查店铺销量',
          authorized: true,
        },
        {
          id: 'secret',
          kind: 'history',
          text: '跨部门机密',
          authorized: false,
        },
        {
          id: 'h1',
          kind: 'history',
          text: '历史A'.repeat(20),
          authorized: true,
        },
        {
          id: 'h2',
          kind: 'history',
          text: '历史B'.repeat(20),
          authorized: true,
        },
        {
          id: 'h3',
          kind: 'history',
          text: '历史C',
          authorized: true,
        },
      ],
    });
    expect(ctx.omittedUnauthorized).toBe(1);
    expect(ctx.untrustedBlocks.length).toBeLessThanOrEqual(2);
    expect(ctx.omittedByBudget).toBeGreaterThanOrEqual(1);
    expect(ctx.systemNotes[0]).toContain('分离');
  });
});
