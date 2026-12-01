/**
 * Inbound IM readiness from env-backed config (fail-closed without live creds).
 * WeCom supports either callback (Token/AES) or intelligent-bot long connection (BotID/Secret).
 */

import { ChannelStreamSession } from './channel-stream-session';

export interface DingTalkInboundConfig {
  clientId?: string;
  clientSecret?: string;
  /** Prefer secret:// ref when vault-backed; plaintext only for local smoke. */
  clientSecretRef?: string;
  testConversationId?: string;
  /** Outbound group-robot webhook (not Stream inbound). */
  webhookUrl?: string;
}

export interface WeComInboundConfig {
  corpId?: string;
  agentId?: string;
  secret?: string;
  token?: string;
  aesKey?: string;
  aesKeyRef?: string;
  testChatId?: string;
  /** Intelligent-bot long connection (preferred when present). */
  botId?: string;
  botSecret?: string;
}

export interface ImInboundReadiness {
  dingtalk: {
    ready: boolean;
    missing: string[];
    mode?: 'stream' | 'outbound_webhook_only';
    session?: ReturnType<ChannelStreamSession['snapshot']>;
  };
  wecom: {
    ready: boolean;
    missing: string[];
    mode?: 'aibot_ws' | 'callback';
    session?: ReturnType<ChannelStreamSession['snapshot']>;
  };
}

function secretRefOrPlain(
  plain: string | undefined,
  ref: string | undefined,
): string | undefined {
  if (ref?.startsWith('secret://')) return ref;
  if (plain) return `secret://env/inline`;
  return undefined;
}

export function assessDingTalkInbound(
  config: DingTalkInboundConfig,
): ImInboundReadiness['dingtalk'] {
  // Runtime Stream needs ClientId/Secret only; TEST_CONVERSATION_ID is
  // acceptance/unlock evidence (see check-enterprise-blocker-readiness).
  const missing: string[] = [];
  if (!config.clientId) missing.push('DINGTALK_CLIENT_ID');
  const secretRef = secretRefOrPlain(
    config.clientSecret,
    config.clientSecretRef,
  );
  if (!secretRef) missing.push('DINGTALK_CLIENT_SECRET');
  if (missing.length) {
    return {
      ready: false,
      missing: config.testConversationId
        ? missing
        : [...missing, 'DINGTALK_TEST_CONVERSATION_ID'],
      mode: config.webhookUrl ? 'outbound_webhook_only' : undefined,
    };
  }
  const session = new ChannelStreamSession('dingtalk', 'live', {
    clientId: config.clientId,
    clientSecretRef: secretRef,
  });
  const snap = session.connect();
  const acceptanceGap = config.testConversationId
    ? []
    : ['DINGTALK_TEST_CONVERSATION_ID'];
  return {
    ready: snap.connected,
    missing: snap.connected
      ? acceptanceGap
      : ['dingtalk_connect_failed', ...acceptanceGap],
    mode: 'stream',
    session: snap,
  };
}

export function assessWeComInbound(
  config: WeComInboundConfig,
): ImInboundReadiness['wecom'] {
  // Preferred: intelligent-bot WebSocket long connection
  if (config.botId && config.botSecret) {
    const session = new ChannelStreamSession('wecom', 'live', {
      token: config.botId,
      aesKeyRef: 'secret://env/wecom-bot-secret',
    });
    const snap = session.connect();
    return {
      ready: snap.connected,
      missing: snap.connected ? [] : ['wecom_aibot_connect_failed'],
      mode: 'aibot_ws',
      session: snap,
    };
  }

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
  // Prefer listing aibot keys when callback incomplete (matches this repo's .env)
  if (!config.botId) missing.push('WECOM_BOT_ID');
  if (!config.botSecret) missing.push('WECOM_BOT_SECRET');
  // Callback-only complete → ready without BotID
  const callbackMissing = missing.filter(
    (m) => m !== 'WECOM_BOT_ID' && m !== 'WECOM_BOT_SECRET',
  );
  if (callbackMissing.length === 0 && config.token && aesKeyRef) {
    const session = new ChannelStreamSession('wecom', 'live', {
      token: config.token,
      aesKeyRef,
    });
    const snap = session.connect();
    return {
      ready: snap.connected,
      missing: snap.connected ? [] : ['wecom_connect_failed'],
      mode: 'callback',
      session: snap,
    };
  }
  return { ready: false, missing };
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
