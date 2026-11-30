import { decideGroupAudience } from './group-audience';

describe('group-audience (O03.04)', () => {
  it('broadcasts when all members can view full content', () => {
    const decision = decideGroupAudience({
      members: [
        { userId: 'a', canViewFull: true },
        { userId: 'b', canViewFull: true },
      ],
      body: '全员可见的项目进展',
    });
    expect(decision.delivery).toBe('broadcast');
    expect(decision.visibleUserIds).toEqual(['a', 'b']);
  });

  it('prefers private DM when only one viewer remains', () => {
    const decision = decideGroupAudience({
      members: [
        { userId: 'owner', canViewFull: true },
        { userId: 'guest', canViewFull: false },
      ],
      body: '含 13800138000 的敏感回复',
    });
    expect(decision.delivery).toBe('private_dm');
    expect(decision.visibleUserIds).toEqual(['owner']);
    expect(decision.redactedBody).toContain('[phone]');
  });

  it('filters broadcast when multiple authorized viewers remain', () => {
    const decision = decideGroupAudience({
      members: [
        { userId: 'a', canViewFull: true },
        { userId: 'b', canViewFull: true },
        { userId: 'c', canViewFull: false },
      ],
      body: '部分可见',
      preferPrivateWhenSparse: true,
    });
    expect(decision.delivery).toBe('filtered');
    expect(decision.redactedUserIds).toEqual(['c']);
  });
});
