import {
  assertSameIdempotencyKey,
  createSideEffectReceipt,
  decideSideEffectNextStep,
  isRetryableSideEffect,
  markSideEffectUnknown,
} from './side-effect-receipt';

describe('side-effect-receipt (O06.02–O06.04)', () => {
  it('creates immutable receipts and classifies retryability', () => {
    const confirmed = createSideEffectReceipt({
      receiptId: 'r1',
      operation: 'tool.write',
      status: 'confirmed',
      idempotencyKey: 'k1',
    });
    expect(confirmed.recordedAt).toBeTruthy();
    expect(isRetryableSideEffect(confirmed)).toBe(false);
    expect(isRetryableSideEffect({ status: 'unknown' })).toBe(true);
    expect(isRetryableSideEffect({ status: 'deduplicated' })).toBe(false);
  });

  it('treats timeouts as unknown and requires reconcile before compensate', () => {
    const started = createSideEffectReceipt({
      receiptId: 'r2',
      operation: 'runbook.external_write',
      status: 'confirmed',
      idempotencyKey: 'fence-1',
    });
    const unknown = markSideEffectUnknown(started);
    expect(unknown.status).toBe('unknown');
    expect(decideSideEffectNextStep(unknown)).toBe('query_then_decide');
  });

  it('retries only with the same idempotency key', () => {
    const failed = createSideEffectReceipt({
      receiptId: 'r3',
      operation: 'tool.write',
      status: 'failed',
      idempotencyKey: 'k-same',
    });
    expect(decideSideEffectNextStep(failed)).toBe('retry_same_key');
    expect(() => assertSameIdempotencyKey(failed, 'k-other')).toThrow(
      /reuse idempotency key/,
    );
    expect(() => assertSameIdempotencyKey(failed, 'k-same')).not.toThrow();
  });
});
