import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import {
  type FollowupWorkflowDispatchInput,
  workerSettings,
} from './workflow-dispatch-contract';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { AgentRunsService } from '../agent-runs/agent-runs.service';
import {
  LlmProvider,
  LlmRequestBudgetExceededError,
} from '../../providers/llm/llm.provider';
import type {
  ResumeProductionWorkflowDto,
  ReviseProductionWorkflowDto,
  StartProductionWorkflowDto,
} from './production-workflow.dto';

export const PRODUCTION_WORKFLOW_QUEUE = 'production-workflow';
const DEFAULT_RETRY_DELAY_MS = 2_000;
const RATE_LIMIT_RETRY_DELAY_MS = 30_000;
const MAX_RATE_LIMIT_RETRY_DELAY_MS = 5 * 60_000;

function getRateLimitRetryDelay(
  error: unknown,
  attemptsMade: number,
  seen = new Set<object>(),
): number | undefined {
  if (!error || typeof error !== 'object' || seen.has(error)) return undefined;
  seen.add(error);
  const record = error as Record<string, unknown>;
  const response =
    record.response && typeof record.response === 'object'
      ? (record.response as Record<string, unknown>)
      : undefined;
  const status = Number(record.status ?? record.statusCode ?? response?.status);
  if (status === 429) {
    const headers = record.headers ?? response?.headers;
    let retryAfter: string | null | undefined;
    if (
      headers &&
      typeof headers === 'object' &&
      'get' in headers &&
      typeof (headers as { get?: unknown }).get === 'function'
    ) {
      retryAfter = (headers as { get(name: string): string | null }).get(
        'retry-after',
      );
    } else if (headers && typeof headers === 'object') {
      const entry = Object.entries(headers as Record<string, unknown>).find(
        ([name]) => name.toLowerCase() === 'retry-after',
      );
      retryAfter = typeof entry?.[1] === 'string' ? entry[1] : undefined;
    }
    const seconds = retryAfter?.trim() ? Number(retryAfter) : Number.NaN;
    const retryAt = retryAfter ? Date.parse(retryAfter) : Number.NaN;
    const requestedDelay = Number.isFinite(seconds)
      ? seconds * 1_000
      : Number.isFinite(retryAt)
      ? retryAt - Date.now()
      : undefined;
    const fallbackDelay = Math.min(
      RATE_LIMIT_RETRY_DELAY_MS * 2 ** Math.max(0, attemptsMade - 1),
      MAX_RATE_LIMIT_RETRY_DELAY_MS,
    );
    return Math.min(
      MAX_RATE_LIMIT_RETRY_DELAY_MS,
      Math.max(1_000, requestedDelay ?? fallbackDelay),
    );
  }
  return getRateLimitRetryDelay(record.cause, attemptsMade, seen);
}

export function productionWorkflowBackoff(
  attemptsMade: number,
  type = 'production-workflow',
  error?: Error,
): number {
  if (type !== 'production-workflow') return -1;
  return (
    getRateLimitRetryDelay(error, attemptsMade) ??
    DEFAULT_RETRY_DELAY_MS * 2 ** Math.max(0, attemptsMade - 1)
  );
}

export type ProductionWorkflowJob =
  | {
      id: string;
      operation: 'coding_task';
      threadId: string;
      userId: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      taskId: string;
      taskAttempt: number;
      resume: boolean;
    }
  | {
      id: string;
      operation: 'start';
      threadId: string;
      userId: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      dto: StartProductionWorkflowDto;
    }
  | {
      id: string;
      operation: 'resume';
      threadId: string;
      userId: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      approvalActorUserId?: string;
      dto: ResumeProductionWorkflowDto;
    }
  | {
      id: string;
      operation: 'revise';
      threadId: string;
      userId: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      dto: ReviseProductionWorkflowDto;
    }
  | {
      id: string;
      operation: 'followup';
      threadId: string;
      userId: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      dto: FollowupWorkflowDispatchInput;
    }
  | {
      id: string;
      operation: 'retry_task';
      threadId: string;
      userId: string;
      tenantId?: string;
      orchestrationParentRunId?: string;
      taskId: string;
      role: string;
    }
  | {
      id: string;
      operation: 'delivery_attempt';
      threadId: string;
      userId: string;
      tenantId?: string;
      attemptId: string;
      specDigest: string;
      orchestrationParentRunId?: string;
    };

