/**
 * M09 — shell-level enterprise search UX helpers (omnibox + deep-link).
 * Reuses workbench Cmd/Ctrl+K modifier semantics without coupling to qa-ops.
 */

export type EnterpriseSearchScope =
  | 'all'
  | 'rag_doc'
  | 'wiki'
  | 'task'
  | 'memory'
  | 'project'
  | 'skill';

export interface EnterpriseSearchUxState {
  open: boolean;
  query: string;
  scope: EnterpriseSearchScope;
  recentQueries: string[];
}

export function isEnterpriseSearchShortcut(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    (event.ctrlKey === true || event.metaKey === true) &&
    event.key.toLowerCase() === 'k'
  );
}

export function createEnterpriseSearchUxState(): EnterpriseSearchUxState {
  return {
    open: false,
    query: '',
    scope: 'all',
    recentQueries: [],
  };
}

export function applySearchOpen(
  state: EnterpriseSearchUxState,
  open: boolean,
): EnterpriseSearchUxState {
  return { ...state, open, query: open ? state.query : '' };
}

export function commitSearchQuery(
  state: EnterpriseSearchUxState,
  query: string,
  maxRecent = 8,
): EnterpriseSearchUxState {
  const trimmed = query.trim();
  if (!trimmed) return { ...state, query: '' };
  const recent = [
    trimmed,
    ...state.recentQueries.filter((q) => q !== trimmed),
  ].slice(0, maxRecent);
  return { ...state, query: trimmed, recentQueries: recent, open: true };
}

export function buildSearchDeepLink(input: {
  basePath?: string;
  query: string;
  scope: EnterpriseSearchScope;
  hitId?: string;
}): string {
  const base = (input.basePath ?? '/search').replace(/\/$/, '');
  const params = new URLSearchParams();
  params.set('q', input.query);
  if (input.scope !== 'all') params.set('scope', input.scope);
  if (input.hitId) params.set('hit', input.hitId);
  return `${base}?${params.toString()}`;
}

export function parseSearchDeepLink(search: string): {
  query: string;
  scope: EnterpriseSearchScope;
  hitId?: string;
} {
  const params = new URLSearchParams(
    search.startsWith('?') ? search.slice(1) : search,
  );
  const scopeRaw = params.get('scope') ?? 'all';
  const allowed: EnterpriseSearchScope[] = [
    'all',
    'rag_doc',
    'wiki',
    'task',
    'memory',
    'project',
    'skill',
  ];
  const scope = allowed.includes(scopeRaw as EnterpriseSearchScope)
    ? (scopeRaw as EnterpriseSearchScope)
    : 'all';
  return {
    query: params.get('q') ?? '',
    scope,
    hitId: params.get('hit') ?? undefined,
  };
}
