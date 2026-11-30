import { createStructuredAuditEvent } from './structured-audit-event';

describe('structured audit access (O08.05)', () => {
  it('records full chain, partial failure, duplicate, and unauthorized audit read', () => {
    const correlation = {
      correlationId: 'corr_chain',
      runId: 'run_1',
      messageId: 'msg_1',
    };
    const allowed = createStructuredAuditEvent({
      eventType: 'run.state_change',
      outcome: 'state_change',
      actor: { kind: 'user', id: 'u-1', tenantId: 't-a' },
      correlation,
      detail: { from: 'running', to: 'completed' },
    });
    const partial = createStructuredAuditEvent({
      eventType: 'tool.partial_failure',
      outcome: 'error',
      actor: { kind: 'agent', id: 'ag-1', tenantId: 't-a' },
      correlation,
      reason: 'downstream_timeout',
    });
    const duplicate = createStructuredAuditEvent({
      eventType: 'message.duplicate',
      outcome: 'allowed',
      actor: { kind: 'user', id: 'u-1', tenantId: 't-a' },
      correlation,
      detail: { deduped: true },
    });
    const deniedAudit = createStructuredAuditEvent({
      eventType: 'audit.read',
      outcome: 'denied',
      actor: { kind: 'user', id: 'outsider', tenantId: 't-b' },
      reason: 'cross_tenant',
      resourceType: 'audit_event',
      resourceId: allowed.recordedAt,
    });

    expect(allowed.correlation?.correlationId).toBe('corr_chain');
    expect(partial.outcome).toBe('error');
    expect(duplicate.detail?.deduped).toBe(true);
    expect(deniedAudit.outcome).toBe('denied');
  });
});
