import { z } from 'zod';
import type { RetrieveOptions } from '../contracts/rag-types';
import type { RetrievedChunk } from '../evidence/retrieval.types';
import { SseCallback } from './sse-event';
import {
  type AgenticRagStateType,
  type AnswerContractArtifactPayload,
} from './agentic-rag.state';
import {
  reflectionPrompt,
  sufficiencyPrompt,
} from '../prompts/agentic.prompts';
import { getPromptMetadata } from '../prompts/prompt-registry';
import { RunnableConfig } from '@langchain/core/runnables';
import {
  appliesToQuery,
  type EvidenceBundle,
} from '../evidence/evidence-bundle';
import { createRetrievalFingerprint } from '../evidence/retrieval-fingerprint';
import { buildSubQuestions } from './agentic-rag-planning';
import { AgenticRagRetrieval } from './agentic-rag.retrieval';
import { isWebFallbackRestricted } from '../retrieval/scope-policy';
const MAX_WEB_RESULT_CONTEXT_CHARACTERS = 2_000;

export class AgenticRagEvidence extends AgenticRagRetrieval {
  /**
   * 检索充分性评估
   */
  async sufficiencyNode(
    state: AgenticRagStateType,
    config?: RunnableConfig,
  ): Promise<Partial<AgenticRagStateType>> {
    const onEvent = config?.configurable?.onEvent as SseCallback | undefined;
    const retrieveOptions = (config?.configurable?.retrieveOptions ??
      {}) as RetrieveOptions;
    const subQuestions = state.subQuestions?.length
      ? state.subQuestions
      : buildSubQuestions(
          state.query,
          state.augmentedQueries,
          this.getSubQuestionLimit(config),
        );
    const fastPathBundle = config?.configurable?.fastPathBundle as
      | EvidenceBundle
      | undefined;
    const userId = config?.configurable?.userId as string | undefined;
    const fastPathFingerprint = createRetrievalFingerprint(
      state.query,
      userId,
      retrieveOptions,
      retrieveOptions.executionPlan,
    );
    const canReuseFastPathBundle = Boolean(
      fastPathBundle &&
      appliesToQuery(fastPathBundle, state.query) &&
      fastPathBundle.retrievalAttempted &&
      fastPathBundle.retrievalFingerprints?.includes(fastPathFingerprint),
    );
    // 对单一原问题，Fast Path 已经完成了权限过滤、混合检索和语义充分性判断。
    // Agentic 的“拆题”只是执行细节，不能使用不同问法把该结论推翻。
    if (
      canReuseFastPathBundle &&
      fastPathBundle &&
      fastPathBundle.assessment.sufficient &&
      subQuestions.length <= 1
    ) {
      const reason = `复用统一证据包：${fastPathBundle.assessment.reason}`;
      const resolvedSubQuestions = subQuestions.map((subQuestion) => ({
        ...subQuestion,
        sufficient: true,
        status: 'sufficient' as const,
        reason,
        evidenceIds: Array.from(
          new Set([
            ...subQuestion.evidenceIds,
            ...(fastPathBundle.assessment.coverage ?? []).flatMap(
              (item) => item.evidenceIds,
            ),
          ]),
        ),
      }));
      onEvent?.({
        type: 'sufficiency',
        data: { sufficient: true, reason, evidenceBundle: true },
      });
      return {
        retrievedChunks:
          state.retrievedChunks.length > 0
            ? state.retrievedChunks
            : fastPathBundle.chunks,
        retrievalSufficient: true,
        retrievalReason: reason,
        subQuestions: resolvedSubQuestions,
      };
    }
    const chunksById = new Map(
      state.retrievedChunks.map((chunk) => [chunk.id, chunk]),
    );
    const deterministicEvidenceAnswer = this.buildEvidenceFirstAnswer(
      state.query,
      state.retrievedChunks,
    );
    // 每个子问题单独验证确定性答案，防止一个局部匹配将整个复合问题标为充分。
    const evaluatedSubQuestions = subQuestions.map((subQuestion) => {
      const evidence = subQuestion.evidenceIds
        .map((id) => chunksById.get(id))
        .filter((chunk): chunk is RetrievedChunk => Boolean(chunk));
      const gate = this.assessRetrievedChunks(
        subQuestion.question,
        evidence,
        retrieveOptions.queryPlan?.taskType,
      );
      const deterministicAnswer = this.buildEvidenceFirstAnswer(
        subQuestion.question,
        evidence,
      );
      const isConflict = gate.status === 'conflict';
      const sufficient =
        !isConflict && (gate.sufficient || Boolean(deterministicAnswer));
      return {
        ...subQuestion,
        sufficient,
        status: isConflict
          ? ('conflict' as const)
          : sufficient
            ? ('sufficient' as const)
            : ('needs_more' as const),
        reason: deterministicAnswer
          ? isConflict
            ? gate.reason
            : '结构化证据可直接回答，保留当前片段进入生成与引用门禁'
          : gate.reason,
      };
    });
    const unresolved = evaluatedSubQuestions.filter((item) => !item.sufficient);
    const canUseSemanticCoverage =
      state.retrievedChunks.length > 0 && subQuestions.length === 1;
    const localGate = this.assessRetrievedChunks(
      state.query,
      state.retrievedChunks,
      retrieveOptions.queryPlan?.taskType,
      subQuestions.map((item) => item.question),
    );

    if (
      state.retrievedChunks.length === 0 ||
      (unresolved.length > 0 && !canUseSemanticCoverage)
    ) {
      const evidenceStatus =
        localGate.status === 'conflict'
          ? 'conflict'
          : state.retrievalStatus === 'source_error'
            ? 'source_error'
            : state.retrievalStatus === 'restricted' &&
                state.retrievedChunks.length === 0
              ? 'restricted'
              : state.retrievedChunks.length === 0
                ? 'insufficient'
                : localGate.status;
      const reasonCode =
        localGate.status === 'conflict'
          ? (localGate.reasonCode ?? 'version_conflict')
          : evidenceStatus === 'source_error'
            ? state.retrievalReasonCode || 'source_failure'
            : evidenceStatus === 'restricted'
              ? 'access_restricted'
              : state.retrievalReasonCode === 'retrieval_budget_exhausted'
                ? 'retrieval_budget_exhausted'
                : state.retrievalReasonCode ||
                  (state.retrievedChunks.length === 0
                    ? 'no_evidence'
                    : 'missing_aspects');
      const retrievalReason =
        localGate.status === 'conflict'
          ? localGate.reason
          : evidenceStatus === 'source_error'
            ? '本地证据源调用失败，无法完成检索判断'
            : evidenceStatus === 'restricted'
              ? '当前权限范围内没有可访问的证据源'
              : state.retrievalReasonCode === 'retrieval_budget_exhausted'
                ? `检索预算已耗尽，仍有 ${unresolved.length} 个子问题缺少直接证据：${unresolved.map((item) => item.question).join('；')}`
                : state.retrievedChunks.length === 0
                  ? '没有检索到任何可用片段'
                  : `仍有 ${unresolved.length} 个子问题缺少直接证据：${unresolved.map((item) => item.question).join('；')}`;
      const res = {
        retrievalSufficient: false,
        retrievalReason,
        retrievalReasonCode: reasonCode,
        subQuestions: evaluatedSubQuestions.map((item) =>
          (evidenceStatus === 'source_error' ||
            evidenceStatus === 'restricted') &&
          item.status !== 'conflict'
            ? {
                ...item,
                status: evidenceStatus,
                reason: retrievalReason,
              }
            : item,
        ),
      };
      onEvent?.({
        type: 'sufficiency',
        data: {
          sufficient: res.retrievalSufficient,
          reason: retrievalReason,
          evidenceStatus,
          reasonCode,
          missingAspects: unresolved.map((item) => item.question),
          coverage: evaluatedSubQuestions.map((item) => ({
            id: item.id,
            query: item.question,
            covered: item.sufficient,
            evidenceIds: item.evidenceIds,
          })),
        },
      });
      return res;
    }

    if (
      !localGate.sufficient &&
      (!canUseSemanticCoverage || localGate.status === 'conflict')
    ) {
      onEvent?.({
        type: 'sufficiency',
        data: {
          sufficient: false,
          reason: localGate.reason,
          evidenceStatus: localGate.status,
          reasonCode: localGate.reasonCode,
          missingAspects: localGate.missingAspects,
          coverage: localGate.coverage,
        },
      });
      return {
        retrievalSufficient: false,
        retrievalReason: localGate.reason,
        retrievalReasonCode: localGate.reasonCode ?? state.retrievalReasonCode,
        subQuestions: evaluatedSubQuestions,
      };
    }

    if (
      this.sufficiencyFastPathEnabled &&
      evaluatedSubQuestions.every((item) => item.sufficient)
    ) {
      const reason =
        '本地质量门禁与子问题证据均已通过，跳过冗余的模型充分性判断';
      onEvent?.({
        type: 'sufficiency',
        data: { sufficient: true, reason, fastPath: true },
      });
      return {
        retrievalSufficient: true,
        retrievalReason: reason,
        subQuestions: evaluatedSubQuestions.map((item) => ({
          ...item,
          sufficient: true,
          status: 'sufficient' as const,
        })),
      };
    }

    const model = this.llmProvider.getModel();
    const schema = z.object({
      sufficient: z.boolean().describe('检索片段是否足够直接支撑回答用户问题'),
      reason: z.string().describe('中文评估理由'),
    });

    try {
      const structured = model.withStructuredOutput(schema);
      const chain = sufficiencyPrompt.pipe(structured);
      const budget = await this.fitEvidenceToPromptBudget(
        state.retrievedChunks,
        500,
        (context) =>
          sufficiencyPrompt.formatMessages({
            query: state.query,
            context,
          }),
      );
      if (!budget.withinBudget) {
        throw new Error(
          `充分性评估的固定提示词和问题已超过输入预算：${budget.estimatedInputTokens}/${budget.maxInputTokens} tokens`,
        );
      }
      if (budget.removedChunks > 0) {
        this.logger.warn(
          `Sufficiency prompt evidence trimmed to token budget: removed=${budget.removedChunks}, tokens=${budget.estimatedInputTokens}/${budget.maxInputTokens}`,
        );
      }
      const result = await chain.invoke(
        {
          query: state.query,
          context: budget.context,
        },
        {
          signal: config?.configurable?.abortSignal as AbortSignal | undefined,
          metadata: getPromptMetadata('agentic.sufficiency'),
        },
      );

      this.logger.log(`Retrieval sufficiency: sufficient=${result.sufficient}`);

      const deterministicAnswer = deterministicEvidenceAnswer;
      const hasDeterministicConflict = localGate.status === 'conflict';
      const semanticCoverage =
        result.sufficient &&
        canUseSemanticCoverage &&
        !hasDeterministicConflict;
      const sufficient =
        !hasDeterministicConflict &&
        ((result.sufficient && (unresolved.length === 0 || semanticCoverage)) ||
          Boolean(deterministicAnswer));
      const resolvedReason = hasDeterministicConflict
        ? localGate.reason
        : semanticCoverage
          ? '单问题语义评估认为当前片段足以回答，仍须通过答案引用门禁'
          : sufficient && !result.sufficient && deterministicAnswer
            ? '结构化证据可直接回答，保留当前片段进入生成与引用门禁'
            : result.reason;
      const resolvedSubQuestions = evaluatedSubQuestions.map((item) => {
        const itemSufficient = item.sufficient || semanticCoverage;
        return {
          ...item,
          sufficient: itemSufficient,
          status: itemSufficient
            ? ('sufficient' as const)
            : ('needs_more' as const),
          reason: semanticCoverage ? resolvedReason : item.reason,
          evidenceIds:
            semanticCoverage && item.evidenceIds.length === 0
              ? state.retrievedChunks.map((chunk) => chunk.id)
              : item.evidenceIds,
        };
      });

      onEvent?.({
        type: 'sufficiency',
        data: {
          sufficient,
          reason: resolvedReason,
          evidenceStatus: sufficient ? 'sufficient' : localGate.status,
          reasonCode: semanticCoverage
            ? 'semantic_sufficiency_passed'
            : localGate.reasonCode,
          missingAspects: sufficient ? [] : localGate.missingAspects,
          coverage: resolvedSubQuestions.map((item) => ({
            id: item.id,
            query: item.question,
            covered: item.sufficient,
            evidenceIds: item.evidenceIds,
          })),
        },
      });

      return {
        retrievalSufficient: sufficient,
        retrievalReason: resolvedReason,
        retrievalReasonCode: semanticCoverage
          ? 'semantic_sufficiency_passed'
          : (localGate.reasonCode ?? state.retrievalReasonCode),
        subQuestions: resolvedSubQuestions,
      };
    } catch (err) {
      await this.rethrowIfAbortedOrCancelled(err, config);
      // 结构化充分性判断失败时复用统一质量门禁；不能再用更高的硬编码分数阈值，
      // 否则已通过关键词覆盖的网页证据会因 0.15 < 0.20 被错误拒答。
      const fallbackGate = this.assessRetrievedChunks(
        state.query,
        state.retrievedChunks,
        retrieveOptions.queryPlan?.taskType,
        subQuestions.map((item) => item.question),
      );
      const sufficient =
        fallbackGate.sufficient &&
        evaluatedSubQuestions.every((item) => item.sufficient);
      const reason = `充分性 LLM 评估失败，按检索质量门禁判断：${fallbackGate.reason}`;
      this.logger.warn(
        'Sufficiency LLM evaluation failed; used deterministic evidence gate',
      );

      onEvent?.({
        type: 'sufficiency',
        data: {
          sufficient,
          reason,
          evidenceStatus: sufficient ? 'sufficient' : fallbackGate.status,
          reasonCode: fallbackGate.reasonCode,
          missingAspects: fallbackGate.missingAspects,
          coverage: fallbackGate.coverage,
        },
      });

      return {
        retrievalSufficient: sufficient,
        retrievalReason: reason,
        retrievalReasonCode:
          fallbackGate.reasonCode ?? state.retrievalReasonCode,
        subQuestions: evaluatedSubQuestions,
      };
    }
  }

