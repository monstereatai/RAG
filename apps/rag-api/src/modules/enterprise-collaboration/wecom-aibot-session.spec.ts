import { parseWeComAibotMsgCallback } from './wecom-aibot-session';

describe('wecom-aibot-session', () => {
  it('parses aibot_msg_callback text into normalized inbound', () => {
    const msg = parseWeComAibotMsgCallback(
      {
        msgid: 'm1',
        aibotid: 'bot-1',
        chatid: 'chat-g',
        chattype: 'group',
        from: { userid: 'u1' },
        msgtype: 'text',
        text: { content: '@bot 你好' },
      },
      'tenant-a',
    );
    expect(msg.identity.channel).toBe('wecom');
    expect(msg.identity.externalUserId).toBe('u1');
    expect(msg.identity.externalGroupId).toBe('chat-g');
    expect(msg.text).toContain('你好');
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
});
