/**
 * O15 — enterprise journey E2E contract (mock / sandbox / live classified).
 */

export type E2EMode = 'local_mock' | 'integration_sandbox' | 'live_im';

export type JourneyStep =
  | 'group_ingest'
  | 'query_analyze'
  | 'project_deliver'
  | 'approval'
  | 'event_trigger'
  | 'task_recover';

export interface E2EJourneyPlan {
  journeyId: string;
  mode: E2EMode;
  steps: JourneyStep[];
  requiresLiveCredentials: boolean;
}

export interface E2EStepResult {
  step: JourneyStep;
  passed: boolean;
  evidence?: string;
  blocker?: string;
}

export function buildDefaultJourney(mode: E2EMode): E2EJourneyPlan {
  return {
    journeyId: `enterprise-core:${mode}`,
    mode,
    steps: [
      'group_ingest',
      'query_analyze',
      'project_deliver',
      'approval',
      'event_trigger',
      'task_recover',
    ],
    requiresLiveCredentials: mode === 'live_im',
  };
}

export function summarizeJourney(results: E2EStepResult[]): {
  passed: boolean;
  blocked: boolean;
  failedSteps: JourneyStep[];
} {
  const failedSteps = results.filter((r) => !r.passed).map((r) => r.step);
  const blocked = results.some((r) => !!r.blocker);
  return {
    passed: failedSteps.length === 0 && !blocked,
    blocked,
    failedSteps,
  };
}

/** Live IM steps without credentials must be blocked — never marked passed via mock. */
export function classifyLiveStep(input: {
  mode: E2EMode;
  credentialsPresent: boolean;
  mockPassed: boolean;
}): E2EStepResult {
  if (input.mode !== 'live_im') {
    return {
      step: 'group_ingest',
      passed: input.mockPassed,
      evidence: input.mode,
    };
  }
  if (!input.credentialsPresent) {
    return {
      step: 'group_ingest',
      passed: false,
      blocker: 'live_credentials_missing',
    };
  }
  return {
    step: 'group_ingest',
    passed: input.mockPassed,
    evidence: 'live_im',
  };
}
