import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { entityEvidence, explicitQueryEntities } from './query-entities';
import { EmbeddingProvider } from '../../providers/embedding/embedding.provider';
import { ElasticsearchProvider } from '../../providers/elasticsearch/elasticsearch.provider';
import { VectorStoreProvider } from '../../providers/vector-store/vector-store.provider';
import { DocumentPermissionService } from '../../modules/document/document-permission.service';
import { DocumentRetrievalDescriptionService } from '../../modules/document/document-retrieval-description.service';
import { GraphService } from '../../modules/graph/graph.service';
import { ImageIndexService } from '../../modules/image-index/image-index.service';
import { MetricsService } from '../../modules/metrics/metrics.service';
import { DingTalkProvider } from '../../providers/notify/dingtalk.provider';
import { DashScopeRerankService } from '../../tools/dashscope-rerank.service';
import type {
  DetailedRetrievalResult,
  RetrievalCandidateSnapshot,
  RetrievalDiagnostics,
  RetrievalScope,
  RetrievedChunk,
} from '../evidence/retrieval.types';
import {
  RETRIEVAL_DEFAULT_CONCURRENCY,
  RETRIEVAL_INITIAL_QUERY_LIMIT,
  type RetrievalExecutionPlan,
} from '../contracts/retrieval-execution-plan';
import type { RetrieveOptions } from '../contracts/rag-types';
import { RagIndexService } from '../indexing/rag-index.service';
import { RagChunkPolicyService } from './rag-chunk-policy.service';
import type { Bm25PersistedEntry } from '../indexing/bm25-store';
import { ContextBuilder, retrievalProfileForTaskType } from './context-builder';
import { fusePlannedQueryRuns } from './planned-query-fusion';
import type { PlannedFusionCandidateProvenance } from './planned-query-fusion';
import { normalizePlannedQueries, normalizeQuery } from './query-normalizer';
import { RetrievalPostprocessor } from './retrieval-postprocessor';
import { RetrievalCallLimiter, RetrievalSources } from './retrieval-sources';
import { SupplementalEvidenceRetriever } from './supplemental-evidence-retriever';
import { AuthoritativeChunkService } from './authoritative-chunk.service';
import {
  resolveRetrievalScope,
  resolveRetrievalTenantId,
} from './scope-policy';

/** Project retrieval always needs a concrete tenant and authenticated actor. */
function assertProjectRetrievalContext(
  scope: RetrievalScope | undefined,
  userId: string | undefined,
  tenantId: string | undefined,
): void {
  if (scope?.projectId === undefined) return;
  if (!scope.projectId.trim()) {
    throw new BadRequestException('projectId cannot be empty');
  }
  if (!userId?.trim() || !tenantId?.trim()) {
    throw new ForbiddenException(
      'project retrieval requires authenticated user and tenant context',
    );
  }
}

@Injectable()
export class RagRetrievalService {
  private readonly logger = new Logger(RagRetrievalService.name);
  private readonly bm25Weight = 0.3;
  private readonly contextBuilder = new ContextBuilder();
  private readonly retrievalPostprocessor: RetrievalPostprocessor;
  private readonly retrievalSources: RetrievalSources;
  private readonly supplementalEvidenceRetriever: SupplementalEvidenceRetriever;
  private readonly chunkPolicy: RagChunkPolicyService;

  private get chunkMeta() {
    return this.indexService.getChunkMeta();
  }

  private get persistedEntries(): readonly Bm25PersistedEntry[] {
    return this.indexService.getPersistedEntries();
  }

  constructor(
    private readonly configService: ConfigService,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly vectorStoreProvider: VectorStoreProvider,
    private readonly elasticsearchProvider: ElasticsearchProvider,
    private readonly metricsService: MetricsService,
    private readonly documentPermissionService: DocumentPermissionService,
    private readonly indexService: RagIndexService,
    @Optional() private readonly rerankService?: DashScopeRerankService,
    @Optional() graphService?: GraphService,
    @Optional() imageIndexService?: ImageIndexService,
    @Optional() private readonly dingTalk?: DingTalkProvider,
    @Optional()
    private readonly retrievalDescriptionService?: DocumentRetrievalDescriptionService,
    @Optional() chunkPolicy?: RagChunkPolicyService,
    @Optional()
    private readonly authoritativeChunks?: AuthoritativeChunkService,
  ) {
    this.retrievalPostprocessor = new RetrievalPostprocessor(
      configService,
      rerankService,
    );
    this.retrievalSources = new RetrievalSources(
      configService,
      embeddingProvider,
      vectorStoreProvider,
      elasticsearchProvider,
      metricsService,
      this.retrievalPostprocessor,
      retrievalDescriptionService,
      dingTalk,
    );
    this.supplementalEvidenceRetriever = new SupplementalEvidenceRetriever(
      graphService,
      imageIndexService,
    );
    this.chunkPolicy =
      chunkPolicy ??
      new RagChunkPolicyService(configService, indexService, rerankService);
  }

