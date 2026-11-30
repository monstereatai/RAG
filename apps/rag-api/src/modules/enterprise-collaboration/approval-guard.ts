/**
 * K01.04 — one-shot approval + parameter version checks before execution.
 */
export interface ApprovalRecord {
  approvalId: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'withdrawn';
  approverUserId: string;
  paramVersion: string;
  expiresAt?: string;
}

export function assertApprovalExecutable(input: {
  approval: ApprovalRecord;
  actorUserId: string;
  expectedParamVersion: string;
  now?: Date;
}): void {
  const now = input.now ?? new Date();
  if (input.approval.status === 'expired' || input.approval.status === 'withdrawn') {
    throw new Error(`approval ${input.approval.status}`);
  }
  if (input.approval.status !== 'approved') {
    throw new Error(`approval not approved (${input.approval.status})`);
  }
  if (input.approval.approverUserId !== input.actorUserId) {
    throw new Error('approver mismatch');
  }
  if (input.approval.paramVersion !== input.expectedParamVersion) {
    throw new Error('approval parameter version changed');
  }
  if (input.approval.expiresAt && new Date(input.approval.expiresAt) <= now) {
    throw new Error('approval expired');
  }
}
