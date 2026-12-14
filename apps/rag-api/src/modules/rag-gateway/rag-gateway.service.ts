import { ProjectKnowledgeService } from '../enterprise-collaboration/project-knowledge.service';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  RAG_RETRIEVAL_CAPABILITY,
  type RagRetrievalCapability,
} from '../../rag/contracts/rag-capabilities';
import { BusinessProjectsService } from '../enterprise-collaboration/business-projects.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from '../enterprise-collaboration/collaboration-access.service';
import { SkillsService } from '../skills/skills.service';
import {
  RagContextDto,
  RagProjectSearchDto,
  RagSearchDto,
} from './rag-gateway.dto';

const PROJECT_SEARCH_PAGE_SIZE = 8;
const PROJECT_SEARCH_RESULT_LIMIT = 2;
const PROJECT_SEARCH_CONCURRENCY = 3;

type ProjectKnowledgeHit = {
  id: string;
  projectId: string;
  projectName: string;
  docId: string;
  chunkId: string;
  content: string;
  truncated: boolean;
  headingPath?: string;
  score: number;
};

async function mapConcurrentSettled<T, R>(
  items: readonly T[],
  concurrency: number,
  work: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  let nextIndex = 0;
  const results = new Map<number, PromiseSettledResult<R>>();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (true) {
        const index = nextIndex++;
        const item = items[index];
        if (item === undefined) return;
        try {
          results.set(index, {
            status: 'fulfilled',
            value: await work(item),
          });
        } catch (reason) {
          results.set(index, {
            status: 'rejected',
            reason:
              reason instanceof Error ? reason : new Error(String(reason)),
          });
        }
      }
    }),
  );
  return items.map((_, index) => results.get(index)!);
}

@Injectable()
export class RagGatewayService {
  constructor(
    @Inject(RAG_RETRIEVAL_CAPABILITY)
    private readonly ragService: RagRetrievalCapability,
    private readonly skillsService: SkillsService,
    private readonly projects: BusinessProjectsService,
    private readonly collaborationAccess: CollaborationAccessService,
    private readonly knowledge: ProjectKnowledgeService,
  ) {}

  async search(input: RagSearchDto, userId: string, tenantId?: string) {
    const limit = input.limit ?? 5;
    const projectId = input.projectId?.trim();
    const kb = input.knowledgeBaseId?.trim();
    if (input.knowledgeBaseId !== undefined && (!kb || !projectId))
      throw new BadRequestException('知识库检索需要有效的项目和知识库 ID');
    if (input.projectId !== undefined && !projectId) {
      throw new BadRequestException('projectId 不能为空');
    }
    const resolvedTenantId = tenantId?.trim();
    if (projectId && !resolvedTenantId) {
      throw new ForbiddenException('企业项目检索需要租户上下文');
    }
    if (projectId) {
      await this.collaborationAccess.requireTenantMember(
        resolvedTenantId!,
        userId,
      );
      const actor: CollaborationActor = {
        userId,
        tenantId: resolvedTenantId!,
      };
      const { project } = await this.projects.detailWithMember(
        actor,
        projectId,
      );
      if (project.status !== 'active') {
        throw new ForbiddenException('已归档项目不可用于知识检索');
      }
    }
    const knowledgeBaseDocIds =
      kb && projectId && resolvedTenantId
        ? await this.knowledge.linkedDocIds(
            { userId, tenantId: resolvedTenantId },
            projectId,
            kb,
          )
        : undefined;
    const [retrieval, reviewedEvidence] = await Promise.all([
      this.ragService.retrieveDetailed(
        input.query,
        {
          tenantId,
          ...(knowledgeBaseDocIds ? { knowledgeBaseDocIds } : {}),
          ...(projectId ? { scope: { projectId } } : {}),
        },
        userId,
      ),
      // Reviewed corrections are tenant-scoped and do not carry project metadata.
      // Exclude them from project-scoped requests until their ACL model supports project scope.
      projectId
        ? Promise.resolve([])
        : this.ragService.retrieveReviewedEvidence(
            input.query,
            2,
            userId,
            tenantId,
          ),
    ]);
    const visible =
      kb && projectId && resolvedTenantId
        ? await this.knowledge.visibleChunks(
            { userId, tenantId: resolvedTenantId },
            projectId,
            kb,
            retrieval.chunks,
          )
        : undefined;
    const retrievedChunks = visible
      ? retrieval.chunks.filter((chunk) => visible.has(chunk.id))
      : retrieval.chunks;
    const chunks = [...reviewedEvidence, ...retrievedChunks];
    const selectedChunks = chunks.slice(0, limit);
    const assessment =
      selectedChunks.length > 0
        ? this.ragService.assessRetrievedChunks(input.query, selectedChunks)
        : {
            sufficient: false,
            reason: 'RAG 没有检索到候选片段',
          };
    const results = selectedChunks.map((chunk) => ({
      id: chunk.id,
      chunkId: chunk.id,
      docId: chunk.docId,
      content: chunk.content,
      chunkIndex: chunk.chunkIndex,
      headingPath: chunk.headingPath,
      sourceAuthority: chunk.sourceAuthority,
      bm25Score: chunk.bm25Score,
      cosineScore: chunk.cosineScore,
      totalScore: chunk.totalScore,
      score: chunk.totalScore,
      // 溯源补强（只增不改）：rerank 实际生效时才携带 rerankScore
      ...(chunk.rerankScore === undefined
        ? {}
        : { rerankScore: chunk.rerankScore }),
      retrievalSource: chunk.retrievalSource,
      contextRole: chunk.contextRole,
    }));

    return {
      query: input.query,
      topK: limit,
      status: assessment.sufficient ? 'ok' : 'insufficient_context',
      retrievalSufficient: assessment.sufficient,
      retrievalReason: assessment.reason,
      // 溯源补强（只增不改）：向量候选来源与重排标记，便于观测 ES kNN 降级与 rerank 生效情况
      vectorSource: retrieval.vectorSource ?? 'none',
      rerankApplied: retrieval.rerankApplied ?? false,
      results,
      chunks: results,
    };
  }

