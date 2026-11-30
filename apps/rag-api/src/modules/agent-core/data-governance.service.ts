import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnswerQualityService } from '../../rag/evidence/answer-quality.service';
import type { RetrievedChunk } from '../../rag/evidence/retrieval.types';
import type { QueryTaskType } from '../../rag/planning/query-plan';

export interface RagPipelineStageDescriptor {
  stage:
    | 'parse'
    | 'chunk'
    | 'quality_gate'
    | 'index'
    | 'hybrid_retrieve'
    | 'rerank'
    | 'citation_verify';
  modulePath: string;
  reused: true;
}

export interface RetrievalAccessScope {
  tenantId: string;
  userId: string;
  projectId?: string;
  departmentIds?: string[];
  roles?: string[];
  allowLegacyWithoutMetadata?: boolean;
}

export interface GovernedRetrievedChunk extends RetrievedChunk {
  tenantId?: string;
  ownerUserId?: string;
  departmentIds?: string[];
  reviewStatus?: string;
  visibility?: 'public' | 'tenant' | 'project' | 'private';
}

export interface AccessFilterResult {
  allowed: GovernedRetrievedChunk[];
  denied: Array<{ chunkId: string; docId: string; reason: string }>;
}

export type KnowledgeSourceRoute =
  | 'business_api'
  | 'text2sql'
  | 'rag'
  | 'hybrid';

export interface KnowledgeRoutingResult {
  route: KnowledgeSourceRoute;
  preferAuthoritativeApi: boolean;
  reason: string;
}

export interface CitationBinding {
  citationId: string;
  docId: string;
  chunkId: string;
  parentChunkId?: string | null;
  version: string;
  retrievalSource: string;
  citationLabel?: string;
  legacyAdapted: boolean;
}

export interface GovernedEvidenceEnvelope {
  sufficient: boolean;
  evidenceStatus: 'sufficient' | 'partial' | 'insufficient_evidence';
  reasonCode: string;
  reason: string;
  citations: CitationBinding[];
  missingAspects: string[];
}

@Injectable()
export class DataGovernanceService {
  private readonly answerQuality: AnswerQualityService;

  constructor(@Optional() configService?: ConfigService) {
    this.answerQuality = new AnswerQualityService(
      configService ?? { get: () => undefined },
    );
  }

  inventoryPipeline(): RagPipelineStageDescriptor[] {
    return [
      {
        stage: 'parse',
        modulePath: 'apps/rag-api/src/modules/document/document.service.ts',
        reused: true,
      },
      {
        stage: 'chunk',
        modulePath:
          'apps/rag-api/src/modules/document/hybrid-document-chunker.ts',
        reused: true,
      },
      {
        stage: 'quality_gate',
        modulePath: 'apps/rag-api/src/modules/document/document.service.ts',
        reused: true,
      },
      {
        stage: 'index',
        modulePath: 'apps/rag-api/src/rag/indexing/rag-index.service.ts',
        reused: true,
      },
      {
        stage: 'hybrid_retrieve',
        modulePath: 'apps/rag-api/src/rag/retrieval/rag-retrieval.service.ts',
        reused: true,
      },
      {
        stage: 'rerank',
        modulePath: 'apps/rag-api/src/tools/dashscope-rerank.service.ts',
        reused: true,
      },
      {
        stage: 'citation_verify',
        modulePath: 'apps/rag-api/src/rag/evidence/answer-quality.service.ts',
        reused: true,
      },
    ];
  }

  buildPreRetrievalFilter(scope: RetrievalAccessScope): {
    tenantId: string;
    projectId?: string;
    departmentIds: string[];
    lifecycleStatus: 'effective';
    reviewStatus: 'approved';
  } {
    return {
      tenantId: scope.tenantId?.trim() || 'legacy',
      ...(scope.projectId?.trim() ? { projectId: scope.projectId.trim() } : {}),
      departmentIds: [...(scope.departmentIds ?? [])],
      lifecycleStatus: 'effective',
      reviewStatus: 'approved',
    };
  }

