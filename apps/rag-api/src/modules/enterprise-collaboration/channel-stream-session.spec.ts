import { ChannelStreamSession } from './channel-stream-session';

describe('ChannelStreamSession (J05.01 / J08.01)', () => {
  it('rejects plaintext secrets', () => {
    expect(
      () =>
        new ChannelStreamSession('dingtalk', 'mock', {
          clientId: 'app',
          clientSecretRef: 'plain',
        }),
    ).toThrow(/secret_must_be_ref/);
  });

  it('connects in mock and reconnects with backoff', () => {
    const session = new ChannelStreamSession('dingtalk', 'mock', {
      clientId: 'app',
      clientSecretRef: 'secret://dingtalk/app',
    });
    expect(session.connect().connected).toBe(true);
    const down = session.markDisconnected(1_000);
    expect(down.connected).toBe(false);
    expect(down.nextRetryAtMs).toBe(1_500);
    expect(session.tryReconnect(1_200).lastError).toBe('reconnect_backoff');
    expect(session.tryReconnect(1_500).connected).toBe(true);
  });

  it('fails closed for live without credentials', () => {
    const dingtalk = new ChannelStreamSession('dingtalk', 'live', {});
    expect(dingtalk.connect().lastError).toBe('dingtalk_credentials_missing');

    const wecom = new ChannelStreamSession('wecom', 'live', {
      token: 'tok',
      // missing aesKeyRef
    });
    expect(wecom.connect().lastError).toBe('wecom_credentials_missing');

    const wecomOk = new ChannelStreamSession('wecom', 'sandbox', {
      token: 'tok',
      aesKeyRef: 'secret://wecom/aes',
    });
    expect(wecomOk.connect().connected).toBe(true);

    const wecomAibot = new ChannelStreamSession('wecom', 'live', {
      clientId: 'bot-id',
      clientSecretRef: 'secret://wecom/bot',
    });
    expect(wecomAibot.connect().connected).toBe(true);
  });
});
