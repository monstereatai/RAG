import { assertApprovalExecutable } from './approval-guard';

describe('approval-guard (K01)', () => {
  it('rejects expired, wrong actor, and param drift', () => {
    const base = {
      approvalId: 'a1',
      status: 'approved' as const,
      approverUserId: 'mgr',
      paramVersion: 'hash-1',
      expiresAt: '2099-01-01T00:00:00.000Z',
    };
    expect(() =>
      assertApprovalExecutable({
        approval: base,
        actorUserId: 'other',
        expectedParamVersion: 'hash-1',
      }),
    ).toThrow(/approver/);
    expect(() =>
      assertApprovalExecutable({
        approval: { ...base, paramVersion: 'hash-old' },
        actorUserId: 'mgr',
        expectedParamVersion: 'hash-1',
      }),
    ).toThrow(/parameter version/);
    expect(() =>
      assertApprovalExecutable({
        approval: { ...base, status: 'expired' },
        actorUserId: 'mgr',
        expectedParamVersion: 'hash-1',
      }),
    ).toThrow(/expired/);
  });
});
