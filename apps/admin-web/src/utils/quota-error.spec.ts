import { formatQuotaRetryHint, parseQuotaError } from './quota-error';

describe('quota-error (O09.04)', () => {
  it('parses structured 429 and formats retry hint', () => {
    const info = parseQuotaError({
      statusCode: 429,
      code: 'QUOTA_RATE_EXCEEDED',
      message: 'tenant request quota exceeded',
      retryAfterSeconds: 12,
    });
    expect(info?.code).toBe('QUOTA_RATE_EXCEEDED');
    expect(formatQuotaRetryHint(info!)).toContain('12 秒');
  });
});
