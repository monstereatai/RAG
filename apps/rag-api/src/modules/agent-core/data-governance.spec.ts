import { DataGovernanceService } from './data-governance.service';

describe('DataGovernanceService (I04)', () => {
  const service = new DataGovernanceService();

  it('inventories existing RAG parse/chunk/index/retrieve/rerank/citation pipeline without duplicating it', () => {
    const stages = service.inventoryPipeline();
    expect(stages.map((s) => s.stage)).toEqual([
      'parse',
      'chunk',
      'quality_gate',
      'index',
      'hybrid_retrieve',
      'rerank',
      'citation_verify',
    ]);
    expect(stages.every((s) => s.reused)).toBe(true);
  });

  it('enforces pre- and post-retrieval access control across tenant, project, department, owner, and lifecycle', () => {
    const pre = service.buildPreRetrievalFilter({
      tenantId: 't-1',
      userId: 'u-1',
      projectId: 'p-1',
      departmentIds: ['dept-ops'],
    });
    expect(pre).toEqual({
      tenantId: 't-1',
      projectId: 'p-1',
      departmentIds: ['dept-ops'],
      lifecycleStatus: 'effective',
      reviewStatus: 'approved',
    });

    const filtered = service.enforcePostRetrievalAccess(
      [
        {
          id: 'c-ok',
          docId: 'd-1',
          chunkIndex: 0,
          content: '有效审批文档',
          bm25Score: 1,
          cosineScore: 0.9,
          totalScore: 0.95,
          tenantId: 't-1',
          projectId: 'p-1',
          departmentIds: ['dept-ops'],
          lifecycleStatus: 'effective',
          reviewStatus: 'approved',
        },
        {
          id: 'c-other-tenant',
          docId: 'd-2',
          chunkIndex: 0,
          content: '他租户机密',
          bm25Score: 1,
          cosineScore: 0.9,
          totalScore: 0.95,
          tenantId: 't-2',
        },
        {
          id: 'c-expired',
          docId: 'd-3',
          chunkIndex: 0,
          content: '过期旧制度',
          bm25Score: 1,
          cosineScore: 0.9,
          totalScore: 0.95,
          tenantId: 't-1',
          lifecycleStatus: 'deprecated',
        },
        {
          id: 'c-dept',
          docId: 'd-4',
          chunkIndex: 0,
          content: '财务部门专属',
          bm25Score: 1,
          cosineScore: 0.9,
          totalScore: 0.95,
          tenantId: 't-1',
          departmentIds: ['dept-fin'],
        },
      ],
      {
        tenantId: 't-1',
        userId: 'u-1',
        projectId: 'p-1',
        departmentIds: ['dept-ops'],
      },
    );

    expect(filtered.allowed.map((c) => c.id)).toEqual(['c-ok']);
    expect(filtered.denied).toEqual([
      {
        chunkId: 'c-other-tenant',
        docId: 'd-2',
        reason: 'cross_tenant_denied',
      },
      {
        chunkId: 'c-expired',
        docId: 'd-3',
        reason: 'inactive_lifecycle_deprecated',
      },
      { chunkId: 'c-dept', docId: 'd-4', reason: 'department_acl_denied' },
    ]);
  });

  it('prefers authoritative business API / Text2SQL for structured business facts', () => {
    const apiRoute = service.routeKnowledgeQuery('查询昨日订单数和当前库存');
    expect(apiRoute.route).toBe('business_api');
    expect(apiRoute.preferAuthoritativeApi).toBe(true);

    const sqlRoute = service.routeKnowledgeQuery(
      '统计本月各品类 GMV 同比报表',
      {
        hasText2Sql: true,
      },
    );
    expect(sqlRoute.route).toBe('text2sql');

    const ragRoute = service.routeKnowledgeQuery('产研审批流程规范是什么？');
    expect(ragRoute.route).toBe('rag');
  });

  it('preserves citation provenance, supports legacy rows, and reports insufficient_evidence when ungrounded', () => {
    const empty = service.verifyAndBindCitations('开悟是什么？', []);
    expect(empty.sufficient).toBe(false);
    expect(empty.evidenceStatus).toBe('insufficient_evidence');
    expect(empty.reasonCode).toBe('no_evidence');

    const legacyBound = service.verifyAndBindCitations('开悟发布规范', [
      {
        id: 'legacy-1',
        docId: 'doc-legacy',
        chunkIndex: 0,
        content: '',
        parentContent: '开悟发布规范要求提交前通过全量单测与代码评审。',
        bm25Score: 1,
        cosineScore: 0.85,
        totalScore: 0.9,
        retrievalSource: 'bm25',
      },
    ]);

    expect(legacyBound.citations).toEqual([
      {
        citationId: 'cite_1',
        docId: 'doc-legacy',
        chunkId: 'legacy-1',
        version: 'legacy-unversioned',
        retrievalSource: 'bm25',
        legacyAdapted: true,
      },
    ]);
  });
});
