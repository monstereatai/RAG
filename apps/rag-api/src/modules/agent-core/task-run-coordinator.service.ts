import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { RuntimeExecutorId } from '../runtime-adapters/runtime-adapter.contract';

export type TaskAttemptStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'revision_required'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface RunAttemptRecord {
  runId: string;
  taskId: string;
  attemptNumber: number;
  executor: RuntimeExecutorId;
  source: string;
  triggerReason: 'initial' | 'retry' | 'resume' | 'followup';
  status: TaskAttemptStatus;
  resultSummary?: string;
  reportRef?: string;
  error?: string;
  cancelReason?: string;
  createdAt: string;
  finishedAt?: string;
}

export interface BusinessTaskRecord {
  taskId: string;
  tenantId: string;
  ownerUserId: string;
  threadId: string;
  goal: string;
  source: string;
  maxConcurrentAttempts: number;
  currentRunId?: string;
  attempts: RunAttemptRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface AggregatedTaskView {
  taskId: string;
  tenantId: string;
  ownerUserId: string;
  threadId: string;
  goal: string;
  source: string;
  currentAttempt?: RunAttemptRecord;
  latestCompletedReport?: {
    runId: string;
    attemptNumber: number;
    reportRef?: string;
    resultSummary?: string;
    finishedAt?: string;
  };
  totalAttempts: number;
  attempts: RunAttemptRecord[];
}

const ACTIVE_ATTEMPT_STATUSES = new Set<TaskAttemptStatus>([
  'queued',
  'running',
  'waiting_approval',
  'revision_required',
]);

@Injectable()
export class TaskRunCoordinatorService {
  private readonly tasks = new Map<string, BusinessTaskRecord>();
  private readonly runToTask = new Map<string, string>();

  inventoryLifecycleModels() {
    return {
      task: {
        entity: 'AgentTaskEntity',
        stableKey: 'id (taskId) + (tenantId, ownerUserId, requestId)',
        role: '业务目标、依赖、输入输出产物引用与重试计数',
      },
      run: {
        entity: 'AgentRunEntity',
        stableKey: 'id (runId) + threadId',
        role: '单次执行尝试、节点状态、预算消耗、取消信号与审计轨迹',
      },
      workflow: {
        entity: 'ProductionWorkflowState',
        stableKey: 'threadId + runId',
        role: '多岗位 DAG 检查点、审批与修订轮次',
      },
      codingTask: {
        entity: 'AgentTaskEntity (taskType=coding_task) + AgentRunEntity',
        stableKey: 'taskId + runId',
        role: '隔离沙箱编码与 QA 验证任务及历史交付产物',
      },
    };
  }

