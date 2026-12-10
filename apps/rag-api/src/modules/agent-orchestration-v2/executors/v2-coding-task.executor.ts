import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AgentTasksService } from '../../agent-tasks/agent-tasks.service';
import { CodingTaskService } from '../../workflow/coding-task.service';
import type {
  V2Executor,
  V2ExecutorInput,
  V2ExecutorResult,
} from '../contracts/orchestration-v2.types';

@Injectable()
export class V2CodingTaskExecutor implements V2Executor {
  readonly id = 'coding_task' as const;
  readonly capabilities = ['sandbox_execution', 'async_queue', 'cancellation'];

  constructor(
    private readonly codingTasks: CodingTaskService,
    private readonly tasks: AgentTasksService,
  ) {}

  async execute(input: V2ExecutorInput): Promise<V2ExecutorResult> {
    const prior = input.run.taskStates[input.task.taskId]?.childRun;
    const threadId =
      typeof prior?.threadId === 'string'
        ? prior.threadId
        : stableUuid(`${input.run.runId}:${input.task.taskId}:coding`);
    const requestId = stableUuid(
      `${input.run.runId}:${input.task.taskId}:request`,
    );
    let taskId = typeof prior?.taskId === 'string' ? prior.taskId : undefined;
    let lastChildStatus =
      typeof prior?.status === 'string' ? prior.status : 'queued';

    if (!taskId) {
      const accepted = await this.codingTasks.submit({
        threadId,
        ownerUserId: input.actor.userId,
        tenantId: input.actor.tenantId,
        orchestrationParentRunId: input.run.runId,
        body: {
          artifactId: String(input.task.input.artifactId),
          instruction:
            typeof input.task.input.instruction === 'string'
              ? input.task.input.instruction
              : input.task.objective,
          requestId,
          role: this.role(input.task.input.role),
          task: input.task.input.task === 'verify' ? 'verify' : 'code',
        },
      });
      taskId = accepted.taskId;
      await input.onCheckpoint({
        executor: this.id,
        threadId,
        taskId,
        runId: accepted.runId,
        status: 'queued',
      });
      lastChildStatus = 'queued';
      await input.onEvent('task.started', input.task.taskId, {
        executor: this.id,
        childRunId: accepted.runId,
      });
    }

    while (
      !input.signal.aborted &&
      Date.now() < Date.parse(input.run.budget.deadlineAt)
    ) {
      const task = await this.tasks.findOwnedCodingTask(
        taskId,
        input.actor.userId,
        input.actor.tenantId,
        threadId,
      );
      const childRun = {
        threadId,
        taskId: task.id,
        runId: task.runId,
        status: task.status,
      };
      if (task.status !== lastChildStatus) {
        await input.onCheckpoint(childRun);
        lastChildStatus = task.status;
      }
      if (task.runId) await input.onChildUsage(task.runId);
      if (task.status === 'completed' || task.status === 'approved') {
        return {
          status: 'completed',
          artifactType: 'coding_task_result',
          childRun,
          sourceRefs: task.outputArtifactId ? [task.outputArtifactId] : [],
          content: {
            summary: task.resultSummary ?? `Coding task ${task.id} completed`,
            status: task.status,
            outputArtifactId: task.outputArtifactId,
            verification: task.verification,
          },
        };
      }
      if (
        ['failed', 'blocked', 'rejected', 'cancelled'].includes(task.status)
      ) {
        return {
          status: task.status === 'blocked' ? 'blocked' : 'failed',
          artifactType: 'coding_task_result',
          childRun,
          error:
            task.errorMessage ??
            task.resultSummary ??
            `Coding task ${task.status}`,
          attribution: 'execution_miss',
        };
      }
      await delay(750, input.signal);
    }
    if (input.signal.aborted) {
      await this.cancel(input, 'V2 Run cancelled');
      return {
        status: 'blocked',
        artifactType: 'coding_task_result',
        error: 'Coding task 已取消',
        attribution: 'execution_miss',
        childRun: { threadId, taskId },
      };
    }
    await this.cancel(input, 'V2 Run deadline exceeded').catch(() => undefined);
    return {
      status: 'failed',
      artifactType: 'coding_task_result',
      error: 'Coding task 超过 V2 Run 总时限',
      attribution: 'execution_miss',
      childRun: { threadId, taskId },
    };
  }

  async cancel(input: V2ExecutorInput, reason?: string): Promise<void> {
    const child = input.run.taskStates[input.task.taskId]?.childRun;
    if (typeof child?.taskId !== 'string' || typeof child.threadId !== 'string')
      return;
    await this.codingTasks.cancel({
      taskId: child.taskId,
      threadId: child.threadId,
      ownerUserId: input.actor.userId,
      tenantId: input.actor.tenantId,
      reason,
    });
  }

  private role(value: unknown): 'frontend' | 'backend' | 'qa' {
    return value === 'frontend' || value === 'qa' ? value : 'backend';
  }
}

function stableUuid(value: string): string {
  const hex = createHash('sha256')
    .update(value)
    .digest('hex')
    .slice(0, 32)
    .split('');
  hex[12] = '5';
  hex[16] = 'a';
  const result = hex.join('');
  return `${result.slice(0, 8)}-${result.slice(8, 12)}-${result.slice(12, 16)}-${result.slice(16, 20)}-${result.slice(20)}`;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = () => finish();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
