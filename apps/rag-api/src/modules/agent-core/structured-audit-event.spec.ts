import { createStructuredAuditEvent } from './structured-audit-event';

describe('structured-audit-event (O08.02/O08.03)', () => {
  it('requires a real actor id and redacts detail', () => {
    expect(() =>
      createStructuredAuditEvent({
        eventType: 'authz.denied',
        outcome: 'denied',
        actor: { kind: 'user', id: '  ' },
      }),
    ).toThrow(/actor\.id/);

    const event = createStructuredAuditEvent({
      eventType: 'authz.denied',
      outcome: 'denied',
      actor: { kind: 'user', id: 'u-1', tenantId: 't-a' },
      resourceType: 'thread',
      resourceId: 'th-1',
      reason: 'cross_tenant',
      detail: {
        phone: '13800138000',
        note: 'contact 13800138000',
      },
    });

    expect(event.actor.id).toBe('u-1');
    expect(event.detail?.note).toContain('[phone]');
    expect(event.recordedAt).toBeTruthy();
  });
});
