import {
  canPublishToProductionExecution,
  executionEnvironmentLabel,
  isNonProductionEnvironment,
  resolveExecutionEnvironment,
} from './execution-environment';

describe('execution-environment (C02.04)', () => {
  it('marks non-production and blocks accidental prod publish', () => {
    expect(resolveExecutionEnvironment({ NODE_ENV: 'development' })).toBe(
      'development',
    );
    expect(
      resolveExecutionEnvironment({
        NODE_ENV: 'production',
        RAG_ADMIN_EXECUTION_ENV: 'staging',
      }),
    ).toBe('staging');
    expect(isNonProductionEnvironment('staging')).toBe(true);
    expect(canPublishToProductionExecution('staging')).toBe(false);
    expect(canPublishToProductionExecution('production')).toBe(true);
    expect(executionEnvironmentLabel('test')).toBe('测试');
  });
});
