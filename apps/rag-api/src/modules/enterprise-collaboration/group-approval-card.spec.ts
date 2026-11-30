import {
  createGroupApprovalCard,
  decideGroupApprovalCard,
  executeAfterGroupApproval,
  rejectChatTextApproval,
} from './group-approval-card';

describe('group-approval-card (E12)', () => {
  const base = () =>
    createGroupApprovalCard({
      approvalId: 'appr-1',
      requesterUserId: 'req',
      approverUserId: 'apr',
      paramVersion: 'v1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      impactSummary: '写入销售记录',
      riskLevel: 'medium',
    });

  it('rejects chat-text approval and binds card fields', () => {
    expect(rejectChatTextApproval('同意，批准')).toEqual({
      accepted: false,
      reason: 'chat_text_not_executable',
    });
    const card = base();
    expect(card.type).toBe('approval');
    expect(card.status).toBe('pending');
  });

  it('supports approve/reject with re-auth and param version checks', () => {
    let card = base();
    expect(() =>
      decideGroupApprovalCard({
        card,
        actorUserId: 'other',
        decision: 'approve',
        expectedParamVersion: 'v1',
      }),
    ).toThrow(/approver/);

    card = decideGroupApprovalCard({
      card,
      actorUserId: 'apr',
      decision: 'approve',
      expectedParamVersion: 'v1',
    });
    expect(card.status).toBe('approved');
    expect(() =>
      executeAfterGroupApproval({
        card,
        actorUserId: 'apr',
        expectedParamVersion: 'v2',
      }),
    ).toThrow(/version/);
    executeAfterGroupApproval({
      card,
      actorUserId: 'apr',
      expectedParamVersion: 'v1',
    });
  });

  it('expires stale cards and rejects replay after decide', () => {
    let card = base();
    card = {
      ...card,
      expiresAt: '2000-01-01T00:00:00.000Z',
    };
    const expired = decideGroupApprovalCard({
      card,
      actorUserId: 'apr',
      decision: 'approve',
      expectedParamVersion: 'v1',
      now: new Date('2026-11-30T00:00:00.000Z'),
    });
    expect(expired.status).toBe('expired');

    card = decideGroupApprovalCard({
      card: base(),
      actorUserId: 'apr',
      decision: 'reject',
      rejectReason: '风险过高',
      expectedParamVersion: 'v1',
    });
    expect(card.status).toBe('rejected');
    expect(() =>
      decideGroupApprovalCard({
        card,
        actorUserId: 'apr',
        decision: 'approve',
        expectedParamVersion: 'v1',
      }),
    ).toThrow(/already/);
  });
});
