/**
 * WeCom intelligent-bot long connection (J07/J08) — BotID + Secret → wss subscribe.
 * Official: wss://openws.work.weixin.qq.com · aibot_subscribe / msg+event callback /
 * aibot_respond_msg (stream|template_card) / aibot_respond_update_msg / ping.
 * Help: https://open.work.weixin.qq.com/help2/pc/cat?doc_id=21661
 * Dev:  https://developer.work.weixin.qq.com/document/path/101463
 */

import { randomUUID } from 'node:crypto';
import WebSocket, { type RawData } from 'ws';
import type { NormalizedInboundMessage } from './channel-message';

/** ws delivers Buffer | ArrayBuffer | Buffer[]; frames are UTF-8 JSON strings. */
function rawDataToText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  return Buffer.from(data).toString('utf8');
}

export const WECOM_AIBOT_WS_URL = 'wss://openws.work.weixin.qq.com';
export const WECOM_AIBOT_PING_INTERVAL_MS = 30_000;
/** After peer kick (Nest reload / smoke), wait before reclaiming the single-bot slot. */
export const WECOM_AIBOT_KICK_COOLDOWN_MS = 10_000;

export interface WeComAibotCredentials {
  botId: string;
  secret: string;
  wsUrl?: string;
}

export interface WeComAibotSubscribeResult {
  ok: boolean;
  errcode?: number;
  errmsg?: string;
  reqId: string;
  durationMs: number;
}

export interface WeComAibotCallbackBody {
  msgid?: string;
  aibotid?: string;
  chatid?: string;
  chattype?: string;
  from?: { userid?: string };
  msgtype?: string;
  text?: { content?: string };
  event?: {
    eventtype?: string;
    event_key?: string;
    task_id?: string;
    card_type?: string;
    selected_items?: unknown;
  };
}

/**
 * Official aibot event types: enter_chat / template_card_event / feedback_event /
 * disconnected_event. The platform may add new values, so the type stays open.
 */
export type WeComAibotEventType = string;

export interface WeComAibotTemplateCardEvent {
  reqId: string;
  msgid: string;
  aibotid?: string;
  chatid?: string;
  chattype?: string;
  userid?: string;
  eventKey: string;
  taskId: string;
}

export interface WeComAibotWsFrame {
  cmd?: string;
  headers?: { req_id?: string };
  errcode?: number;
  errmsg?: string;
  body?: WeComAibotCallbackBody;
}

export interface WeComAibotLiveState {
  connected: boolean;
  subscribed: boolean;
  attempts: number;
  lastError?: string;
}

export interface WeComAibotLiveHandlers {
  onSubscribed?: (result: WeComAibotSubscribeResult) => void;
  onMessage?: (msg: {
    reqId: string;
    body: WeComAibotCallbackBody;
  }) => void | Promise<void>;
  onEvent?: (msg: {
    reqId: string;
    eventType: WeComAibotEventType;
    body: WeComAibotCallbackBody;
  }) => void | Promise<void>;
  onError?: (err: string) => void;
  onDisconnected?: (reason: string) => void;
}

/** Build aibot_respond_msg stream text (finish=true for one-shot ack). */
export function buildAibotRespondStream(input: {
  reqId: string;
  content: string;
  streamId?: string;
  finish?: boolean;
}): string {
  return JSON.stringify({
    cmd: 'aibot_respond_msg',
    headers: { req_id: input.reqId },
    body: {
      msgtype: 'stream',
      stream: {
        id: input.streamId ?? randomUUID(),
        finish: input.finish !== false,
        content: input.content,
      },
    },
  });
}

/** Build aibot_respond_msg template_card (approval / interaction). */
export function buildAibotRespondTemplateCard(input: {
  reqId: string;
  templateCard: {
    card_type: string;
    main_title: { title: string; desc?: string };
    button_list: Array<{ text: string; style?: number; key: string }>;
    task_id: string;
  };
}): string {
  return JSON.stringify({
    cmd: 'aibot_respond_msg',
    headers: { req_id: input.reqId },
    body: {
      msgtype: 'template_card',
      template_card: input.templateCard,
    },
  });
}

