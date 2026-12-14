import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DocumentChunkEntity } from '../../providers/db/entities/document-chunk.entity';
import { DocumentMetaEntity } from '../../providers/db/entities/document-meta.entity';
import { DocumentTaskEntity } from '../../providers/db/entities/document-task.entity';
import { BusinessProjectsService } from './business-projects.service';

describe('BusinessProjectsService project document access', () => {
  const actor = { tenantId: 'tenant-a', userId: 'user-a' };
  const project = { id: 'project-a', tenantId: actor.tenantId, status: 'active' };
  const metadata = {
    docId: 'doc-a',
    tenantId: actor.tenantId,
    projectId: project.id,
    filename: 'policy.md',
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    title: 'Refund policy',
    summary: 'Refund rules',
    docVersion: 'v3',
    sourceAuthority: 'official',
    reviewStatus: 'approved',
    chunkCount: 1,
    indexGeneration: 'generation-a',
  };

  function makeService(input?: { metadata?: typeof metadata | null; canRead?: boolean }) {
    const repository = { findOne: jest.fn().mockResolvedValue(input?.metadata === undefined ? metadata : input.metadata) };
    const chunkRepository = { find: jest.fn().mockResolvedValue([{
      id: 'chunk-a', chunkIndex: 0, content: 'Refunds are available within 30 days.',
      headingPath: '["Policy","Refunds"]', sourceStart: 10, sourceEnd: 46,
    }]) };
    const taskRepository = { findOne: jest.fn().mockResolvedValue({
      status: 'completed', stage: 'indexed', progress: 100,
      updatedAt: new Date('2026-01-02T03:05:00.000Z'),
    }) };
    const db = { getRepository: jest.fn((entity: unknown) => {
      if (entity === DocumentMetaEntity) return repository;
      if (entity === DocumentChunkEntity) return chunkRepository;
      if (entity === DocumentTaskEntity) return taskRepository;
      throw new Error('unexpected repository');
    }) };
    const documentPermissions = { canRead: jest.fn().mockResolvedValue(input?.canRead ?? true) };
    const service = new BusinessProjectsService(db as never, {} as never, {} as never, documentPermissions as never);
    jest.spyOn(service, 'detailWithMember').mockResolvedValue({ project } as never);
    return { service, repository, chunkRepository, taskRepository, documentPermissions };
  }

  it('requires an active member project and document ACL before returning metadata', async () => {
    const { service, repository, chunkRepository, taskRepository, documentPermissions } = makeService();

    await expect(service.projectDocument(actor, project.id, metadata.docId)).resolves.toEqual({
      docId: metadata.docId,
      filename: metadata.filename,
      createdAt: metadata.createdAt.toISOString(),
      docVersion: metadata.docVersion,
      sourceAuthority: metadata.sourceAuthority,
      reviewStatus: metadata.reviewStatus,
      projectId: project.id,
      summary: metadata.summary,
      metadata: { title: metadata.title },
      preview: {
        items: [{ chunkId: 'chunk-a', headingPath: 'Policy › Refunds', content: 'Refunds are available within 30 days.', sourceStart: 10, sourceEnd: 46 }],
        truncated: false,
        nextCursor: null,
      },
      ingestion: { status: 'completed', stage: 'indexed', progress: 100, updatedAt: '2026-01-02T03:05:00.000Z' },
    });
    expect(service.detailWithMember).toHaveBeenCalledWith(actor, project.id);
    expect(repository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: { docId: metadata.docId, tenantId: actor.tenantId, projectId: project.id },
    }));
    expect(documentPermissions.canRead).toHaveBeenCalledWith(metadata.docId, actor.userId, [], actor.tenantId);
    expect(chunkRepository.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ docId: metadata.docId, tenantId: actor.tenantId, projectId: project.id, indexGeneration: metadata.indexGeneration }),
      order: { chunkIndex: 'ASC', id: 'ASC' },
      skip: 0,
      take: 9,
    }));
    expect(taskRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: { docId: metadata.docId, tenantId: actor.tenantId },
    }));
  });

  it('rejects archived projects and documents outside the project scope', async () => {
    const archived = makeService();
    jest.spyOn(archived.service, 'detailWithMember').mockResolvedValue({
      project: { ...project, status: 'archived' },
    } as never);
    await expect(archived.service.projectDocument(actor, project.id, metadata.docId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(archived.repository.findOne).not.toHaveBeenCalled();

    const outsideProject = makeService({ metadata: null });
    await expect(outsideProject.service.projectDocument(actor, project.id, metadata.docId)).rejects.toBeInstanceOf(NotFoundException);
    expect(outsideProject.documentPermissions.canRead).not.toHaveBeenCalled();
  });

  it('hides a project document when its document ACL denies access', async () => {
    const { service, chunkRepository, taskRepository } = makeService({ canRead: false });
    await expect(service.projectDocument(actor, project.id, metadata.docId)).rejects.toBeInstanceOf(NotFoundException);
    expect(chunkRepository.find).not.toHaveBeenCalled();
    expect(taskRepository.findOne).not.toHaveBeenCalled();
  });

  it('bounds source preview content before returning it to the desktop', async () => {
    const { service, chunkRepository } = makeService();
    chunkRepository.find.mockResolvedValueOnce([{
      id: 'chunk-a', chunkIndex: 0, content: 'x'.repeat(9_000), headingPath: null, sourceStart: null, sourceEnd: null,
    }]);

    const result = await service.projectDocument(actor, project.id, metadata.docId);

    expect(result.preview.items[0]?.content).toHaveLength(8_000);
    expect(result.preview.truncated).toBe(true);
    expect(result.preview.nextCursor).toBeTruthy();
  });

  it('paginates large source chunks without repeating or dropping characters', async () => {
    const { service, chunkRepository } = makeService();
    const content = 'a'.repeat(7_996) + '😀' + 'b'.repeat(9_000);
    chunkRepository.find.mockResolvedValue([{
      id: 'chunk-a', chunkIndex: 0, content, headingPath: null, sourceStart: null, sourceEnd: null,
    }]);

    const first = await service.projectDocument(actor, project.id, metadata.docId);
    expect(first.preview.items[0]?.content).toBe('a'.repeat(7_996) + '😀');
    expect(Buffer.byteLength(first.preview.items[0]?.content ?? '', 'utf8')).toBe(8_000);
    expect(first.preview.nextCursor).toBeTruthy();

    const second = await service.projectDocument(actor, project.id, metadata.docId, first.preview.nextCursor!);
    expect(second.preview.items[0]?.content).toBe('b'.repeat(8_000));
    expect(Buffer.byteLength(second.preview.items[0]?.content ?? '', 'utf8')).toBe(8_000);
    expect(second.preview.nextCursor).toBeTruthy();

    const third = await service.projectDocument(actor, project.id, metadata.docId, second.preview.nextCursor!);
    expect(third.preview.items[0]?.content).toBe('b'.repeat(1_000));
    expect(third.preview.nextCursor).toBeNull();
    expect(first.preview.items[0]!.content + second.preview.items[0]!.content + third.preview.items[0]!.content)
      .toBe(content);
  });

  it('paginates beyond the bounded chunk window in deterministic order', async () => {
    const { service, repository, chunkRepository } = makeService();
    repository.findOne.mockResolvedValue({ ...metadata, chunkCount: 9 });
    const chunks = Array.from({ length: 9 }, (_, chunkIndex) => ({
      id: `chunk-${chunkIndex}`,
      chunkIndex,
      content: `content-${chunkIndex}`,
      headingPath: null,
      sourceStart: null,
      sourceEnd: null,
    }));
    chunkRepository.find.mockResolvedValueOnce(chunks).mockResolvedValueOnce([chunks[8]]);

    const first = await service.projectDocument(actor, project.id, metadata.docId);
    expect(first.preview.items.map(item => item.chunkId)).toEqual(
      chunks.slice(0, 8).map(chunk => chunk.id),
    );
    expect(first.preview.nextCursor).toBeTruthy();

    const second = await service.projectDocument(actor, project.id, metadata.docId, first.preview.nextCursor!);
    expect(second.preview.items.map(item => item.chunkId)).toEqual(['chunk-8']);
    expect(second.preview.nextCursor).toBeNull();
    expect(chunkRepository.find).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 8, take: 9 }));
  });

  it('rejects a preview cursor after the document index generation changes', async () => {
    const { service, chunkRepository } = makeService();
    chunkRepository.find.mockResolvedValueOnce([{
      id: 'chunk-a', chunkIndex: 0, content: 'x'.repeat(9_000), headingPath: null, sourceStart: null, sourceEnd: null,
    }]);
    const first = await service.projectDocument(actor, project.id, metadata.docId);
    const changedService = makeService();
    jest.spyOn(changedService.service, 'detailWithMember').mockResolvedValue({ project } as never);
    changedService.repository.findOne.mockResolvedValue({ ...metadata, indexGeneration: 'generation-b' });

    await expect(changedService.service.projectDocument(actor, project.id, metadata.docId, first.preview.nextCursor!))
      .rejects.toThrow('文档已重新入库');
    expect(changedService.chunkRepository.find).not.toHaveBeenCalled();
  });
});
