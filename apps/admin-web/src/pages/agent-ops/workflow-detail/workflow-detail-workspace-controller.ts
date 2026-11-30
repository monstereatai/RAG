import { Modal, message } from 'antd';
import React from 'react';
import {
  createProductionWorkspacePreviewTicket,
  deleteProductionWorkspace,
  exportProductionWorkspace,
  getProductionWorkspaceStatus,
  type ProductionArtifactVersion,
  type ProductionWorkflow,
  type ProductionWorkspaceStatus,
  runProductionWorkspaceCommand,
  startProductionWorkspace,
  startProductionWorkspaceDevServer,
  stopProductionWorkspaceDevServer,
  unwrapData,
} from '../service';
import {
  cancelProductionWorkspaceCodingTask,
  downloadProductionWorkspaceCodingTaskLogs,
  downloadProductionWorkspaceCodingTaskReport,
  getProductionWorkspaceCodingTask,
  pushProductionWorkspaceBranch,
  reviewProductionWorkspaceCodingTask,
  resumeProductionWorkspaceCodingTask,
  submitProductionWorkspaceCodingTask,
} from '../workspace-service';
import {
  getProductionGitProviders,
  getProductionGitRepositories,
  type ProductionGitProvider,
  type ProductionGitProviderStatus,
  type ProductionGitRepository,
} from '../workspace-service';
import type {
  ProductionCodingTask,
  ProductionCodingTaskStatus,
  ProductionWorkspaceCommandResult,
} from './workflow-detail-shared';

type WorkspaceStatusWithArtifact = ProductionWorkspaceStatus & {
  artifactId?: string;
};

interface WorkflowWorkspaceControllerOptions {
  workflow: ProductionWorkflow | null;
  artifactVersions: ProductionArtifactVersion[];
  refreshArtifactVersions: () => Promise<void>;
  downloadArtifact: (artifact: ProductionArtifactVersion) => Promise<void>;
}

