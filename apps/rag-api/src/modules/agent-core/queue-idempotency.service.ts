import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  PRODUCTION_WORKFLOW_QUEUE,
  productionWorkflowBackoff,
} from '../workflow/production-workflow-queue.service';
import { SCHEDULED_JOB_QUEUE } from '../jobs/scheduled-job-queue.service';

export interface EnqueueIdempotentJobInput {
  queueName?: string;
  tenantId: string;
  operation: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  timeoutMs?: number;
}

export interface QueuedJobRecord {
  jobId: string;
  queueName: string;
  tenantId: string;
  operation: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  status: 'waiting' | 'active' | 'completed' | 'dead_letter';
  attemptsMade: number;
  maxAttempts: number;
  timeoutMs: number;
  nextAttemptAt: number;
  createdAt: number;
}

export interface DeadLetterEntry {
  jobId: string;
  queueName: string;
  tenantId: string;
  operation: string;
  attemptsMade: number;
  reason: string;
  retryable: boolean;
  deadLetteredAt: string;
}

export interface WorkerLease {
  resourceKey: string;
  holderId: string;
  fencingToken: number;
  expiresAt: number;
}

export type SideEffectReceiptStatus =
  | 'none'
  | 'confirmed'
  | 'unknown'
  | 'failed_before_write';

export interface SideEffectReceipt {
  idempotencyKey: string;
  tenantId: string;
  status: SideEffectReceiptStatus;
  externalRef?: string;
  result?: unknown;
  updatedAt: string;
}

@Injectable()
export class QueueIdempotencyService {
  private readonly jobsById = new Map<string, QueuedJobRecord>();
  private readonly deadLetters: DeadLetterEntry[] = [];
  private readonly leases = new Map<string, WorkerLease>();
  private readonly receipts = new Map<string, SideEffectReceipt>();
  private readonly tenantRRState: string[] = [];
  private fencingCounter = 0;

  inventoryExistingQueues() {
    return [
      {
        name: PRODUCTION_WORKFLOW_QUEUE,
        module: 'WorkflowModule / ProductionWorkflowQueueService',
        backing: 'BullMQ + Redis + DomainEventOutbox',
      },
      {
        name: SCHEDULED_JOB_QUEUE,
        module: 'JobsModule / ScheduledJobQueueService',
        backing: 'BullMQ + Redis',
      },
      {
        name: 'document-ingestion',
        module: 'DocumentModule / DocumentQueueService',
        backing: 'BullMQ + Redis',
      },
      {
        name: 'artifact-generation',
        module: 'ArtifactsModule / ArtifactQueueService',
        backing: 'BullMQ + Redis',
      },
      {
        name: 'domain-event-outbox',
        module: 'DomainEventsModule / DomainEventsService',
        backing: 'PostgreSQL Outbox + Redis Lock',
      },
    ];
  }

