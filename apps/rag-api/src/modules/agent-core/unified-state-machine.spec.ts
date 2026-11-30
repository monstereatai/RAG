import { ConflictException } from '@nestjs/common';
import { UnifiedStateMachineService } from './unified-state-machine.service';

describe('UnifiedStateMachineService (I07)', () => {
  const service = new UnifiedStateMachineService();

  it('maps every executor raw status accurately and never maps unknown/unrecognized statuses to completed', () => {
    expect(service.adaptStatus('workflow', 'pending_approval')).toMatchObject({
      displayStatus: 'waiting_approval',
      rawStatus: 'pending_approval',
      isTerminal: false,
      requiresHumanAction: true,
      allowedActions: ['approve', 'reject', 'cancel'],
    });

    expect(service.adaptStatus('workflow', 'revision_required')).toMatchObject({
      displayStatus: 'revision_required',
      isTerminal: false,
      allowedActions: ['revise', 'cancel'],
    });

    expect(service.adaptStatus('coding_task', 'waiting_review')).toMatchObject({
      displayStatus: 'waiting_approval',
      rawStatus: 'waiting_review',
    });

    expect(service.adaptStatus('coding_task', 'approved').displayStatus).toBe(
      'completed',
    );
    expect(service.adaptStatus('coding_task', 'rejected').displayStatus).toBe(
      'failed',
    );
    expect(service.adaptStatus('loop', 'budget_exceeded').displayStatus).toBe(
      'failed',
    );

    const unrecognized = service.adaptStatus('rag', 'weird_unmapped_state');
    expect(unrecognized.displayStatus).toBe('unknown');
    expect(unrecognized.isTerminal).toBe(false);
    expect(unrecognized.allowedActions).toEqual(['reconcile', 'cancel']);
  });

  it('keeps unknown, blocked, waiting_input, and waiting_approval visually and behaviorally distinct', () => {
    const unknownView = service.adaptStatus('tool', 'unknown');
    const blockedView = service.adaptStatus('tool', 'blocked');
    const inputView = service.adaptStatus('rag', 'waiting_input');
    const approvalView = service.adaptStatus('rag', 'waiting_approval');

    expect(
      new Set([
        unknownView.displayStatus,
        blockedView.displayStatus,
        inputView.displayStatus,
        approvalView.displayStatus,
      ]).size,
    ).toBe(4);
    expect(
      new Set([
        unknownView.displayLabel,
        blockedView.displayLabel,
        inputView.displayLabel,
        approvalView.displayLabel,
      ]).size,
    ).toBe(4);
    expect(unknownView.severity).toBe('error');
    expect(inputView.allowedActions).toContain('provide_input');
    expect(approvalView.allowedActions).toContain('approve');
  });

  it('ignores stale out-of-order events and rejects illegal or unconfirmed unknown->completed transitions', () => {
    const stale = service.transition({
      currentStatus: 'completed',
      nextStatus: 'running',
      eventSequence: 2,
      lastSequence: 5,
    });
    expect(stale.applied).toBe(false);
    expect(stale.previousStatus).toBe('completed');
    expect(stale.ignoredReason).toContain('stale_out_of_order_event');

    expect(() =>
      service.transition({
        currentStatus: 'completed',
        nextStatus: 'running',
      }),
    ).toThrow(ConflictException);

    expect(() =>
      service.transition({
        currentStatus: 'unknown',
        nextStatus: 'completed',
        reconciliationConfirmed: false,
      }),
    ).toThrow(ConflictException);

    const reconciled = service.transition({
      currentStatus: 'unknown',
      nextStatus: 'completed',
      reconciliationConfirmed: true,
    });
    expect(reconciled.applied).toBe(true);
    expect(reconciled.nextStatus).toBe('completed');
  });
});
