import { BadRequestException } from '@nestjs/common';
import type { PlannedRetrievalQuery } from '../contracts/retrieval-execution-plan';

/** Normalize a user or rewritten query without changing its meaning. */
export function normalizePromptQuery(query: string): string {
  return query.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function normalizeQuery(query: string): string {
  return normalizePromptQuery(query).toLowerCase();
}

/** Keep the raw user query first, remove only normalized exact duplicates, and enforce the server limit. */
export function normalizePlannedQueries(
  queries: readonly PlannedRetrievalQuery[],
  originalQuery: string,
  limit: number,
): PlannedRetrievalQuery[] {
  const normalizedOriginal = originalQuery.trim();
  const unique: PlannedRetrievalQuery[] = [];
  const seen = new Set<string>();
  for (const item of queries) {
    if (!Number.isFinite(item.weight) || item.weight <= 0 || item.weight > 1) {
      throw new BadRequestException(
        'Invalid retrieval execution plan: query weight must be finite and in (0, 1].',
      );
    }
  }
  const add = (item: PlannedRetrievalQuery) => {
    const text = item.text.trim();
    const key = normalizeQuery(text);
    if (!text || !key || seen.has(key) || unique.length >= limit) return;
    seen.add(key);
    unique.push({ ...item, text });
  };

  if (normalizedOriginal) {
    add({ text: normalizedOriginal, kind: 'original', weight: 1 });
  }
  for (const item of queries) {
    if (item.kind === 'original' && normalizedOriginal) continue;
    add(item);
  }
  return unique;
}
