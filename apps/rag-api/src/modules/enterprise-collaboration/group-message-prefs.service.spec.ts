import {
  GroupMessagePrefsService,
  groupMessagePrefCapability,
} from './group-message-prefs.service';

describe('GroupMessagePrefsService (E14.01)', () => {
  it('pins, mutes, and advances unread cursor in Redis-shaped store', async () => {
    const store = new Map<string, string>();
    const redis = {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
    };
    const service = new GroupMessagePrefsService(redis as never);
    const pinned = await service.patch('ten', 'u1', 'g1', {
      pinMessageId: 'm1',
      muted: true,
      unreadCursor: 'm1',
    });
    expect(pinned.pinnedMessageIds).toEqual(['m1']);
    expect(pinned.muted).toBe(true);
    expect(pinned.unreadCursor).toBe('m1');
    const unpinned = await service.patch('ten', 'u1', 'g1', {
      unpinMessageId: 'm1',
      unreadCursor: null,
    });
    expect(unpinned.pinnedMessageIds).toEqual([]);
    expect(unpinned.unreadCursor).toBeUndefined();
    expect(groupMessagePrefCapability('mute').supported).toBe(true);
  });
});
