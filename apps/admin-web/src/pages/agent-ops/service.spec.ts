import { describe, expect, it } from 'vitest';
import { formatAgentRunCost } from './service';

describe('formatAgentRunCost', () => {
  it('does not present the default zero as a measured cost', () => {
    expect(formatAgentRunCost({ totalCostUsd: 0, costRecordedRuns: 0 })).toBe(
      '未记录',
    );
    expect(formatAgentRunCost({ totalCostUsd: 0 })).toBe('未记录');
  });

  it('formats the total only when at least one run has a recorded cost', () => {
    expect(
      formatAgentRunCost({ totalCostUsd: 0.125, costRecordedRuns: 2 }),
    ).toBe('$0.1250');
  });
});
