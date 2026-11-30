/**
 * F12 — authorized correction / compensation that preserves original receipts.
 */

import { createSideEffectReceipt, type SideEffectReceipt } from '../agent-core/side-effect-receipt';

export interface BusinessRecordVersion {
  recordId: string;
  version: number;
  fields: Record<string, unknown>;
  updatedAt: string;
  updatedBy: string;
}

export interface CorrectionRequest {
  recordId: string;
  expectedVersion: number;
  nextFields: Record<string, unknown>;
  reason: string;
  actorUserId: string;
  approvalId?: string;
}

export interface CorrectionResult {
  before: BusinessRecordVersion;
  after: BusinessRecordVersion;
  diff: Array<{ field: string; before: unknown; after: unknown }>;
  originalReceiptId?: string;
  correctionReceipt: SideEffectReceipt;
}

export function diffRecordFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Array<{ field: string; before: unknown; after: unknown }> {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys]
    .filter((key) => before[key] !== after[key])
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

export function applyAuthorizedCorrection(input: {
  current: BusinessRecordVersion;
  request: CorrectionRequest;
  originalReceiptId?: string;
  irreversible?: boolean;
}): CorrectionResult {
  if (input.irreversible) {
    throw new Error('correction_not_allowed_irreversible');
  }
  if (!input.request.reason.trim()) {
    throw new Error('correction_reason_required');
  }
  if (input.request.expectedVersion !== input.current.version) {
    throw new Error('version_conflict');
  }
  if (input.request.recordId !== input.current.recordId) {
    throw new Error('record_mismatch');
  }

  const after: BusinessRecordVersion = {
    recordId: input.current.recordId,
    version: input.current.version + 1,
    fields: { ...input.current.fields, ...input.request.nextFields },
    updatedAt: new Date().toISOString(),
    updatedBy: input.request.actorUserId,
  };
  const diff = diffRecordFields(input.current.fields, after.fields);
  return {
    before: input.current,
    after,
    diff,
    originalReceiptId: input.originalReceiptId,
    correctionReceipt: createSideEffectReceipt({
      receiptId: `corr_${input.current.recordId}_v${after.version}`,
      operation: 'business.correct',
      idempotencyKey: `correct:${input.current.recordId}:v${input.request.expectedVersion}`,
      status: 'confirmed',
      actor: input.request.actorUserId,
      resourceId: input.current.recordId,
    }),
  };
}

export function requestCompensation(input: {
  originalReceipt: SideEffectReceipt;
  actorUserId: string;
  reason: string;
  alreadyCompensatedKeys: Set<string>;
}): SideEffectReceipt {
  const key =
    input.originalReceipt.idempotencyKey ??
    `compensate:${input.originalReceipt.receiptId}`;
  if (input.alreadyCompensatedKeys.has(key)) {
    throw new Error('duplicate_compensation');
  }
  if (!input.reason.trim()) {
    throw new Error('compensation_reason_required');
  }
  input.alreadyCompensatedKeys.add(key);
  return createSideEffectReceipt({
    receiptId: `cmp_${input.originalReceipt.receiptId}`,
    operation: `compensate:${input.originalReceipt.operation}`,
    idempotencyKey: key,
    status: 'confirmed',
    actor: input.actorUserId,
    resourceId: input.originalReceipt.resourceId,
  });
}