export interface ProductionWorkflowJobAttempt {
  attempt: number;
  finalAttempt: boolean;
}

/**
 * 生产工作流的持久队列。Redis 可用时由 BullMQ 负责重试与 Worker 接管；
 * 本地没有 Redis 时返回 false，由编排器保留受限的进程内降级路径。
 */
@Injectable()
export class ProductionWorkflowQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(ProductionWorkflowQueueService.name);
  readonly required: boolean;
  private readonly queue?: Queue<ProductionWorkflowJob>;
  private readonly worker?: Worker<ProductionWorkflowJob>;
  private processor?: (
    job: ProductionWorkflowJob,
    attempt: ProductionWorkflowJobAttempt,
  ) => Promise<void>;
  private codingTaskProcessor?: (
    job: Extract<ProductionWorkflowJob, { operation: 'coding_task' }>,
    attempt: ProductionWorkflowJobAttempt,
  ) => Promise<void>;
  private deliveryProcessor?: (
    job: Extract<ProductionWorkflowJob, { operation: 'delivery_attempt' }>,
    attempt: ProductionWorkflowJobAttempt,
  ) => Promise<void>;

  constructor(
    @Optional() config?: ConfigService,
    @Optional() private readonly llmProvider?: LlmProvider,
    @Optional() private readonly agentRuns?: AgentRunsService,
  ) {
    const nodeEnv =
      config?.get<string>('nodeEnv') ?? process.env.NODE_ENV ?? 'development';
    this.required =
      nodeEnv === 'production' ||
      config?.get<boolean>('core.requireDependencies') === true;
    const redisUrl = config?.get<string>('redis.url');
    if (!redisUrl) return;
    const failedRetentionSeconds = Math.min(
      Math.max(
        Number(
          config?.get<number>('workflowQueue.failedRetentionSeconds') ?? 604800,
        ),
        3600,
      ),
      31_536_000,
    );
    const connection = { url: redisUrl };
    this.queue = new Queue(PRODUCTION_WORKFLOW_QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'production-workflow',
          delay: DEFAULT_RETRY_DELAY_MS,
        },
        removeOnComplete: { age: 86_400 },
        removeOnFail: { age: failedRetentionSeconds },
      },
    });
    const workerPolicy = workerSettings(process.env);
    if (workerPolicy.enabled) {
      this.worker = new Worker(
        PRODUCTION_WORKFLOW_QUEUE,
        async (job) => {
          const processor =
            job.data.operation === 'coding_task'
              ? this.codingTaskProcessor
              : job.data.operation === 'delivery_attempt'
              ? this.deliveryProcessor
              : this.processor;
          if (!processor) {
            throw new Error(
              job.data.operation === 'coding_task'
                ? 'coding task processor is not registered'
                : job.data.operation === 'delivery_attempt'
                ? 'delivery processor is not registered'
                : 'production workflow processor is not registered',
            );
          }
          const attempt = {
            attempt: job.attemptsMade + 1,
            finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
          };
          const orchestrationParentRunId =
            job.data.orchestrationParentRunId?.trim();
          let usageWrites = Promise.resolve();
          try {
            const process = () => processor(job.data, attempt);
            const processWithRequestBudget = () =>
              this.llmProvider
                ? this.llmProvider.runWithRequestBudget(process)
                : process();
            if (orchestrationParentRunId) {
              const agentRuns = this.agentRuns;
              const llmProvider = this.llmProvider;
              if (!agentRuns || !llmProvider) {
                throw new Error(
                  'V2 child usage tracking dependencies unavailable',
                );
              }
              const childRun = await agentRuns.findLatestByThread(
                job.data.threadId,
                job.data.tenantId,
              );
              if (
                !childRun ||
                childRun.orchestrationParentRunId !== orchestrationParentRunId
              ) {
                throw new Error(
                  `V2 child run scope mismatch threadId=${job.data.threadId}`,
                );
              }
              await llmProvider.runWithUsage((usage) => {
                usageWrites = usageWrites.then(() =>
                  agentRuns.recordV2ChildModelUsage(
                    childRun.id,
                    orchestrationParentRunId,
                    usage,
                  ),
                );
              }, processWithRequestBudget);
            } else {
              await processWithRequestBudget();
            }
            await usageWrites;
          } catch (error) {
            if (error instanceof LlmRequestBudgetExceededError) job.discard();
            throw error;
          } finally {
            await usageWrites;
          }
        },
        {
          connection,
          concurrency: workerPolicy.concurrency,
          settings: { backoffStrategy: productionWorkflowBackoff },
        },
      );
      this.worker.on('failed', (job, error) => {
        this.logger.error(
          JSON.stringify({
            event: 'production_workflow.dead_letter',
            jobId: job?.id ?? null,
            threadId: job?.data.threadId ?? null,
            userId: job?.data.userId ?? null,
            tenantId: job?.data.tenantId ?? null,
            operation: job?.data.operation ?? null,
            attemptsMade: job?.attemptsMade ?? null,
            error: error.message.slice(0, 500),
          }),
        );
      });
    }
  }

  registerProcessor(
    processor: (
      job: ProductionWorkflowJob,
      attempt: ProductionWorkflowJobAttempt,
    ) => Promise<void>,
  ): void {
    this.processor = processor;
  }

  registerCodingTaskProcessor(
    processor: (
      job: Extract<ProductionWorkflowJob, { operation: 'coding_task' }>,
      attempt: ProductionWorkflowJobAttempt,
    ) => Promise<void>,
  ): void {
    if (this.codingTaskProcessor) {
      throw new Error('coding task processor is already registered');
    }
    this.codingTaskProcessor = processor;
  }

  registerDeliveryProcessor(
    processor: (
      job: Extract<ProductionWorkflowJob, { operation: 'delivery_attempt' }>,
      attempt: ProductionWorkflowJobAttempt,
    ) => Promise<void>,
  ): void {
    if (this.deliveryProcessor) {
      throw new Error('delivery processor is already registered');
    }
    this.deliveryProcessor = processor;
  }

  isEnabled(): boolean {
    return Boolean(this.queue);
  }

  isRequired(): boolean {
    return this.required;
  }

  async enqueue(job: ProductionWorkflowJob): Promise<boolean> {
    if (!this.queue) {
      if (this.required) {
        throw new Error(
          '生产工作流要求使用 Redis 持久队列，当前队列未初始化，拒绝降级到进程内执行。',
        );
      }
      return false;
    }
    await this.queue.add('advance', job, { jobId: job.id });
    return true;
  }

  async jobState(jobId: string): Promise<string | null> {
    const job = await this.queue?.getJob(jobId);
    return job ? job.getState() : null;
  }

  async getStatus(): Promise<{
    enabled: boolean;
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  }> {
    if (!this.queue) {
      return { enabled: false, waiting: 0, active: 0, completed: 0, failed: 0 };
    }
    const [waiting, active, completed, failed] = await Promise.all([
      this.queue.getWaitingCount(),
      this.queue.getActiveCount(),
      this.queue.getCompletedCount(),
      this.queue.getFailedCount(),
    ]);
    return { enabled: true, waiting, active, completed, failed };
  }

  /**
   * 失败任务即本队列的轻量死信入口。按 userId 过滤，避免运营接口跨租户泄露任务输入。
   */
  async listFailed(userId: string, limit = 50) {
    if (!this.queue) return [];
    const jobs = await this.queue.getFailed(0, Math.max(0, limit - 1));
    return jobs
      .filter((job) => job.data.userId === userId)
      .map((job) => ({
        id: job.id,
        operation: job.data.operation,
        threadId: job.data.threadId,
        attemptsMade: job.attemptsMade,
        failedReason: job.failedReason ?? null,
        failedAt: job.finishedOn ?? null,
      }));
  }

  async retryFailed(
    jobId: string,
    userId: string,
  ): Promise<{ retried: boolean; reason?: string }> {
    if (!this.queue) return { retried: false, reason: 'queue is disabled' };
    const job = await this.queue.getJob(jobId);
    if (!job) return { retried: false, reason: 'job was expired or not found' };
    if (job.data.userId !== userId)
      return { retried: false, reason: 'not found' };
    const state = await job.getState();
    if (state !== 'failed') {
      return { retried: false, reason: `job state is ${state}` };
    }
    await job.retry();
    return { retried: true };
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
