import { CollaborationGroupsController } from './enterprise-collaboration.controller';

describe('CollaborationGroupsController message preference availability', () => {
  it('keeps the group page available but hides unreliable unread and mute state', async () => {
    const actor = { tenantId: 'tenant-1', userId: 'user-1' };
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const groups = {
      list: jest.fn().mockResolvedValue({
        items: [
          { id: 'group-down', name: 'Unavailable prefs' },
          { id: 'group-ready', name: 'Available prefs' },
        ],
        nextCursor: null,
      }),
      unreadCounts: jest.fn().mockResolvedValue({ 'group-ready': 3 }),
    };
    const projects = {};
    const messagePrefs = {
      get: jest
        .fn()
        .mockResolvedValueOnce({ available: false })
        .mockResolvedValueOnce({
          available: true,
          unreadCursor: '7',
          muted: true,
        }),
    };
    const controller = new CollaborationGroupsController(
      access as never,
      groups as never,
      projects as never,
      messagePrefs as never,
    );

    const result = await controller.list({} as never, {});

    expect(groups.unreadCounts).toHaveBeenCalledWith(actor, [
      { groupId: 'group-ready', after: '7' },
    ]);
    expect(result.items).toEqual([
      {
        id: 'group-down',
        name: 'Unavailable prefs',
        messagePrefsAvailable: false,
      },
      {
        id: 'group-ready',
        name: 'Available prefs',
        messagePrefsAvailable: true,
        unreadCount: 3,
        muted: true,
      },
    ]);
  });
});
