import { ForbiddenException } from '@nestjs/common';
import type {
  RetrieveOptions,
  PrefetchedFastPath,
} from '../contracts/rag-types';
import type { RetrievedChunk } from '../evidence/retrieval.types';
import type { RetrievalExecutionPlan } from '../contracts/retrieval-execution-plan';
import {
  RETRIEVAL_INITIAL_QUERY_LIMIT,
  RETRIEVAL_SUPPLEMENTAL_QUERY_LIMIT,
  RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT,
  RETRIEVAL_TOTAL_QUERY_LIMIT,
} from '../contracts/retrieval-execution-plan';
import {
  createRetrievalFingerprint,
  retrievalFingerprintsForPlan,
} from '../evidence/retrieval-fingerprint';
import { isSupplementalEvidenceRestricted } from '../retrieval/scope-policy';
import { SseCallback } from './sse-event';
import {
  type AgenticRagStateType,
  type AgenticSubQuestion,
  createAgenticArtifact,
} from './agentic-rag.state';
import { RunnableConfig } from '@langchain/core/runnables';
import { buildSubQuestions } from './agentic-rag-planning';
import { AgenticRagPlanning } from './agentic-rag.planning';
import { normalizePlannedQueries } from '../retrieval/query-normalizer';
import { explicitQueryEntities, matchesEntity } from '../retrieval/query-entities';

