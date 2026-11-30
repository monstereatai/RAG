import { createStructuredAuditEvent } from '../agent-core/structured-audit-event';
import type { SideEffectReceipt } from '../agent-core/side-effect-receipt';

/**
 * F10 — business read/write audit with real actor/agent/group/project/tool/run.
 */
export function auditBusinessOperation(input: {
  outcome: 'allowed' | 'denied' | 'error' | 'state_change';
  actorId: string;
  actorKind?: 'user' | 'agent' | 'service';
  tenantId: string;
  groupId?: string;
  projectId?: string;
  toolId: string;
  runId?: string;
  receipt?: SideEffectReceipt;
  reason?: string;
}) {
  return createStructuredAuditEvent({
    eventType: `business.${input.toolId}`,
    outcome: input.outcome,
    actor: {
      kind: input.actorKind ?? 'user',
      id: input.actorId,
      tenantId: input.tenantId,
    },
    resourceType: 'business_operation',
    resourceId: input.receipt?.receiptId ?? input.runId ?? input.toolId,
    reason: input.reason,
    correlation: input.runId
      ? { correlationId: input.runId, runId: input.runId }
      : undefined,
    detail: {
      groupId: input.groupId,
      projectId: input.projectId,
      toolId: input.toolId,
      receiptStatus: input.receipt?.status,
    },
  });
}
