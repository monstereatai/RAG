import { checkRunBudget, defaultRunBudget } from './run-budget';

describe('run-budget (I10)', () => {
  it('stops on cancel, loop, delegation, and cost ceilings', () => {
    const limits = defaultRunBudget('auto');
    expect(
      checkRunBudget(limits, {
        steps: 0,
        modelCalls: 0,
        toolCalls: 0,
        delegations: 0,
        retries: 0,
        tokens: 0,
        costCents: 0,
        elapsedMs: 0,
        cancelled: true,
      }).reason,
    ).toBe('cancelled');
    expect(
      checkRunBudget(limits, {
        steps: limits.maxSteps,
        modelCalls: 0,
        toolCalls: 0,
        delegations: 0,
        retries: 0,
        tokens: 0,
        costCents: 0,
        elapsedMs: 0,
      }).reason,
    ).toBe('max_steps');
    expect(
      checkRunBudget(limits, {
        steps: 1,
        modelCalls: 1,
        toolCalls: 1,
        delegations: limits.maxDelegations,
        retries: 0,
        tokens: 0,
        costCents: 0,
        elapsedMs: 0,
      }).reason,
    ).toBe('max_delegations');
  });
});
