import {
  aggregateProjectOverview,
  recoveryHintsForSlice,
} from './project-status-delivery';

describe('project-status-delivery (G09)', () => {
  it('keeps known slices when some APIs fail and links deliveries', () => {
    const overview = aggregateProjectOverview({
      slices: [
        { key: 'tasks', ok: true, summary: '3/5 done' },
        {
          key: 'verification',
          ok: false,
          stale: true,
          summary: 'last known pass',
          error: 'timeout',
        },
        { key: 'approvals', ok: false, summary: 'unavailable', error: '5xx' },
      ],
      deliveries: [{ runId: 'r1', version: 'v3', verificationId: 'ver-1' }],
    });
    expect(overview.known).toHaveLength(2);
    expect(overview.failedKeys).toEqual(['approvals']);
    expect(overview.stale).toBe(true);
    expect(recoveryHintsForSlice(overview.known[1]!)).toContain(
      'rerun_verification',
    );
  });
});