export class AgenticRagRetrieval extends AgenticRagPlanning {
  /** 复用已执行检索，并只为尚未尝试的缺口执行一次定向查询。 */
  async retrievalNode(
    state: AgenticRagStateType,
    config?: RunnableConfig,
  ): Promise<Partial<AgenticRagStateType>> {
    const onEvent = config?.configurable?.onEvent as SseCallback | undefined;
    const userId = config?.configurable?.userId as string | undefined;
    const retrieveOptions = (config?.configurable?.retrieveOptions ??
      {}) as RetrieveOptions;
    const prefetchedFastPath = config?.configurable?.prefetchedFastPath as
      | PrefetchedFastPath
      | undefined;
    const prefetchedBundle = prefetchedFastPath?.evidenceBundle;
    const subQuestionLimit = this.getSubQuestionLimit(config);
    const plannedSubQuestions =
      state.subQuestions?.length > 0
        ? state.subQuestions
        : buildSubQuestions(
            state.query,
            state.augmentedQueries,
            subQuestionLimit,
          );
    const boundedSubQuestions = plannedSubQuestions.slice(
      0,
      Math.min(subQuestionLimit, this.maxRetrievalQueries),
    );
    const executionPlan =
      retrieveOptions.executionPlan ??
      this.resolveExecutionPlan(state.query, retrieveOptions);
    const requestedFingerprints = new Set(
      retrievalFingerprintsForPlan(
        state.query,
        userId,
        retrieveOptions,
        retrieveOptions.executionPlan,
      ),
    );
    const prefetchedFingerprints =
      prefetchedFastPath?.retrievalFingerprints ??
      prefetchedBundle?.retrievalFingerprints ??
      [];
    const validFastPathReuse = Boolean(
      (prefetchedFastPath?.retrievalAttempted ??
        prefetchedBundle?.retrievalAttempted) &&
      prefetchedFingerprints.some((fingerprint) =>
        requestedFingerprints.has(fingerprint),
      ),
    );
    const priorFingerprints = new Set([
      ...(state.retrievalFingerprints ?? []),
      ...(validFastPathReuse ? prefetchedFingerprints : []),
    ]);
    const priorQueryCount = Math.min(
      RETRIEVAL_TOTAL_QUERY_LIMIT,
      Math.max(state.retrievalQueryCount ?? 0, priorFingerprints.size),
    );
    const initialQueryCount =
      state.initialRetrievalQueryCount > 0
        ? Math.min(
            RETRIEVAL_INITIAL_QUERY_LIMIT,
            state.initialRetrievalQueryCount,
          )
        : Math.min(RETRIEVAL_INITIAL_QUERY_LIMIT, priorQueryCount);
    const supplementalRoundCount = Math.max(
      state.supplementalRoundCount ?? 0,
      Math.max(0, priorQueryCount - initialQueryCount),
    );
    const attemptedQuestions = boundedSubQuestions.filter((item) =>
      priorFingerprints.has(
        createRetrievalFingerprint(
          item.question,
          userId,
          retrieveOptions,
          retrieveOptions.executionPlan,
        ),
      ),
    );
    const newQuestions = boundedSubQuestions.filter(
      (item) =>
        !item.sufficient &&
        ['planned', 'retrieved', 'needs_more'].includes(item.status) &&
        !priorFingerprints.has(
          createRetrievalFingerprint(
            item.question,
            userId,
            retrieveOptions,
            retrieveOptions.executionPlan,
          ),
        ),
    );
    const reusableFastPath = validFastPathReuse
      ? prefetchedFastPath
      : undefined;
    const toPlannedQuery = (question: string) => {
      const planned = executionPlan.queries.find(
        (query) => query.text === question,
      );
      return (
        planned ?? {
          text: question,
          kind: 'sub_query' as const,
          weight: 1,
        }
      );
    };
    const isInitialRetrieval =
      (state.retryCount ?? 0) === 0 && priorFingerprints.size === 0;
    const initialCandidates = [
      ...executionPlan.queries,
      ...boundedSubQuestions.map((item) => toPlannedQuery(item.question)),
    ];
    const knownChunks = [
      ...(state.retrievedChunks ?? []),
      ...(reusableFastPath?.retrieval?.chunks ?? []),
    ];
    const entities = explicitQueryEntities(state.query, retrieveOptions);
    const nextEntity = (chunks: RetrievedChunk[], attempted: Set<string>) =>
      entities.find(
        (name) =>
          !chunks.some((chunk) => matchesEntity(chunk, name)) &&
          !attempted.has(
            createRetrievalFingerprint(
              name,
              userId,
              retrieveOptions,
              executionPlan,
            ),
          ),
      );
    const missingEntity = nextEntity(knownChunks, priorFingerprints);
    const targetQueries = isInitialRetrieval
      ? normalizePlannedQueries(
          initialCandidates,
          state.query,
          RETRIEVAL_INITIAL_QUERY_LIMIT,
        )
      : priorQueryCount < RETRIEVAL_TOTAL_QUERY_LIMIT &&
          supplementalRoundCount < RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT
        ? [
            ...(missingEntity ? [toPlannedQuery(missingEntity)] : []),
            ...newQuestions.map((item) => toPlannedQuery(item.question)),
          ].slice(0, RETRIEVAL_SUPPLEMENTAL_QUERY_LIMIT)
        : [];
    const targetExecutionPlan: RetrievalExecutionPlan = {
      ...executionPlan,
      queries: targetQueries,
    };
    let newChunks: RetrievedChunk[] = [];
    let retrievalFailure = false;
    let retrievalRestricted = false;
    let latestRetrievalStatus: AgenticRagStateType['retrievalStatus'] =
      validFastPathReuse
        ? prefetchedBundle?.assessment.status === 'source_error'
          ? 'source_error'
          : (prefetchedBundle?.chunks.length ?? 0) > 0 ||
              (prefetchedFastPath?.retrieval.chunks.length ?? 0) > 0 ||
              ((
                config?.configurable?.fastPathChunks as
                  | RetrievedChunk[]
                  | undefined
              )?.length ?? 0) > 0
            ? 'hit'
            : 'no_result'
        : 'not_executed';
    const executedFingerprints = validFastPathReuse
      ? [...prefetchedFingerprints]
      : [];
    if (targetQueries.length > 0) {
      executedFingerprints.push(
        ...targetQueries.map((item) =>
          createRetrievalFingerprint(
            item.text,
            userId,
            retrieveOptions,
            retrieveOptions.executionPlan,
          ),
        ),
      );
      try {
        newChunks = await this.retrievalCapability.retrieve(
          state.query,
          {
            ...retrieveOptions,
            executionPlan: targetExecutionPlan,
            rankingQuery: state.query,
            skipRerank: true,
          },
          userId,
        );
        latestRetrievalStatus = newChunks.length > 0 ? 'hit' : 'no_result';
      } catch (error) {
        if (error instanceof ForbiddenException) {
          retrievalRestricted = true;
          latestRetrievalStatus = 'restricted';
          this.logger.warn(
            'Unified retrieval was blocked by access policy; evidence status is restricted',
          );
        } else {
          retrievalFailure = true;
          latestRetrievalStatus = 'source_error';
          this.logger.warn(
            'Unified retrieval failed; evidence source status is source_error',
          );
        }
      }
    }
    const budgetExhausted =
      targetQueries.length === 0 &&
      boundedSubQuestions.some((item) => !item.sufficient) &&
      (priorQueryCount >= RETRIEVAL_TOTAL_QUERY_LIMIT ||
        supplementalRoundCount >= RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT);
    const duplicateRetrievalSkipped =
      targetQueries.length === 0 &&
      priorFingerprints.size > 0 &&
      !budgetExhausted &&
      boundedSubQuestions.some((item) => !item.sufficient);
    const allFingerprints = Array.from(
      new Set([...priorFingerprints, ...executedFingerprints]),
    );
    const nextRetrievalQueryCount = Math.min(
      RETRIEVAL_TOTAL_QUERY_LIMIT,
      priorQueryCount + targetQueries.length,
    );
    const nextSupplementalRoundCount = Math.min(
      RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT,
      supplementalRoundCount +
        (!isInitialRetrieval && targetQueries.length > 0 ? 1 : 0),
    );

    // 统一 Hybrid 候选、已审核纠正证据和 Obsidian 读取并发准备。
    this.logger.log(
      `Retrieving ${targetQueries.length}/${boundedSubQuestions.length} uncovered sub-questions with hybrid search`,
    );

    const reviewedBaseCaseChunks =
      this.supportingEvidenceCapability.toReviewedEvidenceChunks(
        state.badCaseMatches?.length
          ? state.badCaseMatches
          : (reusableFastPath?.badCaseMatches ?? []),
      );
    const obsidianContext = isSupplementalEvidenceRestricted(retrieveOptions)
      ? { hits: [], context: '' }
      : reusableFastPath?.obsidianHits
        ? {
            hits: reusableFastPath.obsidianHits,
            context: this.supportingEvidenceCapability.formatObsidianContext(
              reusableFastPath.obsidianHits,
            ),
          }
        : await this.supportingEvidenceCapability
            .getObsidianContext(
              state.query,
              userId,
              retrieveOptions.scope?.role,
            )
            .catch(() => ({ hits: [], context: '' }));
    const sourceResolution =
      await this.supportingEvidenceCapability.resolveObsidianSourceEvidence(
        state.query,
        obsidianContext.hits,
        userId,
        retrieveOptions,
      );
    const obsidianEvidenceHits = obsidianContext.hits.filter(
      (hit) => !sourceResolution.sourceNotePaths.has(hit.path),
    );
    const obsidianChunks =
      this.supportingEvidenceCapability.toObsidianChunks(obsidianEvidenceHits);
    const fastPathChunks = validFastPathReuse
      ? ((config?.configurable?.fastPathChunks ??
          reusableFastPath?.evidenceBundle?.chunks ??
          []) as RetrievedChunk[])
      : [];
    const priorChunks = state.retrievedChunks ?? [];
    const formalCandidates = this.uniqueChunks([
      ...priorChunks.filter((chunk) => chunk.retrievalSource !== 'obsidian'),
      ...fastPathChunks.filter((chunk) => chunk.retrievalSource !== 'obsidian'),
      ...newChunks,
      ...reviewedBaseCaseChunks,
      ...sourceResolution.chunks,
    ]);
    const requiredAspects = retrieveOptions.queryPlan?.subQueries.length
      ? retrieveOptions.queryPlan.subQueries
      : boundedSubQuestions.map((item) => item.question);
    const formalAssessment = this.assessRetrievedChunks(
      state.query,
      formalCandidates,
      retrieveOptions.queryPlan?.taskType,
      requiredAspects,
    );
    const baselineCandidates = this.uniqueChunks([
      ...priorChunks,
      ...fastPathChunks.filter(
        (chunk) =>
          formalAssessment.sufficient || chunk.retrievalSource !== 'obsidian',
      ),
      ...newChunks,
      ...reviewedBaseCaseChunks,
      ...sourceResolution.chunks,
      ...(formalAssessment.sufficient ? [] : obsidianChunks),
    ]);
    const baselineMap = new Map(
      baselineCandidates.map((chunk) => [chunk.id, chunk]),
    );
    const baselineChunks = this.rankEvidenceChunks([...baselineMap.values()]);
    const subQuestionAttempted = new Set(
      [
        ...newQuestions,
        ...(validFastPathReuse && state.retryCount === 0
          ? attemptedQuestions
          : []),
      ].map((item) => item.id),
    );
    const updatedSubQuestions: AgenticSubQuestion[] = boundedSubQuestions.map(
      (subQuestion) => {
        const gate = this.assessRetrievedChunks(
          subQuestion.question,
          baselineChunks,
          retrieveOptions.queryPlan?.taskType,
        );
        const coverage = gate.coverage?.[0];
        const evidenceIds = Array.from(
          new Set([
            ...subQuestion.evidenceIds,
            ...(coverage?.evidenceIds ??
              (gate.sufficient ? baselineChunks.map((chunk) => chunk.id) : [])),
          ]),
        ).filter((id) => baselineMap.has(id));
        const status =
          gate.status === 'conflict'
            ? 'conflict'
            : !gate.sufficient && baselineChunks.length === 0
              ? latestRetrievalStatus === 'restricted'
                ? 'restricted'
                : latestRetrievalStatus === 'source_error'
                  ? 'source_error'
                  : 'needs_more'
              : gate.sufficient
                ? 'sufficient'
                : 'needs_more';
        return {
          ...subQuestion,
          status,
          sufficient: gate.sufficient,
          reason: gate.reason,
          evidenceIds,
          retrievalAttempts:
            subQuestion.retrievalAttempts +
            (subQuestionAttempted.has(subQuestion.id) ? 1 : 0),
        };
      },
    );
    const remainingSubQuestions = plannedSubQuestions
      .slice(boundedSubQuestions.length)
      .map((item) => ({ ...item, status: 'needs_more' as const }));
    const attemptedFingerprints = new Set(allFingerprints);
    const hasUnattemptedMissingQuestion = updatedSubQuestions.some(
      (item) =>
        !item.sufficient &&
        ['planned', 'retrieved', 'needs_more'].includes(item.status) &&
        !attemptedFingerprints.has(
          createRetrievalFingerprint(
            item.question,
            userId,
            retrieveOptions,
            retrieveOptions.executionPlan,
          ),
        ),
    );
    const supplementalRetrievalAvailable =
      !retrievalFailure &&
      !retrievalRestricted &&
      formalAssessment.status !== 'conflict' &&
      latestRetrievalStatus !== 'source_error' &&
      latestRetrievalStatus !== 'restricted' &&
      nextRetrievalQueryCount < RETRIEVAL_TOTAL_QUERY_LIMIT &&
      nextSupplementalRoundCount < RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT &&
      (hasUnattemptedMissingQuestion ||
        Boolean(nextEntity(baselineChunks, attemptedFingerprints)));
    const priorCoverage = (state.subQuestions ?? []).filter(
      (item) => item.sufficient,
    ).length;
    const currentCoverage = updatedSubQuestions.filter(
      (item) => item.sufficient,
    ).length;
    const priorIds = new Set(priorChunks.map((chunk) => chunk.id));
    const newEvidenceCount = baselineChunks.filter(
      (chunk) => !priorIds.has(chunk.id),
    ).length;
    const retrievalReasonCode =
      formalAssessment.status === 'conflict'
        ? 'version_conflict'
        : retrievalFailure
          ? 'source_failure'
          : retrievalRestricted
            ? 'access_restricted'
            : budgetExhausted
              ? 'retrieval_budget_exhausted'
              : duplicateRetrievalSkipped &&
                  updatedSubQuestions.some((item) => !item.sufficient)
                ? 'duplicate_retrieval_skipped'
                : latestRetrievalStatus === 'no_result'
                  ? 'no_evidence'
                  : latestRetrievalStatus === 'hit' && newEvidenceCount === 0
                    ? 'no_information_gain'
                    : latestRetrievalStatus === 'hit'
                      ? 'candidates_retrieved'
                      : state.retrievalReasonCode;
    const stoppedReason = budgetExhausted
      ? 'supplemental_retrieval_budget_exhausted'
      : duplicateRetrievalSkipped &&
          updatedSubQuestions.some((item) => !item.sufficient)
        ? 'same_retrieval_fingerprint_without_new_evidence'
        : '';

    const resultIds = new Set(baselineChunks.map((chunk) => chunk.id));
    const deterministicAnswer = this.buildEvidenceFirstAnswer(
      state.query,
      baselineChunks,
    );
    const deterministicChunks = deterministicAnswer
      ? [...deterministicAnswer.matchAll(/\[片段\s*(\d+)\]/g)]
          .map((match) => baselineChunks[Number(match[1]) - 1])
          .filter((chunk): chunk is RetrievedChunk => Boolean(chunk))
      : [];
    const requiredIds = updatedSubQuestions.flatMap((item) => item.evidenceIds);
    const requiredChunks = requiredIds
      .map((id) => baselineMap.get(id))
      .filter((chunk): chunk is RetrievedChunk => Boolean(chunk));
    const preservedChunks = priorChunks.filter(
      (chunk) =>
        chunk.id.startsWith('web:') || chunk.retrievalSource === 'attachment',
    );
    const chunks = this.uniqueChunks([
      ...requiredChunks,
      ...deterministicChunks,
      ...preservedChunks,
      ...baselineChunks,
    ]).slice(0, this.maxRetrievedChunks);

    this.logger.log(
      `Retrieved ${chunks.length} unique chunks; newEvidenceCount=${newEvidenceCount}; coverageDelta=${currentCoverage - priorCoverage}`,
    );

    onEvent?.({
      type: 'retrieval',
      data: {
        chunks,
        subQuestions: [...updatedSubQuestions, ...remainingSubQuestions].map(
          (item) => ({ ...item, evidenceCount: item.evidenceIds.length }),
        ),
        evidenceCount: resultIds.size,
        retrievalAttempt: Math.max(
          0,
          ...updatedSubQuestions.map((item) => item.retrievalAttempts),
        ),
        retrievalQueryCount: Math.min(
          RETRIEVAL_TOTAL_QUERY_LIMIT,
          nextRetrievalQueryCount,
        ),
        supplementalRoundCount: Math.min(
          RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT,
          nextSupplementalRoundCount,
        ),
        retrievalFingerprint: executedFingerprints[0],
        newEvidenceCount,
        coverageDelta: currentCoverage - priorCoverage,
        fastPathReused: validFastPathReuse,
        duplicateRetrievalSkipped,
        stoppedReason,
        reasonCode: retrievalReasonCode,
      },
    });
    const previousArtifacts = (state.artifacts ?? []).filter(
      (artifact) => artifact.type !== 'evidence_bundle',
    );
    const evidenceArtifact = createAgenticArtifact(
      'evidence_bundle',
      'retrieval',
      {
        query: state.query,
        chunkIds: chunks.map((chunk) => chunk.id),
        subQuestions: [...updatedSubQuestions, ...remainingSubQuestions].map(
          ({ id, question, evidenceIds, status }) => ({
            id,
            question,
            evidenceIds,
            status,
          }),
        ),
        webSearchCount: state.webSearchCount,
        reasonCode: retrievalReasonCode,
      },
    );
    onEvent?.({ type: 'artifact', data: evidenceArtifact });
    if (chunks.length === 0) {
      this.metricsService.observeAgentEmptyRetrieval(state.route || 'agentic');
    }
    return {
      retrievedChunks: chunks,
      rankingState:
        newChunks.length > 0
          ? 'pending'
          : validFastPathReuse &&
              prefetchedFastPath?.retrieval.rerankApplied === true
            ? 'applied'
            : (state.rankingState ?? 'pending'),
      subQuestions: [...updatedSubQuestions, ...remainingSubQuestions],
      retrievalFingerprints: allFingerprints,
      retrievalQueryCount: Math.min(
        RETRIEVAL_TOTAL_QUERY_LIMIT,
        nextRetrievalQueryCount,
      ),
      initialRetrievalQueryCount: isInitialRetrieval
        ? targetQueries.length
        : initialQueryCount,
      supplementalRoundCount: Math.min(
        RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT,
        nextSupplementalRoundCount,
      ),
      supplementalRetrievalAvailable,
      retrievalStatus: latestRetrievalStatus,
      retrievalReasonCode,
      artifacts: [...previousArtifacts, evidenceArtifact],
      webSearchAttempted: state.webSearchAttempted,
      webSearchCount: state.webSearchCount,
      answer: '',
      passed: false,
    };
  }

