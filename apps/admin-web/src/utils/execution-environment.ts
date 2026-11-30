/**
 * C02.04 — explicit non-production marker and publish gate helpers.
 * Prefer RAG_ADMIN_EXECUTION_ENV / UMI_APP_EXECUTION_ENV when set.
 */
export type ExecutionEnvironment = 'production' | 'staging' | 'test' | 'development';

export function resolveExecutionEnvironment(
  env: Record<string, string | undefined> = process.env as Record<
    string,
    string | undefined
  >,
): ExecutionEnvironment {
  const explicit = (
    env.RAG_ADMIN_EXECUTION_ENV ||
    env.UMI_APP_EXECUTION_ENV ||
    env.EXECUTION_ENV ||
    ''
  )
    .trim()
    .toLowerCase();
  if (
    explicit === 'production' ||
    explicit === 'staging' ||
    explicit === 'test' ||
    explicit === 'development'
  ) {
    return explicit;
  }
  const nodeEnv = (env.NODE_ENV || 'development').trim().toLowerCase();
  if (nodeEnv === 'production') return 'production';
  if (nodeEnv === 'test') return 'test';
  return 'development';
}

export function isNonProductionEnvironment(
  env: ExecutionEnvironment = resolveExecutionEnvironment(),
): boolean {
  return env !== 'production';
}

export function executionEnvironmentLabel(
  env: ExecutionEnvironment = resolveExecutionEnvironment(),
): string {
  switch (env) {
    case 'production':
      return '生产';
    case 'staging':
      return '预发';
    case 'test':
      return '测试';
    default:
      return '开发';
  }
}

/** Publish to production execution requires an explicit production env. */
export function canPublishToProductionExecution(
  env: ExecutionEnvironment = resolveExecutionEnvironment(),
): boolean {
  return env === 'production';
}
