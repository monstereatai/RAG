import { ChatRunObservabilityService } from './chat-run-observability.service';

describe('ChatRunObservabilityService usage estimation', () => {
  const createService = () => {
    const langfuse = {
      estimateTextTokens: jest.fn((text: string) => text.length),
      estimateCostUsd: jest.fn((inputTokens: number, outputTokens: number) =>
        Number((inputTokens * 0.01 + outputTokens * 0.02).toFixed(2)),
      ),
    };
    return {
      service: new ChatRunObservabilityService(langfuse as never),
      langfuse,
    };
  };

  it('estimates one model call and prices the estimated tokens in simple mode', () => {
    const { service, langfuse } = createService();

    const usage = service.estimateRunUsage('ab', 'xyz', 'simple');

    expect(usage).toEqual({
      modelCallsEstimated: 1,
      inputTokens: 2,
      outputTokens: 3,
      costUsd: 0.08,
      source: 'estimated_from_completed_nodes',
    });
    expect(langfuse.estimateCostUsd).toHaveBeenCalledWith(2, 3);
  });

  it('counts only successful generate and reflection nodes in Agentic mode', () => {
    const { service, langfuse } = createService();
    const events = [
      { type: 'node_timing', data: { node: 'generate', status: 'success' } },
      { type: 'node_timing', data: { node: 'reflection', status: 'success' } },
      { type: 'node_timing', data: { node: 'reflection', status: 'failed' } },
      { type: 'node_timing', data: { node: 'retrieve', status: 'success' } },
    ] as never;

    const usage = service.estimateRunUsage('ab', 'xyz', 'agentic', events);

    expect(usage).toEqual({
      modelCallsEstimated: 3,
      inputTokens: 9,
      outputTokens: 3,
      costUsd: 0.15,
      source: 'estimated_from_completed_nodes',
    });
    expect(langfuse.estimateCostUsd).toHaveBeenCalledWith(9, 3);
  });
});