/** Build aibot_respond_update_msg after template_card_event. */
export function buildAibotRespondUpdateCard(input: {
  reqId: string;
  templateCard: Record<string, unknown>;
}): string {
  return JSON.stringify({
    cmd: 'aibot_respond_update_msg',
    headers: { req_id: input.reqId },
    body: {
      response_type: 'update_template_card',
      template_card: input.templateCard,
    },
  });
}

/** Build aibot_respond_welcome_msg for enter_chat. */
export function buildAibotRespondWelcome(input: {
  reqId: string;
  content: string;
}): string {
  return JSON.stringify({
    cmd: 'aibot_respond_welcome_msg',
    headers: { req_id: input.reqId },
    body: {
      msgtype: 'text',
      text: { content: input.content },
    },
  });
}

/**
 * Build aibot_send_msg for async / long-task notify (no inbound req_id binding).
 * Official: chatid + chat_type; supports markdown / template_card.
 */
export function buildAibotSendMsg(input: {
  reqId?: string;
  chatid: string;
  chatType?: 0 | 1 | 2;
  msgtype: 'markdown' | 'template_card';
  markdown?: { content: string };
  templateCard?: Record<string, unknown>;
}): string {
  const body: Record<string, unknown> = {
    chatid: input.chatid,
    chat_type: input.chatType ?? 0,
    msgtype: input.msgtype,
  };
  if (input.msgtype === 'markdown') {
    body.markdown = input.markdown ?? { content: '' };
  } else {
    body.template_card = input.templateCard ?? {};
  }
  return JSON.stringify({
    cmd: 'aibot_send_msg',
    headers: { req_id: input.reqId ?? randomUUID() },
    body,
  });
}

export function isAibotMsgCallback(frame: WeComAibotWsFrame): boolean {
  return frame.cmd === 'aibot_msg_callback' && Boolean(frame.body);
}

export function isAibotEventCallback(frame: WeComAibotWsFrame): boolean {
  return frame.cmd === 'aibot_event_callback' && Boolean(frame.body);
}

export function parseWeComAibotTemplateCardEvent(input: {
  reqId: string;
  body: WeComAibotCallbackBody;
}): WeComAibotTemplateCardEvent {
  const event = input.body.event;
  if (event?.eventtype !== 'template_card_event') {
    throw new Error('wecom_aibot_not_template_card_event');
  }
  const msgid = input.body.msgid;
  const eventKey = event.event_key;
  const taskId = event.task_id;
  if (!msgid || !eventKey || !taskId) {
    throw new Error('wecom_aibot_template_card_missing_fields');
  }
  return {
    reqId: input.reqId,
    msgid: String(msgid),
    aibotid: input.body.aibotid,
    chatid: input.body.chatid,
    chattype: input.body.chattype,
    userid: input.body.from?.userid,
    eventKey: String(eventKey),
    taskId: String(taskId),
  };
}

/** Map aibot_msg_callback body → normalized inbound (group @ / single). */
export function parseWeComAibotMsgCallback(
  body: WeComAibotCallbackBody,
  tenantId: string,
): NormalizedInboundMessage {
  if (!body.msgid || !body.from?.userid) {
    throw new Error('wecom_aibot_missing_identity');
  }
  if (body.msgtype !== 'text') {
    throw new Error(`wecom_aibot_unsupported_msgtype:${body.msgtype}`);
  }
  return {
    version: 1,
    identity: {
      channel: 'wecom',
      externalOrgId: body.aibotid,
      externalUserId: body.from.userid,
      externalGroupId: body.chattype === 'group' ? body.chatid : undefined,
      externalMessageId: String(body.msgid),
    },
    tenantId,
    text: String(body.text?.content ?? '').trim(),
    attachmentIds: [],
    mentions: [],
    rawUnknownFields: [],
  };
}

/**
 * Live subscribe smoke: connect → aibot_subscribe → require errcode 0 → close.
 * Does not keep a long-lived process; suitable for acceptance evidence.
 */
