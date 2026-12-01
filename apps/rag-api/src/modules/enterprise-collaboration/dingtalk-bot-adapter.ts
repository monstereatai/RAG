/**
 * J05 / J06 / O15.03 — DingTalk bot inbound/outbound adapters (official fixture shape).
 * Live Stream/HTTP webhook wiring remains credential-gated.
 */

import { createHmac } from 'node:crypto';
import type {
  NormalizedInboundMessage,
  NormalizedOutboundMessage,
} from './channel-message';

/** Official DingTalk robot inbound text payload (HTTP / Stream topic body). */
export interface DingTalkInboundTextPayload {
  msgId: string;
  createAt: number | string;
  conversationId: string;
  /** '1' = single chat, '2' = group chat (kept as string from live payloads). */
  conversationType: string;
  conversationTitle?: string;
  senderId: string;
  senderNick?: string;
  senderStaffId?: string;
  senderCorpId?: string;
  chatbotCorpId?: string;
  chatbotUserId?: string;
  robotCode?: string;
  sessionWebhook?: string;
  sessionWebhookExpiredTime?: number;
  isInAtList?: boolean;
  atUsers?: Array<{ dingtalkId?: string; staffId?: string; unionId?: string }>;
  msgtype: string;
  text?: { content?: string };
}

export interface DingTalkOutboundText {
  msgtype: 'text';
  text: { content: string };
}

export interface DingTalkOutboundActionCard {
  msgtype: 'actionCard';
  actionCard: {
    title: string;
    text: string;
    btnOrientation?: '0' | '1';
    singleTitle?: string;
    singleURL?: string;
    btns?: Array<{ title: string; actionURL: string }>;
  };
}

export function isDingTalkRobotSelfMessage(
  raw: DingTalkInboundTextPayload,
): boolean {
  if (!raw.chatbotUserId) return false;
  return raw.senderId === raw.chatbotUserId;
}

export type DingTalkInboundHandleResult =
  | { ok: true; message: NormalizedInboundMessage }
  | { ok: false; code: string; reason: string };

/**
 * J05.03–J05.04 — map identity then gate unsupported / self / unbound cases.
 */
export function handleDingTalkInbound(input: {
  raw: DingTalkInboundTextPayload;
  tenantId: string;
  boundExternalUserIds: Set<string>;
}): DingTalkInboundHandleResult {
  const { raw, tenantId, boundExternalUserIds } = input;
  if (isDingTalkRobotSelfMessage(raw)) {
    return {
      ok: false,
      code: 'robot_self',
      reason: 'ignore robot self message',
    };
  }
  try {
    const message = parseDingTalkInbound(raw, tenantId);
    const externalUserId = message.identity.externalUserId ?? '';
    if (!boundExternalUserIds.has(externalUserId)) {
      return {
        ok: false,
        code: 'unbound_user',
        reason: `user ${externalUserId} not bound`,
      };
    }
    return { ok: true, message };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'parse_failed';
    const code = reason.includes('unsupported_msgtype')
      ? 'unsupported_event'
      : 'receive_failed';
    return { ok: false, code, reason };
  }
}

export function parseDingTalkInbound(
  raw: DingTalkInboundTextPayload,
  tenantId: string,
): NormalizedInboundMessage {
  if (!raw.msgId || !raw.conversationId || !raw.senderId) {
    throw new Error('dingtalk_inbound_missing_identity');
  }
  if (raw.msgtype !== 'text') {
    throw new Error(`dingtalk_inbound_unsupported_msgtype:${raw.msgtype}`);
  }
  const text = String(raw.text?.content ?? '').trim();
  const mentions =
    raw.atUsers?.map((u, i) => ({
      kind: 'human' as const,
      id: u.staffId || u.dingtalkId || u.unionId || `at-${i}`,
      label: u.staffId || u.dingtalkId || 'at-user',
    })) ?? [];

  return {
    version: 1,
    identity: {
      channel: 'dingtalk',
      externalOrgId: raw.senderCorpId || raw.chatbotCorpId,
      externalUserId: raw.senderStaffId || raw.senderId,
      externalGroupId: raw.conversationId,
      externalMessageId: raw.msgId,
    },
    tenantId,
    text,
    attachmentIds: [],
    mentions,
    rawUnknownFields: [],
  };
}

