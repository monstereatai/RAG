/** Minimal audit redaction for admin-api logs (mirrors rag-api rules). */
export function redactAuditText(value: string): string {
  return value
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[phone]')
    .replace(
      /\b(?:Bearer|Token|API[-_ ]?Key|Secret|Password)\s+[A-Za-z0-9._~+/=-]+/gi,
      '[credential]',
    )
    .replace(/\b\d{12,}\b/g, '[long-number]');
}

export function redactAuditValue(value: unknown): unknown {
  if (typeof value === 'string') return redactAuditText(value);
  if (Array.isArray(value)) return value.map((item) => redactAuditValue(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        /password|secret|token|authorization|api[_-]?key/i.test(key)
          ? '[redacted]'
          : redactAuditValue(item),
      ]),
    );
  }
  return value;
}

export function redactAuditJson(value: unknown): string {
  try {
    return JSON.stringify(redactAuditValue(value) ?? {});
  } catch {
    return '{"redacted":true}';
  }
}
