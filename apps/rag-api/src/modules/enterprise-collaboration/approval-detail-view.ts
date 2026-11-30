/**
 * K03 — approval detail payload: impact, old/new, evidence, param version.
 */

export interface ApprovalDetailView {
  approvalId: string;
  impactObject: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  evidenceIds: string[];
  paramVersion: string;
  decision?: 'approve' | 'reject';
  rejectReason?: string;
}

export function buildApprovalDetailView(
  input: ApprovalDetailView,
): ApprovalDetailView {
  if (!input.approvalId.trim()) throw new Error('approvalId required');
  if (!input.paramVersion.trim()) throw new Error('paramVersion required');
  return {
    ...input,
    evidenceIds: [...input.evidenceIds],
    before: { ...input.before },
    after: { ...input.after },
  };
}
