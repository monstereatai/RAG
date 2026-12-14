import type { RagRetrievalCapability } from '../../rag/contracts/rag-capabilities';
import type { RetrieveOptions } from '../../rag/contracts/rag-types';
import { CollaborationAccessService } from '../enterprise-collaboration/collaboration-access.service';
import { BusinessProjectsService } from '../enterprise-collaboration/business-projects.service';
import { SkillsService } from '../skills/skills.service';
import { RagGatewayService } from './rag-gateway.service';

describe('RagGatewayService', () => {
  const chunk = {
    id: 'chunk-1',
    docId: 'doc-1',
    content: 'NestJS 模块说明',
    chunkIndex: 0,
    totalScore: 0.12,
  };

  function createService(sufficient: boolean, reason: string) {
    const ragService = {
      retrieveDetailed: jest.fn().mockResolvedValue({
        chunks: [chunk],
        diagnostics: {},
        profile: {},
        vectorSource: 'milvus',
        rerankApplied: false,
      }),
      retrieveReviewedEvidence: jest.fn().mockResolvedValue([]),
      assessRetrievedChunks: jest.fn().mockReturnValue({ sufficient, reason }),
    };
    const skillsService = {
      match: jest.fn().mockResolvedValue([]),
    };
    const projects = {
      detailWithMember: jest.fn().mockResolvedValue({
        project: { id: 'project-1', status: 'active' },
        member: { role: 'member' },
      }),
      listActiveKnowledgeSearchProjects: jest.fn().mockResolvedValue({
        items: [{ id: 'project-1', name: '研发项目' }],
        nextCursor: null,
      }),
    };
    const collaborationAccess = {
      requireTenantMember: jest.fn().mockResolvedValue(undefined),
    };

    const knowledge = {
      linkedDocIds: jest.fn().mockResolvedValue(new Set([chunk.docId])),
      visibleChunks: jest.fn().mockResolvedValue(new Set()),
    };
    return {
      knowledge,
      service: new RagGatewayService(
        ragService as unknown as RagRetrievalCapability,
        skillsService as unknown as SkillsService,
        projects as unknown as BusinessProjectsService,
        collaborationAccess as unknown as CollaborationAccessService,
        knowledge as never,
      ),
      ragService,
      projects,
      collaborationAccess,
    };
  }

  it('requires a project for KB searches and never falls back to unlinked chunks', async () => {
    const { service, knowledge, ragService } = createService(true, 'ok');
    const input = { query: '项目规则', knowledgeBaseId: 'kb' };
    await expect(service.search(input, 'u', 't')).rejects.toThrow(
      '知识库检索需要',
    );
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
    const scoped = { ...input, projectId: 'p' };
    expect((await service.search(scoped, 'u', 't')).results).toEqual([]);
    expect(ragService.retrieveDetailed).toHaveBeenCalledWith(
      input.query,
      expect.objectContaining({ knowledgeBaseDocIds: new Set([chunk.docId]) }),
      'u',
    );
    knowledge.visibleChunks.mockResolvedValue(new Set([chunk.id]));
    expect((await service.search(scoped, 'u', 't')).results).toHaveLength(1);
  });

  it('marks low-relevance candidates as insufficient context', async () => {
    const { service, ragService } = createService(
      false,
      '候选片段与问题缺少有效语义关联',
    );

    const result = await service.search(
      { query: '韦水春是谁', limit: 5 },
      'user-1',
    );

    expect(ragService.assessRetrievedChunks).toHaveBeenCalledWith(
      '韦水春是谁',
      [chunk],
    );
    expect(result.status).toBe('insufficient_context');
    expect(result.retrievalSufficient).toBe(false);
    expect(result.retrievalReason).toBe('候选片段与问题缺少有效语义关联');
    expect(result.results).toHaveLength(1);
  });

  it('marks relevant candidates as successful retrieval', async () => {
    const { service } = createService(true, '候选片段通过检索质量门禁');

    const result = await service.search(
      { query: 'NestJS 模块是什么', limit: 5 },
      'user-1',
    );

    expect(result.status).toBe('ok');
    expect(result.retrievalSufficient).toBe(true);
  });

  it('exposes reviewed correction evidence to search clients', async () => {
    const reviewedChunk = {
      ...chunk,
      id: 'reviewed-bad-case:case-1',
      docId: 'reviewed-bad-case:case-1',
      content:
        '已审核问题：韦水春是谁\n正确处理标准：韦水春是临床病理工作人员。',
      totalScore: 1,
      sourceAuthority: 'reviewed_bad_case',
    };
    const { service, ragService } = createService(true, '命中已审核纠错证据');
    ragService.retrieveReviewedEvidence.mockResolvedValue([reviewedChunk]);

    const result = await service.search(
      { query: '韦水春是谁', limit: 5 },
      'user-1',
    );

    expect(result.status).toBe('ok');
    expect(result.results[0]?.sourceAuthority).toBe('reviewed_bad_case');
    expect(result.results[0]?.content).toContain('韦水春');
  });

  it('validates project membership and scopes retrieval to the project', async () => {
    const { service, ragService, projects, collaborationAccess } =
      createService(true, '项目内命中知识');

    const result = await service.search(
      { query: '项目规则', projectId: 'project-1' },
      'user-1',
      'tenant-1',
    );

    expect(projects.detailWithMember).toHaveBeenCalledWith(
      { userId: 'user-1', tenantId: 'tenant-1' },
      'project-1',
    );
    expect(collaborationAccess.requireTenantMember).toHaveBeenCalledWith(
      'tenant-1',
      'user-1',
    );
    expect(ragService.retrieveDetailed).toHaveBeenCalledWith(
      '项目规则',
      { tenantId: 'tenant-1', scope: { projectId: 'project-1' } },
      'user-1',
    );
    expect(ragService.retrieveReviewedEvidence).not.toHaveBeenCalled();
    expect(result.status).toBe('ok');
  });

  it('does not retrieve when project membership validation fails', async () => {
    const { service, ragService, projects } = createService(
      true,
      '项目内命中知识',
    );
    projects.detailWithMember.mockRejectedValue(
      new Error('project inaccessible'),
    );

    await expect(
      service.search(
        { query: '项目规则', projectId: 'foreign-project' },
        'user-1',
        'tenant-1',
      ),
    ).rejects.toThrow('project inaccessible');
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
  });

  it('does not retrieve for an archived project', async () => {
    const { service, ragService, projects } = createService(
      true,
      '项目内命中知识',
    );
    projects.detailWithMember.mockResolvedValue({
      project: { id: 'project-1', status: 'archived' },
      member: { role: 'member' },
    });

    await expect(
      service.search(
        { query: '项目规则', projectId: 'project-1' },
        'user-1',
        'tenant-1',
      ),
    ).rejects.toThrow('已归档项目不可用于知识检索');
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
  });

  it('does not resolve a project for an inactive tenant member', async () => {
    const { service, ragService, projects, collaborationAccess } =
      createService(true, '项目内命中知识');
    collaborationAccess.requireTenantMember.mockRejectedValue(
      new Error('tenant membership inactive'),
    );

    await expect(
      service.search(
        { query: '项目规则', projectId: 'project-1' },
        'user-1',
        'tenant-1',
      ),
    ).rejects.toThrow('tenant membership inactive');
    expect(projects.detailWithMember).not.toHaveBeenCalled();
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
  });

  it('requires an authenticated tenant before resolving an enterprise project', async () => {
    const { service, ragService, projects } = createService(
      true,
      '项目内命中知识',
    );

    await expect(
      service.search({ query: '项目规则', projectId: 'project-1' }, 'user-1'),
    ).rejects.toThrow('企业项目检索需要租户上下文');
    expect(projects.detailWithMember).not.toHaveBeenCalled();
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
  });

  it('rejects an empty project scope instead of broadening the search', async () => {
    const { service, ragService, projects } = createService(
      true,
      '项目内命中知识',
    );

    await expect(
      service.search(
        { query: '项目规则', projectId: '  ' },
        'user-1',
        'tenant-1',
      ),
    ).rejects.toThrow('projectId 不能为空');
    expect(projects.detailWithMember).not.toHaveBeenCalled();
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
  });

  it('searches only server-derived active member projects and returns project citations', async () => {
    const { service, ragService, projects, collaborationAccess } =
      createService(true, '项目内命中知识');

    const result = await service.searchProjects(
      { query: '项目规则' },
      'user-1',
      'tenant-1',
    );

    expect(projects.listActiveKnowledgeSearchProjects).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', userId: 'user-1' },
      undefined,
      8,
    );
    expect(collaborationAccess.requireTenantMember).toHaveBeenCalledWith(
      'tenant-1',
      'user-1',
    );
    expect(projects.detailWithMember).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', userId: 'user-1' },
      'project-1',
    );
    expect(ragService.retrieveDetailed).toHaveBeenCalledWith(
      '项目规则',
      { tenantId: 'tenant-1', scope: { projectId: 'project-1' } },
      'user-1',
    );
    expect(result).toMatchObject({
      hasMore: false,
      unavailableProjectCount: 0,
      items: [
        {
          projectId: 'project-1',
          projectName: '研发项目',
          docId: 'doc-1',
          chunkId: 'chunk-1',
        },
      ],
    });
  });

  it('bounds cross-project retrieval concurrency and keeps results when one project fails', async () => {
    const { service, ragService, projects } = createService(
      true,
      '项目内命中知识',
    );
    projects.listActiveKnowledgeSearchProjects.mockResolvedValue({
      items: [
        'project-a',
        'project-b',
        'project-c',
        'project-d',
        'project-e',
      ].map((id) => ({ id, name: `项目 ${id}` })),
      nextCursor: null,
    });
    let activeSearches = 0;
    let peakSearches = 0;
    ragService.retrieveDetailed.mockImplementation(
      async (_query: string, options?: RetrieveOptions) => {
        const projectId = options?.scope?.projectId;
        activeSearches += 1;
        peakSearches = Math.max(peakSearches, activeSearches);
        await new Promise((resolve) => setTimeout(resolve, 5));
        activeSearches -= 1;
        if (projectId === 'project-c') throw new Error('retrieval unavailable');
        return {
          chunks: [
            {
              id: `chunk-${projectId}`,
              docId: `doc-${projectId}`,
              content: `来自 ${projectId} 的可访问知识`,
              chunkIndex: 0,
              totalScore: 0.8,
            },
          ],
          diagnostics: {},
          profile: {},
          vectorSource: 'milvus',
          rerankApplied: false,
        };
      },
    );

    const result = await service.searchProjects(
      { query: '项目规则' },
      'user-1',
      'tenant-1',
    );

    expect(peakSearches).toBeLessThanOrEqual(3);
    expect(ragService.retrieveDetailed).toHaveBeenCalledTimes(5);
    expect(result.unavailableProjectCount).toBe(1);
    expect(result.items.map((item) => item.projectId).sort()).toEqual([
      'project-a',
      'project-b',
      'project-d',
      'project-e',
    ]);
  });

  it('rejects broad or tenantless project search before listing projects', async () => {
    const { service, projects, ragService } = createService(
      true,
      '项目内命中知识',
    );

    await expect(
      service.searchProjects({ query: 'x' }, 'user-1', 'tenant-1'),
    ).rejects.toThrow('搜索内容长度必须为 2 至 160 个字符');
    await expect(
      service.searchProjects({ query: '项目规则' }, 'user-1'),
    ).rejects.toThrow('跨项目知识搜索需要租户上下文');
    expect(projects.listActiveKnowledgeSearchProjects).not.toHaveBeenCalled();
    expect(ragService.retrieveDetailed).not.toHaveBeenCalled();
  });

  it('passes project scope from context requests into retrieval', async () => {
    const { service, ragService } = createService(false, '范围内没有有效证据');

    await service.context(
      { task: '项目规则', projectId: 'project-1', matchSkill: false },
      'user-1',
      'tenant-1',
    );

    expect(ragService.retrieveDetailed).toHaveBeenCalledWith(
      '项目规则',
      { tenantId: 'tenant-1', scope: { projectId: 'project-1' } },
      'user-1',
    );
  });

  it('propagates retrieval assessment into context packages', async () => {
    const { service } = createService(false, '检索证据不足');

    const result = await service.context(
      { task: '韦水春是谁', limit: 5, matchSkill: false },
      'user-1',
    );

    expect(result.status).toBe('insufficient_context');
    expect(result.retrievalSufficient).toBe(false);
    expect(result.retrievalReason).toBe('检索证据不足');
  });
});
