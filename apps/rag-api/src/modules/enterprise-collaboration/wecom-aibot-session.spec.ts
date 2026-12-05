import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import {
  buildAibotRespondStream,
  buildAibotRespondTemplateCard,
  buildAibotRespondUpdateCard,
  buildAibotRespondWelcome,
  buildAibotSendMsg,
  isAibotEventCallback,
  isAibotMsgCallback,
  parseWeComAibotMsgCallback,
  parseWeComAibotTemplateCardEvent,
  WeComAibotLiveSession,
} from './wecom-aibot-session';

describe('wecom-aibot-session', () => {
  it('parses aibot_msg_callback text into normalized inbound', () => {
    const msg = parseWeComAibotMsgCallback(
      {
        msgid: 'm1',
        aibotid: 'bot-1',
        chatid: 'g1',
        chattype: 'group',
        from: { userid: 'u1' },
        msgtype: 'text',
        text: { content: '@bot hi' },
      },
      'tenant-a',
    );
    expect(msg.identity.channel).toBe('wecom');
    expect(msg.identity.externalUserId).toBe('u1');
    expect(msg.identity.externalGroupId).toBe('g1');
    expect(msg.tenantId).toBe('tenant-a');
    expect(msg.text).toBe('@bot hi');
  });

  it('rejects non-text aibot payloads', () => {
    expect(() =>
      parseWeComAibotMsgCallback(
        {
          msgid: 'm2',
          from: { userid: 'u1' },
          msgtype: 'image',
        },
        't',
      ),
    ).toThrow(/unsupported_msgtype/);
  });

  it('detects aibot_msg_callback frames', () => {
    expect(
      isAibotMsgCallback({
        cmd: 'aibot_msg_callback',
        headers: { req_id: 'r1' },
        body: { msgid: 'm1', from: { userid: 'u1' }, msgtype: 'text' },
      }),
    ).toBe(true);
    expect(isAibotMsgCallback({ cmd: 'ping' })).toBe(false);
  });

  it('builds aibot_respond_msg stream payload with finish=true', () => {
    const raw = buildAibotRespondStream({
      reqId: 'req-1',
      content: '已接收，处理中',
      streamId: 's1',
      finish: true,
    });
    const parsed = JSON.parse(raw) as {
      cmd: string;
      headers: { req_id: string };
      body: { msgtype: string; stream: { id: string; finish: boolean; content: string } };
    };
    expect(parsed.cmd).toBe('aibot_respond_msg');
    expect(parsed.headers.req_id).toBe('req-1');
    expect(parsed.body.msgtype).toBe('stream');
    expect(parsed.body.stream.finish).toBe(true);
    expect(parsed.body.stream.content).toBe('已接收，处理中');
  });

  it('reuses one stream id for progress and final reply frames', () => {
    const progress = JSON.parse(
      buildAibotRespondStream({
        reqId: 'req-2',
        content: '正在查询资料…',
        streamId: 'query-stream-1',
        finish: false,
      }),
    ) as { body: { stream: { id: string; finish: boolean } } };
    const final = JSON.parse(
      buildAibotRespondStream({
        reqId: 'req-2',
        content: '查询完成',
        streamId: 'query-stream-1',
        finish: true,
      }),
    ) as { body: { stream: { id: string; finish: boolean } } };

    expect(progress.body.stream).toMatchObject({
      id: 'query-stream-1',
      finish: false,
    });
    expect(final.body.stream.id).toBe(progress.body.stream.id);
    expect(final.body.stream.finish).toBe(true);
  });

  it('builds template_card respond / update / welcome frames', () => {
    const card = JSON.parse(
      buildAibotRespondTemplateCard({
        reqId: 'r-card',
        templateCard: {
          card_type: 'button_interaction',
          main_title: { title: '确认', desc: '写入' },
          button_list: [
            { text: '同意', style: 1, key: 'approve' },
            { text: '拒绝', style: 2, key: 'reject' },
          ],
          task_id: 'im-task:1',
        },
      }),
    ) as { cmd: string; body: { msgtype: string } };
    expect(card.cmd).toBe('aibot_respond_msg');
    expect(card.body.msgtype).toBe('template_card');

    const update = JSON.parse(
      buildAibotRespondUpdateCard({
        reqId: 'r-upd',
        templateCard: { card_type: 'button_interaction', task_id: 't1' },
      }),
    ) as { cmd: string; body: { response_type: string } };
    expect(update.cmd).toBe('aibot_respond_update_msg');
    expect(update.body.response_type).toBe('update_template_card');

    const welcome = JSON.parse(
      buildAibotRespondWelcome({ reqId: 'r-w', content: '你好' }),
    ) as { cmd: string; body: { msgtype: string } };
    expect(welcome.cmd).toBe('aibot_respond_welcome_msg');
    expect(welcome.body.msgtype).toBe('text');
  });

  it('builds aibot_send_msg for async markdown notify', () => {
    const raw = JSON.parse(
      buildAibotSendMsg({
        chatid: 'chat-1',
        chatType: 2,
        msgtype: 'markdown',
        markdown: { content: '长任务完成' },
      }),
    ) as {
      cmd: string;
      body: { chatid: string; chat_type: number; msgtype: string };
    };
    expect(raw.cmd).toBe('aibot_send_msg');
    expect(raw.body.chatid).toBe('chat-1');
    expect(raw.body.chat_type).toBe(2);
    expect(raw.body.msgtype).toBe('markdown');
  });

  it('parses template_card_event and detects event frames', () => {
    expect(
      isAibotEventCallback({
        cmd: 'aibot_event_callback',
        body: { msgtype: 'event', event: { eventtype: 'enter_chat' } },
      }),
    ).toBe(true);
    const ev = parseWeComAibotTemplateCardEvent({
      reqId: 'req-e',
      body: {
        msgid: 'e1',
        aibotid: 'bot',
        from: { userid: 'u1' },
        msgtype: 'event',
        event: {
          eventtype: 'template_card_event',
          event_key: 'approve',
          task_id: 'im-task:x',
        },
      },
    });
    expect(ev.eventKey).toBe('approve');
    expect(ev.taskId).toBe('im-task:x');
  });

  it('live session subscribes and handles aibot_msg_callback over local WS', async () => {
    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = httpServer.address() as AddressInfo;

    wss.on('connection', (socket) => {
      socket.on('message', (data) => {
        const msg = JSON.parse(String(data)) as {
          cmd?: string;
          headers?: { req_id?: string };
        };
        if (msg.cmd === 'aibot_subscribe') {
          socket.send(
            JSON.stringify({
              headers: { req_id: msg.headers?.req_id },
              errcode: 0,
              errmsg: 'ok',
            }),
          );
          socket.send(
            JSON.stringify({
              cmd: 'aibot_msg_callback',
              headers: { req_id: 'cb-1' },
              body: {
                msgid: 'local-m1',
                aibotid: 'bot-1',
                chattype: 'single',
                from: { userid: 'u1' },
                msgtype: 'text',
                text: { content: 'ping' },
              },
            }),
          );
        }
      });
    });

    const got = await new Promise<{
      subscribed: boolean;
      msgid?: string;
    }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('local_ws_timeout')), 5_000);
      let subscribed = false;
      const session = new WeComAibotLiveSession(
        {
          botId: 'bot-1',
          secret: 'sec-1',
          wsUrl: `ws://127.0.0.1:${port}`,
        },
        {
          onSubscribed: (r) => {
            subscribed = r.ok;
          },
          onMessage: ({ body }) => {
            clearTimeout(timer);
            session.stop();
            resolve({ subscribed, msgid: body.msgid });
          },
          onError: (err) => {
            clearTimeout(timer);
            session.stop();
            reject(new Error(err));
          },
        },
        { pingIntervalMs: 60_000, maxBackoffMs: 1_000 },
      );
      session.start();
    });

    expect(got.subscribed).toBe(true);
    expect(got.msgid).toBe('local-m1');

    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it('applies kick cooldown after disconnected_event before reclaiming slot', async () => {
    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer });
    await new Promise<void>((resolve) =>
      httpServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = httpServer.address() as AddressInfo;
    let subscribeCount = 0;

    wss.on('connection', (socket) => {
      socket.on('message', (data) => {
        const msg = JSON.parse(String(data)) as {
          cmd?: string;
          headers?: { req_id?: string };
        };
        if (msg.cmd !== 'aibot_subscribe') return;
        subscribeCount += 1;
        socket.send(
          JSON.stringify({
            headers: { req_id: msg.headers?.req_id },
            errcode: 0,
            errmsg: 'ok',
          }),
        );
        if (subscribeCount === 1) {
          socket.send(
            JSON.stringify({
              cmd: 'aibot_event_callback',
              headers: { req_id: 'kick-1' },
              body: {
                msgtype: 'event',
                event: { eventtype: 'disconnected_event' },
              },
            }),
          );
        }
      });
    });

    const session = new WeComAibotLiveSession(
      {
        botId: 'bot-1',
        secret: 'sec-1',
        wsUrl: `ws://127.0.0.1:${port}`,
      },
      {},
      {
        pingIntervalMs: 60_000,
        maxBackoffMs: 2_000,
        kickCooldownMs: 600,
      },
    );
    session.start();

    await new Promise((r) => setTimeout(r, 80));
    expect(subscribeCount).toBe(1);
    expect(session.getState().lastError).toBe('server_disconnected_event');

    // Base exponential floor is 500ms; kick cooldown 600ms → reclaim after ~600ms.
    await new Promise((r) => setTimeout(r, 200));
    expect(subscribeCount).toBe(1);
    await new Promise((r) => setTimeout(r, 550));
    expect(subscribeCount).toBeGreaterThanOrEqual(2);

    session.stop();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });
});
