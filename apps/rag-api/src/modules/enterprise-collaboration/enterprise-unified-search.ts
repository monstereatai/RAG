/**
 * M08 — federated enterprise search hit contract (RAG / wiki / tasks / memories).
 */

export type SearchSourceKind =
  | 'rag_doc'
  | 'wiki'
  | 'task'
  | 'memory'
  | 'project'
  | 'skill';

export interface UnifiedSearchHit {
  source: SearchSourceKind;
  id: string;
  title: string;
  snippet: string;
  score: number;
  tenantId: string;
  projectId?: string;
  href: string;
}

export interface UnifiedSearchQuery {
  tenantId: string;
  q: string;
  sources?: SearchSourceKind[];
  projectId?: string;
  limit?: number;
}

export function normalizeSearchQuery(input: UnifiedSearchQuery): UnifiedSearchQuery {
  const q = input.q.trim();
  if (!q) throw new Error('empty_query');
  return {
    ...input,
    q,
    sources: input.sources?.length
      ? [...new Set(input.sources)]
      : ['rag_doc', 'wiki', 'task', 'memory', 'project', 'skill'],
    limit: Math.min(Math.max(input.limit ?? 20, 1), 50),
  };
}

export function filterHitsByAcl(
  hits: UnifiedSearchHit[],
  input: {
    tenantId: string;
    allowedProjectIds: string[];
    canReadEnterprise: boolean;
  },
): UnifiedSearchHit[] {
  return hits.filter((hit) => {
    if (hit.tenantId !== input.tenantId) return false;
    if (hit.projectId && !input.allowedProjectIds.includes(hit.projectId)) {
      return false;
    }
    if (!hit.projectId && !input.canReadEnterprise) return false;
    return true;
  });
}

export function mergeRankedHits(
  batches: UnifiedSearchHit[][],
  limit: number,
): UnifiedSearchHit[] {
  const merged = batches.flat().sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: UnifiedSearchHit[] = [];
  for (const hit of merged) {
    const key = `${hit.source}:${hit.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}

/** In-memory federation for contract tests / adapters. */
export function searchFixtureCorpus(
  query: UnifiedSearchQuery,
  corpus: UnifiedSearchHit[],
  acl: {
    allowedProjectIds: string[];
    canReadEnterprise: boolean;
  },
): UnifiedSearchHit[] {
  const normalized = normalizeSearchQuery(query);
  const q = normalized.q.toLowerCase();
  const matched = corpus.filter(
    (hit) =>
      normalized.sources!.includes(hit.source) &&
      (!normalized.projectId || hit.projectId === normalized.projectId) &&
      (hit.title.toLowerCase().includes(q) ||
        hit.snippet.toLowerCase().includes(q)),
  );
  return mergeRankedHits(
    [filterHitsByAcl(matched, { tenantId: normalized.tenantId, ...acl })],
    normalized.limit!,
  );
}
