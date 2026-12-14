import { ServiceUnavailableException } from '@nestjs/common';
import {
  GroupMessagePrefsService,
  groupMessagePrefCapability,
} from './group-message-prefs.service';

describe('GroupMessagePrefsService (E14.01)', () => {
  function createStore() {
    const store = new Map<string, string>();
    const redis = {
      getRequired: jest.fn((key: string) =>
        Promise.resolve(store.get(key) ?? null),
      ),
      compareAndSetRequired: jest.fn(
        (key: string, _expected: string | null, value: string) => {
          store.set(key, value);
          return Promise.resolve(true);
        },
      ),
    };
    return {
      redis,
      store,
      service: new GroupMessagePrefsService(redis as never),
    };
  }

  it('pins, mutes, and advances unread cursor in Redis-shaped store', async () => {
    const { service } = createStore();
    const pinned = await service.patch('ten', 'u1', 'g1', {
      pinMessageId: 'm1',
      muted: true,
      unreadCursor: '12',
    });
    expect(pinned.pinnedMessageIds).toEqual(['m1']);
    expect(pinned.muted).toBe(true);
    expect(pinned.unreadCursor).toBe('12');
    expect(pinned.available).toBe(true);
    const unpinned = await service.patch('ten', 'u1', 'g1', {
      unpinMessageId: 'm1',
      unreadCursor: null,
    });
    expect(unpinned.pinnedMessageIds).toEqual([]);
    expect(unpinned.unreadCursor).toBe('12');
    expect(groupMessagePrefCapability('mute').supported).toBe(true);
  });

  it('marks reads unavailable instead of treating Redis failure as empty preferences', async () => {
    const { redis, service } = createStore();
    redis.getRequired.mockRejectedValueOnce(new Error('redis offline'));

    await expect(service.get('ten', 'u1', 'g1')).resolves.toMatchObject({
      pinnedMessageIds: [],
      muted: false,
      available: false,
    });
  });

  it('does not overwrite preferences when the read before a patch fails', async () => {
    const { redis, service } = createStore();
    redis.getRequired.mockRejectedValueOnce(new Error('redis offline'));

    await expect(
      service.patch('ten', 'u1', 'g1', { muted: true }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(redis.compareAndSetRequired).not.toHaveBeenCalled();
  });

  it('reports a failed atomic Redis write instead of claiming the preference was saved', async () => {
    const { redis, service } = createStore();
    redis.compareAndSetRequired.mockRejectedValueOnce(
      new Error('redis offline'),
    );

    await expect(
      service.patch('ten', 'u1', 'g1', { muted: true }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('re-reads and merges a concurrent update before retrying the atomic write', async () => {
    const { redis, service } = createStore();
    redis.getRequired.mockResolvedValueOnce(null).mockResolvedValueOnce(
      JSON.stringify({
        pinnedMessageIds: ['m-other'],
        muted: false,
        updatedAt: '2026-12-06T00:00:00.000Z',
      }),
    );
    redis.compareAndSetRequired
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const result = await service.patch('ten', 'u1', 'g1', {
      pinMessageId: 'm1',
    });

    expect(result.pinnedMessageIds).toEqual(['m-other', 'm1']);
    expect(redis.compareAndSetRequired).toHaveBeenCalledTimes(2);
  });

  it('never moves the read cursor backward and ignores legacy null resets', async () => {
    const { redis, service } = createStore();
    redis.getRequired.mockResolvedValue(
      JSON.stringify({
        pinnedMessageIds: [],
        muted: false,
        unreadCursor: '12',
        updatedAt: '2026-12-06T00:00:00.000Z',
      }),
    );

    const older = await service.patch('ten', 'u1', 'g1', {
      unreadCursor: '8',
    });
    const cleared = await service.patch('ten', 'u1', 'g1', {
      unreadCursor: null,
    });

    expect(older.unreadCursor).toBe('12');
    expect(cleared.unreadCursor).toBe('12');
  });
});