  /**
   * 联网兜底
   */
  async webSearchFallbackNode(
    state: AgenticRagStateType,
    config?: RunnableConfig,
  ): Promise<Partial<AgenticRagStateType> & { webSearchCount: number }> {
    const onEvent = config?.configurable?.onEvent as SseCallback | undefined;
    const retrieveOptions = (config?.configurable?.retrieveOptions ??
      {}) as RetrieveOptions;
    if (
      retrieveOptions.knowledgeOnly ||
      (retrieveOptions.executionPlan?.sourcePolicy ??
        retrieveOptions.sourcePolicy) !== 'web_allowed' ||
      isWebFallbackRestricted(retrieveOptions)
    ) {
      const reason = `${state.retrievalReason || '本地检索不足'}；当前问题限定使用资料库，已跳过联网搜索`;
      onEvent?.({
        type: 'web_search',
        data: { count: 0, enabled: false, reason },
      });
      return {
        retrievalReason: reason,
        webSearchCount: 0,
        webSearchAttempted: true,
      };
    }
    if (state.retrievalSufficient) {
      return { webSearchCount: 0 };
    }

    if (
      !this.webSearchFallbackEnabled ||
      !this.bochaSearchService.isEnabled() ||
      !this.toolPolicy.decide(
        'bocha_web_search',
        this.pluginPolicy(config, 'agentic'),
      ).allowed
    ) {
      this.logger.warn(
        'Retrieval insufficient but Bocha web_search is disabled or budgeted off',
      );
      const reason = `${state.retrievalReason || '检索不足'}；联网兜底未启用或 BOCHA_API_KEY 未配置，已跳过`;
      onEvent?.({
        type: 'web_search',
        data: {
          count: 0,
          enabled:
            this.webSearchFallbackEnabled &&
            this.bochaSearchService.isEnabled(),
          reason,
        },
      });
      return {
        retrievalReason: reason,
        webSearchCount: 0,
        webSearchAttempted: true,
      };
    }

    try {
      const subQuestions = state.subQuestions?.length
        ? state.subQuestions
        : buildSubQuestions(
            state.query,
            state.augmentedQueries,
            this.getSubQuestionLimit(config),
          );
      const unresolved = subQuestions.filter((item) => !item.sufficient);
      const searchQuestions = unresolved.length
        ? unresolved.slice(0, this.getSubQuestionLimit(config))
        : [{ question: state.query }];
      const threadId = this.threadIdFromConfig(config);
      const searchResults = await Promise.all(
        searchQuestions.map(async (item) => ({
          question: item.question,
          results:
            this.maxWebSearchResults > 0
              ? await this.executeAgenticTool(
                  'bocha_web_search',
                  threadId,
                  this.userIdFromConfig(config),
                  { question: item.question, count: this.maxWebSearchResults },
                  (signal) =>
                    this.bochaSearchService.search(
                      item.question,
                      this.maxWebSearchResults,
                      signal ??
                        (config?.configurable?.abortSignal as
                          | AbortSignal
                          | undefined),
                    ),
                  config,
                )
              : [],
        })),
      );
      const webIdsByQuestion = new Map<string, string[]>();
      const webChunks: RetrievedChunk[] = [];
      const maxResultsPerQuestion = Math.max(
        ...searchResults.map(({ results }) => results.length),
        0,
      );
      // 轮转合并：候选上限较小时，先保证每个子问题至少保留一条网页证据，再补充同题的更多结果。
      for (
        let resultIndex = 0;
        resultIndex < maxResultsPerQuestion;
        resultIndex += 1
      ) {
        for (const { results } of searchResults) {
          const result = results[resultIndex];
          if (!result) continue;
          const metadata = [
            `标题：${this.limitToolContextText(result.title, 300)}`,
            `来源：${this.limitToolContextText(result.siteName ?? result.url, 250)}`,
            result.datePublished
              ? `发布时间：${this.limitToolContextText(result.datePublished, 100)}`
              : '',
            `URL：${this.limitToolContextText(result.url, 500)}`,
          ].filter(Boolean);
          const excerpt = [result.summary, result.snippet]
            .filter(Boolean)
            .join('\n');
          const excerptBudget = Math.max(
            0,
            MAX_WEB_RESULT_CONTEXT_CHARACTERS -
              metadata.join('\n').length -
              '网页摘要与片段：\n'.length,
          );
          const excerptPreview = this.limitToolContextText(
            excerpt,
            excerptBudget,
          );
          const parts = [
            ...metadata,
            excerptPreview ? `网页摘要与片段：${excerptPreview}` : '',
          ].filter(Boolean);

          webChunks.push({
            id: `web:${result.url}`,
            content: parts.join('\n'),
            docId: result.url,
            sourceUri: result.url,
            chunkIndex: resultIndex,
            bm25Score: 0,
            cosineScore: 0,
            totalScore: 0.15,
          });
        }
      }
      for (const { question, results } of searchResults) {
        webIdsByQuestion.set(
          question,
          results.map((result) => `web:${result.url}`),
        );
      }

      this.logger.log(`Bocha web_search returned ${webChunks.length} results`);
      const reason = `${state.retrievalReason || '检索不足'}；已通过 Bocha web_search 补充 ${webChunks.length} 条结果`;
      onEvent?.({
        type: 'web_search',
        data: {
          count: webChunks.length,
          enabled: true,
          reason,
        },
      });
      return {
        // 本地召回已占满上限时，网页补证必须优先进入后续重排和引用阶段，不能在末尾被 slice 丢弃。
        retrievedChunks: [...webChunks, ...state.retrievedChunks].slice(
          0,
          this.maxRetrievedChunks,
        ),
        ...(webChunks.length > 0 ? { rankingState: 'pending' as const } : {}),
        subQuestions: subQuestions.map((item) => ({
          ...item,
          evidenceIds: [
            ...item.evidenceIds,
            ...(webIdsByQuestion.get(item.question) ?? []),
          ],
          status: webIdsByQuestion.has(item.question)
            ? ('retrieved' as const)
            : item.status,
        })),
        retrievalReason: reason,
        webSearchCount: webChunks.length,
        webSearchAttempted: true,
      };
    } catch (err) {
      await this.rethrowIfAbortedOrCancelled(err, config);
      const reason = 'Bocha web_search 调用失败';
      this.logger.warn('Bocha web_search failed');
      const fallbackReason = `${state.retrievalReason || '检索不足'}；${reason}`;
      onEvent?.({
        type: 'web_search',
        data: {
          count: 0,
          enabled:
            this.webSearchFallbackEnabled &&
            this.bochaSearchService.isEnabled(),
          reason: fallbackReason,
        },
      });
      return {
        retrievalReason: fallbackReason,
        webSearchCount: 0,
        webSearchAttempted: true,
      };
    }
  }

