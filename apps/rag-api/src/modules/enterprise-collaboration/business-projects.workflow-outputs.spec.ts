import { BusinessProjectsService } from './business-projects.service';
import { WORKFLOW_ROUTE as workflowRoute } from './domain-resource-ids';

describe('BusinessProjectsService workflow artifact outputs', () => {
  it('returns safe lineage fields from metadata within the authorized workflow scope', async () => {
    const query = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        {
          id: 'artifact-current',
          title: 'Customer policy v2',
          status: 'ready',
          kind: 'markdown',
          fileAvailable: 1,
          metadata: JSON.stringify({
            parentArtifactId: 'artifact-previous',
            version: 2,
            internal: 'must not be returned',
          }),
        },
      ]),
    };
    const db = { manager: { createQueryBuilder: jest.fn(() => query) } };
    const service = new BusinessProjectsService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const latestWorkflowRun = jest
      .spyOn(service, 'latestWorkflowRun')
      .mockResolvedValue({ runId: 'run-1', status: 'completed' } as never);

    const result = await service.listWorkflowOutputs(
      { tenantId: 'tenant-1', userId: 'user-1' },
      'project-1',
      'thread-1',
      'artifact',
      { limit: 20 },
    );

    expect(latestWorkflowRun).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', userId: 'user-1' },
      'project-1',
      'thread-1',
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      'output.tenantId = :tenantId AND output.ownerUserId = :userId AND output.threadId = :threadId',
      { tenantId: 'tenant-1', userId: 'user-1', threadId: 'thread-1' },
    );
    expect(query.addSelect).toHaveBeenCalledWith('output.metadata', 'metadata');
    expect(result).toEqual({
      items: [
        {
          id: 'artifact-current',
          title: 'Customer policy v2',
          status: 'ready',
          kind: 'markdown',
          parentArtifactId: 'artifact-previous',
          version: 2,
          downloadable: true,
        },
      ],
      nextCursor: null,
    });
  });

  it('lists only the current user’s artifacts for active projects they can access', async () => {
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
          id: 'artifact-3',
          title: 'Runbook v2',
          status: 'ready',
          kind: 'markdown',
          threadId: 'workflow-3',
          createdAt: '2026-12-01T10:00:00.000Z',
          metadata: JSON.stringify({
            parentArtifactId: 'artifact-2',
            version: 2,
          }),
          projectId: 'project-3',
          projectName: 'Operations',
          fileAvailable: 1,
        },
        {
          id: 'artifact-2',
          title: 'Older runbook',
          status: 'generating',
          kind: 'markdown',
          threadId: 'workflow-2',
          createdAt: '2026-11-30T10:00:00.000Z',
          metadata: null,
          projectId: 'project-2',
          projectName: 'Support',
          fileAvailable: 0,
        },
      ]),
    };
    const db = {
      createQueryBuilder: jest.fn(() => query),
      driver: { escape: (identifier: string) => `"${identifier}"` },
      getMetadata: (entity: {
        options: { name: string; tableName?: string };
      }) => ({
        tableName: entity.options.tableName ?? entity.options.name,
      }),
    };
    const service = new BusinessProjectsService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.listWorkflowArtifacts(
      { tenantId: 'tenant-1', userId: 'user-1' },
      { cursor: 'artifact-4', q: 'Run%book', limit: 1 },
    );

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
      'output.tenantId = :tenantId AND output.ownerUserId = :userId AND output.threadId IS NOT NULL',
      { tenantId: 'tenant-1', userId: 'user-1' },
    );
    expect(query.andWhere).toHaveBeenCalledWith('output.id < :cursor', {
      cursor: 'artifact-4',
    });
    expect(query.andWhere).toHaveBeenCalledWith(
      "(LOWER(output.title) LIKE :pattern ESCAPE '!' OR LOWER(project.name) LIKE :pattern ESCAPE '!')",
      { pattern: '%run!%book%' },
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('SELECT MIN("eligibleProject"."id")'),
      {
        workflowType: 'workflow',
        projectStatus: 'active',
        memberStatus: 'active',
        userId: 'user-1',
      },
    );
    expect(
      query.andWhere.mock.calls.some(
        ([condition]) =>
          typeof condition === 'string' &&
          condition.includes(
            '"eligibleProject"."tenantId" = "eligibleLink"."tenantId"',
          ),
      ),
    ).toBe(true);
    expect(query.orderBy).toHaveBeenCalledWith('output.id', 'DESC');
    expect(result).toEqual({
      items: [
        {
          id: 'artifact-3',
          title: 'Runbook v2',
          status: 'ready',
          kind: 'markdown',
          threadId: 'workflow-3',
          createdAt: '2026-12-01T10:00:00.000Z',
          projectId: 'project-3',
          projectName: 'Operations',
          parentArtifactId: 'artifact-2',
          version: 2,
          downloadable: true,
        },
      ],
      nextCursor: 'artifact-3',
    });
  });
});
