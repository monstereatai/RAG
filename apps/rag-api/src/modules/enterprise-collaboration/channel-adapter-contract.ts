/**
 * J05–J10 / J12–J14 — channel adapter contracts (live creds gated).
 */

import type { ChannelKind, NormalizedInboundMessage } from './channel-message';
import { normalizeInboundFixture } from './channel-message';

export type ChannelAdapterMode = 'mock' | 'sandbox' | 'live';

export interface ChannelCredentialsPresent {
  dingtalk?: boolean;
  wecom?: boolean;
  feishu?: boolean;
}

export interface ChannelOutboundPayload {
  kind: 'text' | 'markdown' | 'card' | 'secure_link';
  text?: string;
  card?: Record<string, unknown>;
  fileUrl?: string;
}

export function assertChannelLiveReady(
  channel: 'dingtalk' | 'wecom',
  creds: ChannelCredentialsPresent,
): void {
  const ok = channel === 'dingtalk' ? creds.dingtalk : creds.wecom;
  if (!ok) {
    throw new Error(`${channel}_credentials_missing`);
  }
}

export function receiveChannelMessageFixture(input: {
  channel: ChannelKind;
  tenantId: string;
  text: string;
  mode: ChannelAdapterMode;
  creds: ChannelCredentialsPresent;
}): NormalizedInboundMessage {
  if (input.mode === 'live') {
    if (input.channel === 'dingtalk') assertChannelLiveReady('dingtalk', input.creds);
    if (input.channel === 'wecom') assertChannelLiveReady('wecom', input.creds);
  }
  return normalizeInboundFixture({
    channel: input.channel,
    tenantId: input.tenantId,
    text: input.text,
  });
}

export function buildChannelReply(input: {
  channel: 'dingtalk' | 'wecom';
  payload: ChannelOutboundPayload;
  mode: ChannelAdapterMode;
  creds: ChannelCredentialsPresent;
}): { accepted: boolean; payload: ChannelOutboundPayload; blocker?: string } {
  try {
    if (input.mode === 'live') {
      assertChannelLiveReady(input.channel, input.creds);
    }
    return { accepted: true, payload: input.payload };
  } catch (error) {
    return {
      accepted: false,
      payload: input.payload,
      blocker: error instanceof Error ? error.message : 'channel_blocked',
    };
  }
}

/** J10 — single robot multi-role command aliases. */
export const CHANNEL_ROLE_ALIASES: Record<string, string> = {
  '/产品': 'product-manager',
  '/设计': 'ui-designer',
  '/前端': 'frontend-engineer',
  '/后端': 'backend-engineer',
  '/测试': 'qa-engineer',
  '/运营': 'game-operations',
  '/项目': 'project-manager',
};

export function resolveChannelRoleCommand(text: string): string | undefined {
  const token = text.trim().split(/\s+/)[0] ?? '';
  return CHANNEL_ROLE_ALIASES[token];
}