  async retrieve(
    query: string,
    options: RetrieveOptions = {},
    userId?: string,
  ): Promise<RetrievedChunk[]> {
    if (options.executionPlan) {
      const result = await this.retrieveByPlan(
        options.executionPlan,
        { ...options, rankingQuery: options.rankingQuery ?? query },
        userId,
      );
      return result.chunks;
    }
    const result = await this.retrieveDetailed(query, options, userId);
    return result.chunks;
  }

  /**
   * 按统一执行计划检索：每条查询独立完成 Hybrid 召回，跨查询使用带权 RRF
   * 合并，最后始终按原问题重排一次并统一构建上下文。任一补充查询失败时
   * 保留其他查询结果，避免改写或拆题故障拖垮原问题检索。
   */
  async retrieveByPlan(
    executionPlan: RetrievalExecutionPlan,
    options: RetrieveOptions = {},
    userId?: string,
  ): Promise<DetailedRetrievalResult> {
    options = {
      ...options,
      tenantId: resolveRetrievalTenantId(options),
    };
    const scope = resolveRetrievalScope(options, executionPlan.scope);
    assertProjectRetrievalContext(scope, userId, options.tenantId);
    const fallbackQuery = options.rankingQuery?.trim() ?? '';
    const plannedOriginal = executionPlan.queries.find(
      (item) => item.kind === 'original',
    )?.text;
    // 补查计划仅执行新查询，原问题继续用于重排，不重复消耗检索预算。
    const originalRawQuery =
      plannedOriginal?.trim() || (executionPlan.queries.length ? '' : fallbackQuery);
    const plannedQueries = normalizePlannedQueries(
      executionPlan.queries,
      originalRawQuery,
      RETRIEVAL_INITIAL_QUERY_LIMIT,
    );
    const queries =
      plannedQueries.length > 0
        ? plannedQueries
        : fallbackQuery
          ? [
              {
                text: fallbackQuery,
                kind: 'original' as const,
                weight: 1,
              },
            ]
          : [];
    const originalQuery = normalizeQuery(
      fallbackQuery ||
        queries.find((item) => item.kind === 'original')?.text ||
        queries[0]?.text ||
        '',
    );
    const profile = executionPlan.profile;
    const originalIndex = queries.findIndex((item) => item.kind === 'original');
    const retrievalCallLimiter = this.createRetrievalCallLimiter();
    const queryRuns = await Promise.allSettled(
      queries.map((plannedQuery, index) =>
        this.retrieveDetailed(
          plannedQuery.text,
          {
            ...options,
            scope,
            profile,
            supplementalEvidence: undefined,
            skipRerank: true,
            candidateOnly: true,
            rankingQuery: originalQuery,
            executionPlan: {
              ...executionPlan,
              scope,
              queries: [plannedQuery],
              useGraph:
                executionPlan.useGraph &&
                plannedQuery.kind === 'original' &&
                index === originalIndex,
            },
          },
          userId,
          retrievalCallLimiter,
        ),
      ),
    );

    const fusion = fusePlannedQueryRuns({
      queries,
      queryRuns,
      supplementalEvidence: options.supplementalEvidence,
      rankScore: (rank) => this.chunkPolicy.rankScore(rank),
      candidateRanks: (run) => [
        ...(run.diagnostics.candidates?.keyword ?? []).map(
          (candidate, index) => ({
            id: candidate.id,
            channel: 'keyword' as const,
            rawRank: candidate.rawRank ?? index + 1,
          }),
        ),
        ...(run.diagnostics.candidates?.vector ?? []).map(
          (candidate, index) => ({
            id: candidate.id,
            channel: 'vector' as const,
            rawRank: candidate.rawRank ?? index + 1,
          }),
        ),
      ],
    });
    const candidateProvenanceById = new Map(
      fusion.candidateProvenance.map((candidate) => [candidate.id, candidate]),
    );
    for (const failure of fusion.failures) {
      this.logger.warn(
        `Planned retrieval failed for ${failure.kind}: ${failure.message}`,
      );
    }
    let merged = fusion.chunks;
    let bm25FallbackChunks: RetrievedChunk[] = [];
    if (merged.length === 0 && originalQuery) {
      // Simple、Auto 和 Agentic 共用同一空结果兜底；BM25 仍沿用当前用户、租户和 Scope 权限。
      try {
        bm25FallbackChunks = await this.retrieveBm25Only(
          originalQuery,
          userId,
          scope,
          true,
          options.tenantId,
          options.roles ?? [],
          options.departmentIds ?? [],
          options.trustedAdminPrincipal,
        );
        merged = bm25FallbackChunks;
      } catch (error) {
        this.logger.warn(
          `Planned retrieval BM25 fallback failed: ${(error as Error).message}`,
        );
      }
    }

    const entities = explicitQueryEntities(originalQuery, options);
    merged = entityEvidence(merged, entities);
    const rerankStartedAt = process.hrtime.bigint();
    const rerankOutcome =
      !options.skipRerank && merged.length > 0
        ? await this.chunkPolicy.applyRerank(
            originalQuery,
            merged,
            options.signal,
          )
        : {
            chunks: merged,
            applied: false,
            attempted: false,
            degraded: false,
            candidateCount: merged.length,
          };
    const rerankElapsedSeconds =
      Number(process.hrtime.bigint() - rerankStartedAt) / 1e9;
    if (rerankOutcome.attempted) {
      this.metricsService.observeRerankCall(
        'simple',
        rerankOutcome.degraded ? 'degraded' : 'success',
        rerankOutcome.candidateCount,
      );
      this.metricsService.observeRetrievalStage(
        'rerank',
        rerankOutcome.degraded ? 'error' : 'success',
        rerankElapsedSeconds,
      );
      this.metricsService.observeRetrievalRecalled(
        'rerank',
        'rerank',
        rerankOutcome.chunks.length,
      );
    }

    const globalAllowedDocIds = userId
      ? await this.documentPermissionService.getAllowedDocIds(
          userId,
          options.roles ?? [],
          options.departmentIds ?? [],
          options.tenantId,
          options.trustedAdminPrincipal,
          scope?.projectId,
          ...(scope?.projectId ? [] : ['retrieval' as const]),
        )
      : null;
    const authorizedContext = this.authoritativeChunks
      ? await this.authoritativeChunks.loadContextChunks(
          rerankOutcome.chunks.map((chunk) => chunk.docId),
          {
            userId,
            tenantId: options.tenantId,
            allowedDocIds: globalAllowedDocIds ?? undefined,
          },
        )
      : undefined;
    const finalCandidates = authorizedContext
      ? this.chunkPolicy.expandContextChunksFrom(
          authorizedContext,
          rerankOutcome.chunks,
          profile,
          userId,
          scope,
          globalAllowedDocIds ?? undefined,
        )
      : rerankOutcome.chunks;
    const built = this.contextBuilder.build(
      entityEvidence(finalCandidates, entities),
      profile,
      originalQuery,
    );
    const primaryDiagnostics = fusion.primaryResult?.diagnostics;
    const diagnostics: RetrievalDiagnostics = {
      intent: profile.intent,
      candidateDepth: profile.candidateDepth,
      expandedChunks: 0,
      duplicateChunksRemoved: fusion.duplicateChunksRemoved,
      documentLimitRemoved: built.stats.documentLimitRemoved,
      budgetRemoved: built.stats.budgetRemoved,
      contextCharacters: built.stats.contextCharacters,
      contextualQueryUsed: queries.length > 1,
      rerank: {
        attempted: rerankOutcome.attempted,
        applied: rerankOutcome.applied,
        candidateCount: rerankOutcome.candidateCount,
        elapsedMs: rerankOutcome.attempted ? rerankElapsedSeconds * 1000 : 0,
        degraded: rerankOutcome.degraded,
      },
      degradedChannels: [
        ...new Set(
          queryRuns.flatMap((run) =>
            run.status === 'fulfilled'
              ? (run.value.diagnostics.degradedChannels ?? [])
              : [],
          ),
        ),
      ],
      ...(bm25FallbackChunks.length > 0
        ? { retrievalFallback: 'bm25' as const }
        : {}),
      plannedQueries: fusion.plannedQueries,
      graphProbe: primaryDiagnostics?.graphProbe,
      imageProbe: primaryDiagnostics?.imageProbe,
      stages: {
        keywordCandidates:
          queryRuns.reduce(
            (sum, result) =>
              sum +
              (result.status === 'fulfilled'
                ? (result.value.diagnostics.stages?.keywordCandidates ?? 0)
                : 0),
            0,
          ) + bm25FallbackChunks.length,
        vectorCandidates: queryRuns.reduce(
          (sum, result) =>
            sum +
            (result.status === 'fulfilled'
              ? (result.value.diagnostics.stages?.vectorCandidates ?? 0)
              : 0),
          0,
        ),
        descriptionCandidates: queryRuns.reduce(
          (sum, result) =>
            sum +
            (result.status === 'fulfilled'
              ? (result.value.diagnostics.stages?.descriptionCandidates ?? 0)
              : 0),
          0,
        ),
        descriptionFilteredCandidates: queryRuns.reduce(
          (sum, result) =>
            sum +
            (result.status === 'fulfilled'
              ? (result.value.diagnostics.stages
                  ?.descriptionFilteredCandidates ?? 0)
              : 0),
          0,
        ),
        descriptionSourceChunks: queryRuns.reduce(
          (sum, result) =>
            sum +
            (result.status === 'fulfilled'
              ? (result.value.diagnostics.stages?.descriptionSourceChunks ?? 0)
              : 0),
          0,
        ),
        fusedCandidates: fusion.fusedCandidateCount + bm25FallbackChunks.length,
        scopedCandidates: merged.length,
        finalCandidates: built.chunks.length,
        filteredByScope: queryRuns.reduce(
          (sum, result) =>
            sum +
            (result.status === 'fulfilled'
              ? (result.value.diagnostics.stages?.filteredByScope ?? 0)
              : 0),
          0,
        ),
        filteredByBudget: built.stats.budgetRemoved,
      },
      candidates: {
        keyword: queryRuns
          .flatMap((result) =>
            result.status === 'fulfilled'
              ? (result.value.diagnostics.candidates?.keyword ?? [])
              : [],
          )
          .concat(
            this.snapshotCandidates(bm25FallbackChunks, {
              query: originalQuery,
              channel: 'keyword',
            }),
          )
          .slice(0, 50),
        vector: queryRuns
          .flatMap((result) =>
            result.status === 'fulfilled'
              ? (result.value.diagnostics.candidates?.vector ?? [])
              : [],
          )
          .slice(0, 50),
        fused: this.snapshotCandidates(merged, { candidateProvenanceById }),
        rerankInput: this.snapshotCandidates(merged, {
          candidateProvenanceById,
        }),
        reranked: this.snapshotCandidates(rerankOutcome.chunks, {
          candidateProvenanceById,
        }),
        context: this.snapshotCandidates(built.chunks, {
          candidateProvenanceById,
        }),
      },
    };
    return {
      chunks: built.chunks,
      diagnostics,
      profile,
      vectorSource: fusion.vectorSource,
      rerankApplied: rerankOutcome.applied,
    };
  }

