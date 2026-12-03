import { ConfigService } from '@nestjs/config';
import {
  RetrievalCallLimiter,
  RetrievalSources,
  type SourceRecallRequest,
} from './retrieval-sources';
import { RetrievalPostprocessor } from './retrieval-postprocessor';

function fixture(mode = 'fallback') {
  const config = new ConfigService({ RAG_ES_KNN_MODE: mode });
  const embedding = { embedQuery: jest.fn().mockResolvedValue([0.1]) };
  const vector = {
    similaritySearch: jest.fn().mockResolvedValue([]),
    getRuntimeStatus: jest.fn().mockReturnValue({ available: true }),
  };
  const es = {
    isEnabled: jest.fn().mockReturnValue(true),
    search: jest.fn().mockResolvedValue([]),
    knnSearch: jest.fn().mockResolvedValue([]),
  };
  const metrics = {
    observeRetrievalStage: jest.fn(),
    observeRetrievalHits: jest.fn(),
    observeRetrievalRecalled: jest.fn(),
  };
  const source = {
    id: 'a',
    docId: 'doc-a',
    chunkIndex: 0,
    content: 'source',
    userId: 'user',
  };
  const request: SourceRecallRequest = {
    normalizedQuery: 'query',
    candidateDepth: 8,
    vectorSearch: true,
    userId: 'user',
    tenantId: 'tenant',
    allowedDocIds: new Set(['doc-a']),
    localBm25Hits: [{ ...source, score: 1 }],
    chunkMeta: new Map([['a', source]]),
    resolveDescriptionHits: jest.fn().mockReturnValue([]),
  };
  const descriptions = { searchByVector: jest.fn().mockResolvedValue([]) };
  const alerts = { notifyAlert: jest.fn().mockResolvedValue(undefined) };
  const service = new RetrievalSources(
    config,
    embedding,
    vector,
    es,
    metrics,
    new RetrievalPostprocessor(config),
    descriptions,
    alerts,
  );
  return {
    service,
    request,
    embedding,
    vector,
    es,
    metrics,
    descriptions,
    alerts,
  };
}

