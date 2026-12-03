import { ConfigService } from '@nestjs/config';
import { MilvusVectorStoreProvider } from './milvus.vector-store';

describe('Milvus description search ACL', () => {
  it('pushes tenant and bounded document ACL batches into vector search', async () => {
    const readFilterDocIds = (filter: string | undefined): string[] => {
      const match = /doc_id in (\[.*\])/.exec(filter ?? '');
      return match ? (JSON.parse(match[1]) as string[]) : [];
    };
    const search = jest.fn((request: { filter?: string }) => {
      const docId = readFilterDocIds(request.filter).at(-1);
      return Promise.resolve({
        results: docId
          ? [
              {
                id: `description-${docId}`,
                doc_id: docId,
                tenant_id: 'tenant-1',
                user_id: 'owner',
                content: 'description',
                score: Number(docId.split('-').at(-1)),
              },
            ]
          : [],
      });
    });
    const store = new MilvusVectorStoreProvider({
      get: () => undefined,
    } as unknown as ConfigService);
    Object.assign(store, { client: { search } });
    const allowedDocIds = new Set(
      Array.from({ length: 205 }, (_, index) => `doc-${index}`),
    );

    const results = await store.searchDescriptions([0.1], {
      tenantId: 'tenant-1',
      topK: 2,
      allowedDocIds,
    });

    expect(search).toHaveBeenCalledTimes(2);
    for (const [request] of search.mock.calls) {
      expect(request.filter).toContain('tenant_id == "tenant-1"');
      const filteredDocIds = readFilterDocIds(request.filter);
      expect(filteredDocIds.length).toBeGreaterThan(0);
      expect(filteredDocIds.length).toBeLessThanOrEqual(200);
      expect(filteredDocIds.every((docId) => allowedDocIds.has(docId))).toBe(
        true,
      );
    }
    expect(results.map((hit) => hit.docId)).toEqual(['doc-204', 'doc-199']);
  });

  it('uses one bounded over-fetch for large ACL sets and filters returned hits', async () => {
    const search = jest.fn().mockResolvedValue({
      results: [
        {
          id: 'authorized',
          doc_id: 'allowed-0',
          tenant_id: 'tenant-1',
          user_id: 'owner',
          content: 'authorized',
          score: 0.8,
        },
        {
          id: 'denied',
          doc_id: 'denied-0',
          tenant_id: 'tenant-1',
          user_id: 'other',
          content: 'denied',
          score: 0.99,
        },
        {
          id: 'cross-tenant',
          doc_id: 'allowed-0',
          tenant_id: 'tenant-2',
          user_id: 'other',
          content: 'cross tenant',
          score: 0.98,
        },
      ],
    });
    const store = new MilvusVectorStoreProvider({
      get: () => undefined,
    } as unknown as ConfigService);
    Object.assign(store, { client: { search } });
    const allowedDocIds = new Set(
      Array.from({ length: 1_001 }, (_, index) => `allowed-${index}`),
    );

    const results = await store.searchDescriptions([0.1], {
      tenantId: 'tenant-1',
      topK: 5,
      allowedDocIds,
    });

    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toMatchObject({
      limit: 15,
      filter: 'tenant_id == "tenant-1"',
    });
    expect(results.map((hit) => hit.id)).toEqual(['authorized']);
  });

  it('does not query Milvus for an empty document ACL', async () => {
    const search = jest.fn();
    const store = new MilvusVectorStoreProvider({
      get: () => undefined,
    } as unknown as ConfigService);
    Object.assign(store, { client: { search } });

    await expect(
      store.searchDescriptions([0.1], {
        tenantId: 'tenant-1',
        topK: 5,
        allowedDocIds: new Set(),
      }),
    ).resolves.toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});
