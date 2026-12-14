import { BadRequestException } from '@nestjs/common';
import { BusinessProjectsController } from './enterprise-collaboration.controller';

describe('BusinessProjectsController workflow artifact center', () => {
  it('authenticates the employee and applies the bounded default page size', async () => {
    const actor = { tenantId: 'tenant-1', userId: 'user-1' };
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const projects = {
      listWorkflowArtifacts: jest.fn().mockResolvedValue({
        items: [],
        nextCursor: null,
      }),
    };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await controller.workflowArtifacts({} as never, {
      cursor: 'artifact-9',
      q: ' policy ',
    });

    expect(access.authenticate).toHaveBeenCalled();
    expect(projects.listWorkflowArtifacts).toHaveBeenCalledWith(actor, {
      cursor: 'artifact-9',
      q: 'policy',
      limit: 30,
    });
  });

  it('rejects invalid pagination before calling the service', async () => {
    const access = {
      authenticate: jest
        .fn()
        .mockResolvedValue({ tenantId: 'tenant-1', userId: 'user-1' }),
    };
    const projects = { listWorkflowArtifacts: jest.fn() };
    const controller = new BusinessProjectsController(
      access as never,
      projects as never,
      {} as never,
    );

    await expect(
      controller.workflowArtifacts({} as never, { limit: '101' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(projects.listWorkflowArtifacts).not.toHaveBeenCalled();
  });
});
