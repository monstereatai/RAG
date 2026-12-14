import { BadRequestException } from '@nestjs/common';
import { CollaborationSearchController } from './enterprise-collaboration.controller';

describe('CollaborationSearchController', () => {
  it('authenticates the actor and validates the bounded message query', async () => {
    const actor = { tenantId: 'tenant-1', userId: 'employee-1' };
    const access = { authenticate: jest.fn().mockResolvedValue(actor) };
    const groups = { searchMessages: jest.fn().mockResolvedValue([]) };
    const projects = {
      searchWorkflowTasks: jest
        .fn()
        .mockResolvedValue({ items: [], nextCursor: null }),
    };
    const controller = new CollaborationSearchController(
      access as never,
      groups as never,
      projects as never,
    );

    await expect(
      controller.searchMessages({} as never, { q: ' payroll ', limit: '7' }),
    ).resolves.toEqual([]);
    expect(access.authenticate).toHaveBeenCalledTimes(1);
    expect(groups.searchMessages).toHaveBeenCalledWith(actor, 'payroll', 7);
    await expect(
      controller.searchMessages({} as never, { q: 'x', limit: '21' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.searchMessages).toHaveBeenCalledTimes(1);

    await expect(
      controller.searchTasks({} as never, { q: ' workflow ', limit: '5' }),
    ).resolves.toEqual({ items: [], nextCursor: null });
    expect(projects.searchWorkflowTasks).toHaveBeenCalledWith(actor, {
      q: 'workflow',
      limit: 5,
    });
    await expect(
      controller.searchTasks({} as never, { q: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(projects.searchWorkflowTasks).toHaveBeenCalledTimes(1);
  });
});
