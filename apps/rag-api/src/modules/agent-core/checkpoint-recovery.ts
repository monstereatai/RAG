import {
  assertSameIdempotencyKey,
  decideSideEffectNextStep,
  type SideEffectReceipt,
} from './side-effect-receipt';

/**
 * I09 — checkpoint resume gates + side-effect reconcile before re-exec.
 */
export interface CheckpointSnapshot {
  checkpointId: string;
  codeVersion: string;
  taskStatus: 'running' | 'paused' | 'failed' | 'cancelled' | 'succeeded';
  actorUserId: string;
  tenantId: string;
  receipts: SideEffectReceipt[];
}

export function assertCheckpointResumable(input: {
  checkpoint: CheckpointSnapshot;
  expectedCodeVersion: string;
  actorUserId: string;
  tenantId: string;
}): void {
  if (input.checkpoint.tenantId !== input.tenantId) {
    throw new Error('checkpoint tenant mismatch');
  }
  if (input.checkpoint.actorUserId !== input.actorUserId) {
    throw new Error('checkpoint actor unauthorized');
  }
  if (input.checkpoint.codeVersion !== input.expectedCodeVersion) {
    throw new Error('checkpoint code version mismatch');
  }
  if (
    input.checkpoint.taskStatus === 'cancelled' ||
    input.checkpoint.taskStatus === 'succeeded'
  ) {
    throw new Error(`cannot resume task in status ${input.checkpoint.taskStatus}`);
  }
}

export function planCheckpointSideEffects(
  checkpoint: CheckpointSnapshot,
): Array<{ receiptId: string; next: ReturnType<typeof decideSideEffectNextStep> }> {
  return checkpoint.receipts.map((receipt) => ({
    receiptId: receipt.receiptId,
    next: decideSideEffectNextStep(receipt),
  }));
}

export function assertRetrySameKey(
  previous: SideEffectReceipt,
  nextKey: string | undefined,
): void {
  assertSameIdempotencyKey(previous, nextKey);
}
