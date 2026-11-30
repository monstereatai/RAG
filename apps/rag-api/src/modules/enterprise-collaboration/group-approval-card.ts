/**
 * E12 — group approval cards bound to the unified approval service (not chat text).
 */

import {
  assertApprovalExecutable,
  type ApprovalRecord,
} from './approval-guard';

export interface GroupApprovalCard {
  type: 'approval';
  approvalId: string;
  requesterUserId: string;
  approverUserId: string;
  paramVersion: string;
  expiresAt: string;
  impactSummary: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  status: ApprovalRecord['status'];
  rejectReason?: string;
}

export function createGroupApprovalCard(input: {
  approvalId: string;
  requesterUserId: string;
  approverUserId: string;
  paramVersion: string;
  expiresAt: string;
  impactSummary: string;
  riskLevel: GroupApprovalCard['riskLevel'];
}): GroupApprovalCard {
  if (!input.approvalId.trim()) throw new Error('approvalId required');
  return {
    type: 'approval',
    approvalId: input.approvalId.trim(),
    requesterUserId: input.requesterUserId,
    approverUserId: input.approverUserId,
    paramVersion: input.paramVersion,
    expiresAt: input.expiresAt,
    impactSummary: input.impactSummary,
    riskLevel: input.riskLevel,
    status: 'pending',
  };
}

/** Chat phrases like “同意/批准” never mutate approval state. */
export function rejectChatTextApproval(text: string): {
  accepted: false;
  reason: 'chat_text_not_executable';
} {
  void text;
  return { accepted: false, reason: 'chat_text_not_executable' };
}

export function decideGroupApprovalCard(input: {
  card: GroupApprovalCard;
  actorUserId: string;
  decision: 'approve' | 'reject';
  rejectReason?: string;
  expectedParamVersion: string;
  now?: Date;
}): GroupApprovalCard {
  if (input.card.status !== 'pending') {
    throw new Error(`approval already ${input.card.status}`);
  }
  if (input.actorUserId !== input.card.approverUserId) {
    throw new Error('not the designated approver');
  }
  if (input.expectedParamVersion !== input.card.paramVersion) {
    throw new Error('approval parameter version changed');
  }
  if (new Date(input.card.expiresAt) <= (input.now ?? new Date())) {
    return { ...input.card, status: 'expired' };
  }
  if (input.decision === 'reject') {
    return {
      ...input.card,
      status: 'rejected',
      rejectReason: input.rejectReason?.trim() || 'rejected',
    };
  }
  return { ...input.card, status: 'approved' };
}

export function executeAfterGroupApproval(input: {
  card: GroupApprovalCard;
  actorUserId: string;
  expectedParamVersion: string;
  now?: Date;
}): void {
  const approval: ApprovalRecord = {
    approvalId: input.card.approvalId,
    status: input.card.status,
    approverUserId: input.card.approverUserId,
    paramVersion: input.card.paramVersion,
    expiresAt: input.card.expiresAt,
  };
  assertApprovalExecutable({
    approval,
    actorUserId: input.actorUserId,
    expectedParamVersion: input.expectedParamVersion,
    now: input.now,
  });
}
