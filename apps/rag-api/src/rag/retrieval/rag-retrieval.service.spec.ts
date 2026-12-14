import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createService } from '../rag.service.test-utils';
import { createFallbackQueryPlan } from '../planning/query-plan';
import type {
  RetrievalDiagnostics,
  RetrievedChunk,
} from '../evidence/retrieval.types';
import type { RetrievalExecutionPlan } from '../contracts/retrieval-execution-plan';
import { retrievalProfileForTaskType } from './context-builder';
import type { RagChunkPolicyService } from './rag-chunk-policy.service';

const chunk = (id: string): RetrievedChunk => ({
  id,
  content: `content ${id}`,
  docId: `doc-${id}`,
  chunkIndex: 0,
  bm25Score: 0.4,
  cosineScore: 0.3,
  totalScore: 0.7,
});

const diagnostics: RetrievalDiagnostics = {
  intent: 'lookup',
  candidateDepth: 8,
  expandedChunks: 0,
  duplicateChunksRemoved: 0,
  documentLimitRemoved: 0,
  budgetRemoved: 0,
  contextCharacters: 0,
};

const plan = (
  queries: RetrievalExecutionPlan['queries'],
): RetrievalExecutionPlan => ({
  planVersion: 2,
  sourcePolicy: 'local_only',
  queries,
  profile: retrievalProfileForTaskType('lookup'),
  useGraph: false,
  reasonCode: 'internal_evidence_required',
});

const missingProjectContexts: Array<{
  name: string;
  tenantId?: string;
  userId?: string;
}> = [
  { name: 'user', tenantId: 'tenant-1' },
  { name: 'tenant', userId: 'user-1' },
];

