import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { FindManyOptions } from 'typeorm';
import { DocumentMetaEntity } from '../../providers/db/entities/document-meta.entity';
import { BusinessProjectsService } from './business-projects.service';

describe('BusinessProjectsService project documents', () => {
  const actor = { tenantId: 'tenant-a', userId: 'user-a' };
  const project = {
    id: 'project-a',
    tenantId: actor.tenantId,
    status: 'active',
  };
  const documents = [
    {
      docId: 'doc-a',
      filename: 'policy.md',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      title: 'Policy',
      summary: 'Refunds',
      docVersion: 'v2',
      sourceAuthority: 'official',
      reviewStatus: 'approved',
      lifecycleStatus: 'effective',
      chunkCount: 4,
    },
    {
      docId: 'doc-b',
      filename: 'private.md',
      createdAt: new Date('2026-01-02T00:00:00Z'),
      title: 'Private',
      summary: null,
      docVersion: null,
      sourceAuthority: 'normal',
      reviewStatus: 'approved',
      lifecycleStatus: 'effective',
      chunkCount: 2,
    },
    {
      docId: 'doc-c',
      filename: 'roadmap.md',
      createdAt: new Date('2026-01-03T00:00:00Z'),
      title: 'Roadmap',
      summary: 'Plans',
      docVersion: 'v1',
      sourceAuthority: 'normal',
      reviewStatus: 'pending_review',
      lifecycleStatus: 'draft',
      chunkCount: 1,
    },
  ];

  function makeService(
    rows = documents,
    allowed = new Set(['doc-a', 'doc-c']),
  ) {
    const repository = {
      find: jest.fn((options: FindManyOptions<DocumentMetaEntity>) => {
        void options;
        return Promise.resolve(rows);
      }),
    };
    const db = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === DocumentMetaEntity) return repository;
        throw new Error('unexpected repository');
      }),
    };
    const documentPermissions = {
      getAllowedDocIds: jest.fn().mockResolvedValue(allowed),
    };
    const config = {
      get: jest
        .fn()
        .mockReturnValue('test-project-document-cursor-secret-32-bytes'),
    };
    const service = new BusinessProjectsService(
      db as never,
      {} as never,
      {} as never,
      documentPermissions as never,
      config as never,
    );
    const detailWithMember = jest
      .spyOn(service, 'detailWithMember')
      .mockResolvedValue({ project } as never);
    return { service, repository, documentPermissions, detailWithMember };
  }

  it('returns only actor-authorized metadata and advances by the scanned row', async () => {
    const { service, repository, documentPermissions, detailWithMember } =
      makeService();

    const page = await service.projectDocuments(actor, project.id, {
      limit: 1,
    });
    expect(page.items).toEqual([
      {
        docId: 'doc-a',
        filename: 'policy.md',
        createdAt: '2026-01-01T00:00:00.000Z',
        title: 'Policy',
        summary: 'Refunds',
        docVersion: 'v2',
        sourceAuthority: 'official',
        reviewStatus: 'approved',
        lifecycleStatus: 'effective',
        chunkCount: 4,
      },
    ]);
    expect(page.nextCursor).toBeTruthy();
    expect(page.nextCursor).not.toBe('doc-a');
    expect(detailWithMember).toHaveBeenCalledWith(actor, project.id);
    const query = repository.find.mock.calls[0]?.[0];
    expect(query?.where).toMatchObject({
      tenantId: actor.tenantId,
      projectId: project.id,
    });
    expect(query?.order).toEqual({ docId: 'ASC' });
    expect(query?.take).toBe(200);
    expect(documentPermissions.getAllowedDocIds).toHaveBeenCalledWith(
      actor.userId,
      [],
      [],
      actor.tenantId,
      false,
      project.id,
    );
  });

  it('uses a validated cursor and returns the final accessible page without a cursor', async () => {
    const { service, repository } = makeService();
    const firstPage = await service.projectDocuments(actor, project.id, {
      limit: 1,
    });
    repository.find.mockImplementationOnce((options) => {
      void options;
      return Promise.resolve([documents[2]]);
    });
    await expect(
      service.projectDocuments(actor, project.id, {
        cursor: firstPage.nextCursor ?? undefined,
        limit: 2,
      }),
    ).resolves.toMatchObject({
      items: [{ docId: 'doc-c' }],
      nextCursor: null,
    });
    const query = repository.find.mock.calls[1]?.[0];
    expect(query?.where).toHaveProperty('docId');
  });

  it('rejects a tampered encrypted cursor before querying documents', async () => {
    const { service, repository } = makeService();
    const page = await service.projectDocuments(actor, project.id, {
      limit: 1,
    });
    const cursor = page.nextCursor;
    if (!cursor) throw new Error('expected a continuation cursor');
    repository.find.mockClear();
    const tamperIndex = Math.floor(cursor.length / 2);
    const replacement = cursor[tamperIndex] === 'A' ? 'B' : 'A';

    await expect(
      service.projectDocuments(actor, project.id, {
        cursor: `${cursor.slice(0, tamperIndex)}${replacement}${cursor.slice(tamperIndex + 1)}`,
        limit: 1,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.find).not.toHaveBeenCalled();
  });

  it('rejects cursor reuse across project and tenant scopes', async () => {
    const { service, repository } = makeService();
    const firstPage = await service.projectDocuments(actor, project.id, {
      limit: 1,
    });
    const cursor = firstPage.nextCursor;
    if (!cursor) throw new Error('expected a continuation cursor');
    repository.find.mockClear();

    await expect(
      service.projectDocuments(actor, 'project-b', { cursor, limit: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.projectDocuments({ ...actor, tenantId: 'tenant-b' }, project.id, {
        cursor,
        limit: 1,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.find).not.toHaveBeenCalled();
  });

  it('rejects archived projects before reading document metadata', async () => {
    const { service, repository } = makeService();
    jest.spyOn(service, 'detailWithMember').mockResolvedValue({
      project: { ...project, status: 'archived' },
    } as never);

    await expect(
      service.projectDocuments(actor, project.id, { limit: 20 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.find).not.toHaveBeenCalled();
  });
});
