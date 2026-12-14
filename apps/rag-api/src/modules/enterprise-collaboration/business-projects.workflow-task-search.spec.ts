import { BusinessProjectsService } from './business-projects.service';
import { WORKFLOW_ROUTE as workflowRoute } from './domain-resource-ids';

describe('BusinessProjectsService workflow task search', () => {
  it('scopes task hits to the current tenant, owner, accessible project, and owned workflow', async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      distinct: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        {
          id: 'task-3',
          title: 'Workspace frontend task',
          status: 'completed',
          taskType: 'coding_task',
          threadId: 'workflow-3',
          createdAt: '2026-12-01T10:00:00.000Z',
          projectId: 'project-3',
          projectName: 'Operations',
          projectType: 'production',
        },
        {
          id: 'task-2',
          title: 'Workspace backend task',
          status: 'queued',
          taskType: 'coding_task',
          threadId: 'workflow-2',
          createdAt: '2026-11-30T10:00:00.000Z',
          projectId: 'project-2',
          projectName: 'Support',
          projectType: 'production',
        },
      ]),
    };
    const db = {
      createQueryBuilder: jest.fn(() => query),
      driver: { escape: (identifier: string) => `"${identifier}"` },
      getMetadata: (entity: {
        options: { name: string; tableName?: string };
      }) => ({ tableName: entity.options.tableName ?? entity.options.name }),
    };
    const service = new BusinessProjectsService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const actor = { tenantId: 'tenant-1', userId: 'user-1' };
    const result = await service.searchWorkflowTasks(actor, {
      q: 'Workspace 100%_task!',
      cursor: 'task-4',
      limit: 1,
    });

    expect(query.innerJoin).toHaveBeenCalledWith(
      expect.any(String),
      'member',
      expect.stringContaining('member.userId = :userId'),
      { userId: 'user-1', memberStatus: 'active' },
    );
    expect(query.innerJoin).toHaveBeenCalledWith(
      expect.anything(),
      'run',
      expect.stringContaining('run.userId = :userId'),
      { userId: 'user-1', workflowRoute },
    );
    expect(query.where).toHaveBeenCalledWith(
      'task.tenantId = :tenantId AND task.ownerUserId = :userId AND task.threadId IS NOT NULL',
      actor,
    );
    expect(query.andWhere).toHaveBeenCalledWith('task.taskType = :taskType', {
      taskType: 'coding_task',
    });
    expect(query.andWhere).toHaveBeenCalledWith(
      "(LOWER(task.title) LIKE :pattern ESCAPE '!' OR LOWER(project.name) LIKE :pattern ESCAPE '!')",
      { pattern: '%workspace 100!%!_task!!%' },
    );
    expect(query.andWhere).toHaveBeenCalledWith('task.id < :cursor', {
      cursor: 'task-4',
    });
    expect(query.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('SELECT MIN("eligibleProject"."id")'),
      {
        workflowType: 'workflow',
        projectStatus: 'active',
        memberStatus: 'active',
        userId: 'user-1',
      },
    );
    expect(query.orderBy).toHaveBeenCalledWith('task.id', 'DESC');
    expect(result).toEqual({
      items: [
        {
          id: 'task-3',
          title: 'Workspace frontend task',
          status: 'completed',
          taskType: 'coding_task',
          threadId: 'workflow-3',
          createdAt: '2026-12-01T10:00:00.000Z',
          projectId: 'project-3',
          projectName: 'Operations',
          projectType: 'production',
        },
      ],
      nextCursor: 'task-3',
    });
  });
});
