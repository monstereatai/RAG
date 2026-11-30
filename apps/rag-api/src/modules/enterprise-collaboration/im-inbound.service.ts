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

export type ImBootstrapChannelStatus =
  | 'disabled'
  | 'credentials_ready_awaiting_live_io'
  | 'accepting_http';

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

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    this.refreshReadiness();
    const dt = this.readiness.dingtalk.ready
      ? 'credentials_ready_awaiting_live_io'
      : 'disabled';
    const wc = this.readiness.wecom.ready
      ? 'credentials_ready_awaiting_live_io'
      : 'disabled';
    this.bootstrap = { dingtalk: dt, wecom: wc };
    this.logger.log(
      `IM inbound bootstrap dingtalk=${dt} wecom=${wc} ` +
        `dtMissing=${this.readiness.dingtalk.missing.join(',') || 'none'} ` +
        `wcMissing=${this.readiness.wecom.missing.join(',') || 'none'}`,
    );
  }

  refreshReadiness(): ImInboundReadiness {
    this.readiness = assessImInboundReadiness({
      dingtalk: {
        clientId: this.config.get<string>('dingtalk.clientId') || undefined,
        clientSecret:
          this.config.get<string>('dingtalk.clientSecret') || undefined,
        testConversationId:
          this.config.get<string>('dingtalk.testConversationId') || undefined,
      },
      wecom: {
        corpId: this.config.get<string>('wecom.corpId') || undefined,
        agentId: this.config.get<string>('wecom.agentId') || undefined,
        secret: this.config.get<string>('wecom.secret') || undefined,
        token: this.config.get<string>('wecom.token') || undefined,
        aesKey: this.config.get<string>('wecom.aesKey') || undefined,
        testChatId: this.config.get<string>('wecom.testChatId') || undefined,
      },
    });
    return this.readiness;
  }

  getStatus() {
    return {
      readiness: this.refreshReadiness(),
      bootstrap: { ...this.bootstrap },
      note: 'Stream SDK / WeCom AES decrypt still credential+SDK gated; HTTP ingest fail-closed without ready',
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
