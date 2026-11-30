import { describe, expect, it } from 'vitest';
import { buildOpsMetricBoard } from './ops-metrics';

describe('ops-metrics (C09)', () => {
  it('computes rates and marks missing fields without inventing bills', () => {
    const board = buildOpsMetricBoard({
      success: 8,
      failed: 2,
      cancelled: 0,
      avgDurationMs: 1200,
      tokenTotal: 9000,
      costUsd: 1.25,
      failureTypes: { timeout: 2 },
    });
    expect(board.successRate).toBeCloseTo(0.8);
    expect(board.costIsEstimate).toBe(true);
    expect(board.missing).toEqual([]);
    expect(buildOpsMetricBoard(null).missing).toContain('run_summary');
  });
});
