import { redactAuditValue } from '../../common/security/audit-redaction';
import type { RunCorrelationIds } from './run-correlation';

/**
 * O08.02 / O08.03 — structured audit for key state changes and deny actions.
 * Actor must be a real principal id (user / service / agent), never a display name alone.
 */
export type StructuredAuditOutcome =
  | 'allowed'
  | 'denied'
  | 'error'
  | 'state_change';

export type StructuredAuditActorKind = 'user' | 'service' | 'agent' | 'system';

export interface StructuredAuditActor {
  kind: StructuredAuditActorKind;
  id: string;
  tenantId?: string;
}

export interface StructuredAuditEvent {
  eventType: string;
  outcome: StructuredAuditOutcome;
  actor: StructuredAuditActor;
  resourceType?: string;
  resourceId?: string;
  reason?: string;
  correlation?: RunCorrelationIds;
  /** Already-redacted payload safe for logs / audit sinks. */
  detail?: Record<string, unknown>;
  recordedAt: string;
}

export function createStructuredAuditEvent(input: {
  eventType: string;
  outcome: StructuredAuditOutcome;
  actor: StructuredAuditActor;
  resourceType?: string;
  resourceId?: string;
  reason?: string;
  correlation?: RunCorrelationIds;
  detail?: Record<string, unknown>;
  recordedAt?: string;
}): StructuredAuditEvent {
  const actorId = input.actor.id?.trim();
  if (!actorId) {
    throw new Error('structured audit requires a real actor.id');
  }
  return {
    eventType: input.eventType,
    outcome: input.outcome,
    actor: {
      kind: input.actor.kind,
      id: actorId,
      ...(input.actor.tenantId?.trim()
        ? { tenantId: input.actor.tenantId.trim() }
        : {}),
    },
    ...(input.resourceType ? { resourceType: input.resourceType } : {}),
    ...(input.resourceId ? { resourceId: input.resourceId } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.correlation ? { correlation: input.correlation } : {}),
    ...(input.detail
      ? { detail: redactAuditValue(input.detail) as Record<string, unknown> }
      : {}),
    recordedAt: input.recordedAt ?? new Date().toISOString(),
  };
}
