import { createSideEffectReceipt } from '../agent-core/side-effect-receipt';
import { auditBusinessOperation } from './business-operation-audit';

describe('business-operation-audit (F10)', () => {
  it('records actor/group/project/tool/run without secrets', () => {
    const event = auditBusinessOperation({
      outcome: 'allowed',
      actorId: 'u-1',
      tenantId: 't-a',
      groupId: 'g-1',
      projectId: 'p-1',
      toolId: 'ecommerce.write',
      runId: 'run-1',
      receipt: createSideEffectReceipt({
        receiptId: 'r1',
        operation: 'ecommerce.write',
        status: 'confirmed',
      }),
    });
    expect(event.actor.id).toBe('u-1');
    expect(event.detail?.toolId).toBe('ecommerce.write');
    expect(event.correlation?.runId).toBe('run-1');
  });
});
