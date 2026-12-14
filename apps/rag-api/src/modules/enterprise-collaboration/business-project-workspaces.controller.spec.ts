import { BadRequestException } from '@nestjs/common';
import { BusinessProjectsController } from './enterprise-collaboration.controller';

describe('BusinessProjectsController Workspace associations', () => {
  const actor = { tenantId: 'tenant-a', userId: 'user-a' };

  function createController() {
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = {
      listWorkspaceLinks: jest
        .fn()
        .mockResolvedValue({ items: [], nextCursor: null }),
      linkWorkspace: jest.fn().mockResolvedValue({
        workspaceId: '11111111-1111-4111-8111-111111111111',
      }),
      unlinkWorkspace: jest.fn().mockResolvedValue({ deleted: true }),
    };
    return {
      controller: new BusinessProjectsController(
        access as never,
        projects as never,
        {} as never,
      ),
      access,
      projects,
    };
  }

  it('lists a bounded association page for the authenticated tenant user', async () => {
    const { controller, projects } = createController();

    await controller.workspaceLinks({ userId: actor.userId } as never, {
      cursor: '11111111-1111-4111-8111-111111111111',
      projectId: 'project-a',
      limit: '25',
    });

    expect(projects.listWorkspaceLinks).toHaveBeenCalledWith(actor, {
      cursor: '11111111-1111-4111-8111-111111111111',
      projectId: 'project-a',
      limit: 25,
    });
  });

  it('validates workspace ids before project association writes', async () => {
    const { controller, projects } = createController();

    await expect(
      controller.linkWorkspace(
        { userId: actor.userId } as never,
        'project-a',
        '/Users/private/repo',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(projects.linkWorkspace).not.toHaveBeenCalled();
  });

  it('allows an authenticated owner to remove a stale link without project access', async () => {
    const { controller, projects } = createController();
    const workspaceId = '11111111-1111-4111-8111-111111111111';

    await expect(
      controller.unlinkWorkspace(
        { userId: actor.userId } as never,
        workspaceId,
      ),
    ).resolves.toEqual({ deleted: true });
    expect(projects.unlinkWorkspace).toHaveBeenCalledWith(actor, workspaceId);
  });
});