  /**
   * 统一混合召回入口：合并关键词与向量候选，应用权限／生命周期约束，
   * 再做排序、章节扩展和上下文预算治理，同时返回各阶段诊断信息。
   */
  async retrieveDetailed(
    query: string,
    options: RetrieveOptions = {},
    userId?: string,
    callLimiter?: RetrievalCallLimiter,
  ): Promise<DetailedRetrievalResult> {
    options = {
      ...options,
      tenantId: resolveRetrievalTenantId(options),
    };
    const scope = resolveRetrievalScope(options, options.executionPlan?.scope);
    assertProjectRetrievalContext(scope, userId, options.tenantId);
    const retrievalCallLimiter =
      callLimiter ?? this.createRetrievalCallLimiter();
    const vectorSearch = options.vectorSearch ?? true;
    const normalizedQuery = normalizeQuery(query);
    const profile =
      options.executionPlan?.profile ??
      options.profile ??
      retrievalProfileForTaskType(options.queryPlan?.taskType ?? 'lookup');
    const graphProbeStartedAt = Date.now();
    // Chat 请求一律遵从一次结构化计划；没有 RequestContext 的历史内部调用
    // 保持旧的保守兼容行为，避免无关运营接口的检索语义意外变化。
    const graphRequested = options.executionPlan?.useGraph === true;
    const graphProbeDisabled =
      this.supplementalEvidenceRetriever.skippedGraphProbe(
        'not_requested_by_retrieval_plan',
      );
    // 权限集合在召回前放大候选深度、在融合后再次强制过滤，避免受限文档挤占可见结果。
    let allowedDocIds = userId
      ? await this.documentPermissionService.getAllowedDocIds(
          userId,
          options.roles ?? [],
          options.departmentIds ?? [],
          options.tenantId,
          options.trustedAdminPrincipal,
          scope?.projectId,
          ...(scope?.projectId ? [] : ['retrieval' as const]),
        )
      : null;
    const kbDocs = options.knowledgeBaseDocIds;
    if (kbDocs) {
      if (!scope?.projectId || !allowedDocIds)
        throw new ForbiddenException('知识库检索需要有效的项目和文档权限');
      allowedDocIds = new Set(
        [...allowedDocIds].filter((id) => kbDocs.has(id)),
      );
    }
    // Cheap ACL pre-check before provider probes; authoritative scope checks
    // are performed after their small candidate sets return.
    const isDocumentVisible = (docId: string) =>
      Boolean(userId && allowedDocIds?.has(docId));
    // 图谱和图片只是计划允许时才查询的补充证据；召回后仍要经过同一套文档可见性检查。
    const graphProbePromise = graphRequested
      ? this.supplementalEvidenceRetriever.probeGraph(
          normalizedQuery,
          userId,
          allowedDocIds ?? undefined,
          isDocumentVisible,
          retrievalCallLimiter,
        )
      : Promise.resolve(graphProbeDisabled);
    const imageQueryKind = options.executionPlan?.queries[0]?.kind;
    const imageProbePromise =
      !options.executionPlan || imageQueryKind === 'original'
        ? this.supplementalEvidenceRetriever.probeImages(
            normalizedQuery,
            userId,
            allowedDocIds ?? undefined,
            isDocumentVisible,
            retrievalCallLimiter,
          )
        : Promise.resolve(
            this.supplementalEvidenceRetriever.skippedImageProbe(
              'supplemental_query',
            ),
          );
    const candidateDepth = allowedDocIds
      ? profile.candidateDepth * 3
      : profile.candidateDepth;
    const localBm25Hits = this.indexService.searchLocalBm25(
      normalizedQuery,
      userId,
      candidateDepth,
      allowedDocIds ?? undefined,
    );
    const {
      bm25Hits,
      cosineHits,
      vectorSource,
      descriptionCandidateCount,
      descriptionFilteredCount,
      descriptionSourceChunkCount,
      keywordFailed,
      vectorFailed,
    } = await this.retrievalSources.recall({
      normalizedQuery,
      candidateDepth,
      vectorSearch,
      descriptionSearch:
        !options.executionPlan ||
        options.executionPlan.queries[0]?.kind === 'original',
      limiter: retrievalCallLimiter,
      userId,
      tenantId: options.tenantId,
      scope,
      allowedDocIds,
      localBm25Hits,
      chunkMeta: this.chunkMeta,
      resolveDescriptionHits: async (hits, query, ids, owner, scope) => {
        const entries = this.authoritativeChunks
          ? await this.authoritativeChunks.loadDescriptionSourceEntries(
              hits.flatMap((hit) => hit.sourceChunkIds),
              {
                userId: owner,
                tenantId: options.tenantId,
                allowedDocIds: ids ?? undefined,
              },
            )
          : undefined;
        return this.chunkPolicy.mapDescriptionHitsToSourceChunks(
          hits,
          query,
          ids,
          owner,
          scope,
          entries,
        );
      },
      verifyLegacyVectorHits: this.authoritativeChunks
        ? async (hits) => {
            const raw = hits.map((hit) => ({
              ...hit,
              bm25Score: 0,
              cosineScore: hit.score,
              totalScore: hit.score,
            }));
            const trusted = await this.authoritativeChunks!.hydrateCandidates(
              raw,
              {
                userId,
                tenantId: options.tenantId,
                allowedDocIds: allowedDocIds ?? undefined,
              },
            );
            return trusted
              .filter(
                (chunk) =>
                  this.chunkPolicy.isLifecycleVisible(chunk, scope) &&
                  this.chunkPolicy.matchesScope(chunk, scope),
              )
              .map((chunk) => ({
                id: chunk.id,
                docId: chunk.docId,
                chunkIndex: chunk.chunkIndex,
                content: chunk.content,
                score: chunk.cosineScore,
              }));
          }
        : undefined,
    });

    // RRF 消除不同检索通道的原始分数尺度差异；它不改变后面的版本、权限和范围门禁。
    const fusedIndexCandidates = this.chunkPolicy.fuseByRrf(
      bm25Hits,
      cosineHits,
    );
    const fused = (
      this.authoritativeChunks
        ? await this.authoritativeChunks.hydrateCandidates(
            fusedIndexCandidates,
            {
              tenantId: options.tenantId,
              userId,
              allowedDocIds: allowedDocIds ?? undefined,
            },
          )
        : fusedIndexCandidates
    ).filter(
      (chunk) =>
        (!allowedDocIds || allowedDocIds.has(chunk.docId)) &&
        this.chunkPolicy.isLifecycleVisible(chunk, scope),
    );
    const fusedCandidateCount = fused.length;
    const scoped = this.chunkPolicy
      .applySourceAuthority(fused)
      .filter((chunk) => this.chunkPolicy.matchesScope(chunk, scope))
      .sort((a, b) => b.totalScore - a.totalScore);
    // DashScope 重排：authority/scope 过滤排序后、最终截断前执行，只调整顺序并挂 rerankScore
    const rerankStartedAt = process.hrtime.bigint();
    const rerankOutcome = options.skipRerank
      ? {
          chunks: scoped,
          applied: false,
          attempted: false,
          degraded: false,
          candidateCount: scoped.length,
        }
      : await this.chunkPolicy.applyRerank(
          options.rankingQuery ?? normalizedQuery,
          scoped,
          options.signal,
        );
    const rerankElapsedSeconds =
      Number(process.hrtime.bigint() - rerankStartedAt) / 1e9;
    if (rerankOutcome.attempted) {
      this.metricsService.observeRerankCall(
        'simple',
        rerankOutcome.degraded ? 'degraded' : 'success',
        rerankOutcome.candidateCount,
      );
      this.metricsService.observeRetrievalStage(
        'rerank',
        rerankOutcome.degraded ? 'error' : 'success',
        rerankElapsedSeconds,
      );
      this.metricsService.observeRetrievalRecalled(
        'rerank',
        'rerank',
        rerankOutcome.chunks.length,
      );
    }
    // cd：补充相关内容
    const ranked = rerankOutcome.chunks
      .slice(0, options.candidateOnly ? candidateDepth : profile.candidateDepth)
      .map((chunk) => ({
        ...chunk,
        retrievalSource:
          chunk.bm25Score > 0 && chunk.cosineScore > 0
            ? ('hybrid' as const)
            : chunk.cosineScore > 0
              ? ('vector' as const)
              : ('bm25' as const),
        contextRole: 'hit' as const,
      }));
    const graphProbe = await graphProbePromise;
    const imageProbe = await imageProbePromise;
    const graphChunks = graphProbe.facts.map((fact, index) =>
      this.supplementalEvidenceRetriever.graphFactToChunk(fact, index),
    );
    const imageChunks = imageProbe.hits.map((hit, index) =>
      this.supplementalEvidenceRetriever.imageHitToChunk(hit, index),
    );
    const shouldMergeGraph = graphRequested;
    const shouldMergeImages = imageProbe.hits.length > 0;
    const supplementaryDocIds = [
      ...new Set([...graphChunks, ...imageChunks].map((chunk) => chunk.docId)),
    ];
    const visibleEvidenceDocIds = this.authoritativeChunks
      ? await this.authoritativeChunks.loadVisibleEvidenceDocIds(
          supplementaryDocIds,
          {
            userId,
            tenantId: options.tenantId,
            allowedDocIds: allowedDocIds ?? undefined,
          },
          scope,
        )
      : new Set(
          supplementaryDocIds.filter((docId) =>
            this.chunkPolicy.isEvidenceDocumentVisible(
              docId,
              userId,
              allowedDocIds ?? undefined,
              scope,
            ),
          ),
        );
    const authoritativeContext =
      !options.candidateOnly && this.authoritativeChunks
        ? await this.authoritativeChunks.loadContextChunks(
            ranked.map((chunk) => chunk.docId),
            {
              tenantId: options.tenantId,
              userId,
              allowedDocIds: allowedDocIds ?? undefined,
            },
          )
        : undefined;
    const expanded = options.candidateOnly
      ? ranked
      : authoritativeContext
        ? this.chunkPolicy.expandContextChunksFrom(
            authoritativeContext,
            ranked,
            profile,
            userId,
            scope,
            allowedDocIds ?? undefined,
          )
        : this.chunkPolicy.expandContextChunks(
            ranked,
            profile,
            userId,
            scope,
            allowedDocIds ?? undefined,
          );
    const visibleGraphChunks = graphChunks.filter((chunk) =>
      visibleEvidenceDocIds.has(chunk.docId),
    );
    const visibleImageChunks = imageChunks.filter((chunk) =>
      visibleEvidenceDocIds.has(chunk.docId),
    );
    const stagedChunks = options.candidateOnly
      ? [
          ...expanded,
          ...(shouldMergeGraph ? visibleGraphChunks : []),
          ...(shouldMergeImages ? visibleImageChunks : []),
        ]
      : [
          ...(shouldMergeGraph ? visibleGraphChunks : []),
          ...(shouldMergeImages ? visibleImageChunks : []),
          ...expanded,
          ...(options.supplementalEvidence ?? []),
        ];
    const built = options.candidateOnly
      ? {
          chunks: stagedChunks,
          context: '',
          stats: {
            inputChunks: stagedChunks.length,
            duplicateChunksRemoved: 0,
            documentLimitRemoved: 0,
            budgetRemoved: 0,
            contextCharacters: 0,
          },
        }
      : this.contextBuilder.build(stagedChunks, profile, normalizedQuery);
    const fusionRankById = new Map(
      fused.map((chunk, index) => [chunk.id, index + 1]),
    );
    const diagnostics: RetrievalDiagnostics = {
      intent: profile.intent,
      candidateDepth: profile.candidateDepth,
      degradedChannels: [
        ...(keywordFailed ? ['keyword' as const] : []),
        ...(vectorFailed ? ['vector' as const] : []),
      ],
      expandedChunks: expanded.filter(
        (chunk) => chunk.retrievalSource === 'expansion',
      ).length,
      duplicateChunksRemoved: built.stats.duplicateChunksRemoved,
      documentLimitRemoved: built.stats.documentLimitRemoved,
      budgetRemoved: built.stats.budgetRemoved,
      contextCharacters: built.stats.contextCharacters,
      rerank: {
        attempted: rerankOutcome.attempted,
        applied: rerankOutcome.applied,
        candidateCount: rerankOutcome.candidateCount,
        elapsedMs: rerankOutcome.attempted ? rerankElapsedSeconds * 1000 : 0,
        degraded: rerankOutcome.degraded,
      },
      graphProbe: {
        ...graphProbe,
        factCount: visibleGraphChunks.length,
        merged: shouldMergeGraph && visibleGraphChunks.length > 0,
        elapsedMs: Date.now() - graphProbeStartedAt,
      },
      imageProbe: {
        ...imageProbe,
        hitCount: visibleImageChunks.length,
        merged: shouldMergeImages && visibleImageChunks.length > 0,
      },
      stages: {
        keywordCandidates: bm25Hits.length,
        vectorCandidates: cosineHits.length,
        descriptionCandidates: descriptionCandidateCount,
        descriptionFilteredCandidates: descriptionFilteredCount,
        descriptionSourceChunks: descriptionSourceChunkCount,
        fusedCandidates: fusedCandidateCount,
        scopedCandidates: scoped.length,
        finalCandidates: built.chunks.length,
        filteredByScope: Math.max(0, fusedCandidateCount - scoped.length),
        filteredByBudget: built.stats.budgetRemoved,
      },
      candidates: {
        keyword: this.snapshotCandidates(bm25Hits, {
          query: normalizedQuery,
          channel: 'keyword',
        }),
        vector: this.snapshotCandidates(cosineHits, {
          query: normalizedQuery,
          channel: 'vector',
        }),
        fused: this.snapshotCandidates(fused, {
          query: normalizedQuery,
          channel: 'hybrid',
          fusionRankById,
        }),
        rerankInput: this.snapshotCandidates(scoped, {
          query: normalizedQuery,
          channel: 'hybrid',
          fusionRankById,
        }),
        reranked: this.snapshotCandidates(ranked, {
          query: normalizedQuery,
          channel: 'hybrid',
          fusionRankById,
        }),
        context: this.snapshotCandidates(built.chunks, {
          query: normalizedQuery,
          channel: 'hybrid',
          fusionRankById,
        }),
      },
    };
    // cd：记录监控，那种检索问题，留下多少片段，有多少相邻片段，上下文多少字符
    this.metricsService.observeRetrievalContext(
      profile.intent,
      built.chunks.length,
      diagnostics.expandedChunks,
      diagnostics.contextCharacters,
    );
    return {
      chunks: built.chunks,
      diagnostics,
      profile,
      vectorSource,
      rerankApplied: rerankOutcome.applied,
    };
  }

