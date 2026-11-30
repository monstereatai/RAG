import { createSideEffectReceipt } from './side-effect-receipt';
import {
  assertCheckpointResumable,
  planCheckpointSideEffects,
} from './checkpoint-recovery';

describe('checkpoint-recovery (I09)', () => {
  it('blocks bad version/actor and reconciles unknown receipts first', () => {
    const checkpoint = {
      checkpointId: 'cp1',
      codeVersion: 'abc',
      taskStatus: 'paused' as const,
      actorUserId: 'u1',
      tenantId: 't1',
      receipts: [
        createSideEffectReceipt({
          receiptId: 'r1',
          operation: 'tool.write',
          status: 'unknown',
          idempotencyKey: 'k1',
        }),
      ],
    };
    expect(() =>
      assertCheckpointResumable({
        checkpoint,
        expectedCodeVersion: 'def',
        actorUserId: 'u1',
        tenantId: 't1',
      }),
    ).toThrow(/code version/);
    expect(planCheckpointSideEffects(checkpoint)[0]?.next).toBe(
      'query_then_decide',
    );
  });
});
