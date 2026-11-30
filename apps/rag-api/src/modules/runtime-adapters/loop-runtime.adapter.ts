import { Injectable, Optional } from '@nestjs/common';
import { AgentLoopService } from '../agent-loop/agent-loop.service';
import {
  AgentLoopResumeError,
  type AgentLoopInput,
} from '../agent-loop/agent-loop.types';
import { AgentRunsService } from '../agent-runs/agent-runs.service';
import { AgentRuntimeEventsService } from '../agent-runtime-events/agent-runtime-events.service';
import { RedisProvider } from '../../providers/redis/redis.provider';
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

const LOOP_CANCEL_TTL_SECONDS = 24 * 60 * 60;

@Injectable()
export class LoopRuntimeAdapter implements RuntimeAdapter {
  readonly id = 'loop' as const;
  readonly capabilities: RuntimeCapabilities = {
    streaming: false,
    checkpointedResume: true,
    approvalGate: false,
    cancellation: true,
    multiRoleDag: false,
    sandboxExecution: false,
    asyncQueue: false,
  };

  constructor(
    private readonly agentLoop: AgentLoopService,
    private readonly runtimeEvents: AgentRuntimeEventsService,
    private readonly redis: RedisProvider,
    @Optional() private readonly agentRuns?: AgentRunsService,
  ) {}

  async start(input: RuntimeStartInput): Promise<RuntimeExecutionResult> {
    const loopInput = this.extractLoopInput(input.payload, input.actor);
    try {
      const result = await this.agentLoop.run(loopInput);
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(result.status),
        rawStatus: result.status,
        runId: loopInput.runId,
        threadId: loopInput.threadId,
        taskId: loopInput.taskId,
        summary: result.terminationReason,
        output: result,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async status(input: RuntimeStatusInput): Promise<RuntimeExecutionResult> {
    const threadId = requireNonEmptyString(
      input.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    try {
      if (input.runId && this.agentRuns) {
        try {
          const run = await this.agentRuns.get(
            input.runId,
            input.actor.tenantId,
          );
          return {
            executor: this.id,
            status: normalizeRuntimeStatus(run.status),
            rawStatus: run.status,
            runId: run.id,
            threadId: run.threadId,
            summary: run.resultSummary ?? run.errorMessage ?? undefined,
            output: run,
            events: input.omitEvents ? undefined : mapRuntimeEvents(run.events),
            capabilities: this.capabilities,
          };
        } catch (error) {
          const err = error as { status?: number; name?: string };
          if (err?.status !== 404 && err?.name !== 'NotFoundException') {
            throw error;
          }
        }
      }

      const events = await this.runtimeEvents.list(
        threadId,
        input.runId,
        input.actor.tenantId?.trim() || 'legacy',
        undefined,
        200,
      );
      if (events.length === 0) {
        throw new RuntimeAdapterError(
          'NOT_FOUND',
          `No loop events found for thread ${threadId}`,
          this.id,
        );
      }
      const terminal = [...events]
        .reverse()
        .find((event) => event.eventType.startsWith('agent.loop.'));
      const rawStatus = terminal
        ? terminal.eventType.replace('agent.loop.', '')
        : 'running';
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(rawStatus),
        rawStatus,
        runId: input.runId,
        threadId,
        events: input.omitEvents ? undefined : mapRuntimeEvents(events),
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async cancel(input: RuntimeCancelInput): Promise<RuntimeExecutionResult> {
    const threadId = requireNonEmptyString(
      input.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    const runId = input.runId ?? 'anonymous';
    try {
      if (input.runId && this.agentRuns) {
        try {
          const run = await this.agentRuns.cancel(input.runId, input.reason);
          return {
            executor: this.id,
            status: normalizeRuntimeStatus(run.status, 'cancelled'),
            rawStatus: run.status,
            runId: run.id,
            threadId: run.threadId,
            summary: run.cancelReason ?? input.reason,
            output: run,
            capabilities: this.capabilities,
          };
        } catch (error) {
          const err = error as { status?: number; name?: string };
          if (err?.status !== 404 && err?.name !== 'NotFoundException') {
            throw error;
          }
        }
      }

      if (!this.redis.isEnabled()) {
        throw new RuntimeAdapterError(
          'EXECUTION_FAILED',
          'Redis unavailable; cannot persist loop cancellation marker',
          this.id,
        );
      }
      await this.redis.setRequiredOrThrow(
        `agent-loop:cancel:${threadId}:${runId}`,
        'cancelled',
        LOOP_CANCEL_TTL_SECONDS,
      );
      return {
        executor: this.id,
        status: 'cancelled',
        rawStatus: 'cancelled',
        runId: input.runId,
        threadId,
        summary: input.reason ?? '用户取消运行',
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async resume(input: RuntimeResumeInput): Promise<RuntimeExecutionResult> {
    const loopInput = this.extractLoopInput(input.payload ?? {}, {
      ...input.actor,
      threadId: input.threadId ?? input.actor.threadId,
    });
    if (input.runId && !loopInput.runId) {
      loopInput.runId = input.runId;
    }
    if (input.taskId && !loopInput.taskId) {
      loopInput.taskId = input.taskId;
    }

    try {
      const result = await this.agentLoop.resume(loopInput);
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(result.status),
        rawStatus: result.status,
        runId: loopInput.runId,
        threadId: loopInput.threadId,
        taskId: loopInput.taskId,
        summary: result.terminationReason,
        output: result,
        capabilities: this.capabilities,
      };
    } catch (error) {
      if (error instanceof AgentLoopResumeError) {
        throw new RuntimeAdapterError('NOT_RESUMABLE', error.message, this.id, {
          resumeCode: error.code,
        });
      }
      throw mapExecutorError(error, this.id, 'NOT_RESUMABLE');
    }
  }

  private extractLoopInput(
    payload: Record<string, unknown>,
    actor: { userId: string; tenantId?: string; threadId?: string },
  ): AgentLoopInput<unknown, unknown> {
    const candidate = (payload.loopInput ?? payload) as Partial<
      AgentLoopInput<unknown, unknown>
    >;
    if (typeof candidate.decide !== 'function') {
      throw new RuntimeAdapterError(
        'INVALID_INPUT',
        'loopInput.decide function is required for loop adapter',
        this.id,
      );
    }
    const threadId = requireNonEmptyString(
      candidate.threadId ?? actor.threadId,
      'threadId',
      this.id,
    );
    return {
      ...(candidate as AgentLoopInput<unknown, unknown>),
      threadId,
      actor: candidate.actor || actor.userId,
      tenantId: candidate.tenantId ?? actor.tenantId,
    };
  }
}
