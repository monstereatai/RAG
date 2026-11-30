import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildOperationsReport } from './operations-diagnostic-report';
import type {
  OperationsEvidence,
  OperationsScope,
  OperationsToolResult,
  OperationsWindow,
} from './operations-observability';

const maxWindowMs = 86_400_000;
const maxEvidencePerSignal = 10;
const isoTime = z.string().datetime({ offset: true });
const finiteMetric = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

export type RecoveryScope = OperationsScope & {
  sourceId: string;
  metric: string;
};
export type RecoveryReadiness = {
  status: 'healthy' | 'unhealthy' | 'unknown';
  observedAt: string;
  code?: string;
};

export type RecoveryObservation = {
  scope: RecoveryScope;
  window: OperationsWindow;
  readiness: RecoveryReadiness;
  tools: Record<'logs' | 'metrics' | 'alerts', OperationsToolResult>;
};

export type RecoveryPolicy = {
  metric: { operator: 'min' | 'max'; threshold: number };
  minDistinctSamples: number;
  maxSampleAgeMs: number;
};

type ObservationEvidence = ReturnType<
  typeof buildOperationsReport
>['evidence'][number];
type ReadinessEvidence = Omit<RecoveryScope, 'metric'> & {
  id: string;
  kind: 'readiness';
  timestamp: string;
  status: RecoveryReadiness['status'];
};

type SignalName = 'logs' | 'metrics' | 'alerts' | 'readiness';
type SignalState = 'pass' | 'fail' | 'unknown' | 'observed';
type Signal = { status: SignalState; reason: string; evidenceIds: string[] };
type Phase = {
  scope: RecoveryScope;
  window: OperationsWindow;
  signals: Record<SignalName, Signal>;
  evidence: (ObservationEvidence | ReadinessEvidence)[];
};
type Comparison = {
  before: Phase;
  after: Phase;
};
export type OperationsRecoveryAssessment = {
  version: 1;
  status: 'recovered' | 'not_recovered' | 'insufficient_evidence';
  partial: boolean;
  reasons: string[];
  limitations: string[];
  before?: Phase;
  after?: Phase;
};

type DatedWindow = { from: number; to: number };
const criticalSignals = ['readiness', 'metrics', 'alerts'] as const;

function signal(
  status: SignalState,
  reason: string,
  evidence: { id: string }[] = [],
): Signal {
  return {
    status,
    reason,
    evidenceIds: evidence.slice(-maxEvidencePerSignal).map(({ id }) => id),
  };
}

function date(text: string) {
  return isoTime.safeParse(text).success ? Date.parse(text) : Number.NaN;
}

function windowOf({ from, to }: OperationsWindow): DatedWindow | undefined {
  const start = date(from);
  const end = date(to);
  return Number.isFinite(start) &&
    Number.isFinite(end) &&
    end > start &&
    end - start <= maxWindowMs
    ? { from: start, to: end }
    : undefined;
}

function sameScope(left: RecoveryScope, right: RecoveryScope) {
  return (
    Boolean(left.sourceId && left.service && left.environment && left.metric) &&
    left.sourceId === right.sourceId &&
    left.service === right.service &&
    left.environment === right.environment &&
    left.metric === right.metric
  );
}

function readinessSignal(
  observation: RecoveryObservation,
  window: DatedWindow,
  policy: RecoveryPolicy,
) {
  const {
    scope: { sourceId, service, environment },
    readiness,
  } = observation;
  const observedAt = date(readiness.observedAt);
  if (
    !(
      observedAt >= window.from &&
      Math.abs(window.to - observedAt) <= policy.maxSampleAgeMs
    )
  ) {
    return { result: signal('unknown', 'readiness_outside_freshness_window') };
  }
  const point = {
    sourceId,
    service,
    environment,
    kind: 'readiness',
    timestamp: new Date(observedAt).toISOString(),
    status: readiness.status,
  } as const;
  const evidence = {
    ...point,
    id: createHash('sha256').update(JSON.stringify(point)).digest('hex'),
  };
  const result =
    readiness.status === 'healthy'
      ? signal('pass', 'readiness_healthy', [evidence])
      : readiness.status === 'unhealthy'
        ? signal('fail', 'readiness_unhealthy', [evidence])
        : signal('unknown', 'readiness_unknown', [evidence]);
  return { result, evidence };
}