export function buildDingTalkTextOutbound(
  message: NormalizedOutboundMessage,
): DingTalkOutboundText {
  return {
    msgtype: 'text',
    text: { content: message.text },
  };
}

export function buildDingTalkApprovalCard(input: {
  title: string;
  body: string;
  approveUrl: string;
  rejectUrl: string;
}): DingTalkOutboundActionCard {
  return {
    msgtype: 'actionCard',
    actionCard: {
      title: input.title,
      text: input.body,
      btnOrientation: '1',
      btns: [
        { title: '同意', actionURL: input.approveUrl },
        { title: '拒绝', actionURL: input.rejectUrl },
      ],
    },
  };
}

/** J06.02 — bind outbound reply to inbound message + task/run. */
export function correlateDingTalkReply(input: {
  inbound: NormalizedInboundMessage;
  taskId: string;
  runId?: string;
  text: string;
}): NormalizedOutboundMessage {
  return {
    version: 1,
    identity: { ...input.inbound.identity },
    text: input.text,
    correlationId: `${input.taskId}:${input.inbound.identity.externalMessageId ?? 'unknown'}`,
    card: {
      taskId: input.taskId,
      runId: input.runId,
      replyToExternalMessageId: input.inbound.identity.externalMessageId,
    },
  };
}

/** J06.03 — sessionWebhook reply window; expired → async notify path. */
export function resolveDingTalkReplyPath(input: {
  sessionWebhook?: string;
  sessionWebhookExpiredTime?: number;
  nowMs?: number;
}): { path: 'session_webhook' | 'async_notify'; reason?: string } {
  const now = input.nowMs ?? Date.now();
  if (!input.sessionWebhook) {
    return { path: 'async_notify', reason: 'no_session_webhook' };
  }
  if (
    typeof input.sessionWebhookExpiredTime === 'number' &&
    now >= input.sessionWebhookExpiredTime
  ) {
    return { path: 'async_notify', reason: 'session_webhook_expired' };
  }
  return { path: 'session_webhook' };
}

/** Sign group-robot webhook URL (J06.03 async_notify fallback). */
export function buildDingTalkSignedWebhookUrl(input: {
  webhookUrl: string;
  secret: string;
  timestampMs?: number;
}): string {
  const timestamp = input.timestampMs ?? Date.now();
  const sign = encodeURIComponent(
    createHmac('sha256', input.secret)
      .update(`${timestamp}\n${input.secret}`)
      .digest('base64'),
  );
  const base = input.webhookUrl;
  const sep = base.includes('?') ? '&' : '?';
  // Official URL already has access_token=…; append timestamp+sign.
  if (base.includes('timestamp=') || base.includes('sign=')) {
    return base;
  }
  return `${base}${sep}timestamp=${timestamp}&sign=${sign}`;
}

/** Fixture mirroring official docs (sanitized IDs). */
export const DINGTALK_OFFICIAL_TEXT_FIXTURE: DingTalkInboundTextPayload = {
  conversationId: 'cid-fixture-group-001',
  atUsers: [{ dingtalkId: 'dt-at-1', staffId: 'staff-at-1' }],
  chatbotCorpId: 'ding-corp-fixture',
  chatbotUserId: '$:LWCP_v1:$bot-fixture',
  msgId: 'msg-fixture-001',
  senderNick: '测试用户',
  senderStaffId: 'staff-001',
  sessionWebhookExpiredTime: 1_708_332_604_316,
  createAt: 1_708_327_204_136,
  senderCorpId: 'ding-corp-fixture',
  conversationType: '2',
  senderId: '$:LWCP_v1:$sender-fixture',
  conversationTitle: '测试群',
  isInAtList: true,
  sessionWebhook:
    'https://oapi.dingtalk.com/robot/sendBySession?session=fixture',
  text: { content: '你好' },
  msgtype: 'text',
  robotCode: 'robot-fixture',
};
