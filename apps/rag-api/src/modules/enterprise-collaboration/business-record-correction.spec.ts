import { createSideEffectReceipt } from '../agent-core/side-effect-receipt';
import {
  applyAuthorizedCorrection,
  requestCompensation,
} from './business-record-correction';

describe('business-record-correction (F12)', () => {
  const current = {
    recordId: 'S1',
    version: 3,
    fields: { amount: 10, day: '2026-11-30' },
    updatedAt: '2026-11-30T00:00:00.000Z',
    updatedBy: 'u0',
  };

  it('applies versioned correction with diff and preserves original receipt id', () => {
    const result = applyAuthorizedCorrection({
      current,
      originalReceiptId: 'rcpt_old',
      request: {
        recordId: 'S1',
        expectedVersion: 3,
        nextFields: { amount: 12 },
        reason: '金额录入错误',
        actorUserId: 'u1',
        approvalId: 'appr-1',
      },
    });
    expect(result.after.version).toBe(4);
    expect(result.diff).toEqual([
      { field: 'amount', before: 10, after: 12 },
    ]);
    expect(result.originalReceiptId).toBe('rcpt_old');
    expect(result.correctionReceipt.operation).toBe('business.correct');
  });

  it('rejects conflicts, irreversible ops, and duplicate compensation', () => {
    expect(() =>
      applyAuthorizedCorrection({
        current,
        request: {
          recordId: 'S1',
          expectedVersion: 2,
          nextFields: { amount: 1 },
          reason: 'x',
          actorUserId: 'u1',
        },
      }),
    ).toThrow(/version_conflict/);

    expect(() =>
      applyAuthorizedCorrection({
        current,
        irreversible: true,
        request: {
          recordId: 'S1',
          expectedVersion: 3,
          nextFields: {},
          reason: 'x',
          actorUserId: 'u1',
        },
      }),
    ).toThrow(/irreversible/);

    const original = createSideEffectReceipt({
      receiptId: 'rcpt_1',
      operation: 'ecommerce.write',
      idempotencyKey: 'k1',
      status: 'confirmed',
      resourceId: 'S1',
    });
    const seen = new Set<string>();
    requestCompensation({
      originalReceipt: original,
      actorUserId: 'u1',
      reason: '冲正',
      alreadyCompensatedKeys: seen,
    });
    expect(() =>
      requestCompensation({
        originalReceipt: original,
        actorUserId: 'u1',
        reason: '冲正',
        alreadyCompensatedKeys: seen,
      }),
    ).toThrow(/duplicate_compensation/);
  });
});