describe('RetrievalSources degradation compatibility', () => {
  it('keeps external provider concurrency within a shared request limit', async () => {
    const f = fixture();
    const limiter = new RetrievalCallLimiter(2);
    let active = 0;
    let maxActive = 0;
    const track = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    };
    f.embedding.embedQuery.mockImplementation(async () => {
      await track();
      return [0.1];
    });
    f.es.search.mockImplementation(async () => {
      await track();
      return [];
    });
    f.es.knnSearch.mockImplementation(async () => {
      await track();
      return [];
    });
    f.descriptions.searchByVector.mockImplementation(async () => {
      await track();
      return [];
    });

    await Promise.all(
      Array.from({ length: 3 }, () =>
        f.service.recall({ ...f.request, limiter }),
      ),
    );

    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(2);
  });

  it('keeps keyword hits when embedding fails and does not call ES without a query vector', async () => {
    const f = fixture();
    f.embedding.embedQuery.mockRejectedValue(new Error('embedding timeout'));
    f.es.search.mockResolvedValue(f.request.localBm25Hits);
    const result = await f.service.recall(f.request);
    expect(result.bm25Hits).toEqual(f.request.localBm25Hits);
    expect(result.cosineHits).toEqual([]);
    expect(result.vectorSource).toBe('none');
    expect(f.es.knnSearch).not.toHaveBeenCalled();
    expect(f.alerts.notifyAlert).toHaveBeenCalledTimes(1);
    expect(f.metrics.observeRetrievalStage).toHaveBeenCalledWith(
      'vector_search',
      'error',
      expect.any(Number),
    );
  });

  it('uses ES as primary vector channel with ACL filters applied at the provider', async () => {
    const f = fixture();
    f.vector.getRuntimeStatus.mockReturnValue({ available: false });
    f.es.knnSearch.mockResolvedValue([
      { id: 'a', docId: 'doc-a', chunkIndex: 0, content: 'source', score: 0.9 },
    ]);
    const result = await f.service.recall(f.request);
    expect(f.vector.similaritySearch).not.toHaveBeenCalled();
    expect(result.cosineHits.map((h) => h.id)).toEqual(['a']);
    expect(result.vectorSource).toBe('elasticsearch');
    expect(f.es.knnSearch).toHaveBeenCalledWith([0.1], 8, 'user', {
      includeDeprecated: undefined,
      scope: undefined,
      allowedDocIds: f.request.allowedDocIds,
    });
  });

  it('retains primary evidence when the supplemental description index fails', async () => {
    const f = fixture('always');
    f.vector.similaritySearch.mockResolvedValue([
      { id: 'a', docId: 'doc-a', chunkIndex: 0, content: 'short', score: 0.8 },
    ]);
    f.es.knnSearch.mockResolvedValue([{ id: 'a', score: 0.9 }]);
    f.descriptions.searchByVector.mockRejectedValue(
      new Error('description index down'),
    );
    const result = await f.service.recall(f.request);
    expect(result.cosineHits).toHaveLength(1);
    expect(result.cosineHits[0]).toMatchObject({
      id: 'a',
      score: 0.9,
    });
    expect(result.descriptionUsed).toBe(false);
    expect(result.vectorSource).toBe('elasticsearch');
  });

  it('skips description search for supplemental planned queries', async () => {
    const f = fixture('always');
    f.es.knnSearch.mockResolvedValue([
      { id: 'a', docId: 'doc-a', chunkIndex: 0, content: 'source', score: 0.9 },
    ]);

    const result = await f.service.recall({
      ...f.request,
      descriptionSearch: false,
    });

    expect(f.descriptions.searchByVector).not.toHaveBeenCalled();
    expect(result.descriptionCandidateCount).toBe(0);
    expect(result.descriptionFilteredCount).toBe(0);
    expect(result.descriptionSourceChunkCount).toBe(0);
  });

  it('reports description candidates, ACL filters, and valid source chunks', async () => {
    const f = fixture('always');
    f.descriptions.searchByVector.mockImplementation(
      async (_vector, options) => {
        options.onDiagnostics?.({ candidateCount: 4, filteredCount: 2 });
        return [
          {
            id: 'description-1',
            tenantId: 'tenant',
            docId: 'doc-a',
            userId: 'user',
            descriptionType: 'document_summary',
            indexGeneration: 'generation-1',
            docVersion: 'v1',
            content: 'summary',
            sourceChunkIds: ['chunk-a'],
            score: 0.9,
          },
        ];
      },
    );
    f.request.resolveDescriptionHits = jest.fn().mockResolvedValue([
      {
        id: 'chunk-a',
        docId: 'doc-a',
        chunkIndex: 0,
        content: 'source chunk',
        score: 0.9,
      },
    ]);

    const result = await f.service.recall(f.request);

    expect(f.descriptions.searchByVector).toHaveBeenCalledWith(
      [0.1],
      expect.objectContaining({
        tenantId: 'tenant',
        allowedDocIds: f.request.allowedDocIds,
      }),
    );
    expect(result).toMatchObject({
      descriptionCandidateCount: 4,
      descriptionFilteredCount: 2,
      descriptionSourceChunkCount: 1,
      descriptionUsed: true,
    });
  });

  it('keeps independent vector and local BM25 on an ES keyword outage', async () => {
    const f = fixture();
    f.es.search.mockRejectedValue(new Error('keyword failure'));
    const result = await f.service.recall(f.request);
    expect(result.bm25Hits).toEqual(f.request.localBm25Hits);
    expect(result.keywordFailed).toBe(true);
    expect(f.embedding.embedQuery).toHaveBeenCalled();
    expect(f.metrics.observeRetrievalStage).toHaveBeenCalledWith(
      'bm25',
      'error',
      expect.any(Number),
    );
  });
});
