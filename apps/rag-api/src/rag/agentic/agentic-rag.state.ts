import { Annotation } from '@langchain/langgraph';
import type { RetrieveOptions } from '../contracts/rag-types';
import type { RetrievedChunk } from '../evidence/retrieval.types';
import type { BadCaseMatch } from '../prompts/bad-case-flywheel.service';

export interface AgenticSubQuestion {
  id: string;
  question: string;
  /** 依赖的前置子问题，当前用于记录规划关系和后续局部重试。 */
  dependsOn: string[];
  status:
    | 'planned'
    | 'retrieved'
    | 'sufficient'
    | 'needs_more'
    | 'conflict'
    | 'restricted'
    | 'source_error'
    | 'completed';
  evidenceIds: string[];
  retrievalAttempts: number;
  sufficient: boolean;
  reason: string;
}

export type AgenticArtifactType =
  | 'subquestion_plan'
  | 'evidence_bundle'
  | 'answer_contract'
  | 'requirement_brief'
  | 'assumption_register'
  | 'claim_evidence_matrix'
  | 'solution_brief'
  | 'api_contract'
  | 'event_tracking_plan'
  | 'test_plan'
  | 'acceptance_checklist'
  | 'risk_register'
  | 'rollout_plan'
  | 'code_context_pack';

/** 节点间的结构化交接物，会随 LangGraph 状态进入 Redis Checkpointer。 */
export interface AgenticArtifact<TPayload = unknown> {
  id: string;
  type: AgenticArtifactType;
  version: 1;
  producer: string;
  createdAt: string;
  payload: TPayload;
}

export interface AnswerContractArtifactPayload {
  answer: string;
  citationSupported: boolean;
  subQuestionCoverage: number;
  valid: boolean;
  reason: string;
}

export interface AgentExecutionState {
  consumedSteps: number;
  consumedToolCalls: number;
  remainingSteps?: number;
  remainingToolCalls?: number;
  checkpointId?: string;
  paused?: boolean;
  lastNode?: string;
}

export type RetrievalRankingState =
  | 'pending'
  | 'applied'
  | 'skipped'
  | 'degraded';

/** 恢复时重新注入授权边界，避免 Command.resume 以空用户／空 scope 继续检索。 */
export interface AgenticResumeContext {
  userId?: string;
  history: Array<{ role: 'human' | 'ai'; content: string }>;
  memoryMessages: Array<{ role: string; content: string }>;
  retrieveOptions: RetrieveOptions;
  runtimeRunId: string;
}

export function createAgenticArtifact<TPayload>(
  type: AgenticArtifactType,
  producer: string,
  payload: TPayload,
): AgenticArtifact<TPayload> {
  return {
    id: `${type}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    type,
    version: 1,
    producer,
    createdAt: new Date().toISOString(),
    payload,
  };
}

/**
 * Agentic RAG 工作流状态
 *
 * 节点流转：
 *   router → (simple|agentic)
 *   agentic: prepare queries → retrieval → generate → reflection → (retry|end)
 */
export const AgenticRagState = Annotation.Root({
  /** 用户原始问题 */
  query: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** 路由决策：simple | agentic */
  route: Annotation<'simple' | 'agentic'>({
    reducer: (_prev, next) => next,
    default: () => 'simple',
  }),
  routeReasonCode: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** 查询扩展后的多角度问句（含原始问题） */
  augmentedQueries: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),

  /** 显式子问题计划：每个子问题独立检索、评估和补检索。 */
  subQuestions: Annotation<AgenticSubQuestion[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),

  /** 与子问题规划并行获取的纠正层候选，供生成节点统一门禁。 */
  badCaseMatches: Annotation<BadCaseMatch[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),

  /** 节点间结构化交接物，随 Checkpointer 持久化。 */
  artifacts: Annotation<AgenticArtifact[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),

  /** 检索到的 chunks（去重后） */
  retrievedChunks: Annotation<RetrievedChunk[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),

  /** 当前候选集合是否已经过最终排序；旧 checkpoint 缺字段时视为 pending。 */
  rankingState: Annotation<RetrievalRankingState>({
    reducer: (_prev, next) => next,
    default: () => 'pending',
  }),

  /** 同一 Run 已尝试过的请求级检索指纹，包含空结果与失败查询。 */
  retrievalFingerprints: Annotation<string[]>({
    reducer: (prev, next) =>
      Array.from(new Set([...(prev ?? []), ...(next ?? [])])),
    default: () => [],
  }),

  /** 已执行查询总数及初始／补充预算，随 checkpoint 恢复，旧状态由指纹推导。 */
  retrievalQueryCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  initialRetrievalQueryCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  supplementalRoundCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  /** 证据不足时，是否仍有未尝试且预算内的本地补充查询。 */
  supplementalRetrievalAvailable: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),

  /** 最近一次检索的来源状态；旧 checkpoint 缺字段时按未执行处理。 */
  retrievalStatus: Annotation<
    'not_executed' | 'hit' | 'no_result' | 'source_error' | 'restricted'
  >({
    reducer: (_prev, next) => next,
    default: () => 'not_executed',
  }),

  /** 稳定的检索终止/失败原因码，避免把来源故障伪装成语义不足。 */
  retrievalReasonCode: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** 检索结果是否足够支撑生成 */
  retrievalSufficient: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),

  /** 检索充分性评估理由 */
  retrievalReason: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** 本轮是否已经执行过联网补检索，防止 Web Search 无限循环。 */
  webSearchAttempted: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),

  /** 本轮联网补检索返回的结果数。 */
  webSearchCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),

  /** LLM 生成的答案 */
  answer: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** Reflection 置信度（0~1） */
  confidence: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),

  /** 当前重试次数 */
  retryCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),

  /** 上次答案评估未通过的原因，供下一轮生成修正；旧 checkpoint 缺失时为空。 */
  reflectionFeedback: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** 反思失败后的修复节点：证据缺失时重检索，否则重新生成。 */
  retryTarget: Annotation<'generate' | 'retrieval'>({
    reducer: (_prev, next) => next,
    default: () => 'generate',
  }),

  /** 是否通过 reflection */
  passed: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),

  /** 人工审批状态：null=未到审批环节，'pending'=等待审批，'approved'=已通过，'rejected'=已拒绝 */
  humanApproval: Annotation<'pending' | 'approved' | 'rejected' | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),

  /** 人工审批中断原因 */
  interruptReason: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  /** 可序列化预算／恢复摘要，跟随 Redis Checkpoint 保存。 */
  executionState: Annotation<AgentExecutionState>({
    reducer: (_prev, next) => next,
    default: () => ({ consumedSteps: 0, consumedToolCalls: 0 }),
  }),

  /** 审批恢复所需的原始权限、上下文与检索限制；不通过 HTTP 返回给客户端。 */
  resumeContext: Annotation<AgenticResumeContext | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
});

export type AgenticRagStateType = typeof AgenticRagState.State;
