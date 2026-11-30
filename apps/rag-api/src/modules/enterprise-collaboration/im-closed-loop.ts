/**
 * J17 / O15.03 — IM closed-loop orchestration (mock/sandbox executable; live gated).
 * Path: @ ingest → bind → task → approval card → outbound reply.
 */

import {
  DINGTALK_OFFICIAL_TEXT_FIXTURE,
  buildDingTalkApprovalCard,
  buildDingTalkTextOutbound,
  correlateDingTalkReply,
  handleDingTalkInbound,
  resolveDingTalkReplyPath,
} from './dingtalk-bot-adapter';
import {
  WECOM_OFFICIAL_TEXT_FIXTURE,
  buildWeComApprovalCard,
  buildWeComTextOutbound,
  correlateWeComReply,
  handleWeComInbound,
  resolveWeComReplyPath,
} from './wecom-bot-adapter';

export type ImLoopChannel = 'dingtalk' | 'wecom';
export type ImLoopMode = 'local_mock' | 'integration_sandbox' | 'live_im';

export interface ImClosedLoopResult {
  channel: ImLoopChannel;
  mode: ImLoopMode;
  steps: Array<{ name: string; ok: boolean; detail?: string }>;
  passed: boolean;
  blocked?: string;
}

export function runImClosedLoop(input: {
  channel: ImLoopChannel;
  mode: ImLoopMode;
  tenantId?: string;
  liveCredentialsPresent?: boolean;
}): ImClosedLoopResult {
  const tenantId = input.tenantId ?? 'tenant-loop';
  const steps: ImClosedLoopResult['steps'] = [];

  if (input.mode === 'live_im' && !input.liveCredentialsPresent) {
    return {
      channel: input.channel,
      mode: input.mode,
      steps: [
        {
          name: 'credentials',
          ok: false,
          detail: 'live_credentials_missing',
        },
      ],
      passed: false,
      blocked: `${input.channel}_live_credentials_missing`,
    };
  }

  if (input.channel === 'dingtalk') {
    const bound = new Set(['staff-001']);
    const handled = handleDingTalkInbound({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId,
      boundExternalUserIds: bound,
    });
    steps.push({
      name: 'ingest_at',
      ok: handled.ok,
      detail: handled.ok ? handled.message.text : handled.reason,
    });
    if (!handled.ok) {
      return { channel: input.channel, mode: input.mode, steps, passed: false };
    }

    const ack = correlateDingTalkReply({
      inbound: handled.message,
      taskId: 'task-loop-1',
      runId: 'run-loop-1',
      text: '已接收，处理中',
    });
    const outbound = buildDingTalkTextOutbound(ack);
    steps.push({
      name: 'quick_ack',
      ok: outbound.msgtype === 'text' && Boolean(ack.correlationId),
      detail: ack.correlationId,
    });

    const card = buildDingTalkApprovalCard({
      title: '补字段确认',
      body: '请确认写入',
      approveUrl: 'https://app.example/approve',
      rejectUrl: 'https://app.example/reject',
    });
    steps.push({
      name: 'approval_card',
      ok: card.msgtype === 'actionCard' && (card.actionCard.btns?.length ?? 0) === 2,
    });

    const replyPath = resolveDingTalkReplyPath({
      sessionWebhook: DINGTALK_OFFICIAL_TEXT_FIXTURE.sessionWebhook,
      sessionWebhookExpiredTime:
        DINGTALK_OFFICIAL_TEXT_FIXTURE.sessionWebhookExpiredTime,
      nowMs: 1_708_327_204_136,
    });
    steps.push({
      name: 'reply_path',
      ok: replyPath.path === 'session_webhook',
      detail: replyPath.path,
    });
  } else {
    const bound = new Set(['UserID-fixture']);
    const handled = handleWeComInbound({
      raw: WECOM_OFFICIAL_TEXT_FIXTURE,
      tenantId,
      boundExternalUserIds: bound,
    });
    steps.push({
      name: 'ingest_at',
      ok: handled.ok,
      detail: handled.ok ? handled.message.text : handled.reason,
    });
    if (!handled.ok) {
      return { channel: input.channel, mode: input.mode, steps, passed: false };
    }

    const ack = correlateWeComReply({
      inbound: handled.message,
      taskId: 'task-loop-w',
      text: '已接收',
    });
    const outbound = buildWeComTextOutbound(ack, 1);
    steps.push({
      name: 'quick_ack',
      ok: outbound.msgtype === 'text',
      detail: ack.correlationId,
    });

    const card = buildWeComApprovalCard({
      agentId: 1,
      touser: 'UserID-fixture',
      title: '确认',
      desc: '写入前确认',
      taskId: 'task-loop-w',
    });
    steps.push({
      name: 'approval_card',
      ok: card.msgtype === 'template_card',
    });

    const replyPath = resolveWeComReplyPath({
      receivedAtMs: WECOM_OFFICIAL_TEXT_FIXTURE.CreateTime * 1000,
      nowMs: WECOM_OFFICIAL_TEXT_FIXTURE.CreateTime * 1000 + 1000,
    });
    steps.push({
      name: 'reply_path',
      ok: replyPath.path === 'passive',
      detail: replyPath.path,
    });
  }

  return {
    channel: input.channel,
    mode: input.mode,
    steps,
    passed: steps.every((s) => s.ok),
  };
}