describe('RagRetrievalService project scope authorization', () => {
  it.each([
    ['请查内部文档，青岚做了什么', '青岚', '青岚编写了设计文档'],
    ['查询 AX7 的发布流程', 'AX7', 'ＡＸ７ 的发布流程'],
  ])('排除只命中泛词的高分片段：%s', async (query, entity, content) => {
    const { retrievalService } = createService();
    const retrieve = jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockResolvedValue({
        chunks: [
          {
            ...chunk('wrong'),
            content: '内部文档与 AX70 的发布流程',
            totalScore: 1,
          },
          { ...chunk('right'), content },
        ],
        diagnostics,
        profile: retrievalProfileForTaskType('lookup'),
        vectorSource: 'none',
      });
    const options = {
      rankingQuery: query,
      skipRerank: true,
      trustedAdminPrincipal: true,
      queryPlan: {
        ...createFallbackQueryPlan(query),
        entities: [entity, '推测的名字'],
      },
    };
    const result = await retrievalService.retrieveByPlan(
      plan([{ text: entity, kind: 'sub_query', weight: 1 }]),
      options,
    );
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(result.chunks.map((item) => item.id)).toEqual(['right']);
  });

  it.each(missingProjectContexts)(
    'rejects project retrieval with missing $name before recall',
    async ({ tenantId, userId }) => {
      const { retrievalService, indexService, documentPermissionService } =
        createService();
      const localSearch = jest.spyOn(indexService, 'searchLocalBm25');

      await expect(
        retrievalService.retrieveDetailed(
          'project question',
          {
            ...(tenantId ? { tenantId } : {}),
            scope: { projectId: 'project-1' },
          },
          userId,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(documentPermissionService.getAllowedDocIds).not.toHaveBeenCalled();
      expect(localSearch).not.toHaveBeenCalled();
    },
  );

  it('rejects an empty project id instead of widening the retrieval scope', async () => {
    const { retrievalService, indexService } = createService();
    const localSearch = jest.spyOn(indexService, 'searchLocalBm25');

    await expect(
      retrievalService.retrieveDetailed(
        'project question',
        { tenantId: 'tenant-1', scope: { projectId: '  ' } },
        'user-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(localSearch).not.toHaveBeenCalled();
  });

  it('enforces project identity from an execution plan before planned queries start', async () => {
    const { retrievalService } = createService();
    const retrieve = jest.spyOn(retrievalService, 'retrieveDetailed');

    await expect(
      retrievalService.retrieveByPlan(
        {
          ...plan([{ text: 'question', kind: 'original', weight: 1 }]),
          scope: { projectId: 'project-1' },
        },
        { tenantId: 'tenant-1' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(retrieve).not.toHaveBeenCalled();
  });

  it('does not let an empty execution-plan scope erase the requested project', async () => {
    const { retrievalService, indexService, documentPermissionService } =
      createService();
    const localSearch = jest.spyOn(indexService, 'searchLocalBm25');

    await expect(
      retrievalService.retrieveDetailed('project question', {
        tenantId: 'tenant-1',
        scope: { projectId: 'project-1' },
        executionPlan: { ...plan([]), scope: {} },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(documentPermissionService.getAllowedDocIds).not.toHaveBeenCalled();
    expect(localSearch).not.toHaveBeenCalled();
  });

  it('intersects the KB with live ACLs before candidate ranking', async () => {
    const { retrievalService, indexService, documentPermissionService } =
      createService();
    const search = jest.spyOn(indexService, 'searchLocalBm25');
    const acl = new Set(['other', 'shared']);
    documentPermissionService.getAllowedDocIds.mockResolvedValue(acl);
    const options = {
      tenantId: 'tenant-1',
      scope: { projectId: 'project-1' },
      knowledgeBaseDocIds: new Set(['forbidden', 'shared']),
    };
    await retrievalService.retrieveDetailed('query', options, 'user-1');
    expect(search.mock.calls[0]?.[3]).toEqual(new Set(['shared']));
    expect(acl.size).toBe(2);
    documentPermissionService.getAllowedDocIds.mockResolvedValue(null);
    await expect(
      retrievalService.retrieveDetailed('query', options, 'user-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('uses RequestContext tenant identity for project ACL checks', async () => {
    const { retrievalService, documentPermissionService } = createService();
    const requestPlan = plan([]);
    await retrievalService.retrieveDetailed(
      'project question',
      {
        requestContext: {
          requestId: 'request-1',
          userId: 'user-1',
          tenantId: 'tenant-1',
          threadId: 'thread-1',
          query: 'project question',
          mode: 'simple',
          queryPlan: {} as never,
          executionPlan: { ...requestPlan, scope: { projectId: 'project-1' } },
          sourcePolicy: 'local_only',
          scope: { projectId: 'project-1' },
          deadlineAt: Date.now() + 10_000,
          budget: {
            maxSteps: 1,
            maxToolCalls: 1,
            remainingSteps: 1,
            remainingToolCalls: 1,
          },
        },
      },
      'user-1',
    );

    expect(documentPermissionService.getAllowedDocIds).toHaveBeenCalledWith(
      'user-1',
      [],
      [],
      'tenant-1',
      undefined,
      'project-1',
    );
  });

  it('preserves the requested project when a planned retrieval starts', async () => {
    const { retrievalService, documentPermissionService } = createService();
    const retrieve = jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockImplementation(() =>
        Promise.resolve({
          chunks: [chunk('project-result')],
          diagnostics,
          profile: retrievalProfileForTaskType('lookup'),
          vectorSource: 'none',
          rerankApplied: false,
        }),
      );

    await retrievalService.retrieveByPlan(
      {
        ...plan([{ text: 'question', kind: 'original', weight: 1 }]),
        scope: {},
      },
      {
        tenantId: 'tenant-1',
        scope: { projectId: 'project-1' },
        rankingQuery: 'question',
        skipRerank: true,
      },
      'user-1',
    );

    const plannedOptions = retrieve.mock.calls[0]?.[1];
    expect(plannedOptions?.scope).toEqual({ projectId: 'project-1' });
    expect(plannedOptions?.executionPlan?.scope).toEqual({
      projectId: 'project-1',
    });
    expect(documentPermissionService.getAllowedDocIds).toHaveBeenCalledWith(
      'user-1',
      [],
      [],
      'tenant-1',
      undefined,
      'project-1',
    );
  });

  it('rejects conflicting request and execution-plan project scopes', async () => {
    const { retrievalService, indexService } = createService();
    const localSearch = jest.spyOn(indexService, 'searchLocalBm25');

    await expect(
      retrievalService.retrieveDetailed(
        'project question',
        {
          tenantId: 'tenant-1',
          scope: { projectId: 'project-1' },
          executionPlan: { ...plan([]), scope: { projectId: 'project-2' } },
        },
        'user-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(localSearch).not.toHaveBeenCalled();
  });

  it('enforces project identity on the BM25-only fallback path', async () => {
    const { retrievalService, indexService } = createService();
    const localSearch = jest.spyOn(indexService, 'searchLocalBm25');

    await expect(
      retrievalService.retrieveBm25Only(
        'project question',
        undefined,
        { projectId: 'project-1' },
        false,
        'tenant-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(localSearch).not.toHaveBeenCalled();
  });
});

describe('RagRetrievalService rerank boundary', () => {
  it('normalizes duplicate planned queries and enforces the initial query limit', async () => {
    const { retrievalService } = createService();
    const retrieve = jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockImplementation(async (query) => ({
        chunks: [chunk(query)],
        diagnostics,
        profile: retrievalProfileForTaskType('lookup'),
        vectorSource: 'none',
        rerankApplied: false,
      }));

    await retrievalService.retrieveByPlan(
      plan([
        { text: 'Ａ  原始问题', kind: 'original', weight: 1 },
        { text: ' Ａ 原始问题 ', kind: 'sub_query', weight: 0.7 },
        { text: '查询二', kind: 'sub_query', weight: 0.7 },
        { text: '查询三', kind: 'sub_query', weight: 0.6 },
        { text: '查询四', kind: 'sub_query', weight: 0.5 },
        { text: '查询五', kind: 'sub_query', weight: 0.4 },
      ]),
      { rankingQuery: 'Ａ  原始问题', skipRerank: true },
    );

    expect(retrieve.mock.calls.map(([query]) => query)).toEqual([
      'Ａ  原始问题',
      '查询二',
      '查询三',
      '查询四',
    ]);
    expect(retrieve.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        executionPlan: expect.objectContaining({
          queries: [{ text: 'Ａ  原始问题', kind: 'original', weight: 1 }],
        }),
      }),
    );
    expect(
      retrieve.mock.calls.map(
        ([, options]) => options.executionPlan?.queries[0]?.kind,
      ),
    ).toEqual(['original', 'sub_query', 'sub_query', 'sub_query']);
  });

  it('keeps successful query evidence when another planned query fails', async () => {
    const { retrievalService } = createService();
    jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockImplementation(async (query) => {
        if (query === 'broken query') throw new Error('provider unavailable');
        return {
          chunks: [chunk(query)],
          diagnostics,
          profile: retrievalProfileForTaskType('lookup'),
          vectorSource: 'none',
          rerankApplied: false,
        };
      });

    const result = await retrievalService.retrieveByPlan(
      plan([
        { text: 'original query', kind: 'original', weight: 1 },
        { text: 'broken query', kind: 'sub_query', weight: 0.7 },
      ]),
      { rankingQuery: 'original query', skipRerank: true },
    );

    expect(result.chunks.map((item) => item.id)).toContain('original query');
    expect(result.diagnostics.plannedQueries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ query: 'original query', status: 'success' }),
        expect.objectContaining({ query: 'broken query', status: 'failed' }),
      ]),
    );
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 0, -0.1, 1.01])(
    'rejects an invalid query weight before retrieval (%p)',
    async (weight) => {
      const { retrievalService } = createService();
      const retrieve = jest.spyOn(retrievalService, 'retrieveDetailed');

      await expect(
        retrievalService.retrieveByPlan(
          plan([
            { text: 'original query', kind: 'original', weight: 1 },
            { text: 'invalid weighted query', kind: 'sub_query', weight },
          ]),
          { rankingQuery: 'original query' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(retrieve).not.toHaveBeenCalled();
    },
  );

  it('honors skipRerank after planned queries are fused', async () => {
    const { retrievalService } = createService();
    jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockImplementation(async (query) => ({
        chunks: [chunk(query)],
        diagnostics,
        profile: retrievalProfileForTaskType('lookup'),
        vectorSource: 'none',
        rerankApplied: false,
      }));
    const chunkPolicy = (
      retrievalService as unknown as { chunkPolicy: RagChunkPolicyService }
    ).chunkPolicy;
    const rerank = jest.spyOn(chunkPolicy, 'applyRerank');

    const result = await retrievalService.retrieveByPlan(
      plan([
        { text: 'alpha', kind: 'original', weight: 1 },
        { text: 'beta', kind: 'sub_query', weight: 0.7 },
      ]),
      { rankingQuery: 'alpha', skipRerank: true },
    );

    expect(rerank).not.toHaveBeenCalled();
    expect(result.chunks).toHaveLength(2);
    expect(result.rerankApplied).toBe(false);
    expect(result.diagnostics.rerank).toEqual({
      attempted: false,
      applied: false,
      candidateCount: 2,
      elapsedMs: 0,
      degraded: false,
    });
  });

  it('records per-query channel ranks and cross-query fusion rank', async () => {
    const { retrievalService } = createService();
    const candidate = (id: string) => ({
      id,
      docId: `doc-${id}`,
      chunkIndex: 0,
      score: 0.9,
    });
    jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockImplementation(async (query) => {
        const isOriginal = query === 'alpha';
        const chunks = isOriginal
          ? [chunk('shared'), chunk('alpha-only')]
          : [chunk('shared'), chunk('beta-only')];
        return {
          chunks,
          diagnostics: {
            ...diagnostics,
            candidates: {
              keyword: isOriginal
                ? [candidate('shared')]
                : [candidate('beta-only')],
              vector: isOriginal
                ? [candidate('alpha-only'), candidate('shared')]
                : [candidate('shared'), candidate('beta-only')],
              fused: [],
              rerankInput: [],
              reranked: [],
              context: [],
            },
          },
          profile: retrievalProfileForTaskType('lookup'),
          vectorSource: 'none',
          rerankApplied: false,
        };
      });

    const result = await retrievalService.retrieveByPlan(
      plan([
        { text: 'alpha', kind: 'original', weight: 1 },
        { text: 'beta', kind: 'sub_query', weight: 0.7 },
      ]),
      { rankingQuery: 'alpha', skipRerank: true },
    );
    const shared = result.diagnostics.candidates?.fused.find(
      (item) => item.id === 'shared',
    );

    expect(shared?.fusionRank).toBe(1);
    expect(shared?.queryContributions).toEqual(
      expect.arrayContaining([
        {
          query: 'alpha',
          kind: 'original',
          weight: 1,
          channel: 'keyword',
          rawRank: 1,
        },
        {
          query: 'alpha',
          kind: 'original',
          weight: 1,
          channel: 'vector',
          rawRank: 2,
        },
        {
          query: 'beta',
          kind: 'sub_query',
          weight: 0.7,
          channel: 'vector',
          rawRank: 1,
        },
      ]),
    );
  });

  it('reranks a multi-query fusion once using the original question', async () => {
    const { retrievalService, metricsService } = createService();
    jest
      .spyOn(retrievalService, 'retrieveDetailed')
      .mockImplementation(async (query) => ({
        chunks: [chunk(query)],
        diagnostics,
        profile: retrievalProfileForTaskType('lookup'),
        vectorSource: 'none',
        rerankApplied: false,
      }));
    const chunkPolicy = (
      retrievalService as unknown as { chunkPolicy: RagChunkPolicyService }
    ).chunkPolicy;
    const rerank = jest
      .spyOn(chunkPolicy, 'applyRerank')
      .mockImplementation(async (_query, chunks) => ({
        chunks: [...chunks].reverse(),
        applied: true,
        attempted: true,
        degraded: false,
        candidateCount: chunks.length,
      }));

    const result = await retrievalService.retrieveByPlan(
      plan([
        { text: 'alpha', kind: 'original', weight: 1 },
        { text: 'beta', kind: 'sub_query', weight: 0.7 },
      ]),
      { rankingQuery: 'original question' },
    );

    expect(rerank).toHaveBeenCalledTimes(1);
    expect(rerank).toHaveBeenCalledWith(
      'original question',
      expect.arrayContaining([
        expect.objectContaining({ id: 'alpha' }),
        expect.objectContaining({ id: 'beta' }),
      ]),
      undefined,
    );
    expect(result.rerankApplied).toBe(true);
    expect(result.diagnostics.rerank).toMatchObject({
      attempted: true,
      applied: true,
      candidateCount: 2,
      degraded: false,
    });
    expect(metricsService.observeRerankCall).toHaveBeenCalledWith(
      'simple',
      'success',
      2,
    );
  });
});
