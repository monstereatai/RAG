/**
 * Public channel webhook surface for DingTalk/WeCom inbound + approval callbacks.
 * Fail-closed via ImInboundService when credentials are missing.
 */

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { ChannelApprovalAction } from './channel-approval-callback';
import type { ApprovalRecord } from './approval-guard';
import type { DingTalkInboundTextPayload } from './dingtalk-bot-adapter';
import { ImInboundService } from './im-inbound.service';
import type { WeComInboundTextPayload } from './wecom-bot-adapter';

@Controller('channels')
export class ImInboundController {
  constructor(private readonly inbound: ImInboundService) {}

  @Get('im/readiness')
  @UseGuards(JwtAuthGuard)
  readiness() {
    return this.inbound.getStatus();
  }

  /** Manual DingTalk Stream gateway open probe (uses DINGTALK_CLIENT_*). */
  @Post('dingtalk/stream/probe')
  @UseGuards(JwtAuthGuard)
  async dingtalkStreamProbe() {
    const result = await this.inbound.probeDingTalkStream();
    if (!result) {
      throw new BadRequestException({
        code: 'dingtalk_stream_creds_missing',
        message: 'DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET required',
      });
    }
    return { channel: 'dingtalk', mode: 'stream', result };
  }

  /** Restart long-lived aibot WS (e.g. after another subscribe kicked it). */
  @Post('wecom/aibot/restart')
  @UseGuards(JwtAuthGuard)
  wecomAibotRestart() {
    const started = this.inbound.restartWeComAibotSession();
    if (!started) {
      throw new BadRequestException({
        code: 'wecom_bot_creds_missing',
        message: 'WECOM_BOT_ID / WECOM_BOT_SECRET required',
      });
    }
    return { channel: 'wecom', mode: 'aibot_ws', action: 'restart', started };
  }

  /** Manual WeCom aibot subscribe probe (uses WECOM_BOT_* from env). */
  @Post('wecom/aibot/probe')
  @UseGuards(JwtAuthGuard)
  async wecomAibotProbe() {
    const result = await this.inbound.probeWeComAibot();
    if (!result) {
      throw new BadRequestException({
        code: 'wecom_bot_creds_missing',
        message: 'WECOM_BOT_ID / WECOM_BOT_SECRET required',
      });
    }
    return {
      channel: 'wecom',
      mode: 'aibot_ws',
      result,
      remediation:
        !result.ok && result.errcode === 853000
          ? [
              '管理后台开启 API 长连接后重填 BotID/Secret',
              'npm run smoke:wecom:aibot → errcode=0',
              'npm run start:dev 后群内 @ 机器人',
            ]
          : undefined,
    };
  }

  /**
   * Inject / replay an aibot_msg_callback body (fixture or WS pump forward).
   * Public so local tunnel / WS bridge can post without JWT; gated by WECOM_BOT_*.
   */
  @Public()
  @Post('wecom/aibot/inbound')
  wecomAibotInbound(
    @Body()
    body: {
      msgid?: string;
      aibotid?: string;
      chatid?: string;
      chattype?: string;
      from?: { userid?: string };
      msgtype?: string;
      text?: { content?: string };
    },
    @Headers('x-tenant-id') tenantHeader?: string,
    @Headers('x-bound-external-user-ids') boundHeader?: string,
    @Query('tenantId') tenantQuery?: string,
  ) {
    const tenantId = (tenantHeader || tenantQuery || '').trim();
    if (!tenantId) throw new BadRequestException('tenantId required');
    if (!body?.msgid) throw new BadRequestException('msgid required');
    const bound = (boundHeader ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fallback = [body.from?.userid].filter(Boolean) as string[];
    const ingested = this.inbound.ingestWeComAibot({
      body,
      tenantId,
      boundExternalUserIds: bound.length ? bound : fallback,
    });
    return { channel: 'wecom', mode: 'aibot_ws', ...ingested };
  }

  @Public()
  @Post('dingtalk/inbound')
  dingtalkInbound(
    @Body() body: DingTalkInboundTextPayload,
    @Headers('x-tenant-id') tenantHeader?: string,
    @Headers('x-bound-external-user-ids') boundHeader?: string,
    @Query('tenantId') tenantQuery?: string,
  ) {
    const tenantId = (tenantHeader || tenantQuery || '').trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId required');
    }
    if (!body?.msgId) {
      throw new BadRequestException('msgId required');
    }
    const boundFromHeader = (boundHeader ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fallback = [body.senderStaffId || body.senderId].filter(Boolean);
    const ingested = this.inbound.ingestDingTalk({
      raw: body,
      tenantId,
      boundExternalUserIds: boundFromHeader.length ? boundFromHeader : fallback,
    });
    return { channel: 'dingtalk', ...ingested };
  }

  @Public()
  @Get('wecom/callback')
  wecomVerify(
    @Query('msg_signature') msgSignature?: string,
    @Query('timestamp') timestamp?: string,
    @Query('nonce') nonce?: string,
    @Query('echostr') echostr?: string,
  ) {
    if (!msgSignature || !timestamp || !nonce || !echostr) {
      throw new BadRequestException('wecom verify query incomplete');
    }
    return this.inbound.verifyWeComUrl({
      msgSignature,
      timestamp,
      nonce,
      echostr,
    });
  }

  @Public()
  @Post('wecom/callback')
  wecomCallback(
    @Body() body: WeComInboundTextPayload & { Encrypt?: string },
    @Headers('x-tenant-id') tenantHeader?: string,
    @Query('tenantId') tenantQuery?: string,
  ) {
    if (body?.Encrypt && !body.MsgType) {
      throw new BadRequestException({
        code: 'wecom_encrypt_pending_crypto',
        message:
          'encrypted WeCom body requires AES decrypt; plaintext JSON fixture accepted for sandbox',
      });
    }
    const tenantId = (tenantHeader || tenantQuery || '').trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId required');
    }
    if (!body?.MsgId) {
      throw new BadRequestException('MsgId required');
    }
    const ingested = this.inbound.ingestWeCom({
      raw: body,
      tenantId,
      boundExternalUserIds: [body.FromUserName].filter(Boolean),
    });
    return { channel: 'wecom', ...ingested };
  }

  @Public()
  @Post('approvals/callback')
  approvalCallback(
    @Body()
    body: {
      secret?: string;
      action?: ChannelApprovalAction;
      approval?: ApprovalRecord;
    },
  ) {
    if (!body?.secret || !body.action || !body.approval) {
      throw new BadRequestException('secret, action, approval required');
    }
    return this.inbound.applyApproval({
      secret: body.secret,
      action: body.action,
      approval: body.approval,
    });
  }
}
