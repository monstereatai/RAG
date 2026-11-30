/**
 * O06.02 — immutable side-effect receipt contract shared by tools/queues/runbooks.
 * O06.03 — timeouts become `unknown`; callers must reconcile before compensate.
 * O06.04 — retries require the same idempotency key and never invent a second write.
 */
export type SideEffectReceiptStatus =
  | 'confirmed'
  | 'unknown'
  | 'failed'
  | 'deduplicated';

export type SideEffectReconcileAction =
  | 'noop'
  | 'query_then_decide'
  | 'retry_same_key'
  | 'compensate';

export interface SideEffectReceipt {
  receiptId: string;
  operation: string;
  idempotencyKey?: string;
  status: SideEffectReceiptStatus;
  actor?: string;
  resourceId?: string;
  durationMs?: number;
  errorCode?: string;
  recordedAt: string;
}

export function createSideEffectReceipt(
  input: Omit<SideEffectReceipt, 'recordedAt'> & { recordedAt?: string },
): SideEffectReceipt {
  return {
    ...input,
    recordedAt: input.recordedAt ?? new Date().toISOString(),
  };
}

/** External timeout / lost response → unknown; never assume confirmed. */
export function markSideEffectUnknown(
  receipt: SideEffectReceipt,
  errorCode = 'EXTERNAL_TIMEOUT',
): SideEffectReceipt {
  return {
    ...receipt,
    status: 'unknown',
    errorCode,
    recordedAt: receipt.recordedAt,
  };
}

export function isRetryableSideEffect(
  receipt: Pick<SideEffectReceipt, 'status'>,
): boolean {
  return receipt.status === 'unknown' || receipt.status === 'failed';
}

/**
 * Decide next step after an unknown/failed receipt.
 * Reconcile (query remote) before compensate; retries must reuse idempotencyKey.
 */
export function decideSideEffectNextStep(
  receipt: SideEffectReceipt,
): SideEffectReconcileAction {
  if (receipt.status === 'confirmed' || receipt.status === 'deduplicated') {
    return 'noop';
  }
  if (receipt.status === 'unknown') {
    return 'query_then_decide';
  }
  if (receipt.status === 'failed' && receipt.idempotencyKey) {
    return 'retry_same_key';
  }
  return 'compensate';
}

export function assertSameIdempotencyKey(
  previous: Pick<SideEffectReceipt, 'idempotencyKey' | 'operation'>,
  nextKey: string | undefined,
): void {
  if (!previous.idempotencyKey) {
    throw new Error(
      `side-effect ${previous.operation} missing idempotency key; refuse retry`,
    );
  }
  if (!nextKey || nextKey !== previous.idempotencyKey) {
    throw new Error(
      `side-effect ${previous.operation} retry must reuse idempotency key`,
    );
  }
}