export function subscribeWeComAibotOnce(
  creds: WeComAibotCredentials,
  options: { timeoutMs?: number } = {},
): Promise<WeComAibotSubscribeResult> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const reqId = randomUUID();
  const url = creds.wsUrl || WECOM_AIBOT_WS_URL;
  const started = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Omit<WeComAibotSubscribeResult, 'durationMs'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve({ ...result, durationMs: Date.now() - started });
    };

    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      finish({ ok: false, errmsg: 'subscribe_timeout', reqId });
    }, timeoutMs);

    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          cmd: 'aibot_subscribe',
          headers: { req_id: reqId },
          body: { bot_id: creds.botId, secret: creds.secret },
        }),
      );
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(rawDataToText(data)) as WeComAibotWsFrame;
        if (
          msg.headers?.req_id === reqId ||
          (typeof msg.errcode === 'number' && !msg.cmd)
        ) {
          finish({
            ok: msg.errcode === 0,
            errcode: msg.errcode,
            errmsg: msg.errmsg,
            reqId,
          });
        }
      } catch {
        finish({ ok: false, errmsg: 'bad_json', reqId });
      }
    });

    ws.on('error', (err) => {
      finish({
        ok: false,
        errmsg: err instanceof Error ? err.message : 'ws_error',
        reqId,
      });
    });

    ws.on('close', () => {
      if (!settled) {
        finish({ ok: false, errmsg: 'ws_closed_before_ack', reqId });
      }
    });
  });
}

const MAX_BACKOFF_MS = 60_000;

/**
 * Long-lived aibot WS: subscribe → 30s ping → aibot_msg_callback → optional respond.
 * Reconnects with exponential backoff until stop().
 */
export class WeComAibotLiveSession {
  private ws: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private subscribeReqId = '';
  private subscribeStartedAt = 0;
  /** Extra delay after disconnected_event so a newer Nest/smoke instance can own the slot. */
  private kickCooldownMs = 0;
  private state: WeComAibotLiveState = {
    connected: false,
    subscribed: false,
    attempts: 0,
  };

  constructor(
    private readonly creds: WeComAibotCredentials,
    private readonly handlers: WeComAibotLiveHandlers = {},
    private readonly options: {
      pingIntervalMs?: number;
      maxBackoffMs?: number;
      kickCooldownMs?: number;
    } = {},
  ) {}

  getState(): WeComAibotLiveState {
    return { ...this.state };
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    this.teardownSocket();
  }

  private sendRaw(payload: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(payload);
    return true;
  }

  /** Send stream text reply bound to the callback req_id. */
  respondText(reqId: string, content: string): boolean {
    return this.respondStream(reqId, content, randomUUID(), true);
  }

  /** Send or update a stream text reply using its stable stream id. */
  respondStream(
    reqId: string,
    content: string,
    streamId: string,
    finish: boolean,
  ): boolean {
    return this.sendRaw(
      buildAibotRespondStream({ reqId, content, streamId, finish }),
    );
  }

  /** Send template_card reply (approval / interaction) on the same req_id. */
  respondTemplateCard(
    reqId: string,
    templateCard: {
      card_type: string;
      main_title: { title: string; desc?: string };
      button_list: Array<{ text: string; style?: number; key: string }>;
      task_id: string;
    },
  ): boolean {
    return this.sendRaw(buildAibotRespondTemplateCard({ reqId, templateCard }));
  }

  /** Update template card after template_card_event (5s window). */
  respondUpdateCard(
    reqId: string,
    templateCard: Record<string, unknown>,
  ): boolean {
    return this.sendRaw(buildAibotRespondUpdateCard({ reqId, templateCard }));
  }

  /** Welcome text for enter_chat (5s window). */
  respondWelcome(reqId: string, content: string): boolean {
    return this.sendRaw(buildAibotRespondWelcome({ reqId, content }));
  }

  /** Active push (long-task / async_notify) to a chatid. */
  sendMsg(input: {
    chatid: string;
    chatType?: 0 | 1 | 2;
    msgtype: 'markdown' | 'template_card';
    markdown?: { content: string };
    templateCard?: Record<string, unknown>;
  }): boolean {
    return this.sendRaw(buildAibotSendMsg(input));
  }