  /**
   * 生成节点：基于检索结果生成答案
   */
  async generateNode(
    state: AgenticRagStateType,
    config?: RunnableConfig,
  ): Promise<Partial<AgenticRagStateType>> {
    return this.answerGenerationService.generate(state, {
      onEvent: config?.configurable?.onEvent as SseCallback | undefined,
      history: (config?.configurable?.history ?? []) as Array<{
        role: 'human' | 'ai';
        content: string;
      }>,
      memoryMessages: (config?.configurable?.memoryMessages ?? []) as Array<{
        role: string;
        content: string;
      }>,
      retrieveOptions: (config?.configurable?.retrieveOptions ??
        {}) as RetrieveOptions,
      userId: this.userIdFromConfig(config),
      threadId: this.threadIdFromConfig(config),
      runId: this.runIdFromConfig(config),
      buildEvidenceFirstAnswer: (query, chunks) =>
        this.buildEvidenceFirstAnswer(query, chunks),
    });
  }

  /**
   * Reflection 节点：评估答案置信度，决定是否重试
   */
  async reflectionNode(
    state: AgenticRagStateType,
    config?: RunnableConfig,
  ): Promise<Partial<AgenticRagStateType>> {
    const onEvent = config?.configurable?.onEvent as SseCallback | undefined;
    if (!state.retrievalSufficient) {
      onEvent?.({
        type: 'reflection',
        data: {
          // 安全降级代表「没有编造答案」，不是「答案结论可信」。
          confidence: 0,
          passed: true,
          retryCount: state.retryCount,
          reason: '本地与联网证据不足时已进入安全降级，不再生成无证据答案',
        },
      });
      return { confidence: 0, passed: true, retryCount: state.retryCount };
    }

    const answerContract = [...(state.artifacts ?? [])]
      .reverse()
      .find((artifact) => artifact.type === 'answer_contract');
    const contractPayload = answerContract?.payload as
      | AnswerContractArtifactPayload
      | undefined;
    if (contractPayload && !contractPayload.valid) {
      const retryCount = state.retryCount + 1;
      const reason = `答案契约校验未通过：${contractPayload.reason}`;
      onEvent?.({
        type: 'reflection',
        data: {
          confidence: 0,
          passed: false,
          retryCount,
          reason,
        },
      });
      return {
        confidence: 0,
        passed: false,
        retryCount,
        reflectionFeedback: reason.slice(0, 500),
        retryTarget: 'generate',
      };
    }

    if (
      this.reflectionFastPathEnabled &&
      contractPayload?.valid === true &&
      contractPayload.citationSupported === true &&
      contractPayload.subQuestionCoverage >= 1
    ) {
      onEvent?.({
        type: 'reflection',
        data: {
          confidence: 0.9,
          passed: true,
          retryCount: state.retryCount,
          reason: '答案契约和引用覆盖已通过，跳过冗余的模型反思调用',
          fastPath: true,
        },
      });
      return {
        confidence: 0.9,
        passed: true,
        retryCount: state.retryCount,
      };
    }

    const model = this.llmProvider.getModel();

    const schema = z.object({
      confidence: z
        .number()
        .min(0)
        .max(1)
        .describe(
          '答案置信度 0~1：是否完整回答了问题、是否有引用支撑、是否编造',
        ),
      reason: z.string().describe('评估理由（中文）'),
      retryTarget: z
        .enum(['generate', 'retrieval'])
        .default('generate')
        .describe('现有证据足够时重新生成，证据缺失时重新检索'),
    });

    try {
      const structured = model.withStructuredOutput(schema);
      const chain = reflectionPrompt.pipe(structured);
      const budget = await this.fitEvidenceToPromptBudget(
        state.retrievedChunks,
        800,
        (context) =>
          reflectionPrompt.formatMessages({
            query: state.query,
            context,
            answer: state.answer,
          }),
      );
      if (!budget.withinBudget) {
        throw new Error(
          `反思评估的固定提示词、问题和答案已超过输入预算：${budget.estimatedInputTokens}/${budget.maxInputTokens} tokens`,
        );
      }
      if (budget.removedChunks > 0) {
        this.logger.warn(
          `Reflection prompt evidence trimmed to token budget: removed=${budget.removedChunks}, tokens=${budget.estimatedInputTokens}/${budget.maxInputTokens}`,
        );
      }
      const result = await chain.invoke(
        {
          query: state.query,
          context: budget.context,
          answer: state.answer,
        },
        {
          signal: config?.configurable?.abortSignal as AbortSignal | undefined,
          metadata: getPromptMetadata('agentic.reflection'),
        },
      );

      const passed = result.confidence >= this.confidenceThreshold;
      const retryCount = state.retryCount + 1;
      const retryTarget =
        result.retryTarget === 'retrieval' &&
        state.rankingState !== undefined &&
        state.rankingState !== 'pending'
          ? 'generate'
          : result.retryTarget;
      const retryReason =
        retryTarget === 'generate' && result.retryTarget === 'retrieval'
          ? `${result.reason}；本轮补充检索预算已在最终排序前收敛，按已验证证据重新组织或拒答。`
          : result.reason;

      this.logger.log(
        `Reflection: confidence=${result.confidence.toFixed(2)}, passed=${passed}, retry=${retryCount}/${this.maxRetries}, retryTarget=${result.retryTarget}`,
      );

      onEvent?.({
        type: 'reflection',
        data: {
          confidence: result.confidence,
          passed,
          retryCount,
          reason: retryReason,
        },
      });

      return {
        confidence: result.confidence,
        passed,
        retryCount,
        reflectionFeedback: passed
          ? ''
          : `答案需要补充或修正：${retryReason}`.slice(0, 500),
        retryTarget,
      };
    } catch (err) {
      await this.rethrowIfAbortedOrCancelled(err, config);
      this.logger.warn(
        'Reflection failed; confidence is unknown and bounded repair will follow',
      );
      const retryCount = state.retryCount + 1;
      onEvent?.({
        type: 'reflection',
        data: {
          confidence: 0,
          passed: false,
          retryCount,
          reason: '反思评估失败，不能确认答案可信度',
        },
      });
      return {
        confidence: 0,
        passed: false,
        retryCount,
        reflectionFeedback:
          '反思评估失败，请重新核对原问题的每个要求并逐项作答。',
        retryTarget: 'generate',
      };
    }
  }
}
