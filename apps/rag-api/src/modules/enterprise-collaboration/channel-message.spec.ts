import { mapChannelError, normalizeInboundFixture } from './channel-message';

describe('channel-message (J01)', () => {
  it('normalizes fixtures and maps channel errors', () => {
    const inbound = normalizeInboundFixture({
      channel: 'dingtalk',
      tenantId: 't1',
      text: 'hello',
      attachments: ['a1'],
      external: { externalMessageId: 'm-ext' },
      extra: { replyTo: 'prev', weird: true },
    });
    expect(inbound.version).toBe(1);
    expect(inbound.replyToExternalMessageId).toBe('prev');
    expect(inbound.rawUnknownFields).toContain('weird');
    expect(mapChannelError('feishu', 'rate_limited').httpLike).toBe(429);
  });
});
