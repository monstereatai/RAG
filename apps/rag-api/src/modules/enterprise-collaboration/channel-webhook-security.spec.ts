import {
  acceptThenEnqueue,
  assertWebhookFreshness,
  verifyHmacSha256Hex,
  WebhookReplayGuard,
} from './channel-webhook-security';
import { createHash } from 'node:crypto';

describe('channel-webhook-security (J03)', () => {
  it('verifies signature, window, replay, and fast-ack enqueue', () => {
    const secret = 's3cret';
    const body = '{"ok":true}';
    const signatureHex = createHash('sha256')
      .update(`${secret}.${body}`)
      .digest('hex');
    expect(verifyHmacSha256Hex({ secret, body, signatureHex })).toBe(true);
    expect(
      verifyHmacSha256Hex({ secret, body, signatureHex: 'deadbeef' }),
    ).toBe(false);

    expect(() =>
      assertWebhookFreshness({
        timestampMs: Date.now() - 10 * 60_000,
        windowMs: 60_000,
      }),
    ).toThrow(/window/);

    const guard = new WebhookReplayGuard();
    guard.assertOnce('msg-1');
    expect(() => guard.assertOnce('msg-1')).toThrow(/replay/);

    expect(
      acceptThenEnqueue({ valid: true, enqueue: () => 'job-1' }).jobId,
    ).toBe('job-1');
  });
});
