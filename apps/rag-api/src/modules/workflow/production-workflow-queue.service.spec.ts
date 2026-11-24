import { productionWorkflowBackoff } from './production-workflow-queue.service';

describe('productionWorkflowBackoff', () => {
  it('preserves exponential delays for ordinary failures', () => {
    expect(
      productionWorkflowBackoff(1, 'production-workflow', new Error('network')),
    ).toBe(2_000);
    expect(
      productionWorkflowBackoff(2, 'production-workflow', new Error('network')),
    ).toBe(4_000);
  });

  it('uses Retry-After from a nested provider 429 response', () => {
    const error = Object.assign(new Error('request failed'), {
      cause: Object.assign(new Error('rate limited'), {
        status: 429,
        headers: new Headers({ 'retry-after': '17' }),
      }),
    });

    expect(productionWorkflowBackoff(1, 'production-workflow', error)).toBe(
      17_000,
    );
  });

  it('uses a slower bounded delay for 429 responses without Retry-After', () => {
    const error = Object.assign(new Error('rate limited'), { status: 429 });

    expect(productionWorkflowBackoff(1, 'production-workflow', error)).toBe(
      30_000,
    );
    expect(productionWorkflowBackoff(2, 'production-workflow', error)).toBe(
      60_000,
    );
  });
});
