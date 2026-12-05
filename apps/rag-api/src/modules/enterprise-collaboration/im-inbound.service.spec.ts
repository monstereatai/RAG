import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
jest.mock('../chat/chat.service', () => ({
  ChatService: class ChatService {},
}));
import { DINGTALK_OFFICIAL_TEXT_FIXTURE } from './dingtalk-bot-adapter';
import { formatWeComRagReply, ImInboundService } from './im-inbound.service';
import * as imLiveReceipt from './im-live-receipt';
import { WECOM_OFFICIAL_TEXT_FIXTURE } from './wecom-bot-adapter';

function configWith(map: Record<string, string>): ConfigService {
  return {
    get: (key: string) => map[key] ?? '',
  } as ConfigService;
}

function mockAibotSession() {
  return {
    respondText: jest.fn<boolean, [string, string]>(() => true),
    respondStream: jest.fn<boolean, [string, string, string, boolean]>(
      () => true,
    ),
  };
}

function mockServiceLogger(svc: ImInboundService) {
  const logger = {
    log: jest.fn<void, [string]>(),
    warn: jest.fn<void, [string]>(),
  };
  Object.defineProperty(svc, 'logger', { value: logger });
  return logger;
}

describe('ImInboundService (Nest fail-closed bootstrap)', () => {
  it('stays disabled and rejects ingest without credentials', () => {
    const svc = new ImInboundService(configWith({}));
    svc.onModuleInit();
    const status = svc.getStatus();
    expect(status.bootstrap.dingtalk).toBe('disabled');
    expect(status.bootstrap.wecom).toBe('disabled');
    expect(status.readiness.dingtalk.ready).toBe(false);
    expect(() =>
      svc.ingestDingTalk({
        raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
        tenantId: 't1',
        boundExternalUserIds: ['staff-001'],
      }),
    ).toThrow(ServiceUnavailableException);
  });

  it('accepts DingTalk HTTP ingest when inbound env is complete', () => {
    const svc = new ImInboundService(
      configWith({
        'dingtalk.clientId': 'cid',
        'dingtalk.clientSecret': 'sec',
        'dingtalk.testConversationId': 'cid-group',
        // Keep unit tests free of live Stream reconnect timers
        'dingtalk.streamAutostart': '0',
      }),
    );
    svc.onModuleInit();
    expect(svc.getStatus().bootstrap.dingtalk).toBe(
      'credentials_ready_awaiting_live_io',
    );
    const { result, dispatch } = svc.ingestDingTalk({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: ['staff-001'],
    });
    expect(result.ok).toBe(true);
    expect(dispatch?.delivery).toBe('planned_not_sent');
    expect(dispatch?.ack.kind).toBe('dingtalk_text');
    expect(svc.getStatus().bootstrap.dingtalk).toBe('accepting_http');
    svc.onModuleDestroy();
  });

  it('does not archive a live receipt for DingTalk HTTP fixture ingest', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/dingtalk-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'dingtalk.clientId': 'cid',
        'dingtalk.clientSecret': 'sec',
        'dingtalk.testConversationId': 'cid-group',
        'dingtalk.streamAutostart': '0',
      }),
    );
    svc.onModuleInit();
    svc.ingestDingTalk({
      raw: {
        ...DINGTALK_OFFICIAL_TEXT_FIXTURE,
        msgId: 'live-dt-msgid-42',
      },
      tenantId: 't1',
      boundExternalUserIds: ['staff-001'],
    });
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
    svc.onModuleDestroy();
  });

  it('archives a DingTalk group-at receipt only for Stream group mentions', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/dingtalk-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'dingtalk.clientId': 'cid',
        'dingtalk.clientSecret': 'sec',
        'dingtalk.testConversationId': 'cid-group',
        'dingtalk.streamAutostart': '0',
      }),
    );
    svc.ingestDingTalk({
      raw: DINGTALK_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: ['staff-001'],
      source: 'dingtalk_stream',
    });
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'dingtalk',
        transport: 'dingtalk_stream',
        externalMessageId: 'msg-fixture-001',
      }),
    );
    writeSpy.mockRestore();
  });

  it('verifies WeCom URL echostr with token sha1', () => {
    const token = 'tok';
    const timestamp = '1700000000';
    const nonce = 'n1';
    const echostr = 'hello';
    const msgSignature = createHash('sha1')
      .update([token, timestamp, nonce, echostr].sort().join(''))
      .digest('hex');
    const svc = new ImInboundService(
      configWith({
        'wecom.corpId': 'corp',
        'wecom.secret': 'sec',
        'wecom.token': token,
        'wecom.aesKey': 'aes',
        'wecom.testChatId': 'chat',
      }),
    );
    expect(
      svc.verifyWeComUrl({ msgSignature, timestamp, nonce, echostr }),
    ).toBe(echostr);
  });

  it('ingests WeCom plaintext fixture when ready', () => {
    const svc = new ImInboundService(
      configWith({
        'wecom.corpId': 'corp',
        'wecom.secret': 'sec',
        'wecom.token': 'tok',
        'wecom.aesKey': 'aes',
        'wecom.testChatId': 'chat',
      }),
    );
    const { result, dispatch } = svc.ingestWeCom({
      raw: WECOM_OFFICIAL_TEXT_FIXTURE,
      tenantId: 't1',
      boundExternalUserIds: [WECOM_OFFICIAL_TEXT_FIXTURE.FromUserName],
    });
    expect(result.ok).toBe(true);
    expect(dispatch?.delivery).toBe('planned_not_sent');
  });

  it('ingests WeCom aibot_msg_callback when BotID/Secret configured', () => {
    const svc = new ImInboundService(
      configWith({
        'wecom.botId': 'bot-1',
        'wecom.botSecret': 'sec-1',
      }),
    );
    const { result, dispatch } = svc.ingestWeComAibot({
      body: {
        msgid: 'aibot-m1',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u-aibot' },
        msgtype: 'text',
        text: { content: '@bot 查一下' },
      },
      tenantId: 't1',
      boundExternalUserIds: ['u-aibot'],
    });
    expect(result.ok).toBe(true);
    expect(dispatch?.delivery).toBe('planned_not_sent');
    expect(dispatch?.channel).toBe('wecom');
  });

  it('uses one authorized RAG admin for different WeCom users and audits each sender', async () => {
    const chat = {
      chat: jest.fn().mockResolvedValue({
        answer: '发布规则要求先走评审。',
        references: [
          {
            id: 'ref-1',
            content: '内部资料',
            docId: 'doc-internal',
            chunkIndex: 0,
            totalScore: 0.9,
            bm25Score: 0.8,
            cosineScore: 0.9,
            citationLabel: '发布规范 / 审核流程',
            retrievalSource: 'hybrid',
          },
          {
            id: 'ref-web',
            content: '公网内容',
            docId: 'web-source',
            chunkIndex: 0,
            totalScore: 0.7,
            bm25Score: 0,
            cosineScore: 0,
            retrievalSource: 'web',
          },
        ],
      }),
    };
    const authUsers = {
      findByUsername: jest.fn().mockResolvedValue({
        id: 'rag-admin-1',
        username: 'rag-admin',
        role: 'admin',
        tenantId: 'tenant-a',
        departmentIds: ['dept-a', 'dept-a'],
      }),
    };
    const access = {
      requireTenantMember: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new ImInboundService(
      configWith({
        'wecom.inboundTenantId': 'tenant-a',
        'wecom.ragAdminUsername': 'rag-admin',
      }),
      chat as never,
      authUsers as never,
      access as never,
    );
    const session = mockAibotSession();
    Object.defineProperty(svc, 'aibotSession', { value: session });
    const logger = mockServiceLogger(svc);
    const intakeSpy = jest.spyOn(svc, 'ingestWeComAibot');

    for (const [index, userId] of ['wecom-user-1', 'wecom-user-2'].entries()) {
      await svc.handleWeComAibotRagCallback(`req-rag-${index + 1}`, {
        msgid: `fixture-wecom-rag-${index + 1}`,
        aibotid: 'bot-1',
        chatid: 'group-1',
        chattype: 'group',
        from: { userid: userId },
        msgtype: 'text',
        text: { content: '@rag 发布规则是什么？' },
      });
    }

    expect(authUsers.findByUsername).toHaveBeenCalledTimes(2);
    expect(authUsers.findByUsername).toHaveBeenNthCalledWith(1, 'rag-admin');
    expect(authUsers.findByUsername).toHaveBeenNthCalledWith(2, 'rag-admin');
    expect(access.requireTenantMember).toHaveBeenCalledTimes(2);
    expect(access.requireTenantMember).toHaveBeenNthCalledWith(
      1,
      'tenant-a',
      'rag-admin-1',
    );
    expect(access.requireTenantMember).toHaveBeenNthCalledWith(
      2,
      'tenant-a',
      'rag-admin-1',
    );
    expect(chat.chat).toHaveBeenCalledWith(
      { query: '发布规则是什么？', mode: 'auto' },
      'rag-admin-1',
      undefined,
      { tenantId: 'tenant-a', departmentIds: ['dept-a'] },
    );
    expect(chat.chat).toHaveBeenCalledTimes(2);
    expect(session.respondStream).toHaveBeenNthCalledWith(
      1,
      'req-rag-1',
      '正在查询知识库…',
      expect.any(String),
      false,
    );
    expect(session.respondStream).toHaveBeenNthCalledWith(
      2,
      'req-rag-1',
      expect.stringContaining('发布规范 / 审核流程'),
      expect.any(String),
      true,
    );
    for (const index of [0, 1]) {
      expect(session.respondStream.mock.calls[index * 2 + 1][2]).toBe(
        session.respondStream.mock.calls[index * 2][2],
      );
      expect(session.respondStream.mock.calls[index * 2 + 1][1]).not.toContain(
        'web-source',
      );
    }
    expect(intakeSpy).not.toHaveBeenCalled();
    const auditEvents = logger.log.mock.calls.map(
      ([entry]) => JSON.parse(entry) as Record<string, unknown>,
    );
    expect(auditEvents).toEqual([
      expect.objectContaining({
        event: 'wecom_rag_query_audit',
        externalUserId: 'wecom-user-1',
        messageId: 'fixture-wecom-rag-1',
        adminUserId: 'rag-admin-1',
        tenantId: 'tenant-a',
        outcome: 'answered',
        replySent: true,
      }),
      expect.objectContaining({
        event: 'wecom_rag_query_audit',
        externalUserId: 'wecom-user-2',
        messageId: 'fixture-wecom-rag-2',
        adminUserId: 'rag-admin-1',
        tenantId: 'tenant-a',
        outcome: 'answered',
        replySent: true,
      }),
    ]);
    expect(JSON.stringify(auditEvents)).not.toContain('发布规则是什么');
  });

  it('fails closed and audits insufficient evidence when no knowledge source is returned', async () => {
    const chat = {
      chat: jest.fn().mockResolvedValue({
        answer: '未经来源支持的个人信息回答。',
        references: [],
      }),
    };
    const authUsers = {
      findByUsername: jest.fn().mockResolvedValue({
        id: 'rag-admin-1',
        username: 'admin',
        role: 'admin',
        tenantId: 'tenant-a',
        departmentIds: [],
      }),
    };
    const access = {
      requireTenantMember: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new ImInboundService(
      configWith({ 'wecom.inboundTenantId': 'tenant-a' }),
      chat as never,
      authUsers as never,
      access as never,
    );
    const session = mockAibotSession();
    Object.defineProperty(svc, 'aibotSession', { value: session });
    const logger = mockServiceLogger(svc);

    await svc.handleWeComAibotRagCallback('req-rag-no-source', {
      msgid: 'fixture-wecom-rag-no-source',
      chatid: 'group-1',
      chattype: 'group',
      from: { userid: 'wecom-user-no-source' },
      msgtype: 'text',
      text: { content: '@rag 人物资料是什么？' },
    });

    expect(session.respondStream.mock.calls[1][1]).toBe(
      '当前资料不足以支撑可靠结论。请补充具体版本、项目、时间范围或业务场景。',
    );
    expect(JSON.parse(logger.log.mock.calls[0][0])).toEqual(
      expect.objectContaining({
        externalUserId: 'wecom-user-no-source',
        messageId: 'fixture-wecom-rag-no-source',
        outcome: 'insufficient_evidence',
        replySent: true,
      }),
    );
  });

  it('fails closed when the configured RAG admin does not exist', async () => {
    const chat = { chat: jest.fn() };
    const authUsers = { findByUsername: jest.fn().mockResolvedValue(null) };
    const access = { requireTenantMember: jest.fn() };
    const svc = new ImInboundService(
      configWith({ 'wecom.inboundTenantId': 'tenant-a' }),
      chat as never,
      authUsers as never,
      access as never,
    );
    const session = mockAibotSession();
    Object.defineProperty(svc, 'aibotSession', { value: session });
    const logger = mockServiceLogger(svc);

    await svc.handleWeComAibotRagCallback('req-rag-2', {
      msgid: 'fixture-wecom-rag-2',
      chatid: 'group-1',
      chattype: 'group',
      from: { userid: 'unmapped-user' },
      msgtype: 'text',
      text: { content: '内部流程是什么？' },
    });

    expect(authUsers.findByUsername).toHaveBeenCalledWith('admin');
    expect(access.requireTenantMember).not.toHaveBeenCalled();
    expect(chat.chat).not.toHaveBeenCalled();
    expect(session.respondStream.mock.calls[1][1]).toContain(
      '管理员账号不可用',
    );
    expect(JSON.parse(logger.log.mock.calls[0][0])).toEqual(
      expect.objectContaining({
        externalUserId: 'unmapped-user',
        messageId: 'fixture-wecom-rag-2',
        adminUserId: null,
        outcome: 'admin_unavailable',
      }),
    );
  });

  it('fails closed when the configured RAG admin is not an admin', async () => {
    const chat = { chat: jest.fn() };
    const authUsers = {
      findByUsername: jest.fn().mockResolvedValue({
        id: 'rag-user-1',
        username: 'admin',
        role: 'user',
        tenantId: 'tenant-a',
        departmentIds: [],
      }),
    };
    const access = { requireTenantMember: jest.fn() };
    const svc = new ImInboundService(
      configWith({
        'wecom.inboundTenantId': 'tenant-a',
      }),
      chat as never,
      authUsers as never,
      access as never,
    );
    const session = mockAibotSession();
    Object.defineProperty(svc, 'aibotSession', { value: session });

    await svc.handleWeComAibotRagCallback('req-rag-missing', {
      msgid: 'fixture-wecom-rag-missing',
      chatid: 'group-1',
      chattype: 'group',
      from: { userid: 'wecom-user-missing' },
      msgtype: 'text',
      text: { content: '内部流程是什么？' },
    });

    expect(authUsers.findByUsername).toHaveBeenCalledWith('admin');
    expect(access.requireTenantMember).not.toHaveBeenCalled();
    expect(chat.chat).not.toHaveBeenCalled();
    expect(session.respondStream.mock.calls[1][1]).toContain(
      '管理员账号不可用',
    );
  });

  it('fails closed when the configured RAG admin belongs to another tenant', async () => {
    const chat = { chat: jest.fn() };
    const authUsers = {
      findByUsername: jest.fn().mockResolvedValue({
        id: 'rag-admin-2',
        username: 'admin',
        role: 'admin',
        tenantId: 'tenant-b',
        departmentIds: [],
      }),
    };
    const access = { requireTenantMember: jest.fn() };
    const svc = new ImInboundService(
      configWith({
        'wecom.inboundTenantId': 'tenant-a',
      }),
      chat as never,
      authUsers as never,
      access as never,
    );
    const session = mockAibotSession();
    Object.defineProperty(svc, 'aibotSession', { value: session });

    await svc.handleWeComAibotRagCallback('req-rag-3', {
      msgid: 'fixture-wecom-rag-3',
      chatid: 'group-1',
      chattype: 'group',
      from: { userid: 'wecom-user-2' },
      msgtype: 'text',
      text: { content: '内部流程是什么？' },
    });

    expect(access.requireTenantMember).not.toHaveBeenCalled();
    expect(chat.chat).not.toHaveBeenCalled();
    expect(session.respondStream.mock.calls[1][1]).toContain(
      '管理员账号不可用',
    );
  });

  it('fails closed and audits the sender when admin IAM membership cannot be verified', async () => {
    const chat = { chat: jest.fn() };
    const authUsers = {
      findByUsername: jest.fn().mockResolvedValue({
        id: 'rag-admin-3',
        username: 'admin',
        role: 'admin',
        tenantId: 'tenant-a',
        departmentIds: [],
      }),
    };
    const access = {
      requireTenantMember: jest.fn().mockRejectedValue(new Error('forbidden')),
    };
    const svc = new ImInboundService(
      configWith({
        'wecom.inboundTenantId': 'tenant-a',
      }),
      chat as never,
      authUsers as never,
      access as never,
    );
    const session = mockAibotSession();
    Object.defineProperty(svc, 'aibotSession', { value: session });
    const logger = mockServiceLogger(svc);

    await svc.handleWeComAibotRagCallback('req-rag-4', {
      msgid: 'fixture-wecom-rag-4',
      chatid: 'group-1',
      chattype: 'group',
      from: { userid: 'wecom-user-3' },
      msgtype: 'text',
      text: { content: '内部流程是什么？' },
    });

    expect(chat.chat).not.toHaveBeenCalled();
    expect(session.respondStream.mock.calls[1][1]).toContain(
      '权限暂时无法校验',
    );
    expect(JSON.parse(logger.log.mock.calls[0][0])).toEqual(
      expect.objectContaining({
        externalUserId: 'wecom-user-3',
        messageId: 'fixture-wecom-rag-4',
        adminUserId: 'rag-admin-3',
        outcome: 'authorization_failed',
      }),
    );
  });

  it('caps WeCom source references', () => {
    expect(
      formatWeComRagReply('x'.repeat(2500), [
        {
          id: 'source-1',
          content: '',
          docId: 'doc-1',
          chunkIndex: 0,
          totalScore: 0,
          bm25Score: 0,
          cosineScore: 0,
        },
      ]).length,
    ).toBeLessThanOrEqual(1800);
  });

  it('does not return answers supported only by web references', () => {
    expect(
      formatWeComRagReply('未经来源支持的答案。', [
        {
          id: 'web-ref',
          content: '网页内容',
          docId: 'web-source',
          chunkIndex: 0,
          totalScore: 0.7,
          bm25Score: 0,
          cosineScore: 0,
          retrievalSource: 'web',
        },
      ]),
    ).toBe(
      '当前资料不足以支撑可靠结论。请补充具体版本、项目、时间范围或业务场景。',
    );
  });

  it('does not archive a live receipt for WeCom HTTP fixture ingest', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/wecom-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'wecom.botId': 'bot-1',
        'wecom.botSecret': 'sec-1',
      }),
    );
    svc.ingestWeComAibot({
      body: {
        msgid: 'live-wc-msgid-7',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u-aibot' },
        msgtype: 'text',
        text: { content: '@bot 查一下' },
      },
      tenantId: 't1',
      boundExternalUserIds: ['u-aibot'],
    });
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
  });

  it('archives a WeCom group-at receipt only for the live aibot WebSocket path', () => {
    const writeSpy = jest
      .spyOn(imLiveReceipt, 'writeImGroupAtLiveReceipt')
      .mockReturnValue('/tmp/wecom-group-at-live.json');
    const svc = new ImInboundService(
      configWith({
        'wecom.botId': 'bot-1',
        'wecom.botSecret': 'sec-1',
      }),
    );
    svc.ingestWeComAibot({
      body: {
        msgid: 'live-wc-msgid-8',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u-aibot' },
        msgtype: 'text',
        text: { content: '@bot 查一下' },
      },
      tenantId: 't1',
      boundExternalUserIds: ['u-aibot'],
      source: 'wecom_aibot_ws',
    });
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'wecom',
        transport: 'wecom_aibot_ws',
        externalMessageId: 'live-wc-msgid-8',
        respondSent: false,
      }),
    );
    writeSpy.mockRestore();
  });

  it('deliverDingTalkSessionWebhook posts when unexpired', async () => {
    const svc = new ImInboundService(configWith({}));
    const original = global.fetch;
    global.fetch = jest.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    try {
      const ok = await svc.deliverDingTalkSessionWebhook(
        'https://example.test/session',
        Date.now() + 60_000,
        { msgtype: 'text', text: { content: 'ack' } },
      );
      expect(ok).toBe(true);
      expect(global.fetch).toHaveBeenCalled();
      const expired = await svc.deliverDingTalkSessionWebhook(
        'https://example.test/session',
        Date.now() - 1,
        { msgtype: 'text', text: { content: 'ack' } },
      );
      expect(expired).toBe(false);
    } finally {
      global.fetch = original;
    }
  });

  it('deliverDingTalkOutboundWebhook signs and posts when webhook configured', async () => {
    const svc = new ImInboundService(
      configWith({
        'dingtalk.webhookUrl':
          'https://oapi.dingtalk.com/robot/send?access_token=tok',
        'dingtalk.secret': 'sec',
      }),
    );
    const original = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ errcode: 0, errmsg: 'ok' }),
    })) as unknown as typeof fetch;
    try {
      const ok = await svc.deliverDingTalkOutboundWebhook({
        msgtype: 'text',
        text: { content: 'async' },
      });
      expect(ok).toBe(true);
      const calledUrl = String(
        (global.fetch as jest.Mock).mock.calls[0][0],
      );
      expect(calledUrl).toContain('sign=');
      expect(calledUrl).toContain('timestamp=');
    } finally {
      global.fetch = original;
    }
  });
});
