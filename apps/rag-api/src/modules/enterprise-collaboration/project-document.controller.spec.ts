import { BusinessProjectsController } from './enterprise-collaboration.controller';

describe('BusinessProjectsController project document route', () => {
  const actor = { tenantId: 'tenant-a', userId: 'user-a' };
  const user = { tenantId: actor.tenantId, userId: actor.userId };

  it('authenticates and validates the project document catalogue query', async () => {
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = {
      projectDocuments: jest
        .fn()
        .mockResolvedValue({ items: [], nextCursor: null }),
    };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await expect(
      controller.projectDocuments(user as never, ' project-a ', 'doc-a', '12'),
    ).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(access.authenticate).toHaveBeenCalledWith(user);
    expect(projects.projectDocuments).toHaveBeenCalledWith(actor, 'project-a', {
      cursor: 'doc-a',
      limit: 12,
    });
  });

  it('rejects invalid catalogue filters before accessing project documents', async () => {
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = { projectDocuments: jest.fn() };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await expect(
      controller.projectDocuments(user as never, 'project-a', '../bad', '101'),
    ).rejects.toThrow();
    expect(projects.projectDocuments).not.toHaveBeenCalled();
  });

  it('authenticates the caller and forwards validated project and document IDs', async () => {
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = {
      projectDocument: jest.fn().mockResolvedValue({ docId: 'doc-a' }),
    };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await expect(
      controller.projectDocument(
        user as never,
        ' project-a ',
        'doc-a',
        'eyJjdXJzb3IiOnRydWV9',
      ),
    ).resolves.toEqual({ docId: 'doc-a' });
    expect(access.authenticate).toHaveBeenCalledWith(user);
    expect(projects.projectDocument).toHaveBeenCalledWith(
      actor,
      'project-a',
      'doc-a',
      'eyJjdXJzb3IiOnRydWV9',
    );
  });

  it('rejects an empty document ID before accessing the project service', async () => {
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = { projectDocument: jest.fn() };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await expect(
      controller.projectDocument(user as never, 'project-a', ' '),
    ).rejects.toThrow();
    expect(projects.projectDocument).not.toHaveBeenCalled();
  });

  it('rejects malformed preview cursors before accessing the project service', async () => {
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = { projectDocument: jest.fn() };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await expect(
      controller.projectDocument(user as never, 'project-a', 'doc-a', '../bad'),
    ).rejects.toThrow();
    expect(projects.projectDocument).not.toHaveBeenCalled();
  });
});
