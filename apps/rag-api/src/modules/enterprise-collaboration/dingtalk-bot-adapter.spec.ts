import {
  DINGTALK_OFFICIAL_TEXT_FIXTURE,
  buildDingTalkApprovalCard,
  buildDingTalkSignedWebhookUrl,
  buildDingTalkTextOutbound,
  correlateDingTalkReply,
  handleDingTalkInbound,
  isDingTalkRobotSelfMessage,
  parseDingTalkInbound,
  resolveDingTalkReplyPath,
} from './dingtalk-bot-adapter';
import type { NormalizedOutboundMessage } from './channel-message';

describe('DingTalk bot adapter (J05/J06 fixture contracts)', () => {
  it('parses official text fixture into normalized inbound', () => {
    const msg = parseDingTalkInbound(DINGTALK_OFFICIAL_TEXT_FIXTURE, 'tenant-a');
    expect(msg.identity.channel).toBe('dingtalk');
    expect(msg.identity.externalMessageId).toBe('msg-fixture-001');
    expect(msg.identity.externalGroupId).toBe('cid-fixture-group-001');
    expect(msg.identity.externalUserId).toBe('staff-001');
    expect(msg.text).toBe('你好');
    expect(msg.mentions).toEqual([
      expect.objectContaining({ id: 'staff-at-1', kind: 'human' }),
    ]);
  });

  it('rejects unsupported msgtype and missing identity', () => {
    expect(() =>
      parseDingTalkInbound(
        { ...DINGTALK_OFFICIAL_TEXT_FIXTURE, msgtype: 'picture' },
        't1',
      ),
    ).toThrow(/unsupported_msgtype/);
    expect(() =>
      parseDingTalkInbound(
        { ...DINGTALK_OFFICIAL_TEXT_FIXTURE, msgId: '' },
        't1',
      ),
    ).toThrow(/missing_identity/);
  });

  it('gates robot self, unbound user, and unsupported events', () => {
    const self = {
      ...DINGTALK_OFFICIAL_TEXT_FIXTURE,
      senderId: DINGTALK_OFFICIAL_TEXT_FIXTURE.chatbotUserId!,
      senderStaffId: undefined,
    };
    expect(isDingTalkRobotSelfMessage(self)).toBe(true);
    expect(
      handleDingTalkInbound({
        raw: self,
        tenantId: 't1',
        boundExternalUserIds: new Set(),
      }).ok,
    ).toBe(false);

    const unbound = handleDingTalkInbound({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: new Set(['other']),
    });
    expect(unbound).toEqual(
      expect.objectContaining({ ok: false, code: 'unbound_user' }),
    );

    const unsupported = handleDingTalkInbound({
      raw: { ...DINGTALK_OFFICIAL_TEXT_FIXTURE, msgtype: 'audio' },
      tenantId: 't1',
      boundExternalUserIds: new Set(['staff-001']),
    });
    expect(unsupported).toEqual(
      expect.objectContaining({ ok: false, code: 'unsupported_event' }),
    );

    const ok = handleDingTalkInbound({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: new Set(['staff-001']),
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.message.text).toBe('你好');
  });

  it('signs outbound webhook URL for async_notify fallback', () => {
    const url = buildDingTalkSignedWebhookUrl({
      webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=tok',
      secret: 'sec',
      timestampMs: 1_700_000_000_000,
    });
    expect(url).toContain('access_token=tok');
    expect(url).toContain('timestamp=1700000000000');
    expect(url).toContain('sign=');
  });

  it('correlates task reply and respects sessionWebhook expiry', () => {
    const inbound = parseDingTalkInbound(DINGTALK_OFFICIAL_TEXT_FIXTURE, 't1');
    const correlated = correlateDingTalkReply({
      inbound,
      taskId: 'task-9',
      runId: 'run-9',
      text: '已接收',
    });
    expect(correlated.correlationId).toBe('task-9:msg-fixture-001');
    expect(correlated.card).toEqual(
      expect.objectContaining({ taskId: 'task-9', runId: 'run-9' }),
    );
    expect(
      resolveDingTalkReplyPath({
        sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=x',
        sessionWebhookExpiredTime: 2_000,
        nowMs: 1_000,
      }).path,
    ).toBe('session_webhook');
    expect(
      resolveDingTalkReplyPath({
        sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=x',
        sessionWebhookExpiredTime: 2_000,
        nowMs: 3_000,
      }),
    ).toEqual({ path: 'async_notify', reason: 'session_webhook_expired' });
  });

  it('builds text outbound and approval actionCard', () => {
    const outbound: NormalizedOutboundMessage = {
      version: 1,
      identity: {
        channel: 'dingtalk',
        externalUserId: 'staff-001',
        externalGroupId: 'cid-1',
      },
      text: '已收到',
      correlationId: 'corr-1',
    };
    expect(buildDingTalkTextOutbound(outbound)).toEqual({
      msgtype: 'text',
      text: { content: '已收到' },
    });
    const card = buildDingTalkApprovalCard({
      title: '审批',
      body: '请确认',
      approveUrl: 'https://app.example/approve',
      rejectUrl: 'https://app.example/reject',
    });
    expect(card.msgtype).toBe('actionCard');
    expect(card.actionCard.btns).toHaveLength(2);
  });
});
