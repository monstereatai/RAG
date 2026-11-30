/**
 * C09 — map real run summary payloads into defined ops metrics (estimate ≠ bill).
 */

export interface RunSummaryLike {
  success?: number;
  failed?: number;
  cancelled?: number;
  avgDurationMs?: number;
  tokenTotal?: number;
  costUsd?: number | null;
  failureTypes?: Record<string, number>;
}

export interface OpsMetricBoard {
  successRate: number | null;
  avgLatencyMs: number | null;
  tokenTotal: number | null;
  costUsdEstimate: number | null;
  costIsEstimate: true;
  failureTypes: Record<string, number>;
  missing: string[];
}

export function buildOpsMetricBoard(summary: RunSummaryLike | null | undefined): OpsMetricBoard {
  const missing: string[] = [];
  if (!summary) {
    return {
      successRate: null,
      avgLatencyMs: null,
      tokenTotal: null,
      costUsdEstimate: null,
      costIsEstimate: true,
      failureTypes: {},
      missing: ['run_summary'],
    };
  }
  const success = summary.success ?? 0;
  const failed = summary.failed ?? 0;
  const cancelled = summary.cancelled ?? 0;
  const denom = success + failed + cancelled;
  if (!denom) missing.push('successRate');
  if (summary.avgDurationMs == null) missing.push('avgLatencyMs');
  if (summary.tokenTotal == null) missing.push('tokenTotal');
  if (summary.costUsd == null) missing.push('costUsdEstimate');
  return {
    successRate: denom ? success / denom : null,
    avgLatencyMs: summary.avgDurationMs ?? null,
    tokenTotal: summary.tokenTotal ?? null,
    costUsdEstimate: summary.costUsd ?? null,
    costIsEstimate: true,
    failureTypes: { ...(summary.failureTypes ?? {}) },
    missing,
  };
}