  /**
   * 兼容旧的内部调用名。新链路直接传 executionPlan；缺少计划时只检索原问题，
   * 不再根据关键词或旧 QueryIntent 临时生成第二套查询策略。
   */
  async retrieveWithContextualQuery(
    query: string,
    options: RetrieveOptions,
    userId?: string,
  ): Promise<DetailedRetrievalResult> {
    const originalQuery = normalizeQuery(query);
    const profile =
      options.executionPlan?.profile ??
      options.profile ??
      retrievalProfileForTaskType(options.queryPlan?.taskType ?? 'lookup');
    const executionPlan =
      options.executionPlan ??
      ({
        planVersion: 2,
        sourcePolicy: 'local_only',
        queries: [{ text: originalQuery, kind: 'original', weight: 1 }],
        profile,
        useGraph: false,
        scope: options.scope,
        reasonCode: 'internal_evidence_required',
      } satisfies RetrievalExecutionPlan);
    return this.retrieveByPlan(
      executionPlan,
      { ...options, rankingQuery: originalQuery },
      userId,
    );
  }

  private createRetrievalCallLimiter(): RetrievalCallLimiter {
    const configured = Number(
      this.configService.get<number>('retrieval.maxConcurrentCalls') ??
        RETRIEVAL_DEFAULT_CONCURRENCY,
    );
    const maxConcurrentCalls = Number.isFinite(configured)
      ? Math.max(
          1,
          Math.min(RETRIEVAL_DEFAULT_CONCURRENCY, Math.floor(configured)),
        )
      : RETRIEVAL_DEFAULT_CONCURRENCY;
    return new RetrievalCallLimiter(maxConcurrentCalls);
  }

