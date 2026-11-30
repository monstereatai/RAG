import { Injectable } from '@nestjs/common';
import { CodingTaskService } from '../workflow/coding-task.service';
import {
  RuntimeAdapterError,
  type RuntimeAdapter,
  type RuntimeCancelInput,
  type RuntimeCapabilities,
  type RuntimeExecutionResult,
  type RuntimeResumeInput,
  type RuntimeStartInput,
  type RuntimeStatusInput,
} from './runtime-adapter.contract';
import {
  mapExecutorError,
  mapRuntimeEvents,
  normalizeRuntimeStatus,
  requireNonEmptyString,
} from './runtime-adapter.support';

@Injectable()
export class CodingTaskRuntimeAdapter implements RuntimeAdapter {
  readonly id = 'coding_task' as const;
  readonly capabilities: RuntimeCapabilities = {
    streaming: false,
    checkpointedResume: true,
    approvalGate: true,
    cancellation: true,
    multiRoleDag: false,
    sandboxExecution: true,
    asyncQueue: true,
  };

  constructor(private readonly codingTasks: CodingTaskService) {}

  async start(input: RuntimeStartInput): Promise<RuntimeExecutionResult> {
    const threadId = requireNonEmptyString(
      input.payload.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    const body = (input.payload.body ?? input.payload) as Parameters<
      CodingTaskService['submit']
    >[0]['body'];
    const instruction =
      (typeof body?.instruction === 'string' && body.instruction.trim()) ||
      input.objective?.trim() ||
      '';
    if (!body?.artifactId || !body?.requestId || !instruction) {
      throw new RuntimeAdapterError(
        'INVALID_INPUT',
        'artifactId, requestId, and instruction (or objective) are required for coding_task adapter',
        this.id,
      );
    }

    try {
      const result = await this.codingTasks.submit({
        threadId,
        ownerUserId: input.actor.userId,
        tenantId: input.actor.tenantId,
        body: {
          ...body,
          instruction,
        },
      });
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(result.status, 'queued'),
        rawStatus: result.status,
        runId: result.runId,
        threadId,
        taskId: result.taskId,
        output: result,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async status(input: RuntimeStatusInput): Promise<RuntimeExecutionResult> {
    const taskId = requireNonEmptyString(input.taskId, 'taskId', this.id);
    const threadId = requireNonEmptyString(
      input.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    try {
      const result = await this.codingTasks.get({
        taskId,
        threadId,
        ownerUserId: input.actor.userId,
        tenantId: input.actor.tenantId,
        omitRuntimeEvents: input.omitEvents,
      });
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(result.status),
        rawStatus: result.status,
        runId: result.runId ?? undefined,
        threadId: result.threadId,
        taskId: result.taskId,
        summary: result.summary ?? result.error ?? undefined,
        output: result,
        events: input.omitEvents ? undefined : mapRuntimeEvents(result.events),
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async cancel(input: RuntimeCancelInput): Promise<RuntimeExecutionResult> {
    const taskId = requireNonEmptyString(input.taskId, 'taskId', this.id);
    const threadId = requireNonEmptyString(
      input.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    try {
      const result = await this.codingTasks.cancel({
        taskId,
        threadId,
        ownerUserId: input.actor.userId,
        tenantId: input.actor.tenantId,
        reason: input.reason,
      });
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(result.status, 'cancelled'),
        rawStatus: result.status,
        runId: result.runId ?? undefined,
        threadId,
        taskId: result.taskId,
        output: result,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async resume(input: RuntimeResumeInput): Promise<RuntimeExecutionResult> {
    const taskId = requireNonEmptyString(input.taskId, 'taskId', this.id);
    const threadId = requireNonEmptyString(
      input.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    try {
      const result = await this.codingTasks.resume({
        taskId,
        threadId,
        ownerUserId: input.actor.userId,
        tenantId: input.actor.tenantId,
      });
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(result.status, 'queued'),
        rawStatus: result.status,
        runId: result.runId ?? undefined,
        threadId,
        taskId: result.taskId,
        output: result,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id, 'NOT_RESUMABLE');
    }
  }
}
