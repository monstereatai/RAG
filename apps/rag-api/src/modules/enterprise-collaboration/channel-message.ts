/**
 * J01 — normalized inbound/outbound message contract across desktop/web/adapters.
 */
export type ChannelKind =
  | 'web'
  | 'desktop'
  | 'dingtalk'
  | 'wecom'
  | 'feishu'
  | 'unknown';

export interface ChannelIdentity {
  channel: ChannelKind;
  externalOrgId?: string;
  externalUserId?: string;
  externalGroupId?: string;
  externalMessageId?: string;
}

export interface NormalizedInboundMessage {
  version: 1;
  identity: ChannelIdentity;
  tenantId: string;
  text: string;
  attachmentIds: string[];
  mentions: Array<{ kind: 'human' | 'agent'; id: string; label: string }>;
  replyToExternalMessageId?: string;
  rawUnknownFields?: string[];
}

export interface NormalizedOutboundMessage {
  version: 1;
  identity: ChannelIdentity;
  text: string;
  card?: Record<string, unknown>;
  correlationId: string;
}

export function normalizeInboundFixture(input: {
  channel: ChannelKind;
  tenantId: string;
  text?: string;
  attachments?: string[];
  mentions?: NormalizedInboundMessage['mentions'];
  external?: Partial<ChannelIdentity>;
  extra?: Record<string, unknown>;
}): NormalizedInboundMessage {
  const unknown = Object.keys(input.extra ?? {}).filter(
    (key) =>
      ![
        'text',
        'attachments',
        'mentions',
        'replyTo',
        'orgId',
        'userId',
        'groupId',
        'messageId',
      ].includes(key),
  );
  return {
    version: 1,
    identity: {
      channel: input.channel,
      externalOrgId: input.external?.externalOrgId,
      externalUserId: input.external?.externalUserId,
      externalGroupId: input.external?.externalGroupId,
      externalMessageId: input.external?.externalMessageId,
    },
    tenantId: input.tenantId,
    text: (input.text ?? '').trim(),
    attachmentIds: [...(input.attachments ?? [])],
    mentions: [...(input.mentions ?? [])],
    replyToExternalMessageId:
      typeof input.extra?.replyTo === 'string' ? input.extra.replyTo : undefined,
    rawUnknownFields: unknown.length ? unknown : undefined,
  };
}

export function mapChannelError(
  channel: ChannelKind,
  code: string,
): { httpLike: number; message: string } {
  if (code === 'unauthorized') return { httpLike: 401, message: `${channel}:unauthorized` };
  if (code === 'rate_limited') return { httpLike: 429, message: `${channel}:rate_limited` };
  return { httpLike: 502, message: `${channel}:upstream_${code}` };
}
