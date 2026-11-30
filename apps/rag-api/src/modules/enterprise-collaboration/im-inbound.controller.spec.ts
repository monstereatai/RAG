import { CanActivate, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DINGTALK_OFFICIAL_TEXT_FIXTURE } from './dingtalk-bot-adapter';
import { ImInboundController } from './im-inbound.controller';
import { ImInboundService } from './im-inbound.service';
import { WECOM_OFFICIAL_TEXT_FIXTURE } from './wecom-bot-adapter';

class AllowGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

describe('ImInboundController HTTP surface', () => {
  let app: INestApplication | undefined;
  let map: Record<string, string>;

  beforeEach(async () => {
    map = {};
    const moduleRef = await Test.createTestingModule({
      controllers: [ImInboundController],
      providers: [
        ImInboundService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => map[key] ?? '',
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(AllowGuard)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('fail-closes DingTalk inbound without credentials (503)', async () => {
    const res = await request(app!.getHttpServer())
      .post('/channels/dingtalk/inbound')
      .set('x-tenant-id', 't1')
      .send(DINGTALK_OFFICIAL_TEXT_FIXTURE);
    expect(res.status).toBe(503);
  });

  it('accepts DingTalk inbound and returns planned_not_sent dispatch when ready', async () => {
    map['dingtalk.clientId'] = 'cid';
    map['dingtalk.clientSecret'] = 'sec';
    map['dingtalk.testConversationId'] = 'cid-group';
    const res = await request(app!.getHttpServer())
      .post('/channels/dingtalk/inbound')
      .set('x-tenant-id', 't1')
      .set('x-bound-external-user-ids', 'staff-001')
      .send(DINGTALK_OFFICIAL_TEXT_FIXTURE);
    expect([200, 201]).toContain(res.status);
    expect(res.body.channel).toBe('dingtalk');
    expect(res.body.result.ok).toBe(true);
    expect(res.body.dispatch.delivery).toBe('planned_not_sent');
  });

  it('verifies WeCom URL when inbound ready', async () => {
    map['wecom.corpId'] = 'corp';
    map['wecom.secret'] = 'sec';
    map['wecom.token'] = 'tok';
    map['wecom.aesKey'] = 'aes';
    map['wecom.testChatId'] = 'chat';
    const timestamp = '1700000000';
    const nonce = 'n1';
    const echostr = 'hello';
    const msg_signature = createHash('sha1')
      .update(['tok', timestamp, nonce, echostr].sort().join(''))
      .digest('hex');
    const res = await request(app!.getHttpServer())
      .get('/channels/wecom/callback')
      .query({ msg_signature, timestamp, nonce, echostr });
    expect(res.status).toBe(200);
    // Nest may wrap string in JSON quotes
    const body =
      typeof res.body === 'string' ? res.body : String(res.text ?? '');
    expect(body.replace(/^"|"$/g, '')).toBe('hello');
  });

  it('ingests WeCom plaintext fixture when ready', async () => {
    map['wecom.corpId'] = 'corp';
    map['wecom.secret'] = 'sec';
    map['wecom.token'] = 'tok';
    map['wecom.aesKey'] = 'aes';
    map['wecom.testChatId'] = 'chat';
    const res = await request(app!.getHttpServer())
      .post('/channels/wecom/callback')
      .set('x-tenant-id', 't1')
      .send(WECOM_OFFICIAL_TEXT_FIXTURE);
    expect([200, 201]).toContain(res.status);
    expect(res.body.result.ok).toBe(true);
    expect(res.body.dispatch.delivery).toBe('planned_not_sent');
  });

  it('rejects encrypted WeCom body without plaintext MsgType', async () => {
    map['wecom.corpId'] = 'corp';
    map['wecom.secret'] = 'sec';
    map['wecom.token'] = 'tok';
    map['wecom.aesKey'] = 'aes';
    map['wecom.testChatId'] = 'chat';
    const res = await request(app!.getHttpServer())
      .post('/channels/wecom/callback')
      .set('x-tenant-id', 't1')
      .send({ Encrypt: 'cipher' });
    expect(res.status).toBe(400);
  });

  it('ingests WeCom aibot inbound when BotID/Secret configured', async () => {
    map['wecom.botId'] = 'bot-1';
    map['wecom.botSecret'] = 'sec-1';
    const res = await request(app!.getHttpServer())
      .post('/channels/wecom/aibot/inbound')
      .set('x-tenant-id', 't1')
      .send({
        msgid: 'http-aibot-1',
        aibotid: 'bot-1',
        chattype: 'group',
        chatid: 'g1',
        from: { userid: 'u1' },
        msgtype: 'text',
        text: { content: '@bot hello' },
      });
    expect([200, 201]).toContain(res.status);
    expect(res.body.mode).toBe('aibot_ws');
    expect(res.body.result.ok).toBe(true);
    expect(res.body.dispatch.delivery).toBe('planned_not_sent');
  });

  it('fail-closes DingTalk stream probe without ClientId/Secret', async () => {
    const res = await request(app!.getHttpServer()).post(
      '/channels/dingtalk/stream/probe',
    );
    expect(res.status).toBe(400);
    expect(res.body.message?.code || res.body.code).toBeTruthy();
  });
});
