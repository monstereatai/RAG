import {
  assertSameIdempotencyKey,
  createSideEffectReceipt,
  decideSideEffectNextStep,
  markSideEffectUnknown,
  type SideEffectReceipt,
} from './side-effect-receipt';

/**
 * O06.05 — deterministic fault-injection scenarios for write consistency.
 */
export type SideEffectFaultKind =
  | 'write_ok_no_response'
  | 'duplicate_callback'
  | 'concurrent_write'
  | 'worker_crash';

export function simulateSideEffectFault(
  kind: SideEffectFaultKind,
  base: {
    receiptId: string;
    operation: string;
    idempotencyKey: string;
  },
): {
  receipts: SideEffectReceipt[];
  next: ReturnType<typeof decideSideEffectNextStep>;
} {
  const started = createSideEffectReceipt({
    ...base,
    status: 'confirmed',
  });

  switch (kind) {
    case 'write_ok_no_response': {
      const unknown = markSideEffectUnknown(started, 'NO_RESPONSE');
      return {
        receipts: [unknown],
        next: decideSideEffectNextStep(unknown),
      };
    }
    case 'duplicate_callback': {
      const first = createSideEffectReceipt({
        ...base,
        status: 'confirmed',
      });
      const dup = createSideEffectReceipt({
        ...base,
        receiptId: `${base.receiptId}-dup`,
        status: 'deduplicated',
      });
      assertSameIdempotencyKey(first, dup.idempotencyKey);
      return { receipts: [first, dup], next: 'noop' };
    }
    case 'concurrent_write': {
      const a = createSideEffectReceipt({
        ...base,
        receiptId: `${base.receiptId}-a`,
        status: 'confirmed',
      });
      const b = createSideEffectReceipt({
        ...base,
        receiptId: `${base.receiptId}-b`,
        status: 'deduplicated',
      });
      return { receipts: [a, b], next: 'noop' };
    }
    case 'worker_crash': {
      const failed = createSideEffectReceipt({
        ...base,
        status: 'failed',
        errorCode: 'WORKER_CRASH',
      });
      return {
        receipts: [failed],
        next: decideSideEffectNextStep(failed),
      };
    }
    default: {
      const exhaustive: never = kind;
      throw new Error(`unknown fault ${exhaustive}`);
    }
  }
}
