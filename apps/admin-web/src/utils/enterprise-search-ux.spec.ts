import {
  applySearchOpen,
  buildSearchDeepLink,
  commitSearchQuery,
  createEnterpriseSearchUxState,
  isEnterpriseSearchShortcut,
  parseSearchDeepLink,
} from './enterprise-search-ux';

describe('enterprise-search-ux (M09)', () => {
  it('detects Cmd/Ctrl+K and manages omnibox state', () => {
    expect(isEnterpriseSearchShortcut({ key: 'k', metaKey: true })).toBe(true);
    expect(isEnterpriseSearchShortcut({ key: 'k', ctrlKey: true })).toBe(true);
    expect(
      isEnterpriseSearchShortcut({
        key: 'k',
        metaKey: true,
        isComposing: true,
      }),
    ).toBe(false);

    let state = createEnterpriseSearchUxState();
    state = applySearchOpen(state, true);
    expect(state.open).toBe(true);
    state = commitSearchQuery(state, ' 补货手册 ');
    expect(state.query).toBe('补货手册');
    expect(state.recentQueries[0]).toBe('补货手册');
    state = commitSearchQuery(state, '补货手册');
    expect(state.recentQueries).toHaveLength(1);
  });

  it('builds and parses deep links', () => {
    const href = buildSearchDeepLink({
      query: '库存',
      scope: 'task',
      hitId: 't1',
    });
    expect(href).toContain('/search?');
    expect(parseSearchDeepLink(href.split('?')[1]!)).toEqual({
      query: '库存',
      scope: 'task',
      hitId: 't1',
    });
  });
});
