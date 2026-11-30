/**
 * O09.04 — parse structured 429 quota payloads for workbench UX.
 */
export interface QuotaErrorInfo {
  code: 'QUOTA_RATE_EXCEEDED' | 'QUOTA_BUDGET_EXCEEDED' | 'QUOTA_UNKNOWN';
  message: string;
  retryAfterSeconds?: number;
}

export function parseQuotaError(payload: unknown): QuotaErrorInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const body = payload as Record<string, unknown>;
  const code = typeof body.code === 'string' ? body.code : '';
  if (code !== 'QUOTA_RATE_EXCEEDED' && code !== 'QUOTA_BUDGET_EXCEEDED') {
    const status = Number(body.statusCode ?? body.status);
    if (status !== 429) return null;
    return {
      code: 'QUOTA_UNKNOWN',
      message: String(body.message ?? '请求过于频繁，请稍后重试'),
      retryAfterSeconds:
        typeof body.retryAfterSeconds === 'number'
          ? body.retryAfterSeconds
          : undefined,
    };
  }
  return {
    code,
    message: String(body.message ?? '配额已用尽'),
    retryAfterSeconds:
      typeof body.retryAfterSeconds === 'number'
        ? body.retryAfterSeconds
        : undefined,
  };
}

export function formatQuotaRetryHint(info: QuotaErrorInfo): string {
  if (info.retryAfterSeconds && info.retryAfterSeconds > 0) {
    return `${info.message}（约 ${info.retryAfterSeconds} 秒后可重试）`;
  }
  return info.message;
}
