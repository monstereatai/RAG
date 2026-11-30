/**
 * Inbound IM readiness from env-backed config (fail-closed without live creds).
 * Used by blocker readiness and future Stream/callback bootstrap.
 */

import { ChannelStreamSession } from './channel-stream-session';

export interface DingTalkInboundConfig {
  clientId?: string;
  clientSecret?: string;
  /** Prefer secret:// ref when vault-backed; plaintext only for local smoke. */
  clientSecretRef?: string;
  testConversationId?: string;
}

export interface WeComInboundConfig {
  corpId?: string;
  agentId?: string;
  secret?: string;
  token?: string;
  aesKey?: string;
  aesKeyRef?: string;
  testChatId?: string;
}

export interface ImInboundReadiness {
  dingtalk: {
    ready: boolean;
    missing: string[];
    session?: ReturnType<ChannelStreamSession['snapshot']>;
  };
  wecom: {
    ready: boolean;
    missing: string[];
    session?: ReturnType<ChannelStreamSession['snapshot']>;
  };
}

function secretRefOrPlain(
  plain: string | undefined,
  ref: string | undefined,
): string | undefined {
  if (ref?.startsWith('secret://')) return ref;
  if (plain) return `secret://env/inline`; // mark presence without storing plaintext in session
  return undefined;
}

export function assessDingTalkInbound(
  config: DingTalkInboundConfig,
): ImInboundReadiness['dingtalk'] {
  const missing: string[] = [];
  if (!config.clientId) missing.push('DINGTALK_CLIENT_ID');
  const secretRef = secretRefOrPlain(
    config.clientSecret,
    config.clientSecretRef,
  );
  if (!secretRef) missing.push('DINGTALK_CLIENT_SECRET');
  if (!config.testConversationId) missing.push('DINGTALK_TEST_CONVERSATION_ID');
  if (missing.length) {
    return { ready: false, missing };
  }
  const session = new ChannelStreamSession('dingtalk', 'live', {
    clientId: config.clientId,
    clientSecretRef: secretRef,
  });
  const snap = session.connect();
  return {
    ready: snap.connected,
    missing: snap.connected ? [] : ['dingtalk_connect_failed'],
    session: snap,
  };
}

export function assessWeComInbound(
  config: WeComInboundConfig,
): ImInboundReadiness['wecom'] {
  const missing: string[] = [];
  if (!config.corpId) missing.push('WECOM_CORP_ID');
  if (!config.secret) missing.push('WECOM_SECRET');
  if (!config.token) missing.push('WECOM_TOKEN');
  const aesKeyRef = config.aesKeyRef?.startsWith('secret://')
    ? config.aesKeyRef
    : config.aesKey
      ? 'secret://env/wecom-aes'
      : undefined;
  if (!aesKeyRef) missing.push('WECOM_AES_KEY');
  if (!config.testChatId) missing.push('WECOM_TEST_CHAT_ID');
  if (missing.length) {
    return { ready: false, missing };
  }
  const session = new ChannelStreamSession('wecom', 'live', {
    token: config.token,
    aesKeyRef,
  });
  const snap = session.connect();
  return {
    ready: snap.connected,
    missing: snap.connected ? [] : ['wecom_connect_failed'],
    session: snap,
  };
}

export function assessImInboundReadiness(input: {
  dingtalk: DingTalkInboundConfig;
  wecom: WeComInboundConfig;
}): ImInboundReadiness {
  return {
    dingtalk: assessDingTalkInbound(input.dingtalk),
    wecom: assessWeComInbound(input.wecom),
  };
}