  private uniqueChunks(chunks: RetrievedChunk[]): RetrievedChunk[] {
    const unique = new Map<string, RetrievedChunk>();
    for (const chunk of chunks) {
      const existing = unique.get(chunk.id);
      if (
        !existing ||
        this.rankEvidenceChunks([existing, chunk])[0] === chunk
      ) {
        unique.set(chunk.id, chunk);
      }
    }
    return [...unique.values()];
  }

  /**
   * 二次排序
   */
  async rerankNode(
    state: AgenticRagStateType,
    config?: RunnableConfig,
  ): Promise<Partial<AgenticRagStateType> & { reranked: boolean }> {
    const onEvent = config?.configurable?.onEvent as SseCallback | undefined;
    if (state.rankingState === 'applied') {
      onEvent?.({
        type: 'rerank',
        data: {
          enabled:
            this.rerankEnabled && this.dashScopeRerankService.isEnabled(),
          reranked: false,
          count: state.retrievedChunks.length,
          rankingState: 'applied',
        },
      });
      return { reranked: false };
    }
    if (state.retrievedChunks.length < 2) {
      onEvent?.({
        type: 'rerank',
        data: {
          enabled:
            this.rerankEnabled && this.dashScopeRerankService.isEnabled(),
          reranked: false,
          count: state.retrievedChunks.length,
          rankingState: 'skipped',
        },
      });
      return { reranked: false, rankingState: 'skipped' };
    }

    if (
      !this.rerankEnabled ||
      !this.dashScopeRerankService.isEnabled() ||
      !this.toolPolicy.decide(
        'dashscope_rerank',
        this.pluginPolicy(config, 'agentic'),
      ).allowed
    ) {
      onEvent?.({
        type: 'rerank',
        data: {
          enabled: false,
          reranked: false,
          count: state.retrievedChunks.length,
          rankingState: 'skipped',
        },
      });
      return { reranked: false, rankingState: 'skipped' };
    }

    const rerankStartedAt = process.hrtime.bigint();
    try {
      const chunks = await this.executeAgenticTool(
        'dashscope_rerank',
        this.threadIdFromConfig(config),
        this.userIdFromConfig(config),
        {
          query: state.query,
          candidateCount: state.retrievedChunks.length,
          topN: this.maxRerankTopN,
        },
        (signal) =>
          this.dashScopeRerankService.rerank(
            state.query,
            state.retrievedChunks,
            this.maxRerankTopN,
            signal ??
              (config?.configurable?.abortSignal as AbortSignal | undefined),
          ),
        config,
      );
      if (chunks === state.retrievedChunks || chunks.length === 0) {
        const elapsedSeconds =
          Number(process.hrtime.bigint() - rerankStartedAt) / 1e9;
        this.metricsService.observeRerankCall(
          'agentic',
          'degraded',
          state.retrievedChunks.length,
        );
        this.metricsService.observeRetrievalStage(
          'rerank',
          'error',
          elapsedSeconds,
        );
        onEvent?.({
          type: 'rerank',
          data: {
            enabled: true,
            reranked: false,
            count: state.retrievedChunks.length,
            elapsedMs: elapsedSeconds * 1000,
            degraded: true,
            rankingState: 'degraded',
          },
        });
        return { reranked: false, rankingState: 'degraded' };
      }
      const originalScoreById = new Map(
        state.retrievedChunks.map((chunk) => [chunk.id, chunk.totalScore]),
      );
      const rerankedChunks = chunks.map((chunk) => ({
        ...chunk,
        totalScore: originalScoreById.get(chunk.id) ?? chunk.totalScore,
        rerankScore: chunk.totalScore,
      }));
      const elapsedSeconds =
        Number(process.hrtime.bigint() - rerankStartedAt) / 1e9;
      this.metricsService.observeRerankCall(
        'agentic',
        'success',
        state.retrievedChunks.length,
      );
      this.metricsService.observeRetrievalStage(
        'rerank',
        'success',
        elapsedSeconds,
      );
      this.metricsService.observeRetrievalRecalled(
        'rerank',
        'rerank',
        rerankedChunks.length,
      );
      onEvent?.({
        type: 'rerank',
        data: {
          enabled: true,
          reranked: true,
          count: chunks.length,
          elapsedMs: elapsedSeconds * 1000,
          rankingState: 'applied',
        },
      });
      return {
        retrievedChunks: rerankedChunks,
        reranked: true,
        rankingState: 'applied',
      };
    } catch (error) {
      await this.rethrowIfAbortedOrCancelled(error, config);
      const elapsedSeconds =
        Number(process.hrtime.bigint() - rerankStartedAt) / 1e9;
      this.metricsService.observeRerankCall(
        'agentic',
        'degraded',
        state.retrievedChunks.length,
      );
      this.metricsService.observeRetrievalStage(
        'rerank',
        'error',
        elapsedSeconds,
      );
      this.logger.warn(`Rerank failed: ${(error as Error).message}`);
      onEvent?.({
        type: 'rerank',
        data: {
          enabled: true,
          reranked: false,
          count: state.retrievedChunks.length,
          error: (error as Error).message,
          elapsedMs: elapsedSeconds * 1000,
          degraded: true,
          rankingState: 'degraded',
        },
      });
      return { reranked: false, rankingState: 'degraded' };
    }
  }
}
