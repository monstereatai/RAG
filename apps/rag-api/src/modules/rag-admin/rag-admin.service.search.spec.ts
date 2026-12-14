import { RagAdminSearchWorkflow } from './rag-admin.service.search';

describe('管理后台全文搜索的文档范围', () => {
  const principal = { userId: 'mapped-user', tenantId: 'tenant-a' };
  function setup(ids: string[]) {
    const getAllowedDocIdsForUser = jest.fn().mockResolvedValue(new Set(ids));
    const searchDocuments = jest.fn().mockResolvedValue([{ docId: 'hidden' }]);
    const search = jest.fn().mockResolvedValue([
      { docId: 'hidden', content: 'private' },
      { docId: 'visible', content: 'public' },
    ]);
    const workflow = new RagAdminSearchWorkflow({
      documentService: { getAllowedDocIdsForUser },
      docMetaRepo: {
        find: async () => [
          {
            docId: 'visible',
            lifecycleStatus: 'effective',
            reviewStatus: 'approved',
          },
          {
            docId: 'draft',
            lifecycleStatus: 'draft',
            reviewStatus: 'approved',
          },
        ],
      },
      elasticsearchProvider: { searchDocuments, search },
    } as never);
    return { workflow, getAllowedDocIdsForUser, searchDocuments, search };
  }

  it('文档索引和分块回退均限制为可读的生效文档，筛选条件不能授予角色', async () => {
    const { workflow, getAllowedDocIdsForUser, searchDocuments, search } =
      setup(['visible', 'draft']);
    const hits = await workflow.searchDocuments('query', principal, 20, {
      role: 'other',
    });
    expect(getAllowedDocIdsForUser).toHaveBeenCalledWith(
      'mapped-user',
      'tenant-a',
      [],
      true,
      'retrieval',
    );
    for (const provider of [searchDocuments, search]) {
      expect(provider.mock.calls[0][4]).toEqual(new Set(['visible']));
    }
    expect(hits.map((hit) => hit.docId)).toEqual(['visible']);
  });

  it('无授权时不发起全库检索', async () => {
    const { workflow, searchDocuments, search } = setup([]);
    expect(await workflow.searchDocuments('query', principal)).toEqual([]);
    expect(searchDocuments).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });
});