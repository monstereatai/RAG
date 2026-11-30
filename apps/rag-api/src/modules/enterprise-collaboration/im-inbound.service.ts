/**
 * Nest runtime glue for DingTalk/WeCom inbound (fail-closed without creds).
 * Adapters remain pure; this service is the only Nest entry that reads config.
 */

import {
  Injectable,
  Logger,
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
  parseWeComAibotMsgCallback,
  subscribeWeComAibotOnce,
  type WeComAibotSubscribeResult,
} from './wecom-aibot-session';

export type ImBootstrapChannelStatus =
  | 'disabled'
  | 'credentials_ready_awaiting_live_io'
  | 'accepting_http'
  | 'aibot_subscribed'
  | 'aibot_subscribe_failed';

@Injectable()
export class ImInboundService implements OnModuleInit {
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

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    this.refreshReadiness();
    const dt = this.readiness.dingtalk.ready
      ? 'credentials_ready_awaiting_live_io'
      : 'disabled';
    let wc: ImBootstrapChannelStatus = this.readiness.wecom.ready
      ? 'credentials_ready_awaiting_live_io'
      : 'disabled';
    this.bootstrap = { dingtalk: dt, wecom: wc };
    this.logger.log(
      `IM inbound bootstrap dingtalk=${dt} wecom=${wc} ` +
        `mode=${this.readiness.wecom.mode ?? 'none'} ` +
        `dtMissing=${this.readiness.dingtalk.missing.join(',') || 'none'} ` +
        `wcMissing=${this.readiness.wecom.missing.join(',') || 'none'}`,
    );
    // Non-blocking live probe when BotID/Secret present
    void this.probeWeComAibot().then((result) => {
      if (!result) return;
      this.bootstrap.wecom = result.ok
        ? 'aibot_subscribed'
        : 'aibot_subscribe_failed';
      this.logger.log(
        `WeCom aibot probe ok=${result.ok} errcode=${result.errcode ?? 'n/a'} ` +
          `errmsg=${result.errmsg ?? ''} durationMs=${result.durationMs}`,
      );
    });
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
    return result;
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
