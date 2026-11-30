/**
 * L01 — schedule policy on top of existing JobsService / BullMQ (IANA timezone).
 */

export type ScheduleKind = 'cron' | 'every' | 'at';

export interface SchedulePolicy {
  kind: ScheduleKind;
  cron?: string;
  everyMs?: number;
  at?: string;
  timezone: string;
  agentId?: string;
  projectId?: string;
  budgetTokens?: number;
  subscriberUserIds: string[];
}

export type ScheduleJobStatus = 'active' | 'paused' | 'cancelled';

export interface ScheduleJobRecord {
  jobId: string;
  tenantId: string;
  policy: SchedulePolicy;
  status: ScheduleJobStatus;
  lastTriggerKey?: string;
  history: Array<{ triggerKey: string; at: string; outcome: 'ran' | 'skipped' }>;
}

export function assertValidTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new Error('invalid_timezone');
  }
}

export function normalizeSchedulePolicy(input: SchedulePolicy): SchedulePolicy {
  assertValidTimezone(input.timezone);
  if (input.kind === 'cron' && !input.cron?.trim()) {
    throw new Error('cron_required');
  }
  if (input.kind === 'every' && !(input.everyMs && input.everyMs > 0)) {
    throw new Error('every_ms_required');
  }
  if (input.kind === 'at') {
    if (!input.at) throw new Error('at_required');
    if (Number.isNaN(Date.parse(input.at))) throw new Error('at_invalid');
  }
  return {
    ...input,
    subscriberUserIds: [...new Set(input.subscriberUserIds)],
  };
}

/** Unique key for a planned fire time — restart-safe dedupe. */
export function buildTriggerKey(jobId: string, plannedAt: Date): string {
  return `${jobId}@${plannedAt.toISOString()}`;
}

export class ScheduleJobStore {
  private readonly jobs = new Map<string, ScheduleJobRecord>();

  create(input: {
    jobId: string;
    tenantId: string;
    policy: SchedulePolicy;
  }): ScheduleJobRecord {
    const policy = normalizeSchedulePolicy(input.policy);
    const record: ScheduleJobRecord = {
      jobId: input.jobId,
      tenantId: input.tenantId,
      policy,
      status: 'active',
      history: [],
    };
    this.jobs.set(input.jobId, record);
    return record;
  }

  setStatus(jobId: string, status: ScheduleJobStatus): ScheduleJobRecord {
    const job = this.require(jobId);
    job.status = status;
    return job;
  }

  /**
   * Returns whether to run. Skips when paused/cancelled, duplicate key, or expired at-job.
   */
  tryTrigger(input: {
    jobId: string;
    plannedAt: Date;
    now?: Date;
    actorAuthorized: boolean;
  }): { run: boolean; reason?: string; triggerKey?: string } {
    const job = this.require(input.jobId);
    if (!input.actorAuthorized) return { run: false, reason: 'unauthorized' };
    if (job.status === 'paused') return { run: false, reason: 'paused' };
    if (job.status === 'cancelled') return { run: false, reason: 'cancelled' };
    const now = input.now ?? new Date();
    if (job.policy.kind === 'at' && job.policy.at) {
      const at = new Date(job.policy.at);
      if (at.getTime() + 5 * 60_000 < now.getTime()) {
        return { run: false, reason: 'expired' };
      }
    }
    const triggerKey = buildTriggerKey(input.jobId, input.plannedAt);
    if (job.lastTriggerKey === triggerKey) {
      job.history.push({
        triggerKey,
        at: now.toISOString(),
        outcome: 'skipped',
      });
      return { run: false, reason: 'duplicate', triggerKey };
    }
    job.lastTriggerKey = triggerKey;
    job.history.push({ triggerKey, at: now.toISOString(), outcome: 'ran' });
    return { run: true, triggerKey };
  }

  get(jobId: string): ScheduleJobRecord | undefined {
    return this.jobs.get(jobId);
  }

  private require(jobId: string): ScheduleJobRecord {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('schedule_job_missing');
    return job;
  }
}
