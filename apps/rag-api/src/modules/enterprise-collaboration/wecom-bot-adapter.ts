/**
 * J08 / J09 / O15.03 — WeCom (企业微信) bot inbound/outbound adapters.
 * Live callback URL + Token/AESKey remain credential-gated.
 */

import type {
  NormalizedInboundMessage,
  NormalizedOutboundMessage,
} from './channel-message';

/** Official WeCom XML/JSON callback text message (JSON form for fixtures). */
export interface WeComInboundTextPayload {
  ToUserName: string;
  FromUserName: string;
  CreateTime: number;
  MsgType: string;
  Content?: string;
  MsgId: string | number;
  AgentID?: number | string;
}

export interface WeComOutboundText {
  touser?: string;
  toparty?: string;
  totag?: string;
  msgtype: 'text';
  agentid: number;
  text: { content: string };
  safe?: 0 | 1;
}

export interface WeComOutboundTemplateCard {
  touser?: string;
  msgtype: 'template_card';
  agentid: number;
  template_card: {
    card_type: 'button_interaction';
    main_title: { title: string; desc?: string };
    button_list: Array<{ text: string; style?: number; key: string }>;
    task_id: string;
  };
}

export function isWeComRobotSelfMessage(
  raw: WeComInboundTextPayload,
  robotUserId?: string,
): boolean {
  if (!robotUserId) return false;
  return raw.FromUserName === robotUserId;
}

export type WeComInboundHandleResult =
  | { ok: true; message: NormalizedInboundMessage }
  | { ok: false; code: string; reason: string };

/**
 * J08.03–J08.04 — identity map + unsupported / self / unbound gates.
 */
export function handleWeComInbound(input: {
  raw: WeComInboundTextPayload;
  tenantId: string;
  boundExternalUserIds: Set<string>;
  robotUserId?: string;
}): WeComInboundHandleResult {
  const { raw, tenantId, boundExternalUserIds, robotUserId } = input;
  if (isWeComRobotSelfMessage(raw, robotUserId)) {
    return { ok: false, code: 'robot_self', reason: 'ignore robot self message' };
  }
  try {
    const message = parseWeComInbound(raw, tenantId);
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

export function parseWeComInbound(
  raw: WeComInboundTextPayload,
  tenantId: string,
): NormalizedInboundMessage {
  if (!raw.MsgId || !raw.FromUserName || !raw.ToUserName) {
    throw new Error('wecom_inbound_missing_identity');
  }
  if (raw.MsgType !== 'text') {
    throw new Error(`wecom_inbound_unsupported_msgtype:${raw.MsgType}`);
  }
  return {
    version: 1,
    identity: {
      channel: 'wecom',
      externalOrgId: raw.ToUserName,
      externalUserId: raw.FromUserName,
      externalMessageId: String(raw.MsgId),
    },
    tenantId,
    text: String(raw.Content ?? '').trim(),
    attachmentIds: [],
    mentions: [],
    rawUnknownFields: [],
  };
}

export function buildWeComTextOutbound(
  message: NormalizedOutboundMessage,
  agentId: number,
): WeComOutboundText {
  return {
    touser: message.identity.externalUserId,
    msgtype: 'text',
    agentid: agentId,
    text: { content: message.text },
    safe: 0,
  };
}

export function buildWeComApprovalCard(input: {
  agentId: number;
  touser: string;
  title: string;
  desc: string;
  taskId: string;
}): WeComOutboundTemplateCard {
  return {
    touser: input.touser,
    msgtype: 'template_card',
    agentid: input.agentId,
    template_card: {
      card_type: 'button_interaction',
      main_title: { title: input.title, desc: input.desc },
      button_list: [
        { text: '同意', style: 1, key: 'approve' },
        { text: '拒绝', style: 2, key: 'reject' },
      ],
      task_id: input.taskId,
    },
  };
}

/** J09.02 — bind outbound to inbound + task/run. */
export function correlateWeComReply(input: {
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

/**
 * J09.03 — WeCom passive reply must finish within ~5s; otherwise async send.
 */
export function resolveWeComReplyPath(input: {
  receivedAtMs: number;
  nowMs?: number;
  passiveWindowMs?: number;
}): { path: 'passive' | 'async_notify'; reason?: string } {
  const now = input.nowMs ?? Date.now();
  const windowMs = input.passiveWindowMs ?? 5_000;
  if (now - input.receivedAtMs > windowMs) {
    return { path: 'async_notify', reason: 'passive_window_exceeded' };
  }
  return { path: 'passive' };
}

/** Fixture mirroring WeCom callback docs (sanitized). */
export const WECOM_OFFICIAL_TEXT_FIXTURE: WeComInboundTextPayload = {
  ToUserName: 'ww-corp-fixture',
  FromUserName: 'UserID-fixture',
  CreateTime: 1_348_830_860,
  MsgType: 'text',
  Content: '你好',
  MsgId: 1234567890123456,
  AgentID: 1,
};