  async searchProjects(
    input: RagProjectSearchDto,
    userId: string,
    tenantId?: string,
  ) {
    const query = input.query.trim();
    if (query.length < 2 || query.length > 160) {
      throw new BadRequestException('搜索内容长度必须为 2 至 160 个字符');
    }
    const cursor = input.cursor?.trim();
    if (input.cursor !== undefined && !cursor) {
      throw new BadRequestException('项目游标不能为空');
    }
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new ForbiddenException('跨项目知识搜索需要租户上下文');
    }
    await this.collaborationAccess.requireTenantMember(
      resolvedTenantId,
      userId,
    );
    const actor: CollaborationActor = {
      userId,
      tenantId: resolvedTenantId,
    };
    const projectPage = await this.projects.listActiveKnowledgeSearchProjects(
      actor,
      cursor,
      PROJECT_SEARCH_PAGE_SIZE,
    );
    const searches = await mapConcurrentSettled(
      projectPage.items,
      PROJECT_SEARCH_CONCURRENCY,
      (project) =>
        this.search(
          {
            query,
            projectId: project.id,
            limit: PROJECT_SEARCH_RESULT_LIMIT,
          },
          userId,
          resolvedTenantId,
        ),
    );
    const items: ProjectKnowledgeHit[] = [];
    let unavailableProjectCount = 0;
    searches.forEach((search, index) => {
      const project = projectPage.items[index];
      if (!project || search.status === 'rejected') {
        unavailableProjectCount += 1;
        return;
      }
      search.value.results.forEach((hit) => {
        if (
          typeof hit.docId !== 'string' ||
          typeof hit.chunkId !== 'string' ||
          typeof hit.content !== 'string'
        ) {
          return;
        }
        items.push({
          id: `${project.id}:${hit.chunkId}`,
          projectId: project.id,
          projectName: project.name,
          docId: hit.docId,
          chunkId: hit.chunkId,
          content: hit.content.slice(0, 600),
          truncated: hit.content.length > 600,
          ...(typeof hit.headingPath === 'string'
            ? { headingPath: hit.headingPath }
            : {}),
          score: typeof hit.score === 'number' ? hit.score : 0,
        });
      });
    });
    items.sort(
      (left, right) =>
        right.score - left.score ||
        left.projectId.localeCompare(right.projectId) ||
        left.docId.localeCompare(right.docId) ||
        left.chunkId.localeCompare(right.chunkId),
    );
    return {
      query,
      items,
      nextCursor: projectPage.nextCursor,
      hasMore: projectPage.nextCursor !== null,
      unavailableProjectCount,
    };
  }

  async context(input: RagContextDto, userId: string, tenantId?: string) {
    const search = await this.search(
      {
        query: input.task,
        limit: input.limit ?? 5,
        projectId: input.projectId,
      },
      userId,
      tenantId,
    );
    const matchedSkills = input.matchSkill
      ? await this.skillsService.match(input.task, input.skillLimit ?? 3)
      : undefined;

    return {
      task: input.task,
      status: search.status,
      retrievalSufficient: search.retrievalSufficient,
      retrievalReason: search.retrievalReason,
      knowledge: search.results,
      matchedSkills,
      citations: search.results.map((chunk, index) => ({
        id: index + 1,
        docId: chunk.docId,
        chunkId: chunk.chunkId,
        score: chunk.totalScore,
      })),
      codingGuidance: {
        assumptions: [
          'Use retrieved knowledge as evidence, not as automatic code changes.',
        ],
        constraints: [
          'Do not modify .env, CI/CD, database schema, migrations, or production deployment configuration without explicit confirmation.',
          'Return insufficient_context instead of fabricating unsupported conclusions.',
        ],
        likelyFiles: input.includeRoadmap ? ['ROADMAP.md'] : [],
        validationCommands: ['backend npm run build', 'rag-cli pnpm run build'],
      },
      riskFlags: [
        'Production keys, real data, database migrations, and deployment changes require explicit confirmation.',
      ],
    };
  }
}