  createTaskWithInitialRun(input: {
    taskId?: string;
    runId?: string;
    tenantId?: string;
    ownerUserId: string;
    threadId: string;
    goal: string;
    executor: RuntimeExecutorId;
    source: string;
    maxConcurrentAttempts?: number;
  }): { task: BusinessTaskRecord; attempt: RunAttemptRecord } {
    const taskId = input.taskId?.trim() || `task_${randomUUID()}`;
    if (this.tasks.has(taskId)) {
      throw new ConflictException(`Task ${taskId} already exists`);
    }
    const now = new Date().toISOString();
    const runId = input.runId?.trim() || `run_${randomUUID()}`;
    const attempt: RunAttemptRecord = {
      runId,
      taskId,
      attemptNumber: 1,
      executor: input.executor,
      source: input.source,
      triggerReason: 'initial',
      status: 'queued',
      createdAt: now,
    };
    const task: BusinessTaskRecord = {
      taskId,
      tenantId: input.tenantId?.trim() || 'legacy',
      ownerUserId: input.ownerUserId,
      threadId: input.threadId,
      goal: input.goal,
      source: input.source,
      maxConcurrentAttempts: Math.max(1, input.maxConcurrentAttempts ?? 1),
      currentRunId: runId,
      attempts: [attempt],
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.set(taskId, task);
    this.runToTask.set(runId, taskId);
    return {
      task: this.cloneTask(task),
      attempt: { ...attempt },
    };
  }

  createRetryAttempt(input: {
    taskId: string;
    runId?: string;
    executor?: RuntimeExecutorId;
    source?: string;
    triggerReason?: 'retry' | 'resume' | 'followup';
  }): RunAttemptRecord {
    const task = this.tasks.get(input.taskId);
    if (!task) {
      throw new NotFoundException(`Task ${input.taskId} not found`);
    }
    const activeCount = task.attempts.filter((a) =>
      ACTIVE_ATTEMPT_STATUSES.has(a.status),
    ).length;
    if (activeCount >= task.maxConcurrentAttempts) {
      throw new ConflictException(
        `Task ${input.taskId} already has ${activeCount} active attempt(s); limit is ${task.maxConcurrentAttempts}`,
      );
    }
    const previous = task.attempts[task.attempts.length - 1];
    const runId = input.runId?.trim() || `run_${randomUUID()}`;
    const now = new Date().toISOString();
    const attempt: RunAttemptRecord = {
      runId,
      taskId: task.taskId,
      attemptNumber: task.attempts.length + 1,
      executor: input.executor ?? previous?.executor ?? 'rag',
      source: input.source ?? task.source,
      triggerReason: input.triggerReason ?? 'retry',
      status: 'queued',
      createdAt: now,
    };
    task.attempts.push(attempt);
    task.currentRunId = runId;
    task.updatedAt = now;
    this.runToTask.set(runId, task.taskId);
    return { ...attempt };
  }

  completeAttempt(
    runId: string,
    update: {
      status: Exclude<TaskAttemptStatus, 'queued' | 'running'>;
      resultSummary?: string;
      reportRef?: string;
      error?: string;
    },
  ): RunAttemptRecord {
    const attempt = this.findMutableAttempt(runId);
    attempt.status = update.status;
    if (update.resultSummary !== undefined) {
      attempt.resultSummary = update.resultSummary;
    }
    if (update.reportRef !== undefined) {
      attempt.reportRef = update.reportRef;
    }
    if (update.error !== undefined) {
      attempt.error = update.error;
    }
    if (
      update.status === 'completed' ||
      update.status === 'failed' ||
      update.status === 'cancelled'
    ) {
      attempt.finishedAt = new Date().toISOString();
    }
    const task = this.tasks.get(attempt.taskId)!;
    task.updatedAt = new Date().toISOString();
    return { ...attempt };
  }

  cancelAttempt(runId: string, reason = '用户取消运行'): RunAttemptRecord {
    const attempt = this.findMutableAttempt(runId);
    if (
      attempt.status === 'completed' ||
      attempt.status === 'failed' ||
      attempt.status === 'cancelled'
    ) {
      return { ...attempt };
    }
    attempt.status = 'cancelled';
    attempt.cancelReason = reason;
    attempt.error = reason;
    attempt.finishedAt = new Date().toISOString();
    const task = this.tasks.get(attempt.taskId)!;
    task.updatedAt = new Date().toISOString();
    return { ...attempt };
  }

  getTaskSummary(taskId: string): AggregatedTaskView {
    const task = this.tasks.get(taskId);
    if (!task) {
      throw new NotFoundException(`Task ${taskId} not found`);
    }
    const attempts = task.attempts.map((a) => ({ ...a }));
    const currentAttempt = attempts.find((a) => a.runId === task.currentRunId);
    const latestCompleted = [...attempts]
      .reverse()
      .find((a) => a.status === 'completed');

    return {
      taskId: task.taskId,
      tenantId: task.tenantId,
      ownerUserId: task.ownerUserId,
      threadId: task.threadId,
      goal: task.goal,
      source: task.source,
      ...(currentAttempt ? { currentAttempt } : {}),
      ...(latestCompleted
        ? {
            latestCompletedReport: {
              runId: latestCompleted.runId,
              attemptNumber: latestCompleted.attemptNumber,
              ...(latestCompleted.reportRef
                ? { reportRef: latestCompleted.reportRef }
                : {}),
              ...(latestCompleted.resultSummary
                ? { resultSummary: latestCompleted.resultSummary }
                : {}),
              ...(latestCompleted.finishedAt
                ? { finishedAt: latestCompleted.finishedAt }
                : {}),
            },
          }
        : {}),
      totalAttempts: attempts.length,
      attempts,
    };
  }

  traceRun(runId: string): {
    task: AggregatedTaskView;
    attempt: RunAttemptRecord;
  } {
    const taskId = this.runToTask.get(runId);
    if (!taskId) {
      throw new NotFoundException(`Run ${runId} not found`);
    }
    const task = this.getTaskSummary(taskId);
    const attempt = task.attempts.find((item) => item.runId === runId)!;
    return { task, attempt };
  }

  private findMutableAttempt(runId: string): RunAttemptRecord {
    const taskId = this.runToTask.get(runId);
    if (!taskId) {
      throw new NotFoundException(`Run ${runId} not found`);
    }
    const task = this.tasks.get(taskId)!;
    const attempt = task.attempts.find((a) => a.runId === runId);
    if (!attempt) {
      throw new NotFoundException(`Attempt ${runId} not found`);
    }
    return attempt;
  }

  private cloneTask(task: BusinessTaskRecord): BusinessTaskRecord {
    return {
      ...task,
      attempts: task.attempts.map((a) => ({ ...a })),
    };
  }
}
