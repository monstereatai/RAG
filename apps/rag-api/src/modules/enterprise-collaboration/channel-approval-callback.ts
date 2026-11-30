/**
 * J13 — external approval card callbacks + secure desktop fallback links.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { assertApprovalExecutable, type ApprovalRecord } from './approval-guard';

export interface ChannelApprovalAction {
  approvalId: string;
  decision: 'approve' | 'reject';
  actorExternalUserId: string;
  mappedUserId: string;
  paramVersion: string;
  nonce: string;
  expiresAt: string;
  signatureHex: string;
}

export function signApprovalAction(
  secret: string,
  payload: Omit<ChannelApprovalAction, 'signatureHex'>,
): string {
  const body = JSON.stringify(payload);
  return createHash('sha256').update(`${secret}.${body}`).digest('hex');
}

export function verifyApprovalAction(input: {
  secret: string;
  action: ChannelApprovalAction;
  now?: Date;
}): void {
  const { signatureHex, ...rest } = input.action;
  const expected = signApprovalAction(input.secret, rest);
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(signatureHex, 'utf8');
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new Error('approval_callback_bad_signature');
  }
  const now = input.now ?? new Date();
  if (new Date(input.action.expiresAt) <= now) {
    throw new Error('approval_callback_expired');
  }
}

const usedNonces = new Set<string>();

export function consumeApprovalNonce(nonce: string): void {
  if (usedNonces.has(nonce)) throw new Error('approval_callback_replay');
  usedNonces.add(nonce);
}

/** Test helper — clear nonce set between suites. */
export function resetApprovalNonceStore(): void {
  usedNonces.clear();
}

export function applyChannelApprovalDecision(input: {
  secret: string;
  action: ChannelApprovalAction;
  approval: ApprovalRecord;
  now?: Date;
}): { status: 'approved' | 'rejected' } {
  verifyApprovalAction({
    secret: input.secret,
    action: input.action,
    now: input.now,
  });
  consumeApprovalNonce(input.action.nonce);
  if (input.action.decision === 'reject') {
    return { status: 'rejected' };
  }
  const approved: ApprovalRecord = {
    ...input.approval,
    status: 'approved',
    approverUserId: input.action.mappedUserId,
    paramVersion: input.action.paramVersion,
  };
  assertApprovalExecutable({
    approval: approved,
    actorUserId: input.action.mappedUserId,
    expectedParamVersion: input.action.paramVersion,
    now: input.now,
  });
  return { status: 'approved' };
}

/** When platform lacks action callback — authenticated deep link. */
export function buildSecureApprovalLink(input: {
  baseUrl: string;
  approvalId: string;
  tenantId: string;
  viewerUserId: string;
  ttlMs?: number;
}): { url: string; token: string; expiresAt: string } {
  const ttl = input.ttlMs ?? 15 * 60_000;
  const expiresAt = new Date(Date.now() + ttl).toISOString();
  const token = randomBytes(16).toString('hex');
  const url = `${input.baseUrl.replace(/\/$/, '')}/approvals/${input.approvalId}?t=${token}&tenant=${encodeURIComponent(input.tenantId)}&u=${encodeURIComponent(input.viewerUserId)}`;
  return { url, token, expiresAt };
}

export function assertApprovalLinkViewer(input: {
  linkUserId: string;
  currentUserId: string;
  authorized: boolean;
}): void {
  if (input.linkUserId !== input.currentUserId) {
    throw new Error('approval_link_user_mismatch');
  }
  if (!input.authorized) throw new Error('approval_link_unauthorized');
}
