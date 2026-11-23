import { Service, type Context } from '@deepseek-ai/cordis';
import { bindTypertRemote, Remote } from '@deepseek-ai/dsh-typert-protocol';
import type {} from './typert-compat.js';
import type { TypertGatewayBinding } from '@deepseek-ai/dsh-typert-protocol';
import { AgentOpsApiClient } from './agent-ops-api-client.js';
import type { Config } from './agent-ops-config.js';
import type {
  CodingTaskRequest,
  CodingTaskReviewRequest,
  JsonValue,
  ProductionArtifactTarget,
} from './types.js';

/** Host-only bridge: the current user's credential never crosses into the renderer. */
export class AgentOpsRemoteService extends Service {
  static inject = ['credentials'];
  readonly typertRemote: TypertGatewayBinding<this> = bindTypertRemote(this, 'ragAgentOps');

  private readonly client: AgentOpsApiClient;

  constructor(ctx: Context, config: Config) {
    super(ctx, 'ragAgentOps');
    this.client = new AgentOpsApiClient(ctx, config);
  }

  @Remote('workflows')
  workflows(signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>('agent-ops/workflows', signal);
  }

  @Remote('workflow')
  workflow(threadId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}`,
      signal,
    );
  }

  @Remote('artifacts')
  artifacts(threadId: string, signal: AbortSignal): Promise<JsonValue> {
    return this.client.get<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/artifacts`,
      signal,
    );
  }

  @Remote('generateArtifacts')
  generateArtifacts(
    threadId: string,
    targets: ProductionArtifactTarget[],
    signal: AbortSignal,
  ): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/artifacts/generate`,
      { targets },
      signal,
      180_000,
    );
  }

  @Remote('tasks')
  tasks(threadId: string | undefined, signal: AbortSignal): Promise<JsonValue> {
    const query = threadId ? `?threadId=${encodeURIComponent(threadId)}` : '';
    return this.client.get<JsonValue>(`agent-ops/tasks${query}`, signal);
  }

  @Remote('runtimeEvents')
  runtimeEvents(
    threadId: string,
    runId: string | undefined,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    const query = new URLSearchParams({ threadId });
    if (runId) query.set('runId', runId);
    return this.client.get<JsonValue>(
      `agent-ops/runtime-events?${query}`,
      signal,
    );
  }

  @Remote('submitCodingTask')
  submitCodingTask(
    request: CodingTaskRequest,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    const { threadId, ...body } = request;
    return this.client.post<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks`,
      { ...body, requestId: body.requestId ?? globalThis.crypto.randomUUID() },
      signal,
    );
  }

  @Remote('codingTask')
  codingTask(
    threadId: string,
    taskId: string,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    return this.client.get<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}`,
      signal,
    );
  }

  @Remote('cancelCodingTask')
  cancelCodingTask(
    threadId: string,
    taskId: string,
    reason: string | undefined,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}/cancel`,
      { reason },
      signal,
    );
  }

  @Remote('resumeCodingTask')
  resumeCodingTask(
    threadId: string,
    taskId: string,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    return this.client.post<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}/resume`,
      {},
      signal,
    );
  }

  @Remote('reviewCodingTask')
  reviewCodingTask(
    request: CodingTaskReviewRequest,
    signal: AbortSignal,
  ): Promise<JsonValue> {
    const { threadId, taskId, ...body } = request;
    return this.client.post<JsonValue>(
      `agent-ops/workflows/${encodeURIComponent(threadId)}/workspace/coding-tasks/${encodeURIComponent(taskId)}/review`,
      { ...body, reviewId: body.reviewId ?? globalThis.crypto.randomUUID() },
      signal,
    );
  }
}
