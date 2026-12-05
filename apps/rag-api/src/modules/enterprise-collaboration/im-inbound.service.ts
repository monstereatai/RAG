/**
 * Nest runtime glue for DingTalk/WeCom inbound (fail-closed without creds).
 * Adapters remain pure; this service is the only Nest entry that reads config.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { ChatService } from '../chat/chat.service';
import type { ChatReference } from '../chat/chat.dto';
import { AuthUserStore } from '../auth/auth-user.store';
import {
  applyChannelApprovalDecision,
  type ChannelApprovalAction,
} from './channel-approval-callback';
import type { ApprovalRecord } from './approval-guard';
import { WebhookReplayGuard } from './channel-webhook-security';
import {
  buildDingTalkSignedWebhookUrl,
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
import { writeImGroupAtLiveReceipt } from './im-live-receipt';
import { CollaborationAccessService } from './collaboration-access.service';
import { parseEntityCandidatesJson } from './project-entity-resolve';
import {
  parseWeComAibotMsgCallback,
  parseWeComAibotTemplateCardEvent,
  subscribeWeComAibotOnce,
  WeComAibotLiveSession,
  type WeComAibotCallbackBody,
  type WeComAibotSubscribeResult,
} from './wecom-aibot-session';

export function formatWeComRagReply(
  answer: string,
  references: ChatReference[],
): string {
  const sources = references
    .filter((reference) => reference.retrievalSource !== 'web')
    .slice(0, 5)
    .map((reference) => {
      const label = (reference.citationLabel || reference.docId).trim();
      return `- ${label.slice(0, 100)}`;
    });
  const sourceSection = sources.length
    ? `\n\n资料来源：\n${sources.join('\n')}`
    : '';
  if (!sourceSection) {
    return '当前资料不足以支撑可靠结论。请补充具体版本、项目、时间范围或业务场景。';
  }
  const maxAnswerLength = 1800 - sourceSection.length;
  const normalizedAnswer = answer.trim() || '知识库暂未返回答案。';
  const boundedAnswer =
    normalizedAnswer.length > maxAnswerLength
      ? `${normalizedAnswer.slice(0, Math.max(0, maxAnswerLength - 1))}…`
      : normalizedAnswer;
  return `${boundedAnswer}${sourceSection}`;
}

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

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly chat?: ChatService,
    @Optional() private readonly authUsers?: AuthUserStore,
    @Optional()
    private readonly collaborationAccess?: CollaborationAccessService,
  ) {}

  async handleWeComAibotRagCallback(
    reqId: string,
    body: WeComAibotCallbackBody,
  ): Promise<void> {
    if (body.chattype !== 'group' || !body.chatid) return;
    if (body.msgtype !== 'text') {
      this.aibotSession?.respondText(reqId, '目前仅支持文字查询。');
      return;
    }

    let message: ReturnType<typeof parseWeComAibotMsgCallback>;
    try {
      message = parseWeComAibotMsgCallback(
        body,
        this.config.get<string>('wecom.inboundTenantId') || 'legacy',
      );
    } catch {
      this.aibotSession?.respondText(reqId, '请在群内 @我后发送要查询的问题。');
      return;
    }
    const externalUserId = message.identity.externalUserId;
    const messageId = message.identity.externalMessageId;
    if (!externalUserId || !messageId) return;
    try {
      this.replay.assertOnce(`wecom_aibot:${body.aibotid ?? ''}:${messageId}`);
    } catch {
      return;
    }

    const query = message.text.replace(/^@[^\s]+\s*/u, '').trim();
    if (!query) {
      this.aibotSession?.respondText(reqId, '请补充要查询的问题。');
      return;
    }
    const streamId = randomUUID();
    let progressSent = false;
    let respondSent = false;
    let actor: {
      userId: string;
      tenantId: string;
      departmentIds: string[];
    } | null = null;
    let outcome = 'progress_reply_failed';
    try {
      progressSent =
        this.aibotSession?.respondStream(
          reqId,
          '正在查询知识库…',
          streamId,
          false,
        ) ?? false;
      if (!progressSent) return;

      try {
        outcome = 'authorization_failed';
        actor = await this.resolveWeComRagActor(message.tenantId);
        if (actor) {
          await this.collaborationAccess!.requireTenantMember(
            message.tenantId,
            actor.userId,
          );
        }
      } catch (error) {
        const errorName = error instanceof Error ? error.name : 'unknown';
        this.logger.warn(`WeCom RAG authorization failed error=${errorName}`);
        outcome = 'authorization_failed';
        respondSent =
          this.aibotSession?.respondStream(
            reqId,
            '管理员账号权限暂时无法校验，请联系管理员。',
            streamId,
            true,
          ) ?? false;
        return;
      }
      if (!actor) {
        outcome = 'admin_unavailable';
        respondSent =
          this.aibotSession?.respondStream(
            reqId,
            'RAG 管理员账号不可用或当前租户权限未开通，请联系管理员。',
            streamId,
            true,
          ) ?? false;
        return;
      }
      if (!this.chat) {
        outcome = 'chat_unavailable';
        respondSent =
          this.aibotSession?.respondStream(
            reqId,
            '查询服务暂不可用，请稍后再试。',
            streamId,
            true,
          ) ?? false;
        return;
      }
      try {
        const result = await this.chat.chat(
          { query, mode: 'auto' },
          actor.userId,
          undefined,
          {
            tenantId: actor.tenantId,
            departmentIds: actor.departmentIds,
          },
        );
        const hasKnowledgeReference = result.references.some(
          (reference) => reference.retrievalSource !== 'web',
        );
        respondSent =
          this.aibotSession?.respondStream(
            reqId,
            formatWeComRagReply(result.answer, result.references),
            streamId,
            true,
          ) ?? false;
        outcome = hasKnowledgeReference ? 'answered' : 'insufficient_evidence';
      } catch (error) {
        const errorName = error instanceof Error ? error.name : 'unknown';
        this.logger.warn(`WeCom RAG query failed error=${errorName}`);
        outcome = 'query_failed';
        respondSent =
          this.aibotSession?.respondStream(
            reqId,
            '查询暂时失败，请稍后再试。',
            streamId,
            true,
          ) ?? false;
      }
    } finally {
      this.logger.log(
        JSON.stringify({
          event: 'wecom_rag_query_audit',
          externalUserId,
          messageId,
          adminUserId: actor?.userId ?? null,
          tenantId: message.tenantId,
          outcome,
          replySent: respondSent,
        }),
      );
      this.archiveGroupAtReceipt({
        channel: 'wecom',
        transport: 'wecom_aibot_ws',
        externalMessageId: messageId,
        externalUserId,
        externalGroupId: message.identity.externalGroupId,
        respondSent,
        taskId: `im-task:wecom:${messageId}`,
        runId: `im-run:${messageId}`,
        notes: `wecom_rag_query outcome=${outcome} adminUserId=${actor?.userId ?? 'unavailable'} respondSent=${respondSent}`,
      });
    }
  }

  private async resolveWeComRagActor(tenantId: string): Promise<{
    userId: string;
    tenantId: string;
    departmentIds: string[];
  } | null> {
    if (!this.authUsers || !this.collaborationAccess) return null;
    const adminUsername =
      this.config.get<string>('wecom.ragAdminUsername')?.trim() || 'admin';
    const user = await this.authUsers.findByUsername(adminUsername);
    if (
      !user ||
      user.role !== 'admin' ||
      (user.tenantId?.trim() || 'legacy') !== tenantId
    ) {
      return null;
    }
    return {
      userId: user.id,
      tenantId,
      departmentIds: [...new Set(user.departmentIds ?? [])],
    };
  }

  /**
   * After first ack: fulfill planned RAG / ready system access for a follow-up reply.
   * RAG uses ChatService (tenant-authorized KB); system_query uses planned preview.
   */
  async fulfillFollowUpAccess(
    plan: ImInboundDispatchPlan | undefined,
    actorUserId: string,
  ): Promise<string | null> {
    const followUp = plan?.followUpAccess;
    if (!followUp) return null;
    // system_query ready text is already stitched into the first ack.
    if (followUp.kind !== 'rag_query' || followUp.status !== 'planned') {
      return null;
    }
    if (!this.chat) {
      this.logger.warn(
        `IM follow-up RAG skipped (ChatService unavailable) taskId=${plan?.taskId ?? 'n/a'}`,
      );
      return null;
    }
    try {
      const response = await this.chat.chat(
        {
          query: followUp.query,
          mode: 'auto',
          scope: {
            projectId: followUp.projectId,
            channel: plan?.channel,
          },
        },
        actorUserId || 'im-inbound',
      );
      const answer = String(response.answer ?? '').trim();
      if (!answer) return null;
      return answer.length > 1800 ? `${answer.slice(0, 1800)}…` : answer;
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'rag_followup_failed';
      this.logger.warn(
        `IM follow-up RAG failed taskId=${plan?.taskId ?? 'n/a'} err=${msg}`,
      );
      return null;
    }
  }

  /** Optional env JSON candidates for E10 group business intake. */
  private entityCandidates() {
    return parseEntityCandidatesJson(
      this.config.get<string>('im.entityCandidatesJson'),
    );
  }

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
    const wcAutostart = rawWc !== false && rawWc !== '0' && rawWc !== 'false';
    if (wcAutostart && this.readiness.wecom.mode === 'aibot_ws') {
      this.startWeComAibotSession();
    }
    const rawDt = this.config.get<boolean | string>('dingtalk.streamAutostart');
    const dtAutostart = rawDt !== false && rawDt !== '0' && rawDt !== 'false';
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
            source: 'dingtalk_stream',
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
          const textBody = {
            msgtype: 'text',
            text: { content: ackText },
          } as Record<string, unknown>;
          let delivered = await this.deliverDingTalkSessionWebhook(
            raw.sessionWebhook,
            raw.sessionWebhookExpiredTime,
            textBody,
          );
          let via: 'session_webhook' | 'async_webhook' | 'failed' = delivered
            ? 'session_webhook'
            : 'failed';
          if (!delivered) {
            delivered = await this.deliverDingTalkOutboundWebhook(textBody);
            if (delivered) via = 'async_webhook';
          }
          let cardSent = false;
          if (ingested.dispatch?.approvalCard.kind === 'dingtalk_action_card') {
            const cardBody = ingested.dispatch.approvalCard
              .payload as unknown as Record<string, unknown>;
            cardSent = await this.deliverDingTalkSessionWebhook(
              raw.sessionWebhook,
              raw.sessionWebhookExpiredTime,
              cardBody,
            );
            if (!cardSent) {
              cardSent = await this.deliverDingTalkOutboundWebhook(cardBody);
            }
          }
          this.logger.log(
            `DingTalk Stream dispatch taskId=${ingested.dispatch?.taskId ?? 'n/a'} ` +
              `replyVia=${via} approvalCardSent=${cardSent} ` +
              `businessIntake=${ingested.dispatch?.businessIntake?.resolveStatus ?? 'n/a'} ` +
              `followUp=${ingested.dispatch?.followUpAccess?.kind ?? 'n/a'}:${ingested.dispatch?.followUpAccess?.status ?? 'n/a'}`,
          );
          if (via !== 'failed') {
            const followText = await this.fulfillFollowUpAccess(
              ingested.dispatch,
              sender || 'im-inbound',
            );
            if (followText) {
              const followBody = {
                msgtype: 'text',
                text: { content: followText },
              } as Record<string, unknown>;
              const followSent =
                (await this.deliverDingTalkSessionWebhook(
                  raw.sessionWebhook,
                  raw.sessionWebhookExpiredTime,
                  followBody,
                )) || (await this.deliverDingTalkOutboundWebhook(followBody));
              this.logger.log(
                `DingTalk follow-up access sent=${followSent} kind=${ingested.dispatch?.followUpAccess?.kind ?? 'n/a'}`,
              );
            }
          }
          // Overwrite HTTP ingest archive with final respondSent (J06 gate).
          if (
            ingested.result.ok &&
            String(raw.conversationType) === '2' &&
            (raw.isInAtList === true || Boolean(raw.atUsers?.length))
          ) {
            const respondSent = via !== 'failed' || cardSent;
            this.archiveGroupAtReceipt({
              channel: 'dingtalk',
              transport: 'dingtalk_stream',
              externalMessageId: String(raw.msgId ?? ''),
              externalUserId: String(raw.senderStaffId || raw.senderId || ''),
              externalGroupId:
                String(raw.conversationType) === '2'
                  ? raw.conversationId
                  : undefined,
              respondSent,
              taskId: ingested.dispatch?.taskId,
              runId: ingested.dispatch?.runId,
              notes: `auto_live replyVia=${via} respondSent=${respondSent}`,
            });
          }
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

  /** Best-effort sessionWebhook reply (text or actionCard; valid within expiry). */
  async deliverDingTalkSessionWebhook(
    sessionWebhook: string | undefined,
    expiredTime: number | undefined,
    body: Record<string, unknown>,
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

  /**
   * J06.03 async_notify: signed group-robot webhook when sessionWebhook expired/missing.
   * Reuses DINGTALK_WEBHOOK_URL + DINGTALK_SECRET (outbound already live-verified).
   */
  async deliverDingTalkOutboundWebhook(
    body: Record<string, unknown>,
  ): Promise<boolean> {
    const webhookUrl = this.config.get<string>('dingtalk.webhookUrl') || '';
    const secret = this.config.get<string>('dingtalk.secret') || '';
    if (!webhookUrl || !secret) return false;
    try {
      const url = buildDingTalkSignedWebhookUrl({ webhookUrl, secret });
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) return false;
      const json = (await res.json().catch(() => null)) as {
        errcode?: number;
      } | null;
      return json?.errcode === 0 || json?.errcode === undefined;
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
          if (!result.ok && result.errcode === 853000) {
            this.logger.warn(
              'WeCom 853000 invalid bot_id/secret — 管理后台开启 API 长连接后重填 ' +
                'WECOM_BOT_ID/WECOM_BOT_SECRET（勿用 Token/AES），然后 npm run smoke:wecom:aibot',
            );
          }
        },
        onMessage: ({ reqId, body }) =>
          this.handleWeComAibotRagCallback(reqId, body),
        onEvent: ({ reqId, eventType, body }) => {
          if (eventType === 'enter_chat') {
            const welcome =
              this.config.get<string>('wecom.welcomeText') ||
              '您好，我是 RAG 资料助手。在群里 @我 即可查询知识库资料。';
            const ok =
              this.aibotSession?.respondWelcome(reqId, welcome) ?? false;
            this.logger.log(`WeCom aibot enter_chat welcomeSent=${ok}`);
            return;
          }
          if (eventType === 'template_card_event') {
            try {
              const ev = parseWeComAibotTemplateCardEvent({ reqId, body });
              const decision =
                ev.eventKey === 'approve' || ev.eventKey === '同意'
                  ? 'approved'
                  : ev.eventKey === 'reject' || ev.eventKey === '拒绝'
                    ? 'rejected'
                    : 'unknown';
              const updated =
                this.aibotSession?.respondUpdateCard(reqId, {
                  card_type: 'button_interaction',
                  main_title: {
                    title: '补字段确认',
                    desc:
                      decision === 'approved'
                        ? '已同意，等待写入执行'
                        : decision === 'rejected'
                          ? '已拒绝，未写入'
                          : `已收到操作：${ev.eventKey}`,
                  },
                  button_list: [
                    {
                      text: decision === 'approved' ? '已同意' : '已处理',
                      style: 1,
                      key: ev.eventKey,
                    },
                  ],
                  task_id: ev.taskId,
                }) ?? false;
              this.logger.log(
                `WeCom aibot template_card_event taskId=${ev.taskId} ` +
                  `key=${ev.eventKey} decision=${decision} cardUpdated=${updated}`,
              );
            } catch (error) {
              const msg =
                error instanceof Error ? error.message : 'template_card_failed';
              this.logger.warn(`WeCom aibot template_card_event: ${msg}`);
            }
            return;
          }
          if (eventType === 'disconnected_event') {
            this.logger.warn('WeCom aibot disconnected_event from peer');
          }
        },
        onError: (err) => {
          this.logger.warn(`WeCom aibot session error: ${err}`);
        },
        onDisconnected: (reason) => {
          if (this.bootstrap.wecom === 'aibot_subscribed') {
            this.bootstrap.wecom = 'credentials_ready_awaiting_live_io';
          }
          this.logger.warn(
            `WeCom aibot disconnected: ${reason} (session will reconnect)`,
          );
        },
      },
    );
    this.aibotSession.start();
    return true;
  }

  /** Owner/ops: force re-subscribe after another client kicked the socket. */
  restartWeComAibotSession(): boolean {
    this.logger.log('WeCom aibot session restart requested');
    return this.startWeComAibotSession();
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
    const wecomLive = this.wecomAibotLive
      ? {
          ok: this.wecomAibotLive.ok,
          errcode: this.wecomAibotLive.errcode,
          errmsg: this.wecomAibotLive.errmsg,
          durationMs: this.wecomAibotLive.durationMs,
        }
      : null;
    const wecomRemediation =
      wecomLive && !wecomLive.ok && wecomLive.errcode === 853000
        ? [
            '管理后台 → 智能机器人 → API模式 → 长连接',
            '重填 WECOM_BOT_ID / WECOM_BOT_SECRET（长连接专用 Secret，非 Token/AES）',
            'npm run smoke:wecom:aibot 期望 errcode=0，再 start:dev 后群内 @',
          ]
        : undefined;
    return {
      readiness: this.refreshReadiness(),
      bootstrap: { ...this.bootstrap },
      wecomAibotLive: wecomLive,
      wecomRemediation,
      wecomAibotSession: this.aibotSession?.getState() ?? null,
      dingtalkStream: this.dingtalkStreamOpen,
      dingtalkStreamSession: this.dingtalkStreamSession?.getState() ?? null,
      entityCandidates: this.entityCandidates().length,
      note: 'WeCom prefers WECOM_BOT_ID/SECRET long-connection; DingTalk @ needs CLIENT_ID Stream (webhook is outbound-only)',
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
    source?: 'http' | 'dingtalk_stream';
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
    const dispatch = planDingTalkDispatch({
      message: result.message,
      raw: input.raw,
      candidates: this.entityCandidates(),
    });
    if (
      input.source === 'dingtalk_stream' &&
      String(input.raw.conversationType) === '2' &&
      (input.raw.isInAtList === true || Boolean(input.raw.atUsers?.length))
    ) {
      this.archiveGroupAtReceipt({
        channel: 'dingtalk',
        transport: 'dingtalk_stream',
        externalMessageId: String(input.raw.msgId ?? ''),
        externalUserId: String(
          input.raw.senderStaffId || input.raw.senderId || '',
        ),
        externalGroupId: input.raw.conversationId,
        respondSent: false,
        taskId: dispatch.taskId,
        runId: dispatch.runId,
        notes: 'auto_dingtalk_stream_group_at respondSent=false',
      });
    }
    return { result, dispatch };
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
        candidates: this.entityCandidates(),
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
    source?: 'http' | 'wecom_aibot_ws';
  }): {
    result:
      | { ok: true; message: ReturnType<typeof parseWeComAibotMsgCallback> }
      | { ok: false; code: string; reason: string };
    dispatch?: ImInboundDispatchPlan;
  } {
    this.assertWeComReady();
    const msgid = input.body.msgid;
    if (!msgid) {
      return {
        result: { ok: false, code: 'missing_msgid', reason: 'msgid required' },
      };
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
      const dispatch = planWeComDispatch({
        message,
        raw: synthetic,
        candidates: this.entityCandidates(),
      });
      if (
        input.source === 'wecom_aibot_ws' &&
        input.body.chattype === 'group' &&
        input.body.chatid
      ) {
        this.archiveGroupAtReceipt({
          channel: 'wecom',
          transport: 'wecom_aibot_ws',
          externalMessageId: String(msgid),
          externalUserId,
          externalGroupId: input.body.chatid,
          respondSent: false,
          taskId: dispatch.taskId,
          runId: dispatch.runId,
          notes: 'auto_wecom_aibot_ws_group_at respondSent=false',
        });
      }
      return {
        result: { ok: true, message },
        dispatch,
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

  /** Best-effort desensitized group-at archive; fixtures/placeholders no-op. */
  private archiveGroupAtReceipt(input: {
    channel: 'dingtalk' | 'wecom';
    transport: 'wecom_aibot_ws' | 'dingtalk_stream';
    externalMessageId: string;
    externalUserId: string;
    externalGroupId?: string;
    respondSent: boolean;
    taskId?: string;
    runId?: string;
    notes?: string;
  }): void {
    const receiptPath = writeImGroupAtLiveReceipt(input);
    if (receiptPath) {
      this.logger.log(
        `${input.channel} group-at receipt written ${receiptPath}`,
      );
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
