/**
 * O05.05 — detect accidental secret material in logs / model output / bundles.
 */
const SECRET_PATTERNS: Array<{ id: string; pattern: RegExp }> = [
  { id: 'aws_access_key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  {
    id: 'generic_api_key_assignment',
    pattern:
      /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"]?[A-Za-z0-9._\-]{16,}/i,
  },
  {
    id: 'jwt_like',
    pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
  },
  {
    id: 'private_key_block',
    pattern: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
  },
];

export function scanSecretLeaks(text: string): string[] {
  if (!text) return [];
  return SECRET_PATTERNS.filter((item) => item.pattern.test(text)).map(
    (item) => item.id,
  );
}

export function assertNoSecretLeaks(text: string, label = 'payload'): void {
  const hits = scanSecretLeaks(text);
  if (hits.length > 0) {
    throw new Error(`${label} contains secret patterns: ${hits.join(',')}`);
  }
}
