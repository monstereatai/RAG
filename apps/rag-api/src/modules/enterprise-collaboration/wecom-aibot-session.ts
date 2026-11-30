/**
 * WeCom intelligent-bot long connection (J07/J08) — BotID + Secret → wss subscribe.
 * Official: wss://openws.work.weixin.qq.com · cmd aibot_subscribe.
 */

import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type { NormalizedInboundMessage } from './channel-message';

export const WECOM_AIBOT_WS_URL = 'wss://openws.work.weixin.qq.com';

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

/** Map aibot_msg_callback body → normalized inbound (group @ / single). */
export function parseWeComAibotMsgCallback(
  body: {
    msgid?: string;
    aibotid?: string;
    chatid?: string;
    chattype?: string;
    from?: { userid?: string };
    msgtype?: string;
    text?: { content?: string };
  },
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
        const msg = JSON.parse(String(data)) as {
          headers?: { req_id?: string };
          errcode?: number;
          errmsg?: string;
          cmd?: string;
        };
        // Subscribe ack may echo req_id without cmd.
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