  enforcePostRetrievalAccess(
    chunks: GovernedRetrievedChunk[],
    scope: RetrievalAccessScope,
  ): AccessFilterResult {
    const allowed: GovernedRetrievedChunk[] = [];
    const denied: Array<{ chunkId: string; docId: string; reason: string }> =
      [];
    const actorTenant = scope.tenantId?.trim() || 'legacy';
    const allowLegacy = scope.allowLegacyWithoutMetadata !== false;

    for (const chunk of chunks) {
      const chunkId = chunk.id || `${chunk.docId}#${chunk.chunkIndex}`;
      if (chunk.tenantId && chunk.tenantId !== actorTenant) {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: 'cross_tenant_denied',
        });
        continue;
      }
      if (!chunk.tenantId && !allowLegacy && actorTenant !== 'legacy') {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: 'missing_tenant_metadata',
        });
        continue;
      }
      if (
        chunk.projectId &&
        scope.projectId &&
        chunk.projectId !== scope.projectId
      ) {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: 'cross_project_denied',
        });
        continue;
      }
      if (
        chunk.visibility === 'private' &&
        chunk.ownerUserId &&
        chunk.ownerUserId !== scope.userId
      ) {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: 'private_owner_denied',
        });
        continue;
      }
      if (
        chunk.departmentIds?.length &&
        !chunk.departmentIds.some((dept) =>
          (scope.departmentIds ?? []).includes(dept),
        )
      ) {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: 'department_acl_denied',
        });
        continue;
      }
      if (
        chunk.roleScope?.length &&
        !chunk.roleScope.some((role) => (scope.roles ?? []).includes(role))
      ) {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: 'role_scope_denied',
        });
        continue;
      }
      if (chunk.lifecycleStatus && chunk.lifecycleStatus !== 'effective') {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: `inactive_lifecycle_${chunk.lifecycleStatus}`,
        });
        continue;
      }
      if (chunk.reviewStatus && chunk.reviewStatus !== 'approved') {
        denied.push({
          chunkId,
          docId: chunk.docId,
          reason: `unapproved_review_${chunk.reviewStatus}`,
        });
        continue;
      }

      allowed.push(chunk);
    }

    return { allowed, denied };
  }

  routeKnowledgeQuery(
    query: string,
    options: { hasAuthorizedBusinessApi?: boolean; hasText2Sql?: boolean } = {},
  ): KnowledgeRoutingResult {
    const normalized = query.trim();
    const asksStructuredBusinessFact =
      /(?:订单|销售额|gmv|库存|转化率|客单价|退货率|工单数|qps|错误率|延迟|同比|环比|本月|本周|昨日|统计|明细|报表|sql)/i.test(
        normalized,
      );
    const asksPolicyOrDoc =
      /(?:规范|制度|流程|手册|文档|定义|如何|为什么|审批规则|sop|runbook|faq)/i.test(
        normalized,
      );

    if (asksStructuredBusinessFact && asksPolicyOrDoc) {
      return {
        route: 'hybrid',
        preferAuthoritativeApi: true,
        reason:
          '同时涉及结构化业务事实与制度文档，优先调权威业务接口并辅以 RAG 制度证据',
      };
    }

    if (asksStructuredBusinessFact) {
      if (options.hasAuthorizedBusinessApi !== false) {
        return {
          route:
            options.hasText2Sql &&
            /(?:sql|报表|同比|环比|明细|分组)/i.test(normalized)
              ? 'text2sql'
              : 'business_api',
          preferAuthoritativeApi: true,
          reason:
            '结构化业务事实优先走权威业务 API / 受控 Text2SQL，避免从文档估算实时数据',
        };
      }
    }

    return {
      route: 'rag',
      preferAuthoritativeApi: false,
      reason: '制度、知识或文档类查询走现有混合检索与重排链路',
    };
  }

  verifyAndBindCitations(
    query: string,
    chunks: GovernedRetrievedChunk[],
    taskType: QueryTaskType = 'lookup',
    requiredAspects: string[] = [],
  ): GovernedEvidenceEnvelope {
    const normalizedChunks = chunks.map((chunk) => ({
      ...chunk,
      // 兼容旧数据行：若缺少叶子 content 或 version，回退读取 parentContent 与 legacy 版本号
      content: chunk.content || chunk.parentContent || '',
    }));

    const assessment = this.answerQuality.assessRetrievalQuality(
      query,
      normalizedChunks,
      taskType,
      requiredAspects,
    );

    const citations: CitationBinding[] = normalizedChunks.map(
      (chunk, index) => {
        const legacyAdapted = !chunk.docVersion || !chunk.parentChunkId;
        return {
          citationId: `cite_${index + 1}`,
          docId: chunk.docId,
          chunkId: chunk.id || `${chunk.docId}#${chunk.chunkIndex}`,
          ...(chunk.parentChunkId !== undefined
            ? { parentChunkId: chunk.parentChunkId }
            : {}),
          version: chunk.docVersion?.trim() || 'legacy-unversioned',
          retrievalSource: chunk.retrievalSource ?? 'hybrid',
          ...(chunk.citationLabel
            ? { citationLabel: chunk.citationLabel }
            : {}),
          legacyAdapted,
        };
      },
    );

    const evidenceStatus =
      assessment.status === 'sufficient'
        ? 'sufficient'
        : assessment.status === 'partial'
          ? 'partial'
          : 'insufficient_evidence';

    return {
      sufficient: assessment.sufficient,
      evidenceStatus,
      reasonCode:
        assessment.reasonCode ??
        (assessment.sufficient ? 'complete_coverage' : 'insufficient_evidence'),
      reason: assessment.reason,
      citations,
      missingAspects: assessment.missingAspects ?? [],
    };
  }
}
