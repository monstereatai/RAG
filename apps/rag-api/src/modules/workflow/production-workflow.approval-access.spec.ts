import { ForbiddenException } from '@nestjs/common';
import { ProductionWorkflowControl } from './production-workflow.control';
import type { ProductionWorkflowStateType } from './production-workflow.state';

describe('ProductionWorkflowControl approval access', () => {
  const state = {
    threadId: 'workflow-1',
    userId: 'user-1',
    tenantId: 'tenant-1',
    collaborationProjectId: 'project-1',
    projectId: 'launch',
    runId: 'run-1',
    status: 'pending_approval',
    batchIndex: 0,
    stepCount: 3,
    revisionNumber: 1,
    currentBatch: ['product'],
    pendingApprovalRoles: ['product'],
  } as unknown as ProductionWorkflowStateType;

  function controlFor(
    projectAccess: {
      requireContextProject: jest.Mock;
      requireContextProjectEditor: jest.Mock;
    },
    overrides: Record<string, unknown> = {},
  ) {
    const getOwnedState = jest.fn().mockResolvedValue(state);
    const getState = jest.fn().mockResolvedValue(state);
    const enqueueWorkflowJob = jest.fn().mockResolvedValue(true);
    const stateService = {
      getOwnedState,
      getState,
      tenantMatches: jest.fn((resource: string, requested?: string) =>
        !requested || resource === requested,
      ),
      ensureRun: jest.fn().mockResolvedValue(undefined),
      workflowJobId: jest.fn().mockReturnValue('resume-job-1'),
      enqueueWorkflowJob,
    };
    const events = {
      view: jest.fn((
        _threadId: string,
        viewState: ProductionWorkflowStateType,
        userId: string,
      ) => ({
        threadId: viewState.threadId,
        status: viewState.status,
        userId,
      })),
      saveWorkflowIndexBestEffort: jest.fn().mockResolvedValue(undefined),
    };
    const revision = {
      rejectForRevision: jest.fn().mockResolvedValue({ status: 'revision_required' }),
    };
    const control = new ProductionWorkflowControl({
      state: stateService,
      events,
      revision,
      pendingStates: new Map(),
      businessProjects: projectAccess,
      workflowQueue: { isRequired: () => false },
      ...overrides,
    } as never);
    return {
      control,
      getOwnedState,
      getState,
      enqueueWorkflowJob,
      events,
      revision,
    };
  }

  it('lets the active workflow owner inspect their own approval', async () => {
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn(),
    };
    const { control, getState } = controlFor(projectAccess);

    await expect(
      control.pendingApproval('workflow-1', 'user-1', 'tenant-1'),
    ).resolves.toMatchObject({ runId: 'run-1', status: 'pending_approval' });
    expect(getState).toHaveBeenCalledWith('workflow-1');
    expect(projectAccess.requireContextProject).toHaveBeenCalledWith(
      { userId: 'user-1', tenantId: 'tenant-1' },
      'project-1',
    );
    expect(projectAccess.requireContextProjectEditor).not.toHaveBeenCalled();
  });

  it('requires project editor access before accepting an approval action', async () => {
    const denied = new ForbiddenException('项目角色无权审批工作流');
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn().mockRejectedValue(denied),
    };
    const { control, enqueueWorkflowJob } = controlFor(projectAccess);

    await expect(
      control.resumeAsync(
        'workflow-1',
        { approval: 'approved' },
        'user-1',
        'tenant-1',
      ),
    ).rejects.toBe(denied);
    expect(projectAccess.requireContextProjectEditor).toHaveBeenCalledWith(
      { userId: 'user-1', tenantId: 'tenant-1' },
      'project-1',
    );
    expect(enqueueWorkflowJob).not.toHaveBeenCalled();
  });

  it('lets a project editor inspect an owner workflow under their own identity', async () => {
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn().mockResolvedValue(undefined),
    };
    const { control } = controlFor(projectAccess);

    await expect(
      control.pendingApproval('workflow-1', 'approver-2', 'tenant-1'),
    ).resolves.toMatchObject({ runId: 'run-1', status: 'pending_approval' });
    expect(projectAccess.requireContextProjectEditor).toHaveBeenCalledWith(
      { userId: 'approver-2', tenantId: 'tenant-1' },
      'project-1',
    );
    expect(projectAccess.requireContextProject).toHaveBeenCalledWith(
      { userId: 'user-1', tenantId: 'tenant-1' },
      'project-1',
    );
  });

  it('queues cross-employee approval as the owner and records the authenticated approver', async () => {
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn().mockResolvedValue(undefined),
    };
    const { control, enqueueWorkflowJob } = controlFor(projectAccess);

    await control.resumeAsync(
      'workflow-1',
      { approval: 'approved' },
      'approver-2',
      'tenant-1',
    );

    expect(enqueueWorkflowJob).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'resume',
        userId: 'user-1',
        tenantId: 'tenant-1',
        approvalActorUserId: 'approver-2',
        dto: { approval: 'approved' },
      }),
    );
  });

  it('passes the authenticated project editor to the rejection audit path', async () => {
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn().mockResolvedValue(undefined),
    };
    const { control, revision } = controlFor(projectAccess);
    const decision = { approval: 'rejected' as const, feedback: '请补充回滚方案' };

    await control.resumeAsync(
      'workflow-1',
      decision,
      'approver-2',
      'tenant-1',
    );

    expect(revision.rejectForRevision).toHaveBeenCalledWith(
      'workflow-1',
      state,
      decision,
      'user-1',
      'approver-2',
    );
  });

  it('rechecks approver project access when the queued approval executes', async () => {
    const denied = new ForbiddenException('项目角色无权审批工作流');
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn().mockRejectedValue(denied),
    };
    const { control } = controlFor(projectAccess);

    await expect(
      control.resume(
        'workflow-1',
        { approval: 'approved' },
        'user-1',
        'tenant-1',
        true,
        undefined,
        1,
        'approver-2',
      ),
    ).rejects.toBe(denied);
    expect(projectAccess.requireContextProjectEditor).toHaveBeenCalledWith(
      { userId: 'approver-2', tenantId: 'tenant-1' },
      'project-1',
    );
  });

  it('refuses delegated approval after the workflow owner loses project access', async () => {
    const revoked = new ForbiddenException('项目不存在或不可访问');
    const projectAccess = {
      requireContextProject: jest.fn().mockRejectedValue(revoked),
      requireContextProjectEditor: jest.fn().mockResolvedValue(undefined),
    };
    const { control, enqueueWorkflowJob } = controlFor(projectAccess);

    await expect(
      control.resumeAsync(
        'workflow-1',
        { approval: 'approved' },
        'approver-2',
        'tenant-1',
      ),
    ).rejects.toBe(revoked);
    expect(projectAccess.requireContextProjectEditor).toHaveBeenCalledWith(
      { userId: 'approver-2', tenantId: 'tenant-1' },
      'project-1',
    );
    expect(enqueueWorkflowJob).not.toHaveBeenCalled();
  });

  it('lists only delegated approvals for workflows the editor can currently access', async () => {
    const projectAccess = {
      requireContextProject: jest.fn().mockResolvedValue(undefined),
      requireContextProjectEditor: jest.fn().mockResolvedValue(undefined),
      listPendingApprovalThreads: jest.fn().mockResolvedValue({
        items: ['owned-by-editor', 'owned-by-colleague'],
        nextCursor: null,
      }),
    };
    const { control, getState } = controlFor(projectAccess);
    getState
      .mockResolvedValueOnce({ ...state, userId: 'approver-2' })
      .mockResolvedValueOnce(state);
    const pendingApproval = jest
      .spyOn(control, 'pendingApproval')
      .mockResolvedValue({
        runId: 'run-1',
        status: 'pending_approval',
        approvalCheckpoint: 'checkpoint-1',
        pendingApprovalRoles: ['product'],
      });

    await expect(
      control.listProjectPendingApprovals('approver-2', 'tenant-1', {
        limit: 20,
      }),
    ).resolves.toEqual({
      items: [
        {
          threadId: 'owned-by-colleague',
          projectId: 'launch',
          collaborationProjectId: 'project-1',
          runId: 'run-1',
          status: 'pending_approval',
          approvalCheckpoint: 'checkpoint-1',
          pendingApprovalRoles: ['product'],
        },
      ],
      nextCursor: null,
    });
    expect(pendingApproval).toHaveBeenCalledTimes(1);
    expect(pendingApproval).toHaveBeenCalledWith(
      'owned-by-colleague',
      'approver-2',
      'tenant-1',
    );
  });
});
