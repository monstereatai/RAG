import {
  WECOM_OFFICIAL_TEXT_FIXTURE,
  buildWeComApprovalCard,
  buildWeComTextOutbound,
  correlateWeComReply,
  handleWeComInbound,
  isWeComRobotSelfMessage,
  parseWeComInbound,
  resolveWeComReplyPath,
} from './wecom-bot-adapter';
import type { NormalizedOutboundMessage } from './channel-message';

describe('WeCom bot adapter (J08/J09 fixture contracts)', () => {
  it('parses official text fixture into normalized inbound', () => {
    const msg = parseWeComInbound(WECOM_OFFICIAL_TEXT_FIXTURE, 'tenant-b');
    expect(msg.identity.channel).toBe('wecom');
    expect(msg.identity.externalOrgId).toBe('ww-corp-fixture');
    expect(msg.identity.externalUserId).toBe('UserID-fixture');
    expect(msg.identity.externalMessageId).toBe('1234567890123456');
    expect(msg.text).toBe('你好');
  });

  it('rejects unsupported msgtype and missing identity', () => {
    expect(() =>
      parseWeComInbound(
        { ...WECOM_OFFICIAL_TEXT_FIXTURE, MsgType: 'image' },
        't1',
      ),
    ).toThrow(/unsupported_msgtype/);
    expect(() =>
      parseWeComInbound(
        { ...WECOM_OFFICIAL_TEXT_FIXTURE, MsgId: '' },
        't1',
      ),
    ).toThrow(/missing_identity/);
  });

  it('gates robot self, unbound user, and unsupported events', () => {
    expect(
      isWeComRobotSelfMessage(WECOM_OFFICIAL_TEXT_FIXTURE, 'UserID-fixture'),
    ).toBe(true);
    expect(
      handleWeComInbound({
        raw: WECOM_OFFICIAL_TEXT_FIXTURE,
        tenantId: 't1',
        boundExternalUserIds: new Set(['UserID-fixture']),
        robotUserId: 'UserID-fixture',
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'robot_self' }));

    expect(
      handleWeComInbound({
        raw: WECOM_OFFICIAL_TEXT_FIXTURE,
        tenantId: 't1',
        boundExternalUserIds: new Set(['other']),
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'unbound_user' }));

    expect(
      handleWeComInbound({
        raw: { ...WECOM_OFFICIAL_TEXT_FIXTURE, MsgType: 'voice' },
        tenantId: 't1',
        boundExternalUserIds: new Set(['UserID-fixture']),
      }),
    ).toEqual(
      expect.objectContaining({ ok: false, code: 'unsupported_event' }),
    );

    const ok = handleWeComInbound({
      raw: WECOM_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: new Set(['UserID-fixture']),
    });
    expect(ok.ok).toBe(true);
  });

  it('correlates task reply and enforces passive window', () => {
    const inbound = parseWeComInbound(WECOM_OFFICIAL_TEXT_FIXTURE, 't1');
    const correlated = correlateWeComReply({
      inbound,
      taskId: 'task-w',
      text: '处理中',
    });
    expect(correlated.correlationId).toBe('task-w:1234567890123456');
    expect(resolveWeComReplyPath({ receivedAtMs: 0, nowMs: 1_000 }).path).toBe(
      'passive',
    );
    expect(
      resolveWeComReplyPath({ receivedAtMs: 0, nowMs: 6_000 }),
    ).toEqual({ path: 'async_notify', reason: 'passive_window_exceeded' });
  });

  it('builds text outbound and template_card approval', () => {
    const outbound: NormalizedOutboundMessage = {
      version: 1,
      identity: {
        channel: 'wecom',
        externalUserId: 'UserID-fixture',
      },
      text: '任务已创建',
      correlationId: 'corr-w1',
    };
    expect(buildWeComTextOutbound(outbound, 1)).toEqual({
      touser: 'UserID-fixture',
      msgtype: 'text',
      agentid: 1,
      text: { content: '任务已创建' },
      safe: 0,
    });
    const card = buildWeComApprovalCard({
      agentId: 1,
      touser: 'UserID-fixture',
      title: '审批',
      desc: '请处理',
      taskId: 'task-1',
    });
    expect(card.msgtype).toBe('template_card');
    expect(card.template_card.button_list).toHaveLength(2);
  });
});
