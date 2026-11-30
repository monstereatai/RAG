import {
  buildDingTalkStreamAck,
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
});
