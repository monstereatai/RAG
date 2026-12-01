/**
 * After successful inbound handle: build ack + approval card + reply path,
 * then stitch E10 group business intake (clarify/write still approval-gated)
 * and plan post-ack RAG / internal system data access.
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
import { runGroupBusinessIntake } from './group-business-flow';
import {
  planImFollowUpAccess,
  stitchAckWithFollowUp,
  type ImFollowUpAccess,
} from './im-followup-access';
import type { ProjectEntityCandidate } from './project-entity-resolve';
import {
  buildWeComApprovalCard,
  buildWeComTextOutbound,
  correlateWeComReply,
  resolveWeComReplyPath,
  type WeComInboundTextPayload,
  type WeComOutboundTemplateCard,
  type WeComOutboundText,
} from './wecom-bot-adapter';

export interface ImBusinessIntakeSummary {
  resolveStatus: string;
  missing?: string[];
  draftStatus?: string;
  hasWriteCard: boolean;
  dispatchCount: number;
}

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
  businessIntake?: ImBusinessIntakeSummary;
  /** Post-ack RAG / internal system access (fulfilled by Nest when wired). */
  followUpAccess?: ImFollowUpAccess;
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
  candidates?: ProjectEntityCandidate[];
}): ImInboundDispatchPlan {
  const { taskId, runId } = ids(input.message);
  const ackMsg = correlateDingTalkReply({
    inbound: input.message,
    taskId,
    runId,
    text: '已接收，处理中',
  });
  const base = (
    input.approveBaseUrl ?? 'https://app.local/channels/approvals'
  ).replace(/\/$/, '');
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
  return attachGroupBusinessIntake(
    {
      channel: 'dingtalk',
      taskId,
      runId,
      correlationId: ackMsg.correlationId ?? taskId,
      replyPath: replyPath.path,
      delivery: 'planned_not_sent',
      ack: {
        kind: 'dingtalk_text',
        payload: buildDingTalkTextOutbound(ackMsg),
      },
      approvalCard: { kind: 'dingtalk_action_card', payload: card },
    },
    input.message,
    { candidates: input.candidates },
  );
}

export function planWeComDispatch(input: {
  message: NormalizedInboundMessage;
  raw: WeComInboundTextPayload;
  agentId?: number;
  nowMs?: number;
  candidates?: ProjectEntityCandidate[];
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
  return attachGroupBusinessIntake(
    {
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
    },
    input.message,
    { candidates: input.candidates },
  );
}

/**
 * Stitch IM ingest into E10 group business intake.
 * Writes stay unapproved (planned) until explicit channel approval.
 */
export function attachGroupBusinessIntake(
  plan: ImInboundDispatchPlan,
  message: NormalizedInboundMessage,
  options: {
    candidates?: ProjectEntityCandidate[];
    approvedWrite?: boolean;
  } = {},
): ImInboundDispatchPlan {
  const actorUserId = message.identity.externalUserId ?? 'unknown';
  const groupId =
    message.identity.externalGroupId ??
    `dm:${message.identity.channel}:${actorUserId}`;
  const mentions =
    message.mentions.length > 0
      ? message.mentions.map((m, index) => ({
          kind: m.kind,
          id: m.id,
          label: m.label,
          start: index,
          end: index + 1,
        }))
      : [
          {
            kind: 'agent' as const,
            id: 'im-inbound-router',
            label: '数字员工',
            start: 0,
            end: 1,
          },
        ];

  const intake = runGroupBusinessIntake({
    messageId: message.identity.externalMessageId ?? plan.taskId,
    text: message.text,
    mentions,
    candidates: options.candidates ?? [],
    actorUserId,
    tenantId: message.tenantId,
    groupId,
    approvedWrite: options.approvedWrite === true,
    source: { kind: 'human', id: actorUserId },
  });

  const businessIntake: ImBusinessIntakeSummary = {
    resolveStatus: intake.resolve.status,
    missing: intake.missing,
    draftStatus: intake.draft?.status,
    hasWriteCard: Boolean(intake.writeCard),
    dispatchCount: intake.dispatches.length,
  };

  // Prefer clarify wording when fields are missing.
  if (intake.missing && intake.missing.length > 0) {
    const clarify = `已接收。请补全：${intake.missing.join('、')}`;
    plan.ack.payload.text.content = clarify;
  } else if (intake.resolve.status !== 'resolved') {
    const clarify = '已接收。请补充项目/店铺实体以便继续处理。';
    plan.ack.payload.text.content = clarify;
  }

  const resolvedTarget =
    intake.resolve.status === 'resolved' ? intake.resolve.target : undefined;
  const followUpAccess = planImFollowUpAccess({
    text: message.text,
    tenantId: message.tenantId,
    resolveStatus: intake.resolve.status,
    projectId: resolvedTarget?.projectId,
    entityId: resolvedTarget?.entityId,
    systemQuery: intake.query,
    missingFields: intake.missing,
  });
  plan.ack.payload.text.content = stitchAckWithFollowUp(
    plan.ack.payload.text.content,
    followUpAccess,
  );

  return { ...plan, businessIntake, followUpAccess };
}