  private snapshotCandidates(
    chunks: Array<{
      id: string;
      docId: string;
      chunkIndex: number;
      totalScore?: number;
      score?: number;
      rerankScore?: number;
      retrievalSource?: RetrievedChunk['retrievalSource'];
    }>,
    options: {
      query?: string;
      channel?: 'keyword' | 'vector' | 'hybrid' | 'supplemental';
      fusionRankById?: ReadonlyMap<string, number>;
      candidateProvenanceById?: ReadonlyMap<
        string,
        PlannedFusionCandidateProvenance
      >;
    } = {},
  ): RetrievalCandidateSnapshot[] {
    return chunks.slice(0, 50).map((chunk, index) => {
      const provenance = options.candidateProvenanceById?.get(chunk.id);
      const channel =
        options.channel ??
        (provenance
          ? 'hybrid'
          : chunk.retrievalSource === 'bm25'
            ? 'keyword'
            : chunk.retrievalSource === 'vector'
              ? 'vector'
              : chunk.retrievalSource === 'web' ||
                  chunk.retrievalSource === 'obsidian' ||
                  chunk.retrievalSource === 'attachment' ||
                  chunk.retrievalSource === 'expansion'
                ? 'supplemental'
                : undefined);
      const fusionRank =
        options.fusionRankById?.get(chunk.id) ?? provenance?.fusionRank;
      return {
        id: chunk.id,
        docId: chunk.docId,
        chunkIndex: chunk.chunkIndex,
        score: Number((chunk.totalScore ?? chunk.score ?? 0).toFixed(6)),
        ...(chunk.rerankScore === undefined
          ? {}
          : { rerankScore: chunk.rerankScore }),
        ...(chunk.retrievalSource
          ? { retrievalSource: chunk.retrievalSource }
          : {}),
        ...(options.query ? { query: options.query } : {}),
        ...(channel ? { channel } : {}),
        ...(channel === 'keyword' || channel === 'vector'
          ? { rawRank: index + 1 }
          : channel === 'hybrid'
            ? { rawRank: fusionRank ?? index + 1 }
            : {}),
        ...(fusionRank === undefined ? {} : { fusionRank }),
        ...(provenance
          ? { queryContributions: provenance.queryContributions }
          : {}),
      };
    });
  }

