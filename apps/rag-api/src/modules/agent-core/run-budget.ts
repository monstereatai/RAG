/**
 * I10 — run / delegation / retry budgets with explicit stop reasons.
 */
export interface RunBudgetLimits {
  maxSteps: number;
  maxModelCalls: number;
  maxToolCalls: number;
  maxDelegations: number;
  maxRetries: number;
  maxTokens: number;
  maxCostCents: number;
  maxDurationMs: number;
}

export interface RunBudgetUsage {
  steps: number;
  modelCalls: number;
  toolCalls: number;
  delegations: number;
  retries: number;
  tokens: number;
  costCents: number;
  elapsedMs: number;
  cancelled?: boolean;
}

export type RunStopReason =
  | 'ok'
  | 'cancelled'
  | 'max_steps'
  | 'max_model_calls'
  | 'max_tool_calls'
  | 'max_delegations'
  | 'max_retries'
  | 'max_tokens'
  | 'max_cost'
  | 'max_duration';

export function defaultRunBudget(profile: 'simple' | 'auto' | 'agentic' = 'auto'): RunBudgetLimits {
  if (profile === 'simple') {
    return {
      maxSteps: 3,
      maxModelCalls: 3,
      maxToolCalls: 4,
      maxDelegations: 0,
      maxRetries: 1,
      maxTokens: 8_000,
      maxCostCents: 50,
      maxDurationMs: 60_000,
    };
  }
  if (profile === 'agentic') {
    return {
      maxSteps: 18,
      maxModelCalls: 24,
      maxToolCalls: 24,
      maxDelegations: 6,
      maxRetries: 3,
      maxTokens: 80_000,
      maxCostCents: 500,
      maxDurationMs: 900_000,
    };
  }
  return {
    maxSteps: 8,
    maxModelCalls: 10,
    maxToolCalls: 10,
    maxDelegations: 2,
    maxRetries: 2,
    maxTokens: 32_000,
    maxCostCents: 200,
    maxDurationMs: 300_000,
  };
}

export function checkRunBudget(
  limits: RunBudgetLimits,
  usage: RunBudgetUsage,
): { continue: boolean; reason: RunStopReason } {
  if (usage.cancelled) return { continue: false, reason: 'cancelled' };
  if (usage.steps >= limits.maxSteps)
    return { continue: false, reason: 'max_steps' };
  if (usage.modelCalls >= limits.maxModelCalls)
    return { continue: false, reason: 'max_model_calls' };
  if (usage.toolCalls >= limits.maxToolCalls)
    return { continue: false, reason: 'max_tool_calls' };
  if (usage.delegations >= limits.maxDelegations)
    return { continue: false, reason: 'max_delegations' };
  if (usage.retries >= limits.maxRetries)
    return { continue: false, reason: 'max_retries' };
  if (usage.tokens >= limits.maxTokens)
    return { continue: false, reason: 'max_tokens' };
  if (usage.costCents >= limits.maxCostCents)
    return { continue: false, reason: 'max_cost' };
  if (usage.elapsedMs >= limits.maxDurationMs)
    return { continue: false, reason: 'max_duration' };
  return { continue: true, reason: 'ok' };
}
