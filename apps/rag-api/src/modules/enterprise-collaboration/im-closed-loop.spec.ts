import { runImClosedLoop } from './im-closed-loop';

describe('IM closed-loop (J17/O15.03 mock path)', () => {
  it('runs dingtalk mock closed-loop through ingest→ack→card→reply path', () => {
    const result = runImClosedLoop({
      channel: 'dingtalk',
      mode: 'local_mock',
    });
    expect(result.passed).toBe(true);
    expect(result.steps.map((s) => s.name)).toEqual([
      'ingest_at',
      'quick_ack',
      'approval_card',
      'reply_path',
    ]);
  });

  it('runs wecom mock closed-loop', () => {
    const result = runImClosedLoop({
      channel: 'wecom',
      mode: 'integration_sandbox',
    });
    expect(result.passed).toBe(true);
  });

  it('blocks live_im without credentials and does not pass via mock', () => {
    const result = runImClosedLoop({
      channel: 'dingtalk',
      mode: 'live_im',
      liveCredentialsPresent: false,
    });
    expect(result.passed).toBe(false);
    expect(result.blocked).toBe('dingtalk_live_credentials_missing');
  });
});
