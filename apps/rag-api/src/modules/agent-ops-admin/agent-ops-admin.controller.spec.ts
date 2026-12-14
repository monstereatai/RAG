import { AgentOpsAdminController } from './agent-ops-admin.controller';

describe('AgentOpsAdminController task owner isolation', () => {
  const workflows = {
    list: jest.fn(),
    assertOwnedThread: jest.fn(),
  };
  const tasks = {
    list: jest.fn(),
    listForThreads: jest.fn(),
    findById: jest.fn(),
    retry: jest.fn(),
    delegate: jest.fn(),
  };
  const runs = { reserveDelegation: jest.fn() };
  const projectWorkspace = {
    getStatus: jest.fn(),
    startWorkspace: jest.fn(),
    pushWorkspaceBranch: jest.fn(),
    listGitProviders: jest.fn(),
    listGitRepositories: jest.fn(),
    runCommand: jest.fn(),
    startDevServer: jest.fn(),
    stopDevServer: jest.fn(),
    issuePreviewTicket: jest.fn(),
    proxyPreview: jest.fn(),
    exportWorkspace: jest.fn(),
    destroyWorkspace: jest.fn(),
  };
  const projectWorkspaceAgent = { run: jest.fn() };
  const codingTasks = {
    submit: jest.fn(),
    get: jest.fn(),
    cancel: jest.fn(),
    resume: jest.fn(),
    getReportFile: jest.fn(),
    getLogsFile: jest.fn(),
    review: jest.fn(),
  };
  const controller = new AgentOpsAdminController(
    workflows as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    runs as never,
    {} as never,
    tasks as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    projectWorkspace as never,
    projectWorkspaceAgent as never,
    codingTasks as never,
  );

  beforeEach(() => jest.resetAllMocks());

  it('only lists tasks belonging to the requesting owner workflows', async () => {
    workflows.list.mockResolvedValue([{ threadId: 'thread-owner' }]);
    const page = {
      items: [{ id: 'task-owner', threadId: 'thread-owner' }],
      nextCursor: 'opaque-cursor',
      hasMore: true,
    };
    tasks.listForThreads.mockResolvedValue(page);

    await expect(
      controller.listAgentTasks(undefined, 'owner-1'),
    ).resolves.toEqual(page);
    expect(tasks.listForThreads).toHaveBeenCalledWith(['thread-owner'], undefined, 100, undefined);
    expect(tasks.list).not.toHaveBeenCalled();
  });

  it('passes a validated continuation cursor and bounded page size into the owner-scoped query', async () => {
    workflows.list.mockResolvedValue([{ threadId: 'thread-owner' }]);
    tasks.listForThreads.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });

    await controller.listAgentTasks(undefined, 'owner-1', 'cursor-1', '25');

    expect(tasks.listForThreads).toHaveBeenCalledWith(['thread-owner'], 'cursor-1', 25, undefined);
  });

  it('forwards a bounded trimmed search query only after resolving owner workflows', async () => {
    workflows.list.mockResolvedValue([{ threadId: 'thread-owner' }]);
    tasks.listForThreads.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });

    await controller.listAgentTasks(undefined, 'owner-1', undefined, '25', '  design review  ');

    expect(workflows.list).toHaveBeenCalledWith('owner-1');
    expect(tasks.listForThreads).toHaveBeenCalledWith(['thread-owner'], undefined, 25, 'design review');
  });

  it('rejects invalid pagination and does not query an unscoped task list', async () => {
    await expect(controller.listAgentTasks(undefined, 'owner-1', undefined, '0'))
      .rejects.toThrow('limit must be an integer between 1 and 100');
    await expect(controller.listAgentTasks(undefined, 'owner-1', undefined, '101'))
      .rejects.toThrow('limit must be an integer between 1 and 100');
    await expect(controller.listAgentTasks(undefined, 'owner-1', undefined, undefined, 'x'.repeat(121)))
      .rejects.toThrow('Task search query must be at most 120 characters');
    expect(workflows.list).not.toHaveBeenCalled();
    expect(tasks.listForThreads).not.toHaveBeenCalled();
  });

  it('returns an empty collection when the owner has no workflows', async () => {
    workflows.list.mockResolvedValue([]);
    tasks.listForThreads.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });

    await expect(
      controller.listAgentTasks(undefined, 'owner-1'),
    ).resolves.toEqual({ items: [], nextCursor: null, hasMore: false });
    expect(tasks.listForThreads).toHaveBeenCalledWith([], undefined, 100, undefined);
  });

  it('validates ownership before retrying a task', async () => {
    tasks.findById.mockResolvedValue({ id: 'task-1', threadId: 'thread-1' });
    tasks.retry.mockResolvedValue({ id: 'task-1', status: 'pending' });

    await controller.retryAgentTask('task-1', 'owner-1');

    expect(workflows.assertOwnedThread).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
    );
    expect(tasks.retry).toHaveBeenCalledWith('task-1');
  });

  it('does not forward owner identity from a delegation request into task data', async () => {
    tasks.delegate.mockResolvedValue({ id: 'task-1' });

    await controller.delegateAgentTask({
      ownerUserId: 'owner-1',
      threadId: 'thread-1',
      role: 'frontend',
      title: '实现前端',
      description: '实现页面',
    });

    expect(workflows.assertOwnedThread).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
    );
    expect(tasks.delegate).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'thread-1',
        role: 'frontend',
        title: '实现前端',
        description: '实现页面',
        originalActor: 'owner-1',
      }),
    );
    expect(tasks.delegate).toHaveBeenCalledWith(
      expect.not.objectContaining({ ownerUserId: 'owner-1' }),
    );
  });

  it('scopes project workspace operations to the workflow owner and tenant', async () => {
    projectWorkspace.getStatus.mockResolvedValue({ ready: false });
    projectWorkspaceAgent.run.mockResolvedValue({ status: 'completed' });

    await expect(
      controller.productionProjectWorkspaceStatus(
        'thread-1',
        'owner-1',
        'tenant-1',
      ),
    ).resolves.toEqual({ ready: false });
    await controller.runProductionProjectWorkspaceAgent(
      'thread-1',
      'owner-1',
      'tenant-1',
      { artifactId: 'artifact-1', instruction: '运行测试' },
    );

    expect(projectWorkspace.getStatus).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
    );
    expect(projectWorkspaceAgent.run).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
      '运行测试',
    );
  });

  it('passes an explicit role through workspace startup with strict workflow scope', async () => {
    projectWorkspace.startWorkspace.mockResolvedValue({ ready: true });

    await controller.startProductionProjectWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      { artifactId: 'nestjs-1', role: 'backend' },
    );

    expect(projectWorkspace.startWorkspace).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      'nestjs-1',
      'backend',
      'code',
      true,
      undefined,
    );
  });

  it('exposes configured Git providers and validates repository provider names', async () => {
    projectWorkspace.listGitProviders.mockReturnValue([
      { provider: 'github', enabled: true },
    ]);
    projectWorkspace.listGitRepositories.mockResolvedValue([{ id: '42' }]);

    expect(controller.listProductionGitProviders()).toEqual([
      { provider: 'github', enabled: true },
    ]);
    await expect(
      controller.listProductionGitRepositories('github'),
    ).resolves.toEqual([{ id: '42' }]);
    expect(projectWorkspace.listGitRepositories).toHaveBeenCalledWith('github');
    expect(() => controller.listProductionGitRepositories('unknown')).toThrow(
      'provider must be github, gitee, or gitlab.',
    );
  });

  it('passes the selected repository into isolated workspace startup', async () => {
    projectWorkspace.startWorkspace.mockResolvedValue({ ready: true });

    await controller.startProductionProjectWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      {
        artifactId: 'artifact-1',
        provider: 'gitee',
        repositoryId: 'repo-42',
      },
    );

    expect(projectWorkspace.startWorkspace).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      'artifact-1',
      undefined,
      'code',
      false,
      { provider: 'gitee', repositoryId: 'repo-42' },
    );
  });

  it('starts a Git repository workspace without requiring an artifact', async () => {
    projectWorkspace.startWorkspace.mockResolvedValue({ ready: true });

    await controller.startProductionProjectWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      { provider: 'github', repositoryId: '42', role: 'frontend' },
    );

    expect(projectWorkspace.startWorkspace).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      undefined,
      'frontend',
      'code',
      true,
      { provider: 'github', repositoryId: '42' },
    );
  });

  it('requires explicit confirmation before pushing a workspace branch', async () => {
    projectWorkspace.pushWorkspaceBranch.mockResolvedValue({
      provider: 'github',
      repository: 'team/web',
      branch: 'codex/thread-1',
      commit: 'abc1234',
    });

    await expect(
      controller.pushProductionProjectWorkspaceBranch(
        'thread-1',
        'owner-1',
        'tenant-1',
        { confirmPush: true, includeWorkingChanges: true },
      ),
    ).resolves.toMatchObject({ branch: 'codex/thread-1' });
    expect(projectWorkspace.pushWorkspaceBranch).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      true,
      true,
    );
  });

  it('checks workflow ownership before accepting an async coding task', async () => {
    codingTasks.submit.mockResolvedValue({
      taskId: 'task-1',
      runId: 'run-1',
      status: 'queued',
    });

    await expect(
      controller.submitProductionProjectWorkspaceCodingTask(
        'thread-1',
        'owner-1',
        'tenant-1',
        {
          artifactId: 'artifact-1',
          instruction: '修复 lint',
          requestId: '00000000-0000-4000-8000-000000000001',
        },
      ),
    ).resolves.toEqual({ taskId: 'task-1', runId: 'run-1', status: 'queued' });

    expect(workflows.assertOwnedThread).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
    );
    expect(codingTasks.submit).toHaveBeenCalledWith({
      threadId: 'thread-1',
      ownerUserId: 'owner-1',
      tenantId: 'tenant-1',
      body: expect.objectContaining({ artifactId: 'artifact-1' }),
    });
  });

  it('passes task controls through the owner-scoped coding service', async () => {
    codingTasks.get.mockResolvedValue({ taskId: 'task-1', status: 'running' });
    codingTasks.cancel.mockResolvedValue({ taskId: 'task-1', status: 'cancelled' });

    await controller.productionProjectWorkspaceCodingTaskStatus(
      'thread-1', 'task-1', 'owner-1', 'tenant-1',
    );
    await controller.cancelProductionProjectWorkspaceCodingTask(
      'thread-1', 'task-1', 'owner-1', 'tenant-1', { reason: '停止' },
    );

    expect(codingTasks.get).toHaveBeenCalledWith({
      taskId: 'task-1', threadId: 'thread-1', ownerUserId: 'owner-1', tenantId: 'tenant-1',
    });
    expect(codingTasks.cancel).toHaveBeenCalledWith({
      taskId: 'task-1', threadId: 'thread-1', ownerUserId: 'owner-1', tenantId: 'tenant-1', reason: '停止',
    });
  });

  it('streams an owner-scoped QA report file', async () => {
    const body = Buffer.from('{"status":"passed"}');
    codingTasks.getReportFile.mockResolvedValue({
      artifact: { filename: 'qa report.json', contentType: 'application/json' },
      body,
    });
    const response = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
    };

    await controller.downloadWorkspaceCodingTaskReport(
      'thread-1',
      'task-1',
      'owner-1',
      'tenant-1',
      response as never,
    );

    expect(codingTasks.getReportFile).toHaveBeenCalledWith({
      taskId: 'task-1',
      threadId: 'thread-1',
      ownerUserId: 'owner-1',
      tenantId: 'tenant-1',
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.type).toHaveBeenCalledWith('application/json');
    expect(response.send).toHaveBeenCalledWith(body);
  });

  it('downloads scoped QA logs and forwards a review decision', async () => {
    const body = Buffer.from('{"checks":{}}');
    codingTasks.getLogsFile.mockResolvedValue({
      artifact: { filename: 'qa-logs.json', contentType: 'application/json' },
      body,
    });
    codingTasks.review.mockResolvedValue({ taskId: 'task-1', status: 'approved' });
    const response = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
    };
    const review = { reviewId: '11111111-1111-4111-8111-111111111111', decision: 'approved' as const };

    await controller.downloadWorkspaceCodingTaskLogs(
      'thread-1', 'task-1', 'owner-1', 'tenant-1', response as never,
    );
    await expect(
      controller.reviewWorkspaceCodingTask(
        'thread-1', 'task-1', 'owner-1', 'tenant-1', review,
      ),
    ).resolves.toEqual({ taskId: 'task-1', status: 'approved' });

    expect(codingTasks.getLogsFile).toHaveBeenCalledWith({
      taskId: 'task-1', threadId: 'thread-1', ownerUserId: 'owner-1', tenantId: 'tenant-1',
    });
    expect(codingTasks.review).toHaveBeenCalledWith({
      taskId: 'task-1', threadId: 'thread-1', ownerUserId: 'owner-1', tenantId: 'tenant-1', body: review,
    });
    expect(response.send).toHaveBeenCalledWith(body);
  });

  it('requires the explicit discard flag when destroying a project workspace', async () => {
    projectWorkspace.destroyWorkspace.mockResolvedValue({ destroyed: true });

    await controller.destroyProductionProjectWorkspace(
      'thread-1',
      'owner-1',
      'tenant-1',
      { confirmDiscard: true },
    );

    expect(projectWorkspace.destroyWorkspace).toHaveBeenCalledWith(
      'thread-1',
      'owner-1',
      'tenant-1',
      true,
    );
  });
});
