import { Injectable } from '@nestjs/common';
import { ChatService } from '../chat/chat.service';
import { AgentRunsService } from '../agent-runs/agent-runs.service';
import type { ChatDto } from '../chat/chat.dto';
import type { ChatExecutionOptions } from '../chat/chat-runtime.types';
import type { SseEvent } from '../../rag/agentic/sse-event';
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
export class RagRuntimeAdapter implements RuntimeAdapter {
  readonly id = 'rag' as const;
  readonly capabilities: RuntimeCapabilities = {
    streaming: true,
    checkpointedResume: true,
    approvalGate: true,
    cancellation: true,
    multiRoleDag: false,
    sandboxExecution: false,
    asyncQueue: false,
  };

  constructor(
    private readonly chatService: ChatService,
    private readonly agentRuns: AgentRunsService,
  ) {}

  async start(input: RuntimeStartInput): Promise<RuntimeExecutionResult> {
    const query =
      (typeof input.payload.query === 'string' && input.payload.query.trim()) ||
      input.objective?.trim() ||
      '';
    if (!query) {
      throw new RuntimeAdapterError(
        'INVALID_INPUT',
        'query or objective is required for rag adapter',
        this.id,
      );
    }

    const dto: ChatDto = {
      ...(input.payload as Partial<ChatDto>),
      query,
      threadId:
        (typeof input.payload.threadId === 'string' &&
          input.payload.threadId) ||
        input.actor.threadId,
    };

    const executionOptions: ChatExecutionOptions = {
      ...(input.payload.executionOptions as ChatExecutionOptions | undefined),
      tenantId: input.actor.tenantId,
    };

    const onEvent = input.onEvent
      ? (event: SseEvent) => {
          input.onEvent?.({
            eventType: event.type,
            payload: event.data,
          });
        }
      : undefined;

    try {
      const response = await this.chatService.chat(
        dto,
        input.actor.userId,
        onEvent,
        executionOptions,
      );
      const rawStatus =
        response.executionState?.phase === 'approval' ||
        response.executionState?.paused
          ? 'waiting_approval'
          : response.executionState?.phase === 'failed'
            ? 'failed'
            : 'completed';
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(rawStatus),
        rawStatus,
        runId: response.runId,
        threadId: response.threadId,
        summary: response.answer,
        output: response,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async status(input: RuntimeStatusInput): Promise<RuntimeExecutionResult> {
    const threadId = input.threadId ?? input.actor.threadId;
    try {
      let runId = input.runId;
      if (!runId) {
        const resolvedThreadId = requireNonEmptyString(
          threadId,
          'runId or threadId',
          this.id,
        );
        const latest = await this.agentRuns.findLatestByThread(
          resolvedThreadId,
          input.actor.tenantId,
        );
        if (!latest) {
          throw new RuntimeAdapterError(
            'NOT_FOUND',
            `No agent run found for thread ${resolvedThreadId}`,
            this.id,
          );
        }
        runId = latest.id;
      }
      const run = await this.agentRuns.get(runId, input.actor.tenantId);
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
      throw mapExecutorError(error, this.id);
    }
  }

  async cancel(input: RuntimeCancelInput): Promise<RuntimeExecutionResult> {
    try {
      const run = input.runId
        ? await this.agentRuns.cancel(input.runId, input.reason)
        : await this.agentRuns.cancelActiveForThread(
            requireNonEmptyString(
              input.threadId ?? input.actor.threadId,
              'runId or threadId',
              this.id,
            ),
            input.actor.userId,
            input.reason,
            input.actor.tenantId,
          );
      if (!run) {
        throw new RuntimeAdapterError(
          'NOT_FOUND',
          'No active rag run found to cancel',
          this.id,
        );
      }
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(run.status, 'cancelled'),
        rawStatus: run.status,
        runId: run.id,
        threadId: run.threadId,
        summary: run.cancelReason ?? run.errorMessage ?? undefined,
        output: run,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id);
    }
  }

  async resume(input: RuntimeResumeInput): Promise<RuntimeExecutionResult> {
    const threadId = requireNonEmptyString(
      input.threadId ?? input.actor.threadId,
      'threadId',
      this.id,
    );
    const approval =
      input.payload?.approval === 'rejected' ? 'rejected' : 'approved';
    const feedback =
      typeof input.payload?.feedback === 'string'
        ? input.payload.feedback
        : undefined;
    const onEvent = input.onEvent
      ? (event: SseEvent) => {
          input.onEvent?.({
            eventType: event.type,
            payload: event.data,
          });
        }
      : undefined;

    try {
      const response = await this.chatService.resume(
        threadId,
        approval,
        feedback,
        input.actor.userId,
        input.actor.tenantId,
        onEvent,
      );
      const rawStatus =
        response.executionState?.phase === 'approval' ||
        response.executionState?.paused
          ? 'waiting_approval'
          : response.executionState?.phase === 'failed'
            ? 'failed'
            : 'completed';
      return {
        executor: this.id,
        status: normalizeRuntimeStatus(rawStatus),
        rawStatus,
        runId: response.runId,
        threadId: response.threadId,
        summary: response.answer,
        output: response,
        capabilities: this.capabilities,
      };
    } catch (error) {
      throw mapExecutorError(error, this.id, 'NOT_RESUMABLE');
    }
  }
}
