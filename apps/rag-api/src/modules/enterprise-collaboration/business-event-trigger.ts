/**
 * L02 — business event → standard task trigger (reuse DomainEventOutbox patterns).
 */

import { createHash } from 'node:crypto';

export type BusinessEventKind =
  | 'sales'
  | 'inventory'
  | 'alert'
  | 'requirement'
  | 'knowledge_update'
  | 'overdue';

export interface BusinessEventEnvelope {
  eventId: string;
  kind: BusinessEventKind;
  tenantId: string;
  projectId?: string;
  source: string;
  signatureHex: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export interface EventTriggerRule {
  ruleId: string;
  kinds: BusinessEventKind[];
  tenantId: string;
  projectId?: string;
  enabled: boolean;
  cooldownMs: number;
  maxConcurrent: number;
  filter?: (payload: Record<string, unknown>) => boolean;
}

export interface TriggeredTask {
  taskId: string;
  eventId: string;
  ruleId: string;
  status: 'queued' | 'running' | 'done' | 'rejected';
  reason?: string;
}

function canonicalEventBody(
  event: Omit<BusinessEventEnvelope, 'signatureHex'>,
): string {
  return JSON.stringify({
    eventId: event.eventId,
    kind: event.kind,
    tenantId: event.tenantId,
    projectId: event.projectId ?? null,
    source: event.source,
    payload: event.payload,
    occurredAt: event.occurredAt,
  });
}

export function signBusinessEvent(
  secret: string,
  event: Omit<BusinessEventEnvelope, 'signatureHex'>,
): string {
  return createHash('sha256')
    .update(`${secret}.${canonicalEventBody(event)}`)
    .digest('hex');
}

export function verifyBusinessEvent(
  secret: string,
  event: BusinessEventEnvelope,
): boolean {
  const { signatureHex, ...rest } = event;
  return signBusinessEvent(secret, rest) === signatureHex;
}

export class BusinessEventTriggerEngine {
  private readonly seenEventIds = new Set<string>();
  private readonly lastFire = new Map<string, number>();
  private readonly runningByRule = new Map<string, number>();
  private readonly tasks: TriggeredTask[] = [];

  ingest(input: {
    secret: string;
    event: BusinessEventEnvelope;
    rules: EventTriggerRule[];
    nowMs?: number;
  }): TriggeredTask | { rejected: true; reason: string } {
    if (!verifyBusinessEvent(input.secret, input.event)) {
      return { rejected: true, reason: 'bad_signature' };
    }
    if (this.seenEventIds.has(input.event.eventId)) {
      return { rejected: true, reason: 'duplicate_event' };
    }
    this.seenEventIds.add(input.event.eventId);

    const rule = input.rules.find(
      (r) =>
        r.enabled &&
        r.tenantId === input.event.tenantId &&
        r.kinds.includes(input.event.kind) &&
        (!r.projectId || r.projectId === input.event.projectId),
    );
    if (!rule) return { rejected: true, reason: 'no_matching_rule' };
    if (rule.filter && !rule.filter(input.event.payload)) {
      return { rejected: true, reason: 'filtered' };
    }

    const now = input.nowMs ?? Date.now();
    const last = this.lastFire.get(rule.ruleId);
    if (last !== undefined && now - last < rule.cooldownMs) {
      return { rejected: true, reason: 'cooldown' };
    }
    const running = this.runningByRule.get(rule.ruleId) ?? 0;
    if (running >= rule.maxConcurrent) {
      return { rejected: true, reason: 'concurrency_limit' };
    }

    this.lastFire.set(rule.ruleId, now);
    this.runningByRule.set(rule.ruleId, running + 1);
    const task: TriggeredTask = {
      taskId: `task_${this.tasks.length + 1}`,
      eventId: input.event.eventId,
      ruleId: rule.ruleId,
      status: 'queued',
    };
    this.tasks.push(task);
    return task;
  }

  complete(taskId: string): void {
    const task = this.tasks.find((t) => t.taskId === taskId);
    if (!task) return;
    task.status = 'done';
    const running = this.runningByRule.get(task.ruleId) ?? 1;
    this.runningByRule.set(task.ruleId, Math.max(0, running - 1));
  }

  listTasks(): TriggeredTask[] {
    return [...this.tasks];
  }
}
