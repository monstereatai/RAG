/**
 * J15 — inbound channel attachment validation (size/type/SSRF/expiry).
 */

const BLOCKED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'metadata.google.internal',
]);

const PRIVATE_IP =
  /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

export interface ChannelAttachmentRef {
  url: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt?: string;
  authorizedDownloadToken?: string;
}

export interface AttachmentPolicy {
  maxBytes: number;
  allowedMime: string[];
  allowedHosts?: string[];
}

export const DEFAULT_ATTACHMENT_POLICY: AttachmentPolicy = {
  maxBytes: 20 * 1024 * 1024,
  allowedMime: [
    'image/png',
    'image/jpeg',
    'application/pdf',
    'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
};

export function assertSafeAttachmentUrl(
  url: string,
  allowedHosts?: string[],
): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('attachment_bad_url');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('attachment_bad_scheme');
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host) || PRIVATE_IP.test(host)) {
    throw new Error('attachment_ssrf_blocked');
  }
  if (allowedHosts?.length && !allowedHosts.includes(host)) {
    throw new Error('attachment_host_denied');
  }
  return parsed;
}

export function validateChannelAttachment(
  ref: ChannelAttachmentRef,
  policy: AttachmentPolicy = DEFAULT_ATTACHMENT_POLICY,
  now = new Date(),
): { ok: true; parsed: URL } | { ok: false; reason: string } {
  try {
    if (!ref.authorizedDownloadToken) {
      return { ok: false, reason: 'attachment_unauthorized' };
    }
    if (ref.sizeBytes <= 0 || ref.sizeBytes > policy.maxBytes) {
      return { ok: false, reason: 'attachment_size_denied' };
    }
    if (!policy.allowedMime.includes(ref.mimeType)) {
      return { ok: false, reason: 'attachment_type_denied' };
    }
    if (ref.expiresAt && new Date(ref.expiresAt) <= now) {
      return { ok: false, reason: 'attachment_expired' };
    }
    const parsed = assertSafeAttachmentUrl(ref.url, policy.allowedHosts);
    return { ok: true, parsed };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'attachment_invalid',
    };
  }
}

/** After download — store under internal ACL; never log raw temp URLs. */
export function redactAttachmentLog(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}/…`;
  } catch {
    return '[invalid-url]';
  }
}