function unavailable(result: OperationsToolResult, tool: SignalName) {
  return signal(
    'unknown',
    result.status === 'failed' && result.code === 'evidence_scope_mismatch'
      ? tool + '_scope_mismatch'
      : tool + '_' + result.status,
  );
}

function metricSignal(
  result: OperationsToolResult,
  evidence: ObservationEvidence[],
  window: DatedWindow,
  policy: RecoveryPolicy,
) {
  if (result.status !== 'completed') return unavailable(result, 'metrics');
  const samples = new Map<
    number,
    { passing: boolean; item: ObservationEvidence }[]
  >();
  for (const item of evidence) {
    if (item.kind !== 'metric' || !finiteMetric.test(item.value)) continue;
    const value = Number(item.value);
    if (!Number.isFinite(value)) continue;
    const timestamp = date(item.timestamp);
    const passing =
      policy.metric.operator === 'min'
        ? value >= policy.metric.threshold
        : value <= policy.metric.threshold;
    const atTimestamp = samples.get(timestamp) ?? [];
    atTimestamp.push({ passing, item });
    samples.set(timestamp, atTimestamp);
  }

  const recentBreach: ObservationEvidence[] = [];
  const ambiguous: ObservationEvidence[] = [];
  let olderBreach = false;
  for (const [timestamp, points] of samples) {
    const breaches = points.filter(({ passing }) => !passing);
    if (!breaches.length) continue;
    if (breaches.length < points.length) {
      ambiguous.push(...points.map(({ item }) => item));
    } else if (window.to - timestamp <= policy.maxSampleAgeMs) {
      recentBreach.push(...breaches.map(({ item }) => item));
    } else {
      olderBreach = true;
    }
  }
  if (recentBreach.length)
    return signal('fail', 'metric_threshold_breach', recentBreach);
  if (ambiguous.length)
    return signal('unknown', 'metric_conflicting_values', ambiguous);
  if (result.limited) return signal('unknown', 'metrics_truncated', evidence);
  if (samples.size < policy.minDistinctSamples)
    return signal('unknown', 'metric_samples_missing', evidence);
  if (
    !Array.from(samples.keys()).some(
      (timestamp) => window.to - timestamp <= policy.maxSampleAgeMs,
    )
  )
    return signal('unknown', 'metric_samples_stale', evidence);
  if (olderBreach) return signal('unknown', 'metric_window_unstable', evidence);
  return signal('pass', 'metrics_within_threshold', evidence);
}

function alertSignal(
  result: OperationsToolResult,
  evidence: ObservationEvidence[],
) {
  if (result.status !== 'completed') return unavailable(result, 'alerts');
  if (evidence.length) return signal('fail', 'firing_alert_observed', evidence);
  if (result.limited) return signal('unknown', 'alerts_truncated');
  return signal('pass', 'no_firing_alert_observed');
}

function logSignal(
  result: OperationsToolResult,
  evidence: ObservationEvidence[],
) {
  if (result.status !== 'completed') return unavailable(result, 'logs');
  const errors = evidence.filter(
    (item) =>
      item.kind === 'log' && (item.level === 'ERROR' || item.level === 'FATAL'),
  );
  if (errors.length)
    return signal(
      'observed',
      result.limited ? 'error_logs_observed_truncated' : 'error_logs_observed',
      errors,
    );
  if (result.limited) return signal('unknown', 'logs_truncated', evidence);
  return signal(
    'observed',
    evidence.length ? 'logs_observed' : 'no_logs_observed',
    evidence,
  );
}

