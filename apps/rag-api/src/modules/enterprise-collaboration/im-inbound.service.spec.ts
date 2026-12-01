import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
jest.mock('../chat/chat.service', () => ({
  ChatService: class ChatService {},
}));
import { DINGTALK_OFFICIAL_TEXT_FIXTURE } from './dingtalk-bot-adapter';
import { ImInboundService } from './im-inbound.service';
import * as imLiveReceipt from './im-live-receipt';
import { WECOM_OFFICIAL_TEXT_FIXTURE } from './wecom-bot-adapter';

function configWith(map: Record<string, string>): ConfigService {
  return {
    get: (key: string) => map[key] ?? '',
  } as ConfigService;
}

describe('ImInboundService (Nest fail-closed bootstrap)', () => {
  it('stays disabled and rejects ingest without credentials', () => {
    const svc = new ImInboundService(configWith({}));
    svc.onModuleInit();
    const status = svc.getStatus();
    expect(status.bootstrap.dingtalk).toBe('disabled');
    expect(status.bootstrap.wecom).toBe('disabled');
    expect(status.readiness.dingtalk.ready).toBe(false);
    expect(() =>
      svc.ingestDingTalk({
        raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
        tenantId: 't1',
        boundExternalUserIds: ['staff-001'],
      }),
    ).toThrow(ServiceUnavailableException);
  });

  it('accepts DingTalk HTTP ingest when inbound env is complete', () => {
    const svc = new ImInboundService(
      configWith({
        'dingtalk.clientId': 'cid',
        'dingtalk.clientSecret': 'sec',
        'dingtalk.testConversationId': 'cid-group',
        // Keep unit tests free of live Stream reconnect timers
        'dingtalk.streamAutostart': '0',
      }),
    );
    svc.onModuleInit();
    expect(svc.getStatus().bootstrap.dingtalk).toBe(
      'credentials_ready_awaiting_live_io',
    );
    const { result, dispatch } = svc.ingestDingTalk({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: ['staff-001'],
    });
    expect(result.ok).toBe(true);
    expect(dispatch?.delivery).toBe('planned_not_sent');
    expect(dispatch?.ack.kind).toBe('dingtalk_text');
    expect(svc.getStatus().bootstrap.dingtalk).toBe('accepting_http');
    svc.onModuleDestroy();
  });

  it('does not archive a live receipt for DingTalk HTTP fixture ingest', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/dingtalk-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'dingtalk.clientId': 'cid',
        'dingtalk.clientSecret': 'sec',
        'dingtalk.testConversationId': 'cid-group',
        'dingtalk.streamAutostart': '0',
      }),
    );
    svc.onModuleInit();
    svc.ingestDingTalk({
      raw: {
        ...DINGTALK_OFFICIAL_TEXT_FIXTURE,
        msgId: 'live-dt-msgid-42',
      },
      tenantId: 't1',
      boundExternalUserIds: ['staff-001'],
    });
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
    svc.onModuleDestroy();
  });

  it('archives a DingTalk group-at receipt only for Stream group mentions', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/dingtalk-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'dingtalk.clientId': 'cid',
        'dingtalk.clientSecret': 'sec',
        'dingtalk.testConversationId': 'cid-group',
        'dingtalk.streamAutostart': '0',
      }),
    );
    svc.ingestDingTalk({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: ['staff-001'],
      source: 'dingtalk_stream',
    });
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'dingtalk',
        transport: 'dingtalk_stream',
        externalMessageId: 'msg-fixture-001',
      }),
    );
    writeSpy.mockRestore();
  });

  it('verifies WeCom URL echostr with token sha1', () => {
    const token = 'tok';
    const timestamp = '1700000000';
    const nonce = 'n1';
    const echostr = 'hello';
    const msgSignature = createHash('sha1')
      .update([token, timestamp, nonce, echostr].sort().join(''))
      .digest('hex');
    const svc = new ImInboundService(
      configWith({
        'wecom.corpId': 'corp',
        'wecom.secret': 'sec',
        'wecom.token': token,
        'wecom.aesKey': 'aes',
        'wecom.testChatId': 'chat',
      }),
    );
    expect(
      svc.verifyWeComUrl({ msgSignature, timestamp, nonce, echostr }),
    ).toBe(echostr);
  });

  it('ingests WeCom plaintext fixture when ready', () => {
    const svc = new ImInboundService(
      configWith({
        'wecom.corpId': 'corp',
        'wecom.secret': 'sec',
        'wecom.token': 'tok',
        'wecom.aesKey': 'aes',
        'wecom.testChatId': 'chat',
      }),
    );
    const { result, dispatch } = svc.ingestWeCom({
      raw: WECOM_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: [WECOM_OFFICIAL_TEXT_FIXTURE.FromUserName],
    });
    expect(result.ok).toBe(true);
    expect(dispatch?.delivery).toBe('planned_not_sent');
  });

  it('ingests WeCom aibot_msg_callback when BotID/Secret configured', () => {
    const svc = new ImInboundService(
      configWith({
        'wecom.botId': 'bot-1',
        'wecom.botSecret': 'sec-1',
      }),
    );
    const { result, dispatch } = svc.ingestWeComAibot({
      body: {
        msgid: 'aibot-m1',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u-aibot' },
        msgtype: 'text',
        text: { content: '@bot 查一下' },
      },
      tenantId: 't1',
      boundExternalUserIds: ['u-aibot'],
    });
    expect(result.ok).toBe(true);
    expect(dispatch?.delivery).toBe('planned_not_sent');
    expect(dispatch?.channel).toBe('wecom');
  });

  it('does not archive a live receipt for WeCom HTTP fixture ingest', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/wecom-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'wecom.botId': 'bot-1',
        'wecom.botSecret': 'sec-1',
      }),
    );
    svc.ingestWeComAibot({
      body: {
        msgid: 'live-wc-msgid-7',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u-aibot' },
        msgtype: 'text',
        text: { content: '@bot 查一下' },
      },
      tenantId: 't1',
      boundExternalUserIds: ['u-aibot'],
    });
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
  });

  it('archives a WeCom group-at receipt only for the live aibot WebSocket path', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/wecom-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'wecom.botId': 'bot-1',
        'wecom.botSecret': 'sec-1',
      }),
    );
    svc.ingestWeComAibot({
      body: {
        msgid: 'live-wc-msgid-8',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u-aibot' },
        msgtype: 'text',
        text: { content: '@bot 查一下' },
      },
      tenantId: 't1',
      boundExternalUserIds: ['u-aibot'],
      source: 'wecom_aibot_ws',
    });
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'wecom',
        transport: 'wecom_aibot_ws',
        externalMessageId: 'live-wc-msgid-8',
        respondSent: false,
      }),
    );
    writeSpy.mockRestore();
  });

  it('deliverDingTalkSessionWebhook posts when unexpired', async () => {
    const svc = new ImInboundService(configWith({}));
    const original = global.fetch;
    global.fetch = jest.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    try {
      const ok = await svc.deliverDingTalkSessionWebhook(
        'https://example.test/session',
        Date.now() + 60_000,
        { msgtype: 'text', text: { content: 'ack' } },
      );
      expect(ok).toBe(true);
      expect(global.fetch).toHaveBeenCalled();
      const expired = await svc.deliverDingTalkSessionWebhook(
        'https://example.test/session',
        Date.now() - 1,
        { msgtype: 'text', text: { content: 'ack' } },
      );
      expect(expired).toBe(false);
    } finally {
      global.fetch = original;
    }
  });

  it('deliverDingTalkOutboundWebhook signs and posts when webhook configured', async () => {
    const svc = new ImInboundService(
      configWith({
        'dingtalk.webhookUrl':
          'https://oapi.dingtalk.com/robot/send?access_token=tok',
        'dingtalk.secret': 'sec',
      }),
    );
    const original = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ errcode: 0, errmsg: 'ok' }),
    })) as unknown as typeof fetch;
    try {
      const ok = await svc.deliverDingTalkOutboundWebhook({
        msgtype: 'text',
        text: { content: 'async' },
      });
      expect(ok).toBe(true);
      const calledUrl = String(
        (global.fetch as jest.Mock).mock.calls[0][0],
      );
      expect(calledUrl).toContain('sign=');
      expect(calledUrl).toContain('timestamp=');
    } finally {
      global.fetch = original;
    }
  });
});
