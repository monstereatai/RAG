import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import {
  buildAibotRespondStream,
  isAibotMsgCallback,
  parseWeComAibotMsgCallback,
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
});