function phase(
  observation: RecoveryObservation,
  window: DatedWindow,
  policy: RecoveryPolicy,
): Phase {
  const { scope, tools } = observation;
  const { sourceId, service, environment, metric } = scope;
  function allowed(item: OperationsEvidence) {
    const timestamp = date(item.timestamp);
    return (
      item.sourceId === sourceId &&
      item.service === service &&
      item.environment === environment &&
      timestamp >= window.from &&
      timestamp <= window.to &&
      (item.kind !== 'metric' || item.metric === metric)
    );
  }
  function checked(
    tool: OperationsToolResult,
    kind: OperationsEvidence['kind'],
  ): OperationsToolResult {
    if (
      tool.status === 'completed' &&
      tool.evidence.some((item) => item.kind !== kind || !allowed(item))
    )
      return { status: 'failed', code: 'evidence_scope_mismatch' };
    return tool;
  }
  const logs = checked(tools.logs, 'log');
  const alerts = checked(tools.alerts, 'alert');
  const metrics = checked(tools.metrics, 'metric');
  const scoped = buildOperationsReport({ alerts, logs, metrics }).evidence;
  const readiness = readinessSignal(observation, window, policy);
  const signals = {
    readiness: readiness.result,
    alerts: alertSignal(
      alerts,
      scoped.filter(({ kind }) => kind === 'alert'),
    ),
    metrics: metricSignal(
      metrics,
      scoped.filter((item) => item.kind === 'metric' && item.metric === metric),
      window,
      policy,
    ),
    logs: logSignal(
      logs,
      scoped.filter(({ kind }) => kind === 'log'),
    ),
  };
  const ids = new Set(
    Object.values(signals).flatMap(({ evidenceIds }) => evidenceIds),
  );
  return {
    scope,
    window: observation.window,
    signals,
    evidence: [
      ...(readiness.evidence ? [readiness.evidence] : []),
      ...scoped.filter(({ id }) => ids.has(id)),
    ],
  };
}

function comparisonResult(
  comparison: Comparison,
  status: OperationsRecoveryAssessment['status'],
  partial: boolean,
  reasons: string[],
): OperationsRecoveryAssessment {
  const { before, after } = comparison;
  const limitations = [
    'causal_relationship_unconfirmed',
    ...(['before', 'after'] as const).flatMap((label) =>
      Object.entries(comparison[label].signals)
        .filter(([, { status }]) => status === 'unknown')
        .map(([, { reason }]) => label + ':' + reason),
    ),
  ];
  return { version: 1, status, partial, reasons, limitations, before, after };
}

export function assessOperationsRecovery(
  before: RecoveryObservation,
  after: RecoveryObservation,
  policy: RecoveryPolicy,
): OperationsRecoveryAssessment {
  const invalid = (reason: string): OperationsRecoveryAssessment => ({
    version: 1,
    status: 'insufficient_evidence',
    partial: false,
    reasons: [reason],
    limitations: [reason],
  });
  if (!sameScope(before.scope, after.scope))
    return invalid('observation_scope_mismatch');
  const baselineWindow = windowOf(before.window);
  const followupWindow = windowOf(after.window);
  if (
    !baselineWindow ||
    !followupWindow ||
    baselineWindow.to > followupWindow.from ||
    baselineWindow.to - baselineWindow.from !==
      followupWindow.to - followupWindow.from
  )
    return invalid('observation_window_mismatch');
  if (
    !Number.isInteger(policy.minDistinctSamples) ||
    policy.minDistinctSamples < 1 ||
    policy.minDistinctSamples > 120 ||
    !Number.isFinite(policy.maxSampleAgeMs) ||
    policy.maxSampleAgeMs <= 0 ||
    policy.maxSampleAgeMs > maxWindowMs ||
    !Number.isFinite(policy.metric.threshold) ||
    !['min', 'max'].includes(policy.metric.operator)
  )
    return invalid('recovery_policy_invalid');

  const baseline = phase(before, baselineWindow, policy);
  const followup = phase(after, followupWindow, policy);
  const comparison = { before: baseline, after: followup };
  const postSignals = criticalSignals.map((key) => followup.signals[key]);
  const failures = postSignals.filter(({ status }) => status === 'fail');
  const passes = postSignals.filter(({ status }) => status === 'pass');
  if (failures.length) {
    return comparisonResult(
      comparison,
      'not_recovered',
      passes.length > 0,
      failures.map(({ reason }) => reason),
    );
  }
  const reasons = postSignals
    .filter(({ status }) => status === 'unknown')
    .map(({ reason }) => reason);
  if (!criticalSignals.some((key) => baseline.signals[key].status === 'fail'))
    reasons.push('baseline_fault_unproven');
  if (criticalSignals.some((key) => baseline.signals[key].status === 'unknown'))
    reasons.push('baseline_evidence_incomplete');
  if (reasons.length > 0)
    return comparisonResult(
      comparison,
      'insufficient_evidence',
      false,
      reasons,
    );
  return comparisonResult(comparison, 'recovered', false, [
    'fresh_readiness_metrics_alerts_clear',
  ]);
}