  private connect(): void {
    if (this.stopped) return;
    this.clearTimers();
    this.teardownSocket();
    this.subscribeReqId = randomUUID();
    this.subscribeStartedAt = Date.now();
    this.state.attempts += 1;
    this.state.subscribed = false;
    this.state.connected = false;
    this.state.lastError = undefined;

    const url = this.creds.wsUrl || WECOM_AIBOT_WS_URL;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on('open', () => {
      this.state.connected = true;
      ws.send(
        JSON.stringify({
          cmd: 'aibot_subscribe',
          headers: { req_id: this.subscribeReqId },
          body: { bot_id: this.creds.botId, secret: this.creds.secret },
        }),
      );
    });

    ws.on('message', (data) => {
      void this.onFrame(rawDataToText(data));
    });

    ws.on('error', (err) => {
      const msg = err instanceof Error ? err.message : 'ws_error';
      this.state.lastError = msg;
      this.handlers.onError?.(msg);
    });

    ws.on('close', () => {
      this.state.connected = false;
      this.state.subscribed = false;
      this.clearPing();
      if (!this.stopped) {
        this.state.lastError = this.state.lastError ?? 'ws_closed';
        this.handlers.onDisconnected?.(this.state.lastError);
        this.scheduleReconnect();
      }
    });
  }

  private async onFrame(raw: string): Promise<void> {
    let frame: WeComAibotWsFrame;
    try {
      frame = JSON.parse(raw) as WeComAibotWsFrame;
    } catch {
      this.handlers.onError?.('bad_json');
      return;
    }

    if (
      !this.state.subscribed &&
      (frame.headers?.req_id === this.subscribeReqId ||
        (typeof frame.errcode === 'number' && !frame.cmd))
    ) {
      const result: WeComAibotSubscribeResult = {
        ok: frame.errcode === 0,
        errcode: frame.errcode,
        errmsg: frame.errmsg,
        reqId: this.subscribeReqId,
        durationMs: Date.now() - this.subscribeStartedAt,
      };
      if (result.ok) {
        this.state.subscribed = true;
        this.state.attempts = 0;
        this.startPing();
      } else {
        this.state.lastError = result.errmsg ?? `errcode_${result.errcode}`;
      }
      this.handlers.onSubscribed?.(result);
      if (!result.ok) {
        try {
          this.ws?.close();
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (isAibotMsgCallback(frame)) {
      const reqId = frame.headers?.req_id ?? randomUUID();
      try {
        await this.handlers.onMessage?.({
          reqId,
          body: frame.body as WeComAibotCallbackBody,
        });
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'on_message_failed';
        this.handlers.onError?.(msg);
      }
      return;
    }

    if (isAibotEventCallback(frame)) {
      const reqId = frame.headers?.req_id ?? randomUUID();
      const body = frame.body as WeComAibotCallbackBody;
      const eventType = body.event?.eventtype ?? 'unknown';
      try {
        await this.handlers.onEvent?.({ reqId, eventType, body });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'on_event_failed';
        this.handlers.onError?.(msg);
      }
      // Official: new subscribe kicks old connection via disconnected_event.
      // Close socket; ws 'close' schedules ONE reconnect with kick cooldown so a
      // newer Nest/smoke process can keep the single-bot connection.
      if (eventType === 'disconnected_event') {
        this.state.lastError = 'server_disconnected_event';
        this.kickCooldownMs =
          this.options.kickCooldownMs ?? WECOM_AIBOT_KICK_COOLDOWN_MS;
        this.handlers.onDisconnected?.('disconnected_event');
        this.clearPing();
        try {
          this.ws?.close();
        } catch {
          /* ignore */
        }
      }
    }
  }

  private startPing(): void {
    this.clearPing();
    const interval =
      this.options.pingIntervalMs ?? WECOM_AIBOT_PING_INTERVAL_MS;
    this.pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.ws.send(
        JSON.stringify({
          cmd: 'ping',
          headers: { req_id: randomUUID() },
        }),
      );
    }, interval);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const max = this.options.maxBackoffMs ?? MAX_BACKOFF_MS;
    const exponential = Math.min(
      max,
      500 * 2 ** Math.min(Math.max(this.state.attempts - 1, 0), 6),
    );
    const cooldown = this.kickCooldownMs;
    this.kickCooldownMs = 0;
    const backoff = Math.min(max, Math.max(exponential, cooldown));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, backoff);
  }

  private clearPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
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
