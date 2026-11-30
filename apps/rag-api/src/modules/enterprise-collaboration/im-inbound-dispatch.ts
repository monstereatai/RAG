/**
 * After successful inbound handle: build ack + approval card + reply path.
 * Does not send; Nest/live delivery stays credential-gated.
 */

import type { NormalizedInboundMessage } from './channel-message';
import {
  buildDingTalkApprovalCard,
  buildDingTalkTextOutbound,
  correlateDingTalkReply,
  resolveDingTalkReplyPath,
  type DingTalkInboundTextPayload,
  type DingTalkOutboundActionCard,
  type DingTalkOutboundText,
} from './dingtalk-bot-adapter';
import {
  buildWeComApprovalCard,
  buildWeComTextOutbound,
  correlateWeComReply,
  resolveWeComReplyPath,
  type WeComInboundTextPayload,
  type WeComOutboundTemplateCard,
  type WeComOutboundText,
} from './wecom-bot-adapter';

export interface ImInboundDispatchPlan {
  channel: 'dingtalk' | 'wecom';
  taskId: string;
  runId: string;
  correlationId: string;
  replyPath: string;
  delivery: 'planned_not_sent';
  ack:
    | { kind: 'dingtalk_text'; payload: DingTalkOutboundText }
    | { kind: 'wecom_text'; payload: WeComOutboundText };
  approvalCard:
    | { kind: 'dingtalk_action_card'; payload: DingTalkOutboundActionCard }
    | { kind: 'wecom_template_card'; payload: WeComOutboundTemplateCard };
}

function ids(message: NormalizedInboundMessage) {
  const externalId = message.identity.externalMessageId ?? 'unknown';
  const taskId = `im-task:${message.identity.channel}:${externalId}`;
  const runId = `im-run:${externalId}`;
  return { taskId, runId };
}

export function planDingTalkDispatch(input: {
  message: NormalizedInboundMessage;
  raw: DingTalkInboundTextPayload;
  nowMs?: number;
  approveBaseUrl?: string;
}): ImInboundDispatchPlan {
  const { taskId, runId } = ids(input.message);
  const ackMsg = correlateDingTalkReply({
    inbound: input.message,
    taskId,
    runId,
    text: '已接收，处理中',
  });
  const base = (input.approveBaseUrl ?? 'https://app.local/channels/approvals').replace(
    /\/$/,
    '',
  );
  const card = buildDingTalkApprovalCard({
    title: '补字段确认',
    body: '请确认后再写入业务事实',
    approveUrl: `${base}?decision=approve&taskId=${encodeURIComponent(taskId)}`,
    rejectUrl: `${base}?decision=reject&taskId=${encodeURIComponent(taskId)}`,
  });
  const replyPath = resolveDingTalkReplyPath({
    sessionWebhook: input.raw.sessionWebhook,
    sessionWebhookExpiredTime: input.raw.sessionWebhookExpiredTime,
    nowMs: input.nowMs,
  });
  return {
    channel: 'dingtalk',
    taskId,
    runId,
    correlationId: ackMsg.correlationId ?? taskId,
    replyPath: replyPath.path,
    delivery: 'planned_not_sent',
    ack: { kind: 'dingtalk_text', payload: buildDingTalkTextOutbound(ackMsg) },
    approvalCard: { kind: 'dingtalk_action_card', payload: card },
  };
}

export function planWeComDispatch(input: {
  message: NormalizedInboundMessage;
  raw: WeComInboundTextPayload;
  agentId?: number;
  nowMs?: number;
}): ImInboundDispatchPlan {
  const { taskId, runId } = ids(input.message);
  const agentId =
    input.agentId ??
    (typeof input.raw.AgentID === 'number'
      ? input.raw.AgentID
      : Number(input.raw.AgentID) || 1);
  const ackMsg = correlateWeComReply({
    inbound: input.message,
    taskId,
    runId,
    text: '已接收，处理中',
  });
  const card = buildWeComApprovalCard({
    agentId,
    touser: input.message.identity.externalUserId ?? input.raw.FromUserName,
    title: '补字段确认',
    desc: '请确认后再写入业务事实',
    taskId,
  });
  const receivedAtMs =
    typeof input.raw.CreateTime === 'number'
      ? input.raw.CreateTime * 1000
      : Date.now();
  const replyPath = resolveWeComReplyPath({
    receivedAtMs,
    nowMs: input.nowMs ?? receivedAtMs + 500,
  });
  return {
    channel: 'wecom',
    taskId,
    runId,
    correlationId: ackMsg.correlationId ?? taskId,
    replyPath: replyPath.path,
    delivery: 'planned_not_sent',
    ack: {
      kind: 'wecom_text',
      payload: buildWeComTextOutbound(ackMsg, agentId),
    },
    approvalCard: { kind: 'wecom_template_card', payload: card },
  };
}
