import type { RetrieveOptions } from '../contracts/rag-types';
import type { RetrievedChunk } from '../evidence/retrieval.types';
import { normalizeQuery } from './query-normalizer';

// 仅使用原问题明确出现的实体，避免把模型补全的名称当成强约束。
export function explicitQueryEntities(query: string, options: RetrieveOptions) {
  const plan = options.queryPlan;
  if (
    !options.trustedAdminPrincipal ||
    plan?.domain !== 'internal' ||
    plan.requiresDynamicPlanning ||
    options.supplementalEvidence?.length
  )
    return [];
  const original = normalizeQuery(query);
  return [...new Set(plan.entities.map(normalizeQuery))].filter(
    (name) => name.length >= 2 && original.includes(name),
  );
}

export function matchesEntity(chunk: RetrievedChunk, name: string) {
  const text = normalizeQuery(
    [...(chunk.headingPath ?? []), chunk.content].join('\n'),
  );
  if (!/^[a-z0-9]+$/.test(name)) return text.includes(name);
  return new RegExp(`(?<![a-z0-9])${name}(?![a-z0-9])`).test(text);
}

export function entityEvidence(chunks: RetrievedChunk[], names: string[]) {
  if (!names.length) return chunks;
  return chunks.filter((chunk) =>
    names.some((name) => matchesEntity(chunk, name)),
  );
}
