import {
  buildChannelReply,
  receiveChannelMessageFixture,
  resolveChannelRoleCommand,
} from './channel-adapter-contract';

describe('channel-adapter-contract (J05–J10)', () => {
  it('accepts mock receive/reply and blocks live without credentials', () => {
    const inbound = receiveChannelMessageFixture({
      channel: 'dingtalk',
      tenantId: 't1',
      text: '/产品 看下需求',
      mode: 'mock',
      creds: {},
    });
    expect(inbound.identity.channel).toBe('dingtalk');
    expect(resolveChannelRoleCommand(inbound.text)).toBe('product-manager');

    expect(
      buildChannelReply({
        channel: 'dingtalk',
        payload: { kind: 'markdown', text: 'ok' },
        mode: 'live',
        creds: {},
      }).blocker,
    ).toBe('dingtalk_credentials_missing');
  });
});
