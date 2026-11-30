import {
  detectForgedPlaintextMentions,
  planMentionDispatches,
  searchMentionCandidates,
  validateStructuredMentions,
} from './mention-resolution';

describe('mention-resolution (E04/E05)', () => {
  const entries = [
    {
      kind: 'human' as const,
      id: 'u-1',
      label: '张三',
      orgUnitId: '华东',
    },
    {
      kind: 'agent' as const,
      id: 'ecommerce-operator',
      label: '张三',
      jobTitle: '电商运营',
      aliases: ['电商'],
    },
    {
      kind: 'agent' as const,
      id: 'digital.ops.sre',
      label: '运维数字员工',
      aliases: ['运维'],
    },
  ];

  it('searches aliases and disambiguates duplicate labels', () => {
    const hits = searchMentionCandidates(entries, '张');
    expect(hits.filter((item) => item.label === '张三')).toHaveLength(2);
    expect(
      hits.find((item) => item.id === 'ecommerce-operator')?.disambiguation,
    ).toContain('电商');
  });

  it('validates spans and membership; rejects removed members', () => {
    const content = '@运维数字员工 看告警';
    const mentions = [
      {
        kind: 'agent' as const,
        id: 'digital.ops.sre',
        start: 0,
        end: 7,
        label: '运维数字员工',
      },
    ];
    expect(
      validateStructuredMentions({
        content,
        mentions,
        activeMemberIds: new Set(['agent:digital.ops.sre']),
      }).ok,
    ).toBe(true);
    expect(
      validateStructuredMentions({
        content,
        mentions,
        activeMemberIds: new Set(),
      }),
    ).toMatchObject({ ok: false, reason: 'not_member' });
  });

  it('dispatches only agent mentions with idempotent keys', () => {
    const plan = planMentionDispatches({
      messageId: 'msg-1',
      mentions: [
        {
          kind: 'human',
          id: 'u-1',
          start: 0,
          end: 3,
          label: '张三',
        },
        {
          kind: 'agent',
          id: 'ecommerce-operator',
          start: 4,
          end: 8,
          label: '电商',
        },
      ],
    });
    expect(plan).toHaveLength(1);
    expect(plan[0]?.agentId).toBe('ecommerce-operator');
    expect(plan[0]?.idempotencyKey).toContain('msg-1');
  });

  it('detects forged plaintext @ without structured mention', () => {
    expect(
      detectForgedPlaintextMentions('@运维 帮我', []),
    ).toEqual(['运维']);
    expect(
      detectForgedPlaintextMentions('@运维 帮我', [
        {
          kind: 'agent',
          id: 'digital.ops.sre',
          start: 0,
          end: 3,
          label: '运维',
        },
      ]),
    ).toEqual([]);
  });
});