  buildDeterministicJobId(
    tenantId: string,
    operation: string,
    idempotencyKey: string,
  ): string {
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          tenantId.trim() || 'legacy',
          operation.trim(),
          idempotencyKey.trim(),
        ]),
      )
      .digest('hex')
      .slice(0, 24);
    return `job_${digest}`;
  }

  enqueueIdempotent(input: EnqueueIdempotentJobInput): {
    accepted: boolean;
    deduplicated: boolean;
    job: QueuedJobRecord;
  } {
    const tenantId = input.tenantId.trim() || 'legacy';
    const jobId = this.buildDeterministicJobId(
      tenantId,
      input.operation,
      input.idempotencyKey,
    );
    const existing = this.jobsById.get(jobId);
    if (existing) {
      return {
        accepted: false,
        deduplicated: true,
        job: { ...existing },
      };
    }

    const now = Date.now();
    const job: QueuedJobRecord = {
      jobId,
      queueName: input.queueName ?? PRODUCTION_WORKFLOW_QUEUE,
      tenantId,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      status: 'waiting',
      attemptsMade: 0,
      maxAttempts: Math.max(1, input.maxAttempts ?? 3),
      timeoutMs: Math.max(100, input.timeoutMs ?? 60_000),
      nextAttemptAt: now,
      createdAt: now,
    };
    this.jobsById.set(jobId, job);
    if (!this.tenantRRState.includes(tenantId)) {
      this.tenantRRState.push(tenantId);
    }
    return {
      accepted: true,
      deduplicated: false,
      job: { ...job },
    };
  }

  claimNextForWorker(
    options: {
      maxActivePerTenant?: number;
      now?: number;
    } = {},
  ): QueuedJobRecord | null {
    const now = options.now ?? Date.now();
    const maxActive = Math.max(1, options.maxActivePerTenant ?? 2);
    const tenantCount = this.tenantRRState.length;

    for (let i = 0; i < tenantCount; i += 1) {
      const tenantId = this.tenantRRState.shift()!;
      this.tenantRRState.push(tenantId);

      const activeForTenant = [...this.jobsById.values()].filter(
        (j) => j.tenantId === tenantId && j.status === 'active',
      ).length;
      if (activeForTenant >= maxActive) {
        continue;
      }

      const candidate = [...this.jobsById.values()]
        .filter(
          (j) =>
            j.tenantId === tenantId &&
            j.status === 'waiting' &&
            j.nextAttemptAt <= now,
        )
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!candidate) continue;

      candidate.status = 'active';
      candidate.attemptsMade += 1;
      return { ...candidate };
    }
    return null;
  }

  classifyFailureAndSchedule(
    jobId: string,
    error: unknown,
    now = Date.now(),
  ): {
    action: 'retry' | 'dead_letter';
    retryable: boolean;
    delayMs?: number;
    deadLetter?: DeadLetterEntry;
  } {
    const job = this.jobsById.get(jobId);
    if (!job) {
      throw new Error(`Unknown job ${jobId}`);
    }
    const message = ((error as Error)?.message ?? String(error)).trim();
    const retryable = this.isRetryableError(error);

    if (retryable && job.attemptsMade < job.maxAttempts) {
      const delayMs = Math.max(
        100,
        productionWorkflowBackoff(
          job.attemptsMade,
          'production-workflow',
          error instanceof Error ? error : new Error(message),
        ),
      );
      job.status = 'waiting';
      job.nextAttemptAt = now + delayMs;
      return { action: 'retry', retryable: true, delayMs };
    }

    job.status = 'dead_letter';
    const dlq: DeadLetterEntry = {
      jobId: job.jobId,
      queueName: job.queueName,
      tenantId: job.tenantId,
      operation: job.operation,
      attemptsMade: job.attemptsMade,
      reason: message || 'max attempts exhausted',
      retryable,
      deadLetteredAt: new Date(now).toISOString(),
    };
    this.deadLetters.push(dlq);
    return { action: 'dead_letter', retryable, deadLetter: dlq };
  }

  acquireLease(
    resourceKey: string,
    holderId: string,
    ttlMs = 30_000,
    now = Date.now(),
  ): WorkerLease | null {
    const existing = this.leases.get(resourceKey);
    if (
      existing &&
      existing.expiresAt > now &&
      existing.holderId !== holderId
    ) {
      return null;
    }
    this.fencingCounter += 1;
    const lease: WorkerLease = {
      resourceKey,
      holderId,
      fencingToken: this.fencingCounter,
      expiresAt: now + Math.max(100, ttlMs),
    };
    this.leases.set(resourceKey, lease);
    return { ...lease };
  }

  assertLeaseValid(
    resourceKey: string,
    holderId: string,
    fencingToken: number,
    now = Date.now(),
  ): void {
    const current = this.leases.get(resourceKey);
    if (
      !current ||
      current.holderId !== holderId ||
      current.fencingToken !== fencingToken ||
      current.expiresAt <= now
    ) {
      throw new Error(
        `Stale or expired worker lease for ${resourceKey} (holder=${holderId}, token=${fencingToken})`,
      );
    }
  }

  releaseLease(
    resourceKey: string,
    holderId: string,
    fencingToken: number,
  ): boolean {
    const current = this.leases.get(resourceKey);
    if (
      !current ||
      current.holderId !== holderId ||
      current.fencingToken !== fencingToken
    ) {
      return false;
    }
    this.leases.delete(resourceKey);
    return true;
  }

  async executeWithReceiptGuard<T>(input: {
    tenantId: string;
    idempotencyKey: string;
    resourceKey: string;
    holderId: string;
    fencingToken: number;
    timeoutMs?: number;
    executeSideEffect: () => Promise<{ externalRef?: string; result: T }>;
  }): Promise<{
    outcome: 'executed' | 'deduplicated_confirmed' | 'needs_reconciliation';
    receipt: SideEffectReceipt;
    result?: T;
  }> {
    const key = `${input.tenantId}:${input.idempotencyKey}`;
    const existing = this.receipts.get(key);
    if (existing?.status === 'confirmed') {
      return {
        outcome: 'deduplicated_confirmed',
        receipt: { ...existing },
        result: existing.result as T | undefined,
      };
    }
    if (existing?.status === 'unknown') {
      return {
        outcome: 'needs_reconciliation',
        receipt: { ...existing },
      };
    }

    this.assertLeaseValid(
      input.resourceKey,
      input.holderId,
      input.fencingToken,
    );

    const timeoutMs = Math.max(50, input.timeoutMs ?? 15_000);
    try {
      const output = await this.runWithTimeout(
        input.executeSideEffect,
        timeoutMs,
      );
      const confirmed: SideEffectReceipt = {
        idempotencyKey: input.idempotencyKey,
        tenantId: input.tenantId,
        status: 'confirmed',
        ...(output.externalRef ? { externalRef: output.externalRef } : {}),
        result: output.result,
        updatedAt: new Date().toISOString(),
      };
      this.receipts.set(key, confirmed);
      return {
        outcome: 'executed',
        receipt: { ...confirmed },
        result: output.result,
      };
    } catch (error) {
      const ambiguous = this.isAmbiguousWriteFailure(error);
      const receipt: SideEffectReceipt = {
        idempotencyKey: input.idempotencyKey,
        tenantId: input.tenantId,
        status: ambiguous ? 'unknown' : 'failed_before_write',
        updatedAt: new Date().toISOString(),
      };
      this.receipts.set(key, receipt);
      if (ambiguous) {
        return {
          outcome: 'needs_reconciliation',
          receipt: { ...receipt },
        };
      }
      throw error;
    }
  }

  getDeadLetters(): DeadLetterEntry[] {
    return [...this.deadLetters];
  }

  getReceipt(
    tenantId: string,
    idempotencyKey: string,
  ): SideEffectReceipt | undefined {
    const found = this.receipts.get(`${tenantId}:${idempotencyKey}`);
    return found ? { ...found } : undefined;
  }

  private isRetryableError(error: unknown): boolean {
    const record = error as {
      status?: number;
      code?: string;
      message?: string;
    };
    if (record?.status === 429 || record?.status === 503) return true;
    const msg = (record?.message ?? '').toLowerCase();
    return (
      msg.includes('etimedout') ||
      msg.includes('econnreset') ||
      msg.includes('timeout') ||
      msg.includes('rate limit') ||
      msg.includes('429') ||
      msg.includes('503')
    );
  }

  private isAmbiguousWriteFailure(error: unknown): boolean {
    const msg = ((error as Error)?.message ?? '').toLowerCase();
    return (
      msg.includes('timeout') ||
      msg.includes('etimedout') ||
      msg.includes('econnreset') ||
      msg.includes('socket hang up') ||
      msg.includes('unknown')
    );
  }

  private async runWithTimeout<T>(
    fn: () => Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(`side-effect execution timeout (${timeoutMs}ms)`),
              ),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
