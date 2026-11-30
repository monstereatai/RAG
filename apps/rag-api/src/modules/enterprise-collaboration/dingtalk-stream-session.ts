/**
 * DingTalk Stream inbound (J04/J05) — ClientId/Secret → gateway open → WS.
 * Topic: /v1.0/im/bot/messages/get. No third-party SDK; uses fetch + ws.
 */

import WebSocket from 'ws';
import type { DingTalkInboundTextPayload } from './dingtalk-bot-adapter';

export const DINGTALK_STREAM_GATEWAY =
  'https://api.dingtalk.com/v1.0/gateway/connections/open';
export const DINGTALK_BOT_CALLBACK_TOPIC = '/v1.0/im/bot/messages/get';
export const DINGTALK_STREAM_UA = 'rag-api-dingtalk-stream/1.0.0';

export interface DingTalkStreamCredentials {
  clientId: string;
  clientSecret: string;
  gatewayUrl?: string;
}

export interface DingTalkStreamOpenResult {
  endpoint: string;
  ticket: string;
}

export interface DingTalkStreamFrame {
  specVersion?: string;
  type?: string;
  headers?: {
    topic?: string;
    messageId?: string;
    contentType?: string;
    time?: string | number;
    appId?: string;
  };
  data?: string;
}

export interface DingTalkStreamLiveState {
  connected: boolean;
  attempts: number;
  lastError?: string;
  lastMessageId?: string;
}

export interface DingTalkStreamLiveHandlers {
  onConnected?: () => void;
  onMessage?: (msg: {
    messageId: string;
    raw: DingTalkInboundTextPayload;
  }) => void | Promise<void>;
  onError?: (err: string) => void;
  onDisconnected?: (reason: string) => void;
}

export function buildDingTalkStreamAck(input: {
  messageId: string;
  data: Record<string, unknown>;
  code?: number;
  message?: string;
}): string {
  return JSON.stringify({
    code: input.code ?? 200,
    message: input.message ?? 'OK',
    headers: {
      messageId: input.messageId,
      contentType: 'application/json',
    },
    data: JSON.stringify(input.data),
  });
}

export function parseDingTalkStreamRobotData(
  data: string,
): DingTalkInboundTextPayload {
  const parsed = JSON.parse(data) as DingTalkInboundTextPayload;
  if (!parsed?.msgId) {
    throw new Error('dingtalk_stream_missing_msgId');
  }
  return parsed;
}

/** Register Stream ticket (pure HTTP; injectable fetch for tests). */
export async function openDingTalkStreamConnection(
  creds: DingTalkStreamCredentials,
  options: {
    fetchImpl?: typeof fetch;
    ua?: string;
  } = {},
): Promise<DingTalkStreamOpenResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = creds.gatewayUrl || DINGTALK_STREAM_GATEWAY;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      ua: options.ua ?? DINGTALK_STREAM_UA,
      subscriptions: [
        { type: 'CALLBACK', topic: DINGTALK_BOT_CALLBACK_TOPIC },
      ],
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `dingtalk_stream_open_http_${res.status}:${text.slice(0, 200)}`,
    );
  }
  const body = (await res.json()) as {
    endpoint?: string;
    ticket?: string;
  };
  if (!body.endpoint || !body.ticket) {
    throw new Error('dingtalk_stream_open_missing_endpoint_ticket');
  }
  return { endpoint: body.endpoint, ticket: body.ticket };
}

function wsUrlFromOpen(open: DingTalkStreamOpenResult): string {
  const base = open.endpoint.replace(/\/$/, '');
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}ticket=${encodeURIComponent(open.ticket)}`;
}

const MAX_BACKOFF_MS = 60_000;

/**
 * Long-lived DingTalk Stream: open gateway → WS → CALLBACK ingest + ACK.
 * Reconnects with exponential backoff until stop().
 */
export class DingTalkStreamLiveSession {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private state: DingTalkStreamLiveState = {
    connected: false,
    attempts: 0,
  };

  constructor(
    private readonly creds: DingTalkStreamCredentials,
    private readonly handlers: DingTalkStreamLiveHandlers = {},
    private readonly options: {
      fetchImpl?: typeof fetch;
      maxBackoffMs?: number;
    } = {},
  ) {}

  getState(): DingTalkStreamLiveState {
    return { ...this.state };
  }

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownSocket();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.teardownSocket();
    this.state.attempts += 1;
    this.state.connected = false;
    this.state.lastError = undefined;

    try {
      const open = await openDingTalkStreamConnection(this.creds, {
        fetchImpl: this.options.fetchImpl,
      });
      if (this.stopped) return;
      const url = wsUrlFromOpen(open);
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.on('open', () => {
        this.state.connected = true;
        this.state.attempts = 0;
        this.handlers.onConnected?.();
      });

      ws.on('message', (data) => {
        void this.onFrame(String(data));
      });

      ws.on('error', (err) => {
        const msg = err instanceof Error ? err.message : 'ws_error';
        this.state.lastError = msg;
        this.handlers.onError?.(msg);
      });

      ws.on('close', () => {
        this.state.connected = false;
        if (!this.stopped) {
          this.state.lastError = this.state.lastError ?? 'ws_closed';
          this.handlers.onDisconnected?.(this.state.lastError);
          this.scheduleReconnect();
        }
      });
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'dingtalk_stream_connect_failed';
      this.state.lastError = msg;
      this.handlers.onError?.(msg);
      if (!this.stopped) this.scheduleReconnect();
    }
  }

  private async onFrame(raw: string): Promise<void> {
    let frame: DingTalkStreamFrame;
    try {
      frame = JSON.parse(raw) as DingTalkStreamFrame;
    } catch {
      this.handlers.onError?.('bad_json');
      return;
    }

    const messageId = frame.headers?.messageId ?? '';
    const topic = frame.headers?.topic ?? '';

    if (frame.type === 'SYSTEM' && topic === 'ping') {
      let opaque: unknown = undefined;
      try {
        opaque = JSON.parse(frame.data || '{}').opaque;
      } catch {
        opaque = undefined;
      }
      this.sendAck(
        buildDingTalkStreamAck({
          messageId,
          data: { opaque },
        }),
      );
      return;
    }

    if (frame.type === 'SYSTEM' && topic === 'disconnect') {
      this.state.lastError = 'server_disconnect';
      try {
        this.ws?.close();
      } catch {
        /* ignore */
      }
      return;
    }

    if (
      frame.type === 'CALLBACK' &&
      topic === DINGTALK_BOT_CALLBACK_TOPIC &&
      frame.data
    ) {
      this.state.lastMessageId = messageId;
      try {
        const payload = parseDingTalkStreamRobotData(frame.data);
        await this.handlers.onMessage?.({ messageId, raw: payload });
        this.sendAck(
          buildDingTalkStreamAck({
            messageId,
            data: { response: null },
          }),
        );
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'callback_handle_failed';
        this.handlers.onError?.(msg);
        this.sendAck(
          buildDingTalkStreamAck({
            messageId,
            code: 500,
            message: 'internal error',
            data: { response: null },
          }),
        );
      }
    }
  }

  private sendAck(payload: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(payload);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const max = this.options.maxBackoffMs ?? MAX_BACKOFF_MS;
    const backoff = Math.min(
      max,
      500 * 2 ** Math.min(Math.max(this.state.attempts - 1, 0), 6),
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, backoff);
  }

  private teardownSocket(): void {
    if (!this.ws) return;
    const ws = this.ws;
    this.ws = null;
    try {
      ws.removeAllListeners();
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close();
      }
    } catch {
      /* ignore */
    }
  }
}
