import {
  authorizeControlledLink,
  planGroupReply,
} from './group-reply-audience';

describe('group-reply-audience (E08)', () => {
  it('redacts group body and opens private/full copies for authorized viewers', () => {
    const plan = planGroupReply({
      members: [
        { userId: 'owner', canViewFull: true },
        { userId: 'guest', canViewFull: false },
      ],
      fullBody: '含 13800138000 的敏感回复',
    });
    expect(plan.delivery).toBe('private_dm');
    expect(plan.groupBody).toContain('[phone]');
    expect(plan.privateBodies).toEqual([
      { userId: 'owner', body: '含 13800138000 的敏感回复' },
    ]);
    expect(authorizeControlledLink({
      viewerUserId: 'guest',
      allowedUserIds: ['owner'],
    }).allowed).toBe(false);
  });
});
