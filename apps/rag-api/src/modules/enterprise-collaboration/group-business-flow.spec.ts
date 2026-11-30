import { runGroupBusinessIntake } from './group-business-flow';

describe('group-business-flow (E10)', () => {
  it('completes write+query after resolve/extract/confirm', () => {
    const result = runGroupBusinessIntake({
      messageId: 'm-e10',
      text: '补录销售 编号 S1 日期 2026-11-30 金额 9 数量 2 旗舰店',
      mentions: [
        {
          kind: 'agent',
          id: 'ecommerce-operator',
          start: 0,
          end: 1,
          label: '电商',
        },
      ],
      candidates: [
        {
          projectId: 'p1',
          projectName: '华东',
          entityType: 'shop',
          entityId: 'shop-1',
          entityName: '旗舰店',
        },
      ],
      actorUserId: 'u1',
      tenantId: 't1',
      groupId: 'g1',
      approvedWrite: true,
    });
    expect(result.resolve.status).toBe('resolved');
    expect(result.writeCard?.state).toBe('succeeded');
    expect(result.query?.receipt.status).toBe('confirmed');
  });
});
