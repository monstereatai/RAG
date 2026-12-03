import type { RetrievalCandidateQueryContribution } from '../evidence/retrieval.types';

export type PlannedFusionQueryKind = 'original' | 'standalone' | 'sub_query';

export interface PlannedFusionQuery {
  kind: PlannedFusionQueryKind;
  text: string;
  weight: number;
}

export interface PlannedFusionCandidate {
  id: string;
  totalScore: number;
  rerankScore?: number;
  sourceAuthorityWeight?: number;
  retrievalSource?: string;
}

export interface PlannedFusionCandidateProvenance {
  id: string;
  fusionRank: number;
  queryContributions: RetrievalCandidateQueryContribution[];
}

export interface PlannedFusionRawCandidateRank {
  id: string;
  channel: 'keyword' | 'vector';
  rawRank: number;
}

export interface PlannedFusionRun<TCandidate extends PlannedFusionCandidate> {
  chunks: TCandidate[];
  vectorSource?: 'milvus' | 'elasticsearch' | 'none';
}

export interface PlannedQueryFusionResult<
  TCandidate extends PlannedFusionCandidate,
  TRun extends PlannedFusionRun<TCandidate>,
> {
  chunks: TCandidate[];
  fusedCandidateCount: number;
  duplicateChunksRemoved: number;
  primaryResult?: TRun;
  vectorSource: 'milvus' | 'elasticsearch' | 'none';
  plannedQueries: Array<{
    kind: PlannedFusionQueryKind;
    query: string;
    weight: number;
    status: 'success' | 'failed';
    candidates: number;
    error?: string;
  }>;
  failures: Array<{ kind: PlannedFusionQueryKind; message: string }>;
  candidateProvenance: PlannedFusionCandidateProvenance[];
}

/**
 * 合并多路检索结果：按每路排名和权重累加分数，按 chunk id 去重，
 * 保留原有稳定排序规则，并把会话附件证据追加到融合结果末尾。
 */
export function fusePlannedQueryRuns<
  TCandidate extends PlannedFusionCandidate,
  TRun extends PlannedFusionRun<TCandidate>,
>(input: {
  queries: PlannedFusionQuery[];
  queryRuns: PromiseSettledResult<TRun>[];
  supplementalEvidence?: TCandidate[];
  rankScore: (rank: number) => number;
  candidateRanks?: (run: TRun) => PlannedFusionRawCandidateRank[];
}): PlannedQueryFusionResult<TCandidate, TRun> {
  const fused = new Map<
    string,
    {
      chunk: TCandidate;
      score: number;
      queryContributions: RetrievalCandidateQueryContribution[];
    }
  >();
  const plannedQueries: PlannedQueryFusionResult<
    TCandidate,
    TRun
  >['plannedQueries'] = [];
  const failures: PlannedQueryFusionResult<TCandidate, TRun>['failures'] = [];
  let primaryResult: TRun | undefined;
  let vectorSource: PlannedQueryFusionResult<TCandidate, TRun>['vectorSource'] =
    'none';

  input.queryRuns.forEach((result, queryIndex) => {
    const plannedQuery = input.queries[queryIndex];
    if (result.status === 'rejected') {
      const message =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      failures.push({ kind: plannedQuery.kind, message });
      plannedQueries.push({
        kind: plannedQuery.kind,
        query: plannedQuery.text,
        weight: plannedQuery.weight,
        status: 'failed',
        candidates: 0,
        error: message.slice(0, 300),
      });
      return;
    }

    if (plannedQuery.kind === 'original' || !primaryResult) {
      primaryResult = result.value;
    }
    if (result.value.vectorSource === 'milvus') vectorSource = 'milvus';
    else if (
      vectorSource === 'none' &&
      result.value.vectorSource === 'elasticsearch'
    ) {
      vectorSource = 'elasticsearch';
    }
    plannedQueries.push({
      kind: plannedQuery.kind,
      query: plannedQuery.text,
      weight: plannedQuery.weight,
      status: 'success',
      candidates: result.value.chunks.length,
    });

    const rawRanksById = new Map<string, PlannedFusionRawCandidateRank[]>();
    for (const candidateRank of input.candidateRanks?.(result.value) ?? []) {
      const ranks = rawRanksById.get(candidateRank.id) ?? [];
      ranks.push(candidateRank);
      rawRanksById.set(candidateRank.id, ranks);
    }

    result.value.chunks.forEach((chunk, rank) => {
      const contribution =
        input.rankScore(rank) *
        plannedQuery.weight *
        (chunk.sourceAuthorityWeight ?? 1);
      const queryContributions: RetrievalCandidateQueryContribution[] = (
        rawRanksById.get(chunk.id) ?? []
      ).map(({ channel, rawRank }) => ({
        query: plannedQuery.text,
        kind: plannedQuery.kind,
        weight: plannedQuery.weight,
        channel,
        rawRank,
      }));
      if (queryContributions.length === 0) {
        queryContributions.push({
          query: plannedQuery.text,
          kind: plannedQuery.kind,
          weight: plannedQuery.weight,
          channel:
            chunk.retrievalSource === 'web' ||
            chunk.retrievalSource === 'obsidian' ||
            chunk.retrievalSource === 'attachment' ||
            chunk.retrievalSource === 'expansion'
              ? 'supplemental'
              : 'hybrid',
          rawRank: rank + 1,
        });
      }
      const current = fused.get(chunk.id);
      if (!current) {
        fused.set(chunk.id, {
          chunk,
          score: contribution,
          queryContributions,
        });
        return;
      }
      current.score += contribution;
      current.queryContributions.push(...queryContributions);
      if (chunk.totalScore > current.chunk.totalScore) {
        current.chunk = chunk;
      }
    });
  });

  const rankedFusion = [...fused.values()].sort(
    (left, right) => right.score - left.score,
  );
  const chunks: TCandidate[] = rankedFusion.map(({ chunk, score }) => ({
    ...chunk,
    totalScore: score,
    rerankScore: undefined,
  }));
  const candidateProvenance = rankedFusion.map((entry, index) => ({
    id: entry.chunk.id,
    fusionRank: index + 1,
    queryContributions: entry.queryContributions,
  }));
  for (const chunk of input.supplementalEvidence ?? []) {
    if (!chunks.some((item) => item.id === chunk.id)) {
      chunks.push(chunk);
    }
  }

  const fulfilledCandidateCount = input.queryRuns.reduce(
    (sum, result) =>
      sum + (result.status === 'fulfilled' ? result.value.chunks.length : 0),
    0,
  );

  return {
    chunks,
    fusedCandidateCount: fused.size,
    duplicateChunksRemoved: fulfilledCandidateCount - fused.size,
    primaryResult,
    vectorSource,
    plannedQueries,
    failures,
    candidateProvenance,
  };
}
