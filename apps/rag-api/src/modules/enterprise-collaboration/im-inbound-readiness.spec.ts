import {
  assessDingTalkInbound,
  assessImInboundReadiness,
  assessWeComInbound,
} from './im-inbound-readiness';

describe('IM inbound readiness (fail-closed)', () => {
  it('reports missing DingTalk inbound fields', () => {
    const result = assessDingTalkInbound({});
    expect(result.ready).toBe(false);
    expect(result.missing).toEqual(
      expect.arrayContaining([
        'DINGTALK_CLIENT_ID',
        'DINGTALK_CLIENT_SECRET',
        'DINGTALK_TEST_CONVERSATION_ID',
      ]),
    );
  });

  it('connects DingTalk live session when creds present', () => {
    const result = assessDingTalkInbound({
      clientId: 'app',
      clientSecretRef: 'secret://vault/dingtalk',
      testConversationId: 'cid-test',
    });
    expect(result.ready).toBe(true);
    expect(result.missing).toEqual([]);
    expect(result.session?.connected).toBe(true);
  });

  it('runtime-ready without testConversationId but keeps acceptance gap', () => {
    const result = assessDingTalkInbound({
      clientId: 'app',
      clientSecret: 'sec',
    });
    expect(result.ready).toBe(true);
    expect(result.mode).toBe('stream');
    expect(result.missing).toEqual(['DINGTALK_TEST_CONVERSATION_ID']);
  });

  it('accepts WeCom intelligent-bot BotID+Secret', () => {
    const ok = assessWeComInbound({
      botId: 'bot',
      botSecret: 'sec',
    });
    expect(ok.ready).toBe(true);
    expect(ok.mode).toBe('aibot_ws');
  });

  it('accepts WeCom callback corp/token/aes when complete', () => {
    expect(assessWeComInbound({}).ready).toBe(false);
    const ok = assessWeComInbound({
      corpId: 'ww',
      secret: 'sec',
      token: 'tok',
      aesKeyRef: 'secret://vault/wecom-aes',
      testChatId: 'chat-1',
    });
    expect(ok.ready).toBe(true);
    expect(ok.mode).toBe('callback');
  });

  it('aggregates both channels', () => {
    const readiness = assessImInboundReadiness({
      dingtalk: {},
      wecom: {},
    });
    expect(readiness.dingtalk.ready).toBe(false);
    expect(readiness.wecom.ready).toBe(false);
  });
});
