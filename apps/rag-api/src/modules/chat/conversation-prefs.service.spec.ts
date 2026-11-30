import { ConversationPrefsService } from './conversation-prefs.service';

describe('ConversationPrefsService (B15.03)', () => {
  it('stores pin/archive prefs and sorts pinned first', async () => {
    const store = new Map<string, string>();
    const redis = {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      del: jest.fn(async (key: string) => {
        store.delete(key);
      }),
    };
    const conversations = {
      assertAccessible: jest.fn(async () => undefined),
    };
    const service = new ConversationPrefsService(
      redis as never,
      conversations as never,
    );

    await service.patch('t1', 'u1', 'ten', { pinned: true });
    await service.patch('t2', 'u1', 'ten', { archived: true });
    const list = await service.mergeIntoList(
      [
        { threadId: 't2', title: 'old' },
        { threadId: 't1', title: 'pinned' },
        { threadId: 't3', title: 'plain' },
      ],
      'u1',
      'ten',
    );
    expect(list.map((item) => item.threadId)).toEqual(['t1', 't3', 't2']);
    expect(list[0]).toMatchObject({ pinned: true, archived: false });
    expect(conversations.assertAccessible).toHaveBeenCalled();
  });
});