  /**
   * 仅使用 BM25 检索。
   * 统一检索失败且没有候选时作为 BM25 降级，避免连续 Milvus search 阻塞。
   */
  async retrieveBm25Only(
    query: string,
    userId?: string,
    scope?: RetrievalScope,
    includeElasticsearch = true,
    tenantId?: string,
    roles: string[] = [],
    departmentIds: string[] = [],
    trustedAdminPrincipal = false,
  ): Promise<RetrievedChunk[]> {
    assertProjectRetrievalContext(scope, userId, tenantId);
    const normalizedQuery = normalizeQuery(query);
    const profile = retrievalProfileForTaskType('lookup');
    const allowedDocIds = userId
      ? await this.documentPermissionService.getAllowedDocIds(
          userId,
          roles,
          departmentIds,
          tenantId,
          trustedAdminPrincipal,
          scope?.projectId,
          ...(scope?.projectId ? [] : ['retrieval' as const]),
        )
      : null;
    const candidateDepth = allowedDocIds
      ? profile.candidateDepth * 3
      : profile.candidateDepth;
    const localBm25Hits = this.indexService.searchLocalBm25(
      normalizedQuery,
      userId,
      candidateDepth,
      allowedDocIds ?? undefined,
    );
    let bm25Hits = localBm25Hits;
    const bm25StartedAt = process.hrtime.bigint();
    try {
      if (includeElasticsearch && this.elasticsearchProvider.isEnabled()) {
        const esHits = await this.elasticsearchProvider.search(
          normalizedQuery,
          candidateDepth,
          userId,
          scope,
          allowedDocIds ?? undefined,
        );
        bm25Hits = this.chunkPolicy.mergeRankedHits(
          esHits,
          localBm25Hits,
          candidateDepth,
        );
      }
      this.metricsService.observeRetrievalStage(
        'bm25',
        'success',
        Number(process.hrtime.bigint() - bm25StartedAt) / 1e9,
      );
    } catch (error) {
      this.metricsService.observeRetrievalStage(
        'bm25',
        'error',
        Number(process.hrtime.bigint() - bm25StartedAt) / 1e9,
      );
      throw error;
    }

    const bm25OnlySource = this.elasticsearchProvider.isEnabled()
      ? 'elasticsearch'
      : 'bm25';
    this.metricsService.observeRetrievalHits(
      bm25OnlySource,
      'keyword',
      bm25Hits.length,
    );
    this.metricsService.observeRetrievalRecalled(
      'bm25',
      bm25OnlySource,
      bm25Hits.length,
    );

    const permittedBm25Hits = bm25Hits.filter(
      (hit) => !allowedDocIds || allowedDocIds.has(hit.docId),
    );
    const bm25MaxScore = Math.max(...permittedBm25Hits.map((h) => h.score), 1);
    const candidates = permittedBm25Hits.map((hit, index) => {
      const normalizedBm25 = hit.score / bm25MaxScore;
      return {
        id: hit.id,
        content: hit.content,
        docId: hit.docId,
        chunkIndex: hit.chunkIndex,
        ...this.chunkPolicy.pickChunkMetadata(hit),
        bm25Score: normalizedBm25,
        cosineScore: 0,
        totalScore: this.chunkPolicy.rankScore(index) * this.bm25Weight,
      } satisfies RetrievedChunk;
    });
    const authoritativeCandidates = this.authoritativeChunks
      ? await this.authoritativeChunks.hydrateCandidates(candidates, {
          tenantId,
          userId,
          allowedDocIds: allowedDocIds ?? undefined,
        })
      : candidates;
    return authoritativeCandidates
      .map((chunk) => this.chunkPolicy.applySourceAuthorityToChunk(chunk))
      .sort((a, b) => b.totalScore - a.totalScore)
      .filter((chunk) => this.chunkPolicy.isLifecycleVisible(chunk, scope))
      .filter((chunk) => this.chunkPolicy.matchesScope(chunk, scope))
      .slice(0, profile.finalTopK);
  }

  /**
   * 固定线性问答链：可选精确直答后并发取正式 RAG、已审核纠错和 Obsidian 证据，
   * 再经过充分性判断、上下文构建、受证据约束的生成与引用校验。
   * @param history 多轮对话历史（按时间顺序）
   */

  normalizeQuery(query: string): string {
    return this.chunkPolicy.normalizeQuery(query);
  }

  pickChunkMetadata(chunk: Partial<RetrievedChunk>) {
    return this.chunkPolicy.pickChunkMetadata(chunk);
  }

  applySourceAuthorityToChunk(chunk: RetrievedChunk): RetrievedChunk {
    return this.chunkPolicy.applySourceAuthorityToChunk(chunk);
  }

  matchesScope(
    chunk: Partial<RetrievedChunk>,
    scope: RetrievalScope = {},
  ): boolean {
    return this.chunkPolicy.matchesScope(chunk, scope);
  }

  isLifecycleVisible(
    chunk: Partial<RetrievedChunk>,
    scope?: RetrievalScope,
  ): boolean {
    return this.chunkPolicy.isLifecycleVisible(chunk, scope);
  }

  rankScore(index: number): number {
    return this.chunkPolicy.rankScore(index);
  }
}
