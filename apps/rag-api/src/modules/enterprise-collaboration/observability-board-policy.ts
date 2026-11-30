/**
 * O13 — observability metric definitions + PII / high-cardinality guards.
 */

export type OpsMetricName =
  | 'success_rate'
  | 'failure_rate'
  | 'latency_ms'
  | 'queue_depth'
  | 'throughput_rps'
  | 'token_usage'
  | 'cost_usd'
  | 'tool_failures'
  | 'notify_delivery';

export interface MetricPoint {
  name: OpsMetricName;
  value: number;
  labels: Record<string, string>;
  at: string;
}

const FORBIDDEN_LABEL_KEYS = new Set([
  'email',
  'phone',
  'user_name',
  'raw_prompt',
  'access_token',
]);

export function assertMetricLabelsSafe(labels: Record<string, string>): void {
  for (const key of Object.keys(labels)) {
    if (FORBIDDEN_LABEL_KEYS.has(key)) {
      throw new Error(`pii_label_forbidden:${key}`);
    }
    if (labels[key]!.length > 64) {
      throw new Error(`label_value_too_long:${key}`);
    }
  }
  if (Object.keys(labels).length > 8) {
    throw new Error('high_cardinality_labels');
  }
}

export function authorizeOpsBoard(input: {
  roles: string[];
  tenantId: string;
  metricTenantId: string;
}): void {
  if (input.tenantId !== input.metricTenantId) {
    throw new Error('ops_board_tenant_mismatch');
  }
  if (
    !input.roles.includes('admin') &&
    !input.roles.includes('tenant_admin') &&
    !input.roles.includes('ops_viewer')
  ) {
    throw new Error('ops_board_denied');
  }
}

export function computeSuccessRate(success: number, failure: number): number {
  const total = success + failure;
  if (total <= 0) return 0;
  return success / total;
}
