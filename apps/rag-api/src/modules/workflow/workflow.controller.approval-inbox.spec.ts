import { BadRequestException } from '@nestjs/common';
import { WorkflowController } from './workflow.controller';

describe('WorkflowController production approval inbox', () => {
  function controllerFor() {
    const listProjectPendingApprovals = jest.fn().mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    const controller = new WorkflowController(
      { listProjectPendingApprovals } as never,
      {} as never,
      {} as never,
    );
    return { controller, listProjectPendingApprovals };
  }

  it('validates paging input and forwards the authenticated tenant actor', async () => {
    const { controller, listProjectPendingApprovals } = controllerFor();
    const user = { userId: 'editor-1', tenantId: 'tenant-1' } as never;

    await controller.listProductionApprovals(user, {
      cursor: 'thread-cursor',
      limit: '12',
    });

    expect(listProjectPendingApprovals).toHaveBeenCalledWith(
      'editor-1',
      'tenant-1',
      { cursor: 'thread-cursor', limit: 12 },
    );
  });

  it('rejects an invalid limit before invoking the workflow service', () => {
    const { controller, listProjectPendingApprovals } = controllerFor();

    expect(() =>
      controller.listProductionApprovals(
        { userId: 'editor-1', tenantId: 'tenant-1' } as never,
        { limit: '1000' },
      ),
    ).toThrow(BadRequestException);
    expect(listProjectPendingApprovals).not.toHaveBeenCalled();
  });
});
