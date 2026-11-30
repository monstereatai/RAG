import { ContextEngineeringService } from './context-engineering.service';

describe('ContextEngineeringService (I03)', () => {
  const service = new ContextEngineeringService();
  const baseScope = {
    tenantId: 'tenant-a',
    userId: 'user-1',
    groupId: 'group-1',
    projectId: 'proj-1',
    threadId: 'thread-1',
    runId: 'run-1',
  };

  it('compresses ultra-long history within budget and keeps recent turns', () => {
    const longHistory = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? ('human' as const) : ('ai' as const),
      content: `第 ${i + 1} 轮对话内容：${'详情'.repeat(40)}`,
    }));

    const result = service.assemble({
      scope: baseScope,
      model: 'deepseek-chat',
      history: longHistory,
      budget: { totalTokens: 1024 },
    });

    expect(result.compressedTurnsCount).toBeGreaterThan(0);
    expect(result.historySummary).toContain('历史摘要');
    expect(result.recentHistory.length).toBeGreaterThan(0);
    expect(result.recentHistory.length).toBeLessThan(20);
    expect(result.budgetAllocation.usedHistoryTokens).toBeLessThanOrEqual(
      result.budgetAllocation.historyBudget,
    );
    expect(
      result.truncatedSections.some((item) => item.section === 'history'),
    ).toBe(true);
  });

  it('rejects unauthorized tools and cross-project/cross-tenant/cross-user memories', () => {
    const result = service.assemble({
      scope: baseScope,
      model: 'deepseek-chat',
      tools: [
        {
          name: 'doc_search',
          authorized: true,
          tenantId: 'tenant-a',
          projectId: 'proj-1',
        },
        { name: 'admin_delete', authorized: false, tenantId: 'tenant-a' },
        {
          name: 'other_proj_tool',
          authorized: true,
          tenantId: 'tenant-a',
          projectId: 'proj-2',
        },
      ],
      memories: [
        {
          id: 'm-ok',
          content: '项目A偏好Markdown表格',
          tenantId: 'tenant-a',
          userId: 'user-1',
          projectId: 'proj-1',
        },
        {
          id: 'm-proj-b',
          content: '项目B机密',
          tenantId: 'tenant-a',
          userId: 'user-1',
          projectId: 'proj-2',
        },
        {
          id: 'm-tenant-b',
          content: '租户B机密',
          tenantId: 'tenant-b',
          userId: 'user-1',
        },
        {
          id: 'm-user-2',
          content: '他人记忆',
          tenantId: 'tenant-a',
          userId: 'user-2',
        },
      ],
    });

    expect(result.authorizedTools).toEqual(['doc_search']);
    expect(result.rejectedTools).toEqual([
      { name: 'admin_delete', reason: 'tool_not_authorized' },
      { name: 'other_proj_tool', reason: 'cross_project_blocked' },
    ]);
    expect(result.retainedMemories.map((m) => m.id)).toEqual(['m-ok']);
    expect(result.rejectedMemories).toEqual([
      { id: 'm-proj-b', reason: 'cross_project_blocked' },
      { id: 'm-tenant-b', reason: 'cross_tenant_blocked' },
      { id: 'm-user-2', reason: 'cross_user_memory' },
    ]);
  });

  it('preserves evidence provenance, contextVersion, and truncation records on budget exhaustion', () => {
    const result = service.assemble({
      scope: baseScope,
      model: 'deepseek-chat',
      budget: { totalTokens: 512, retrievalRatio: 0.25 },
      evidence: [
        {
          id: 'ev-1',
          sourceId: 'doc-1',
          documentId: 'doc-1',
          chunkId: 'chunk-1',
          version: 'v2',
          title: '发布规范',
          content: '核心规则：上线前必须通过回归检查。',
          tenantId: 'tenant-a',
          projectId: 'proj-1',
          authorized: true,
        },
        {
          id: 'ev-2',
          sourceId: 'doc-2',
          documentId: 'doc-2',
          chunkId: 'chunk-9',
          version: 'v1',
          content: '冗余长证据：' + '段落'.repeat(300),
          tenantId: 'tenant-a',
          projectId: 'proj-1',
          authorized: true,
        },
      ],
    });

    expect(result.contextVersion).toMatch(/^ctx_[a-f0-9]{16}$/);
    expect(result.evidenceProvenance).toEqual([
      {
        id: 'ev-1',
        sourceId: 'doc-1',
        documentId: 'doc-1',
        chunkId: 'chunk-1',
        version: 'v2',
        title: '发布规范',
      },
    ]);
    expect(
      result.truncatedSections.some((item) => item.section === 'evidence'),
    ).toBe(true);
    expect(result.budgetAllocation.usedRetrievalTokens).toBeLessThanOrEqual(
      result.budgetAllocation.retrievalBudget,
    );
  });
});
