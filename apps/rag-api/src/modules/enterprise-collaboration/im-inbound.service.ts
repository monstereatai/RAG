/**
 * Nest runtime glue for DingTalk/WeCom inbound (fail-closed without creds).
 * Adapters remain pure; this service is the only Nest entry that reads config.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import {
  applyChannelApprovalDecision,
  type ChannelApprovalAction,
} from './channel-approval-callback';
import type { ApprovalRecord } from './approval-guard';
import { WebhookReplayGuard } from './channel-webhook-security';
import {
  handleDingTalkInbound,
  type DingTalkInboundTextPayload,
} from './dingtalk-bot-adapter';
import {
  planDingTalkDispatch,
  planWeComDispatch,
  type ImInboundDispatchPlan,
} from './im-inbound-dispatch';
import {
  assessImInboundReadiness,
  type ImInboundReadiness,
} from './im-inbound-readiness';
import {
  handleWeComInbound,
  type WeComInboundTextPayload,
} from './wecom-bot-adapter';
import {
  DingTalkStreamLiveSession,
  openDingTalkStreamConnection,
} from './dingtalk-stream-session';
import {
  parseWeComAibotMsgCallback,
  subscribeWeComAibotOnce,
  WeComAibotLiveSession,
  type WeComAibotSubscribeResult,
} from './wecom-aibot-session';

export type ImBootstrapChannelStatus =
  | 'disabled'
  | 'credentials_ready_awaiting_live_io'
  | 'accepting_http'
  | 'aibot_subscribed'
  | 'aibot_subscribe_failed'
  | 'stream_connected'
  | 'stream_connect_failed';

@Injectable()
export class ImInboundService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ImInboundService.name);
  private readonly replay = new WebhookReplayGuard();
  private readiness: ImInboundReadiness = {
    dingtalk: { ready: false, missing: ['not_initialized'] },
    wecom: { ready: false, missing: ['not_initialized'] },
  };
  private bootstrap: {
    dingtalk: ImBootstrapChannelStatus;
    wecom: ImBootstrapChannelStatus;
  } = { dingtalk: 'disabled', wecom: 'disabled' };
  private wecomAibotLive: WeComAibotSubscribeResult | null = null;
  private aibotSession: WeComAibotLiveSession | null = null;
  private dingtalkStreamSession: DingTalkStreamLiveSession | null = null;
  private dingtalkStreamOpen: { ok: boolean; error?: string } | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    this.refreshReadiness();
    const dt = this.readiness.dingtalk.ready
      ? 'credentials_ready_awaiting_live_io'
      : 'disabled';
    const wc: ImBootstrapChannelStatus = this.readiness.wecom.ready
      ? 'credentials_ready_awaiting_live_io'
      : 'disabled';
    this.bootstrap = { dingtalk: dt, wecom: wc };
    this.logger.log(
      `IM inbound bootstrap dingtalk=${dt} wecom=${wc} ` +
        `mode=${this.readiness.wecom.mode ?? 'none'} ` +
        `dtMissing=${this.readiness.dingtalk.missing.join(',') || 'none'} ` +
        `wcMissing=${this.readiness.wecom.missing.join(',') || 'none'}`,
    );
    const rawWc = this.config.get<boolean | string>('wecom.aibotAutostart');
    const wcAutostart =
      rawWc !== false && rawWc !== '0' && rawWc !== 'false';
    if (wcAutostart && this.readiness.wecom.mode === 'aibot_ws') {
      this.startWeComAibotSession();
    }
    const rawDt = this.config.get<boolean | string>('dingtalk.streamAutostart');
    const dtAutostart =
      rawDt !== false && rawDt !== '0' && rawDt !== 'false';
    if (dtAutostart && this.readiness.dingtalk.ready) {
      this.startDingTalkStreamSession();
    }
  }

  onModuleDestroy(): void {
    this.aibotSession?.stop();
    this.aibotSession = null;
    this.dingtalkStreamSession?.stop();
    this.dingtalkStreamSession = null;
  }

  async probeDingTalkStream(): Promise<{
    ok: boolean;
    endpointPresent?: boolean;
    error?: string;
  } | null> {
    const clientId = this.config.get<string>('dingtalk.clientId') || '';
    const clientSecret = this.config.get<string>('dingtalk.clientSecret') || '';
    if (!clientId || !clientSecret) return null;
    try {
      const open = await openDingTalkStreamConnection({
        clientId,
        clientSecret,
      });
      this.dingtalkStreamOpen = { ok: true };
      this.bootstrap.dingtalk = 'stream_connected';
      return { ok: true, endpointPresent: Boolean(open.endpoint) };
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'dingtalk_stream_open_failed';
      this.dingtalkStreamOpen = { ok: false, error: msg };
      this.bootstrap.dingtalk = 'stream_connect_failed';
      return { ok: false, error: msg };
    }
  }

  /** Start long-lived DingTalk Stream when ClientId/Secret present. */
  startDingTalkStreamSession(): boolean {
    const clientId = this.config.get<string>('dingtalk.clientId') || '';
    const clientSecret = this.config.get<string>('dingtalk.clientSecret') || '';
    if (!clientId || !clientSecret) return false;
    this.dingtalkStreamSession?.stop();
    this.dingtalkStreamSession = new DingTalkStreamLiveSession(
      { clientId, clientSecret },
      {
        onConnected: () => {
          this.dingtalkStreamOpen = { ok: true };
          this.bootstrap.dingtalk = 'stream_connected';
          this.logger.log('DingTalk Stream session connected');
        },
        onMessage: async ({ raw }) => {
          const tenantId =
            this.config.get<string>('dingtalk.inboundTenantId') || 'default';
          const configured = String(
            this.config.get<string>('dingtalk.boundUserIds') || '',
          )
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          const sender = raw.senderStaffId || raw.senderId;
          const boundExternalUserIds =
            configured.length > 0 ? configured : sender ? [sender] : [];
          const ingested = this.ingestDingTalk({
            raw,
            tenantId,
            boundExternalUserIds,
          });
          if (!ingested.result.ok) {
            this.logger.warn(
              `DingTalk Stream ingest rejected code=${ingested.result.code} ` +
                `reason=${ingested.result.reason}`,
            );
            return;
          }
          const ackText =
            ingested.dispatch?.ack.kind === 'dingtalk_text'
              ? ingested.dispatch.ack.payload.text.content
              : '已接收，处理中';
          const delivered = await this.deliverDingTalkSessionWebhook(
            raw.sessionWebhook,
            raw.sessionWebhookExpiredTime,
            { msgtype: 'text', text: { content: ackText } },
          );
          this.logger.log(
            `DingTalk Stream dispatch taskId=${ingested.dispatch?.taskId ?? 'n/a'} ` +
              `sessionWebhookSent=${delivered}`,
          );
        },
        onError: (err) => {
          this.dingtalkStreamOpen = { ok: false, error: err };
          this.bootstrap.dingtalk = 'stream_connect_failed';
          this.logger.warn(`DingTalk Stream error: ${err}`);
        },
        onDisconnected: (reason) => {
          if (this.bootstrap.dingtalk === 'stream_connected') {
            this.bootstrap.dingtalk = 'credentials_ready_awaiting_live_io';
          }
          this.logger.warn(`DingTalk Stream disconnected: ${reason}`);
        },
      },
    );
    this.dingtalkStreamSession.start();
    return true;
  }

  /** Best-effort sessionWebhook reply (valid within expiry window). */
  async deliverDingTalkSessionWebhook(
    sessionWebhook: string | undefined,
    expiredTime: number | undefined,
    body: { msgtype: string; text: { content: string } },
  ): Promise<boolean> {
    if (!sessionWebhook) return false;
    if (
      typeof expiredTime === 'number' &&
      Number.isFinite(expiredTime) &&
      Date.now() > expiredTime
    ) {
      return false;
    }
    try {
      const res = await fetch(sessionWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async probeWeComAibot(): Promise<WeComAibotSubscribeResult | null> {
    const botId = this.config.get<string>('wecom.botId') || '';
    const botSecret = this.config.get<string>('wecom.botSecret') || '';
    if (!botId || !botSecret) return null;
    const result = await subscribeWeComAibotOnce(
      {
        botId,
        secret: botSecret,
        wsUrl: this.config.get<string>('wecom.botWsUrl') || undefined,
      },
      { timeoutMs: 12_000 },
    );
    this.wecomAibotLive = result;
    this.bootstrap.wecom = result.ok
      ? 'aibot_subscribed'
      : 'aibot_subscribe_failed';
    return result;
  }

  /** Start (or restart) long-lived aibot WS when BotID/Secret present. */
  startWeComAibotSession(): boolean {
    const botId = this.config.get<string>('wecom.botId') || '';
    const botSecret = this.config.get<string>('wecom.botSecret') || '';
    if (!botId || !botSecret) return false;
    this.aibotSession?.stop();
    this.aibotSession = new WeComAibotLiveSession(
      {
        botId,
        secret: botSecret,
        wsUrl: this.config.get<string>('wecom.botWsUrl') || undefined,
      },
      {
        onSubscribed: (result) => {
          this.wecomAibotLive = result;
          this.bootstrap.wecom = result.ok
            ? 'aibot_subscribed'
            : 'aibot_subscribe_failed';
          this.logger.log(
            `WeCom aibot session subscribe ok=${result.ok} ` +
              `errcode=${result.errcode ?? 'n/a'} errmsg=${result.errmsg ?? ''} ` +
              `durationMs=${result.durationMs}`,
          );
        },
        onMessage: async ({ reqId, body }) => {
          const tenantId =
            this.config.get<string>('wecom.inboundTenantId') || 'default';
          const configured = String(
            this.config.get<string>('wecom.boundUserIds') || '',
          )
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          const sender = body.from?.userid;
          const boundExternalUserIds =
            configured.length > 0
              ? configured
              : sender
                ? [sender]
                : [];
          const ingested = this.ingestWeComAibot({
            body,
            tenantId,
            boundExternalUserIds,
          });
          if (!ingested.result.ok) {
            this.logger.warn(
              `WeCom aibot ingest rejected code=${ingested.result.code} ` +
                `reason=${ingested.result.reason}`,
            );
            return;
          }
          const ackText =
            ingested.dispatch?.ack.kind === 'wecom_text'
              ? ingested.dispatch.ack.payload.text.content
              : '已接收，处理中';
          const sent = this.aibotSession?.respondText(reqId, ackText) ?? false;
          this.logger.log(
            `WeCom aibot dispatch taskId=${ingested.dispatch?.taskId ?? 'n/a'} ` +
              `respondSent=${sent}`,
          );
        },
        onError: (err) => {
          this.logger.warn(`WeCom aibot session error: ${err}`);
        },
        onDisconnected: (reason) => {
          if (this.bootstrap.wecom === 'aibot_subscribed') {
            this.bootstrap.wecom = 'credentials_ready_awaiting_live_io';
          }
          this.logger.warn(`WeCom aibot disconnected: ${reason}`);
        },
      },
    );
    this.aibotSession.start();
    return true;
  }

  refreshReadiness(): ImInboundReadiness {
    this.readiness = assessImInboundReadiness({
      dingtalk: {
        clientId: this.config.get<string>('dingtalk.clientId') || undefined,
        clientSecret:
          this.config.get<string>('dingtalk.clientSecret') || undefined,
        testConversationId:
          this.config.get<string>('dingtalk.testConversationId') || undefined,
        webhookUrl: this.config.get<string>('dingtalk.webhookUrl') || undefined,
      },
      wecom: {
        corpId: this.config.get<string>('wecom.corpId') || undefined,
        agentId: this.config.get<string>('wecom.agentId') || undefined,
        secret: this.config.get<string>('wecom.secret') || undefined,
        token: this.config.get<string>('wecom.token') || undefined,
        aesKey: this.config.get<string>('wecom.aesKey') || undefined,
        testChatId: this.config.get<string>('wecom.testChatId') || undefined,
        botId: this.config.get<string>('wecom.botId') || undefined,
        botSecret: this.config.get<string>('wecom.botSecret') || undefined,
      },
    });
    return this.readiness;
  }

  getStatus() {
    return {
      readiness: this.refreshReadiness(),
      bootstrap: { ...this.bootstrap },
      wecomAibotLive: this.wecomAibotLive
        ? {
            ok: this.wecomAibotLive.ok,
            errcode: this.wecomAibotLive.errcode,
            errmsg: this.wecomAibotLive.errmsg,
            durationMs: this.wecomAibotLive.durationMs,
          }
        : null,
      wecomAibotSession: this.aibotSession?.getState() ?? null,
      dingtalkStream: this.dingtalkStreamOpen,
      dingtalkStreamSession: this.dingtalkStreamSession?.getState() ?? null,
      note:
        'WeCom prefers WECOM_BOT_ID/SECRET long-connection; DingTalk @ needs CLIENT_ID Stream (webhook is outbound-only)',
    };
  }

  assertDingTalkReady(): void {
    if (!this.refreshReadiness().dingtalk.ready) {
      throw new ServiceUnavailableException({
        code: 'dingtalk_inbound_not_ready',
        missing: this.readiness.dingtalk.missing,
      });
    }
  }

  assertWeComReady(): void {
    if (!this.refreshReadiness().wecom.ready) {
      throw new ServiceUnavailableException({
        code: 'wecom_inbound_not_ready',
        missing: this.readiness.wecom.missing,
      });
    }
  }

  ingestDingTalk(input: {
    raw: DingTalkInboundTextPayload;
    tenantId: string;
    boundExternalUserIds: string[];
  }): {
    result: ReturnType<typeof handleDingTalkInbound>;
    dispatch?: ImInboundDispatchPlan;
  } {
    this.assertDingTalkReady();
    this.replay.assertOnce(`dingtalk:${input.raw.msgId}`);
    this.bootstrap.dingtalk = 'accepting_http';
    const result = handleDingTalkInbound({
      raw: input.raw,
      tenantId: input.tenantId,
      boundExternalUserIds: new Set(input.boundExternalUserIds),
    });
    if (!result.ok) return { result };
    return {
      result,
      dispatch: planDingTalkDispatch({
        message: result.message,
        raw: input.raw,
      }),
    };
  }

  ingestWeCom(input: {
    raw: WeComInboundTextPayload;
    tenantId: string;
    boundExternalUserIds: string[];
    robotUserId?: string;
  }): {
    result: ReturnType<typeof handleWeComInbound>;
    dispatch?: ImInboundDispatchPlan;
  } {
    this.assertWeComReady();
    this.replay.assertOnce(`wecom:${input.raw.MsgId}`);
    this.bootstrap.wecom = 'accepting_http';
    const result = handleWeComInbound({
      raw: input.raw,
      tenantId: input.tenantId,
      boundExternalUserIds: new Set(input.boundExternalUserIds),
      robotUserId: input.robotUserId,
    });
    if (!result.ok) return { result };
    return {
      result,
      dispatch: planWeComDispatch({
        message: result.message,
        raw: input.raw,
      }),
    };
  }

  /**
   * Intelligent-bot long-connection message path (aibot_msg_callback body).
   * Used by WS pump and HTTP fixture inject when WECOM_BOT_* is configured.
   */
  ingestWeComAibot(input: {
    body: {
      msgid?: string;
      aibotid?: string;
      chatid?: string;
      chattype?: string;
      from?: { userid?: string };
      msgtype?: string;
      text?: { content?: string };
    };
    tenantId: string;
    boundExternalUserIds: string[];
  }): {
    result:
      | { ok: true; message: ReturnType<typeof parseWeComAibotMsgCallback> }
      | { ok: false; code: string; reason: string };
    dispatch?: ImInboundDispatchPlan;
  } {
    this.assertWeComReady();
    const msgid = input.body.msgid;
    if (!msgid) {
      return { result: { ok: false, code: 'missing_msgid', reason: 'msgid required' } };
    }
    this.replay.assertOnce(`wecom-aibot:${msgid}`);
    this.bootstrap.wecom =
      this.bootstrap.wecom === 'aibot_subscribed'
        ? 'aibot_subscribed'
        : 'accepting_http';
    try {
      const message = parseWeComAibotMsgCallback(input.body, input.tenantId);
      const externalUserId = message.identity.externalUserId ?? '';
      if (!input.boundExternalUserIds.includes(externalUserId)) {
        return {
          result: {
            ok: false,
            code: 'unbound_user',
            reason: `user ${externalUserId} not bound`,
          },
        };
      }
      const synthetic: WeComInboundTextPayload = {
        ToUserName: input.body.aibotid || 'aibot',
        FromUserName: externalUserId,
        CreateTime: Math.floor(Date.now() / 1000),
        MsgType: 'text',
        Content: message.text,
        MsgId: msgid,
        AgentID: 0,
      };
      return {
        result: { ok: true, message },
        dispatch: planWeComDispatch({ message, raw: synthetic }),
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'parse_failed';
      return {
        result: {
          ok: false,
          code: reason.includes('unsupported_msgtype')
            ? 'unsupported_event'
            : 'receive_failed',
          reason,
        },
      };
    }
  }

  /** WeCom URL verification (GET) — sha1(token+timestamp+nonce+echostr). */
  verifyWeComUrl(input: {
    msgSignature: string;
    timestamp: string;
    nonce: string;
    echostr: string;
  }): string {
    this.assertWeComReady();
    const token = this.config.get<string>('wecom.token') ?? '';
    const sorted = [token, input.timestamp, input.nonce, input.echostr].sort();
    const digest = createHash('sha1').update(sorted.join('')).digest('hex');
    if (digest !== input.msgSignature) {
      throw new ServiceUnavailableException({
        code: 'wecom_url_verify_failed',
      });
    }
    return input.echostr;
  }

  applyApproval(input: {
    secret: string;
    action: ChannelApprovalAction;
    approval: ApprovalRecord;
  }) {
    if (
      !this.refreshReadiness().dingtalk.ready &&
      !this.readiness.wecom.ready
    ) {
      throw new ServiceUnavailableException({
        code: 'im_approval_callback_not_ready',
        missing: [
          ...this.readiness.dingtalk.missing.map((m) => `dingtalk:${m}`),
          ...this.readiness.wecom.missing.map((m) => `wecom:${m}`),
        ],
      });
    }
    return applyChannelApprovalDecision(input);
  }
}
