import {
  buildAibotRespondStream,
  isAibotMsgCallback,
  parseWeComAibotMsgCallback,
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
});
