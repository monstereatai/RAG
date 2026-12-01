import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import {
  buildDingTalkStreamAck,
  DingTalkStreamLiveSession,
  openDingTalkStreamConnection,
  parseDingTalkStreamRobotData,
} from './dingtalk-stream-session';

describe('dingtalk-stream-session', () => {
  it('parses robot CALLBACK data into inbound payload', () => {
    const raw = parseDingTalkStreamRobotData(
      JSON.stringify({
        msgId: 'msg-1',
        conversationId: 'cid-1',
        conversationType: '2',
        senderId: 'staff-1',
        senderStaffId: 'staff-1',
        msgtype: 'text',
        text: { content: '@bot hi' },
        sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=x',
      }),
    );
    expect(raw.msgId).toBe('msg-1');
    expect(raw.text?.content).toBe('@bot hi');
  });

  it('builds ACK with echoed messageId', () => {
    const ack = JSON.parse(
      buildDingTalkStreamAck({
        messageId: 'mid-1',
        data: { response: null },
      }),
    );
    expect(ack.code).toBe(200);
    expect(ack.headers.messageId).toBe('mid-1');
    expect(JSON.parse(ack.data)).toEqual({ response: null });
  });

  it('opens gateway via injectable fetch', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        endpoint: 'wss://example.dingtalk.com/connect',
        ticket: 't-1',
      }),
      text: async () => '',
    })) as unknown as typeof fetch;

    const open = await openDingTalkStreamConnection(
      { clientId: 'cid', clientSecret: 'sec' },
      { fetchImpl },
    );
    expect(open.endpoint).toContain('example.dingtalk.com');
    expect(open.ticket).toBe('t-1');
    expect(fetchImpl).toHaveBeenCalled();
  });

  it('rejects open response without ticket', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({ endpoint: 'wss://x' }),
      text: async () => '',
    })) as unknown as typeof fetch;

    await expect(
      openDingTalkStreamConnection(
        { clientId: 'cid', clientSecret: 'sec' },
        { fetchImpl },
      ),
    ).rejects.toThrow(/missing_endpoint_ticket/);
  });

  it('live session ingests CALLBACK over local WS after mocked gateway open', async () => {
    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer });
    await new Promise<void>((resolve) =>
      httpServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = httpServer.address() as AddressInfo;
    const endpoint = `ws://127.0.0.1:${port}/connect`;

    wss.on('connection', (socket) => {
      socket.send(
        JSON.stringify({
          specVersion: '1.0',
          type: 'CALLBACK',
          headers: {
            topic: '/v1.0/im/bot/messages/get',
            messageId: 'mid-local',
            contentType: 'application/json',
          },
          data: JSON.stringify({
            msgId: 'msg-local',
            conversationId: 'cid-1',
            conversationType: '2',
            senderId: 'staff-1',
            senderStaffId: 'staff-1',
            msgtype: 'text',
            text: { content: '@bot hi' },
          }),
        }),
      );
    });

    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({ endpoint, ticket: 'ticket-1' }),
      text: async () => '',
    })) as unknown as typeof fetch;

    const got = await new Promise<{ msgId?: string; connected: boolean }>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('dingtalk_local_ws_timeout')),
          5_000,
        );
        let connected = false;
        const session = new DingTalkStreamLiveSession(
          { clientId: 'cid', clientSecret: 'sec' },
          {
            onConnected: () => {
              connected = true;
            },
            onMessage: ({ raw }) => {
              clearTimeout(timer);
              session.stop();
              resolve({ connected, msgId: raw.msgId });
            },
            onError: (err) => {
              clearTimeout(timer);
              session.stop();
              reject(new Error(err));
            },
          },
          { fetchImpl, maxBackoffMs: 1_000 },
        );
        session.start();
      },
    );

    expect(got.connected).toBe(true);
    expect(got.msgId).toBe('msg-local');

    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it('applies kick cooldown after SYSTEM disconnect before reclaiming', async () => {
    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer });
    await new Promise<void>((resolve) =>
      httpServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = httpServer.address() as AddressInfo;
    const endpoint = `ws://127.0.0.1:${port}/connect`;
    let openCount = 0;

    wss.on('connection', (socket) => {
      openCount += 1;
      if (openCount === 1) {
        socket.send(
          JSON.stringify({
            type: 'SYSTEM',
            headers: { topic: 'disconnect', messageId: 'd1' },
            data: '{}',
          }),
        );
      }
    });

    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({ endpoint, ticket: `t-${openCount + 1}` }),
      text: async () => '',
    })) as unknown as typeof fetch;

    const session = new DingTalkStreamLiveSession(
      { clientId: 'cid', clientSecret: 'sec' },
      {},
      { fetchImpl, maxBackoffMs: 2_000, kickCooldownMs: 600 },
    );
    session.start();

    await new Promise((r) => setTimeout(r, 80));
    expect(openCount).toBe(1);
    expect(session.getState().lastError).toBe('server_disconnect');

    await new Promise((r) => setTimeout(r, 200));
    expect(openCount).toBe(1);
    await new Promise((r) => setTimeout(r, 550));
    expect(openCount).toBeGreaterThanOrEqual(2);

    session.stop();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });
});