export function useWorkflowWorkspaceController({
  workflow,
  artifactVersions,
  refreshArtifactVersions,
  downloadArtifact,
}: WorkflowWorkspaceControllerOptions) {
  const [workspaceStatus, setWorkspaceStatus] =
    React.useState<WorkspaceStatusWithArtifact | null>(null);
  const [workspaceStatusLoading, setWorkspaceStatusLoading] =
    React.useState(false);
  const [workspaceStatusLoadFailed, setWorkspaceStatusLoadFailed] =
    React.useState(false);
  const [workspaceArtifactId, setWorkspaceArtifactId] = React.useState('');
  const [workspaceRole, setWorkspaceRole] = React.useState<
    'frontend' | 'backend' | 'qa'
  >('frontend');
  const workspaceTask = workspaceRole === 'qa' ? 'verify' : 'code';
  const [workspaceBusy, setWorkspaceBusy] = React.useState(false);
  const [workspaceInstruction, setWorkspaceInstruction] = React.useState('');
  const [gitProviders, setGitProviders] = React.useState<ProductionGitProviderStatus[]>([]);
  const [gitProvider, setGitProvider] = React.useState<ProductionGitProvider | ''>('');
  const [gitRepositories, setGitRepositories] = React.useState<ProductionGitRepository[]>([]);
  const [gitRepositoriesLoading, setGitRepositoriesLoading] = React.useState(false);
  const [gitRepositoriesError, setGitRepositoriesError] = React.useState('');
  const [gitRepositoryId, setGitRepositoryId] = React.useState('');
  const [repairTaskOpen, setRepairTaskOpen] = React.useState(false);
  const [repairTaskRole, setRepairTaskRole] = React.useState<
    'frontend' | 'backend'
  >('frontend');
  const [repairTaskArtifactId, setRepairTaskArtifactId] = React.useState('');
  const [repairTaskParentId, setRepairTaskParentId] = React.useState('');
  const [repairTaskInstruction, setRepairTaskInstruction] = React.useState('');
  const [workspaceCodingTask, setWorkspaceCodingTask] =
    React.useState<ProductionCodingTask | null>(null);
  const reviewRequestIds = React.useRef(new Map<string, string>());
  const repairRequestIds = React.useRef(new Map<string, string>());
  const [workspaceCodingTaskPollingError, setWorkspaceCodingTaskPollingError] =
    React.useState('');
  const [workspaceCommand, setWorkspaceCommand] = React.useState('');
  const [workspaceCommandResult, setWorkspaceCommandResult] =
    React.useState<ProductionWorkspaceCommandResult | null>(null);
  const [workspaceDevServerCommand, setWorkspaceDevServerCommand] =
    React.useState('npm run dev -- --host 0.0.0.0');
  const [workspacePort, setWorkspacePort] = React.useState('5173');
  const [workspacePreviewUrl, setWorkspacePreviewUrl] = React.useState('');

  React.useEffect(() => {
    if (!workflow) return;
    const selectedRoles = workflow.selectedRoles ?? [];
    if (!selectedRoles.length) return;
    setWorkspaceRole((current) => {
      if (selectedRoles.includes(current)) return current;
      if (selectedRoles.includes('frontend')) return 'frontend';
      if (selectedRoles.includes('backend')) return 'backend';
      return 'qa';
    });
  }, [workflow?.threadId, workflow?.selectedRoles]);

  React.useEffect(() => {
    if (!workflow?.threadId) {
      setWorkspaceStatus(null);
      setWorkspaceArtifactId('');
      setWorkspaceRole('frontend');
      setWorkspaceStatusLoading(false);
      setWorkspaceStatusLoadFailed(false);
      setGitProviders([]);
      setGitProvider('');
      setGitRepositories([]);
      setGitRepositoryId('');
      setWorkspaceCodingTask(null);
      setWorkspaceCodingTaskPollingError('');
      setRepairTaskOpen(false);
      setRepairTaskParentId('');
      setRepairTaskArtifactId('');
      setRepairTaskInstruction('');
      return;
    }
    let active = true;
    setWorkspaceStatusLoading(true);
    setWorkspaceStatusLoadFailed(false);
    setWorkspaceArtifactId('');
    setWorkspaceRole('frontend');
    setGitProvider('');
    setGitRepositories([]);
    setGitRepositoryId('');
    setWorkspaceCodingTask(null);
    setWorkspaceCodingTaskPollingError('');
    setRepairTaskOpen(false);
    setRepairTaskParentId('');
    setRepairTaskArtifactId('');
    setRepairTaskInstruction('');
    getProductionWorkspaceStatus(workflow.threadId)
      .then((response) => {
        if (active) {
          const status =
            unwrapData<WorkspaceStatusWithArtifact>(response) ?? null;
          if (!status) {
            setWorkspaceStatus(null);
            setWorkspaceStatusLoadFailed(true);
            return;
          }
          setWorkspaceStatus(status);
          setWorkspaceArtifactId(status.artifactId ?? '');
          setWorkspaceRole(status.role ?? 'frontend');
          setGitProvider(status.repository?.provider ?? '');
          setGitRepositoryId(status.repository?.id ?? '');
          setWorkspaceStatusLoadFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setWorkspaceStatus(null);
          setWorkspaceStatusLoadFailed(true);
        }
      })
      .finally(() => {
        if (active) setWorkspaceStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workflow?.threadId]);

  React.useEffect(() => {
    if (!workflow?.threadId) return;
    let active = true;
    getProductionGitProviders()
      .then((response) => {
        const providers = unwrapData<ProductionGitProviderStatus[]>(response) ?? [];
        if (!active) return;
        setGitProviders(providers);
      })
      .catch(() => {
        if (active) setGitProviders([]);
      });
    return () => {
      active = false;
    };
  }, [workflow?.threadId]);

  React.useEffect(() => {
    if (!gitProvider) {
      setGitRepositories([]);
      if (!workspaceStatus?.repository) setGitRepositoryId('');
      setGitRepositoriesError('');
      return;
    }
    let active = true;
    setGitRepositoriesLoading(true);
    setGitRepositoriesError('');
    setGitRepositoryId(
      workspaceStatus?.repository?.provider === gitProvider
        ? workspaceStatus.repository.id
        : '',
    );
    getProductionGitRepositories(gitProvider)
      .then((response) => {
        if (active) setGitRepositories(unwrapData<ProductionGitRepository[]>(response) ?? []);
      })
      .catch((error) => {
        if (active) {
          setGitRepositories([]);
          setGitRepositoriesError(error instanceof Error ? error.message : '仓库列表读取失败');
        }
      })
      .finally(() => {
        if (active) setGitRepositoriesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gitProvider, workspaceStatus?.repository?.id, workspaceStatus?.repository?.provider]);

  React.useEffect(() => {
    const boundArtifact = artifactVersions.find(
      (artifact) => artifact.id === workspaceStatus?.artifactId,
    );
    const target = boundArtifact?.metadata?.target;
    const repositoryRole = boundArtifact?.metadata?.role;
    const repositoryRoles: Array<'frontend' | 'backend'> = Array.isArray(
      boundArtifact?.metadata?.roles,
    )
      ? boundArtifact.metadata.roles.filter(
          (role): role is 'frontend' | 'backend' =>
            role === 'frontend' || role === 'backend',
        )
      : repositoryRole === 'frontend' || repositoryRole === 'backend'
        ? [repositoryRole]
        : [];
    if (target === 'git-repository') {
      if (
        workspaceRole === 'qa' &&
        (repositoryRoles.length > 0 || repositoryRole === 'qa')
      ) {
        return;
      }
      if (
        (workspaceRole === 'frontend' || workspaceRole === 'backend') &&
        repositoryRoles.includes(workspaceRole)
      ) {
        return;
      }
      if (
        (workspaceStatus?.role === 'frontend' ||
          workspaceStatus?.role === 'backend') &&
        repositoryRoles.includes(workspaceStatus.role)
      ) {
        setWorkspaceRole(workspaceStatus.role);
      } else if (repositoryRoles.length > 0) {
        setWorkspaceRole(repositoryRoles[0]);
      } else if (repositoryRole === 'qa') {
        setWorkspaceRole('qa');
      }
      return;
    }
    if (target === 'nestjs-api' && workspaceRole === 'frontend') {
      setWorkspaceRole('backend');
    } else if (
      ['vue-page', 'react-page', 'vue-dashboard', 'react-dashboard'].includes(
        String(target),
      ) &&
      workspaceRole === 'backend'
    ) {
      setWorkspaceRole('frontend');
    }
  }, [artifactVersions, workspaceRole, workspaceStatus?.artifactId, workspaceStatus?.role]);

  React.useEffect(() => {
    if (
      !workflow?.threadId ||
      !workspaceCodingTask ||
      !['queued', 'running'].includes(workspaceCodingTask.status)
    ) {
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await getProductionWorkspaceCodingTask(
          workflow.threadId,
          workspaceCodingTask.taskId,
        );
        const task = unwrapData<ProductionCodingTask>(response);
        if (!task?.taskId) throw new Error('任务状态响应为空');
        if (active) {
          setWorkspaceCodingTask(task);
          setWorkspaceCodingTaskPollingError('');
        }
        if (active && ['queued', 'running'].includes(task.status)) {
          timer = setTimeout(poll, 2000);
        } else if (active) {
          void refreshArtifactVersions().catch(() =>
            message.error('产物版本刷新失败'),
          );
          void getProductionWorkspaceStatus(workflow.threadId)
            .then((statusResponse) => {
              const status =
                unwrapData<WorkspaceStatusWithArtifact>(statusResponse);
              if (!status) return;
              setWorkspaceStatus(status);
              setWorkspaceArtifactId(status.artifactId ?? '');
              setWorkspaceStatusLoadFailed(false);
            })
            .catch(() => setWorkspaceStatusLoadFailed(true));
        }
      } catch (error) {
        if (active) {
          setWorkspaceCodingTaskPollingError(
            error instanceof Error ? error.message : '查询任务状态失败',
          );
          timer = setTimeout(poll, 3000);
        }
      }
    };
    timer = setTimeout(poll, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [workflow?.threadId, workspaceCodingTask?.taskId, workspaceCodingTask?.status]);

  const workspaceCodingTaskActive =
    workspaceCodingTask?.status === 'queued' ||
    workspaceCodingTask?.status === 'running';

  const startWorkspace = async () => {
    if (
      workspaceStatusLoading ||
      workspaceStatusLoadFailed ||
      !workspaceStatus
    ) {
      message.warning('当前工作区状态未确认，请刷新页面后重试');
      return false;
    }
    if (!workflow) {
      message.error('请先打开产研工作流');
      return false;
    }
    const existingRepositoryId = workspaceStatus.repository?.id;
    if (gitProvider && !gitRepositoryId && !existingRepositoryId) {
      message.error('请选择要检出的代码仓库');
      return false;
    }
    if (!workspaceArtifactId && !(gitProvider && gitRepositoryId)) {
      message.error('请选择代码 ZIP，或选择一个 Git 仓库作为项目来源');
      return false;
    }
    setWorkspaceBusy(true);
    try {
      const response = await startProductionWorkspace(workflow.threadId, {
        ...(workspaceArtifactId ? { artifactId: workspaceArtifactId } : {}),
        role: workspaceRole,
        ...(gitProvider && gitRepositoryId
          ? { provider: gitProvider, repositoryId: gitRepositoryId }
          : {}),
      });
      const status = unwrapData<WorkspaceStatusWithArtifact>(response);
      if (!status) {
        setWorkspaceStatus(null);
        setWorkspaceStatusLoadFailed(true);
        throw new Error('工作区状态响应为空，无法确认启动结果');
      }
      setWorkspaceStatus(status);
      setWorkspaceArtifactId(status.artifactId ?? workspaceArtifactId);
      setWorkspaceRole(status.role ?? workspaceRole);
      setGitProvider(status.repository?.provider ?? '');
      setGitRepositoryId(status.repository?.id ?? '');
      setWorkspaceStatusLoadFailed(false);
      if (!status.ready) throw new Error('开发工作区尚未就绪');
      if (!workspaceArtifactId && status.artifactId) {
        void refreshArtifactVersions().catch(() =>
          message.error('Git 仓库基线产物刷新失败'),
        );
      }
      message.success('开发工作区已就绪');
      return true;
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '启动开发工作区失败',
      );
      return false;
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const runWorkspaceAgent = async () => {
    if (
      workspaceStatusLoading ||
      workspaceStatusLoadFailed ||
      !workspaceStatus
    ) {
      message.warning('当前工作区状态未确认，请刷新页面后重试');
      return;
    }
    if (!workflow || !workspaceArtifactId || !workspaceInstruction.trim()) {
      message.error('请选择代码版本并填写开发要求');
      return;
    }
    setWorkspaceBusy(true);
    setWorkspaceCodingTask(null);
    setWorkspaceCodingTaskPollingError('');
    setWorkspaceCommandResult(null);
    try {
      const response = await submitProductionWorkspaceCodingTask(workflow.threadId, {
        artifactId: workspaceArtifactId,
        instruction: workspaceInstruction.trim(),
        requestId: crypto.randomUUID(),
        role: workspaceRole,
        task: workspaceTask,
      });
      const accepted = unwrapData<{
        taskId: string;
        runId: string | null;
        status: ProductionCodingTaskStatus;
      }>(response);
      if (!accepted?.taskId) throw new Error('任务受理响应未返回 taskId');
      setWorkspaceCodingTask({
        taskId: accepted.taskId,
        runId: accepted.runId,
        threadId: workflow.threadId,
        status: accepted.status,
        role: workspaceRole,
        taskType: workspaceTask,
        artifactId: workspaceArtifactId,
        outputArtifactId: null,
        parentRunId: null,
        attempt: 0,
        lastCompletedStep: 0,
        summary: null,
        error: null,
        verification: null,
        events: [],
        updatedAt: new Date().toISOString(),
      });
      message.success(
        workspaceTask === 'verify' ? 'QA 验证任务已提交' : 'Agent 开发任务已提交',
      );
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Agent 开发任务失败',
      );
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const openWorkspaceRepairTask = (input: {
    parentTaskId: string;
    artifactId: string;
    role: 'frontend' | 'backend';
    instruction: string;
  }) => {
    setRepairTaskParentId(input.parentTaskId);
    setRepairTaskArtifactId(input.artifactId);
    setRepairTaskRole(input.role);
    setRepairTaskInstruction(input.instruction.slice(0, 4_000));
    setRepairTaskOpen(true);
  };

  const submitWorkspaceRepairTask = async () => {
    const instruction = repairTaskInstruction.trim();
    if (!workflow || !repairTaskParentId || !repairTaskArtifactId || !instruction) {
      message.error('请填写问题和修复要求');
      return;
    }
    if (
      workspaceStatusLoading ||
      workspaceStatusLoadFailed ||
      !workspaceStatus?.ready ||
      workspaceStatus.artifactId !== repairTaskArtifactId
    ) {
      message.warning('当前工作区与问题产物不匹配，请重新加载工作区');
      return;
    }
    setWorkspaceBusy(true);
    setWorkspaceCodingTaskPollingError('');
    setWorkspaceCommandResult(null);
    const requestKey = JSON.stringify([
      repairTaskParentId,
      repairTaskArtifactId,
      repairTaskRole,
      instruction,
    ]);
    const requestId =
      repairRequestIds.current.get(requestKey) ?? crypto.randomUUID();
    repairRequestIds.current.set(requestKey, requestId);
    try {
      const response = await submitProductionWorkspaceCodingTask(
        workflow.threadId,
        {
          artifactId: repairTaskArtifactId,
          instruction,
          requestId,
          parentTaskId: repairTaskParentId,
          role: repairTaskRole,
          task: 'code',
        },
      );
      const accepted = unwrapData<{
        taskId: string;
        runId: string | null;
        status: ProductionCodingTaskStatus;
      }>(response);
      if (!accepted?.taskId) throw new Error('任务受理响应未返回 taskId');
      setWorkspaceRole(repairTaskRole);
      setWorkspaceCodingTask({
        taskId: accepted.taskId,
        runId: accepted.runId,
        threadId: workflow.threadId,
        status: accepted.status,
        role: repairTaskRole,
        taskType: 'code',
        artifactId: repairTaskArtifactId,
        parentTaskId: repairTaskParentId,
        outputArtifactId: null,
        parentRunId: null,
        attempt: 0,
        lastCompletedStep: 0,
        summary: null,
        error: null,
        verification: null,
        events: [],
        updatedAt: new Date().toISOString(),
      });
      setRepairTaskOpen(false);
      repairRequestIds.current.delete(requestKey);
      message.success('修复任务已提交，完成后会自动运行代码验证');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '创建修复任务失败');
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const downloadCodingTaskReport = async () => {
    if (!workflow || !workspaceCodingTask) return;
    try {
      const response = await downloadProductionWorkspaceCodingTaskReport(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `qa-report-${workspaceCodingTask.taskId}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '下载 QA 报告失败');
    }
  };

  const downloadCodingTaskLogs = async () => {
    if (!workflow || !workspaceCodingTask) return;
    try {
      const response = await downloadProductionWorkspaceCodingTaskLogs(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `qa-logs-${workspaceCodingTask.taskId}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '下载 QA 日志失败');
    }
  };

  const reviewWorkspaceCodingTask = async (
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => {
    if (
      !workflow ||
      !workspaceCodingTask ||
      workspaceCodingTask.status !== 'waiting_review'
    ) {
      return;
    }
    const normalizedComment = comment?.trim() || '';
    if (decision === 'rejected' && !normalizedComment) {
      message.error('驳回时必须填写审阅意见');
      return;
    }
    const requestKey = `${workspaceCodingTask.taskId}:${decision}:${normalizedComment}`;
    const reviewId =
      reviewRequestIds.current.get(requestKey) ?? crypto.randomUUID();
    reviewRequestIds.current.set(requestKey, reviewId);
    setWorkspaceBusy(true);
    try {
      await reviewProductionWorkspaceCodingTask(
        workflow.threadId,
        workspaceCodingTask.taskId,
        {
          reviewId,
          decision,
          ...(normalizedComment ? { comment: normalizedComment } : {}),
        },
      );
      const response = await getProductionWorkspaceCodingTask(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      const task = unwrapData<ProductionCodingTask>(response);
      if (!task?.taskId) throw new Error('任务状态响应为空');
      setWorkspaceCodingTask(task);
      reviewRequestIds.current.delete(requestKey);
      message.success(decision === 'approved' ? 'QA 报告已批准' : 'QA 报告已驳回');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '提交 QA 审阅失败');
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const cancelWorkspaceCodingTask = async () => {
    if (!workflow || !workspaceCodingTask || !workspaceCodingTaskActive) return;
    setWorkspaceBusy(true);
    try {
      await cancelProductionWorkspaceCodingTask(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      const response = await getProductionWorkspaceCodingTask(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      const task = unwrapData<ProductionCodingTask>(response);
      if (!task?.taskId) throw new Error('任务状态响应为空');
      setWorkspaceCodingTask(task);
      message.success('已提交取消请求');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '取消任务失败');
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const resumeWorkspaceCodingTask = async () => {
    if (
      !workflow ||
      !workspaceCodingTask ||
      !(['failed', 'blocked'] as ProductionCodingTaskStatus[]).includes(
        workspaceCodingTask.status,
      )
    ) {
      return;
    }
    setWorkspaceBusy(true);
    try {
      await resumeProductionWorkspaceCodingTask(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      const refreshed = await getProductionWorkspaceCodingTask(
        workflow.threadId,
        workspaceCodingTask.taskId,
      );
      const updated = unwrapData<ProductionCodingTask>(refreshed);
      if (!updated?.taskId) throw new Error('任务状态响应为空');
      setWorkspaceCodingTask(updated);
      message.success('已提交安全续跑请求');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '续跑任务失败');
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const runWorkspaceCommand = async () => {
    if (!workflow || !workspaceCommand.trim()) return;
    setWorkspaceBusy(true);
    setWorkspaceCommandResult(null);
    try {
      const response = await runProductionWorkspaceCommand(workflow.threadId, {
        command: workspaceCommand.trim(),
      });
      const result = unwrapData<ProductionWorkspaceCommandResult>(response);
      if (!result) throw new Error('命令没有返回执行结果');
      setWorkspaceCommandResult(result);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '执行命令失败');
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const startWorkspaceDevServer = async () => {
    if (!workflow || !workspaceStatus?.ready) {
      message.error('请先启动开发工作区');
      return;
    }
    const port = Number(workspacePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      message.error('请输入 1–65535 之间的端口');
      return;
    }
    setWorkspaceBusy(true);
    try {
      const response = await startProductionWorkspaceDevServer(
        workflow.threadId,
        {
          port,
          command: workspaceDevServerCommand.trim() || undefined,
        },
      );
      const result = unwrapData<{
        port: number;
        commandId: string;
        status: string;
      }>(response);
      if (!result) throw new Error('开发服务器没有返回状态');
      setWorkspaceStatus((current) => ({
        ready: true,
        projectRoot: current?.projectRoot ?? null,
        artifactId: current?.artifactId,
        devServer: { port: result.port, commandId: result.commandId },
      }));
      setWorkspacePort(String(result.port));
      message.success(`开发服务器已启动（端口 ${result.port}）`);
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '启动开发服务器失败',
      );
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const stopWorkspaceDevServer = async () => {
    if (!workflow) return;
    setWorkspaceBusy(true);
    try {
      await stopProductionWorkspaceDevServer(workflow.threadId);
      setWorkspaceStatus((current) =>
        current ? { ...current, devServer: undefined } : current,
      );
      setWorkspacePreviewUrl('');
      message.success('开发服务器已停止');
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '停止开发服务器失败',
      );
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const destroyWorkspace = () => {
    if (!workflow) return;
    Modal.confirm({
      title: '销毁开发工作区？',
      content:
        '未导出的修改会丢失。销毁后，若要继续开发，需要重新选择代码产物并启动工作区。',
      okText: '销毁工作区',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        setWorkspaceBusy(true);
        try {
          await deleteProductionWorkspace(workflow.threadId, {
            confirmDiscard: true,
          });
          setWorkspacePreviewUrl('');
          setWorkspaceCodingTask(null);
          setWorkspaceCommandResult(null);
          setWorkspaceArtifactId('');
          try {
            const response = await getProductionWorkspaceStatus(
              workflow.threadId,
            );
            const status =
              unwrapData<WorkspaceStatusWithArtifact>(response) ?? null;
            if (!status) throw new Error('工作区状态响应为空');
            setWorkspaceStatus(status);
            setWorkspaceArtifactId(status.artifactId ?? '');
          setWorkspaceRole(status.role ?? 'frontend');
          setGitProvider(status.repository?.provider ?? '');
          setGitRepositoryId(status.repository?.id ?? '');
            setWorkspaceStatusLoadFailed(false);
          } catch {
            setWorkspaceStatus(null);
            setWorkspaceStatusLoadFailed(true);
          }
          message.success('工作区已销毁');
        } catch (error) {
          message.error(
            error instanceof Error ? error.message : '销毁工作区失败',
          );
        } finally {
          setWorkspaceBusy(false);
        }
      },
    });
  };

  const pushWorkspaceBranch = () => {
    if (!workflow || !workspaceStatus?.repository || !workspaceStatus.ready) {
      message.warning('请先启动并恢复 Git 工作区');
      return;
    }
    Modal.confirm({
      title: '提交并推送到远端分支？',
      content: `确认后将未暂存的工作区变更提交并推送到 ${workspaceStatus.repository.fullName} 的 ${workspaceStatus.repository.branch} 分支。若已有暂存内容或远端分支发生冲突，请先处理再推送。请确认变更中不包含密钥。`,
      okText: '提交并推送',
      cancelText: '取消',
      onOk: async () => {
        setWorkspaceBusy(true);
        try {
          const response = await pushProductionWorkspaceBranch(
            workflow.threadId,
          );
          const result = unwrapData<{
            repository: string;
            branch: string;
            commit: string;
            pushed: boolean;
          }>(response);
          if (!result?.commit) throw new Error('推送响应未返回提交标识');
          message.success(
            result.pushed
              ? `已推送 ${result.repository}:${result.branch} · ${result.commit}`
              : '没有新的代码变更，未创建远端分支',
          );
        } catch (error) {
          message.error(
            error instanceof Error ? error.message : '推送工作区分支失败',
          );
        } finally {
          setWorkspaceBusy(false);
        }
      },
    });
  };

  const openWorkspacePreview = async () => {
    if (!workflow || !workspaceStatus?.ready) {
      message.error('请先启动开发工作区');
      return;
    }
    const port = Number(workspacePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      message.error('请输入 1–65535 之间的端口');
      return;
    }
    setWorkspaceBusy(true);
    try {
      const response = await createProductionWorkspacePreviewTicket(
        workflow.threadId,
        { port },
      );
      const result = unwrapData<{ url?: string }>(response);
      if (!result?.url?.startsWith('/api/')) {
        throw new Error('预览地址不是当前站点的受权代理地址');
      }
      setWorkspacePreviewUrl(result.url);
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '创建开发预览失败',
      );
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const exportWorkspace = async () => {
    if (!workflow || !workspaceStatus?.ready) {
      message.error('请先启动开发工作区');
      return;
    }
    setWorkspaceBusy(true);
    try {
      const response = await exportProductionWorkspace(workflow.threadId);
      const result = unwrapData<{ artifact?: ProductionArtifactVersion }>(
        response,
      );
      if (!result?.artifact?.id) throw new Error('导出接口未返回 ZIP 产物');
      await refreshArtifactVersions();
      await downloadArtifact(result.artifact);
      message.success('工作区已保存为新 ZIP 版本');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出工作区失败');
    } finally {
      setWorkspaceBusy(false);
    }
  };

  return {
    workspaceStatus,
    workspaceStatusLoading,
    workspaceStatusLoadFailed,
    workspaceArtifactId,
    setWorkspaceArtifactId,
    workspaceRole,
    setWorkspaceRole,
    workspaceTask,
    workspaceBusy,
    workspaceInstruction,
    setWorkspaceInstruction,
    gitProviders,
    gitProvider,
    setGitProvider,
    gitRepositories,
    gitRepositoriesLoading,
    gitRepositoriesError,
    gitRepositoryId,
    setGitRepositoryId,
    repairTaskOpen,
    setRepairTaskOpen,
    repairTaskRole,
    repairTaskArtifactId,
    repairTaskInstruction,
    setRepairTaskInstruction,
    openWorkspaceRepairTask,
    submitWorkspaceRepairTask,
    workspaceCodingTask,
    workspaceCodingTaskActive,
    workspaceCodingTaskPollingError,
    workspaceCommand,
    setWorkspaceCommand,
    workspaceCommandResult,
    workspaceDevServerCommand,
    setWorkspaceDevServerCommand,
    workspacePort,
    setWorkspacePort,
    workspacePreviewUrl,
    setWorkspacePreviewUrl,
    startWorkspace,
    pushWorkspaceBranch,
    runWorkspaceAgent,
    downloadCodingTaskReport,
    downloadCodingTaskLogs,
    reviewWorkspaceCodingTask,
    cancelWorkspaceCodingTask,
    resumeWorkspaceCodingTask,
    runWorkspaceCommand,
    startWorkspaceDevServer,
    stopWorkspaceDevServer,
    destroyWorkspace,
    openWorkspacePreview,
    exportWorkspace,
  };
}
