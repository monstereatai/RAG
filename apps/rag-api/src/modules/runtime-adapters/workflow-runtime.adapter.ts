import { Injectable } from '@nestjs/common';
import { ProductionWorkflowService } from '../workflow/production-workflow.service';
import type {
  ResumeProductionWorkflowDto,
  StartProductionWorkflowDto,
} from '../workflow/production-workflow.dto';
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
  normalizeRuntimeStatus,
  requireNonEmptyString,
} from './runtime-adapter.support';

@Injectable()
export class WorkflowRuntimeAdapter implements RuntimeAdapter {
  readonly id = 'workflow' as const;
  readonly capabilities: RuntimeCapabilities = {
    streaming: false,
    checkpointedResume: true,
    approvalGate: true,
    cancellation: true,
    multiRoleDag: true,
    sandboxExecution: false,
    asyncQueue: true,
  };

  constructor(private readonly workflow: ProductionWorkflowService) {}

  async start(input: RuntimeStartInput): Promise<RuntimeExecutionResult> {
    const dto = (input.payload.dto ??
      input.payload) as StartProductionWorkflowDto;
    const brief =
      (typeof dto?.brief === 'string' && dto.brief.trim()) ||
      input.objective?.trim() ||
      '';
    const projectId =
      typeof dto?.projectId === 'string' ? dto.projectId.trim() : '';
    if (!brief || !projectId) {
      throw new RuntimeAdapterError(
        'INVALID_INPUT',
        'projectId and brief (or objective) are required for workflow adapter',
        this.id,
      );
    }
    const normalizedDto: StartProductionWorkflowDto = {
      ...dto,
      projectId,
      brief,
      threadId: dto.threadId ?? input.actor.threadId,
    };

    try {
      const view =
        input.payload.sync === true
          ? await this.workflow.start(
              normalizedDto,
              input.actor.userId,
              input.actor.tenantId,
            )
          : await this.workflow.startAsync(
              normalizedDto,
              input.actor.userId,
              input.actor.tenantId,
            );
      return this.toResult(view);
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
      const view = await this.workflow.status(
        threadId,
        input.actor.userId,
        input.actor.tenantId,
      );
      return this.toResult(view);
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
    try {
      const view = await this.workflow.cancel(
        threadId,
        input.actor.userId,
        input.actor.tenantId,
        input.reason,
        input.expectedRunId,
      );
      return this.toResult(view);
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
    const dto = (input.payload?.dto ??
      input.payload ?? {
        approval: 'approved',
      }) as ResumeProductionWorkflowDto;

    try {
      const view =
        input.payload?.sync === true
          ? await this.workflow.resume(
              threadId,
              dto,
              input.actor.userId,
              input.actor.tenantId,
            )
          : await this.workflow.resumeAsync(
              threadId,
              dto,
              input.actor.userId,
              input.actor.tenantId,
            );
      return this.toResult(view);
    } catch (error) {
      throw mapExecutorError(error, this.id, 'NOT_RESUMABLE');
    }
  }

  private toResult(view: {
    threadId: string;
    runId?: string;
    status: string;
    error?: string;
  }): RuntimeExecutionResult {
    return {
      executor: this.id,
      status: normalizeRuntimeStatus(view.status),
      rawStatus: view.status,
      runId: view.runId,
      threadId: view.threadId,
      summary: view.error,
      output: view,
      capabilities: this.capabilities,
    };
  }
}
