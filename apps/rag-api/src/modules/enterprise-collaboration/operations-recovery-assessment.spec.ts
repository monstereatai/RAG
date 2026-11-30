import { buildOperationsReport } from './operations-diagnostic-report';
import type {
  OperationsEvidence,
  OperationsToolResult,
} from './operations-observability';
import {
  assessOperationsRecovery,
  type RecoveryObservation,
  type RecoveryPolicy,
} from './operations-recovery-assessment';

const scope = {
  sourceId: 'fixture-monitor',
  service: 'checkout',
  environment: 'isolated',
  metric: 'error_ratio',
};
const policy: RecoveryPolicy = {
  metric: { operator: 'max', threshold: 0.05 },
  minDistinctSamples: 2,
  maxSampleAgeMs: 90_000,
};
const before = {
  from: '2026-11-29T02:00:00Z',
  to: '2026-11-29T02:05:00Z',
};
const after = {
  from: '2026-11-29T02:10:00Z',
  to: '2026-11-29T02:15:00Z',
};
const missing = { status: 'unavailable', code: 'fixture_unavailable' } as const;

function complete(
  evidence: OperationsEvidence[] = [],
  limited = false,
): OperationsToolResult {
  return { status: 'completed', evidence, limited };
}

function time(end: string, millisecondsBack: number) {
  return new Date(Date.parse(end) - millisecondsBack).toISOString();
}

function point<T extends OperationsEvidence['kind']>(
  kind: T,
  timestamp: string,
  fields: Omit<
    Extract<OperationsEvidence, { kind: T }>,
    keyof typeof scope | 'kind' | 'timestamp'
  >,
): Extract<OperationsEvidence, { kind: T }> {
  return { ...scope, timestamp, kind, ...fields } as unknown as Extract<
    OperationsEvidence,
    { kind: T }
  >;
}

function healthy(window: RecoveryObservation['window']): RecoveryObservation {
  return {
    scope,
    window,
    readiness: { status: 'healthy', observedAt: window.to },
    tools: {
      logs: complete(),
      alerts: complete(),
      metrics: complete([
        point('metric', time(window.to, 40_000), { value: '0.01' }),
        point('metric', time(window.to, 10_000), { value: '0.02' }),
      ]),
    },
  };
}

function faulty(window: RecoveryObservation['window']): RecoveryObservation {
  const observe = healthy(window);
  observe.readiness.status = 'unhealthy';
  observe.tools.metrics = complete([
    point('metric', time(window.to, 30_000), { value: '0.16' }),
    point('metric', time(window.to, 15_000), { value: '0.25' }),
  ]);
  observe.tools.logs = complete([
    point('log', time(window.to, 20_000), { level: 'ERROR' }),
  ]);
  observe.tools.alerts = complete([
    point('alert', time(window.to, 20_000), { alertName: 'CheckoutFailures' }),
  ]);
  return observe;
}

describe('operations recovery assessment', () => {
  it('proves recovery only with fresh readiness, metric history, clear alerts and a documented baseline fault', () => {
    const prior = faulty(before);
    const result = assessOperationsRecovery(prior, healthy(after), policy);
    expect(result).toMatchObject({
      status: 'recovered',
      partial: false,
      reasons: ['fresh_readiness_metrics_alerts_clear'],
      before: {
        signals: {
          readiness: { status: 'fail' },
          alerts: { status: 'fail' },
          logs: { status: 'observed' },
        },
      },
      after: {
        signals: {
          readiness: { status: 'pass' },
          metrics: { status: 'pass' },
          alerts: { status: 'pass' },
          logs: { reason: 'no_logs_observed' },
        },
      },
      limitations: ['causal_relationship_unconfirmed'],
    });
    const diagnosticAlert = buildOperationsReport(prior.tools).evidence.find(
      ({ kind }) => kind === 'alert',
    );
    expect(result.before?.signals.alerts.evidenceIds).toEqual([
      diagnosticAlert?.id,
    ]);
    for (const phase of [result.before, result.after]) {
      const ids = phase?.evidence.map(({ id }) => id) ?? [];
      expect(new Set(ids)).toEqual(
        new Set(
          Object.values(phase?.signals ?? {}).flatMap(
            ({ evidenceIds }) => evidenceIds,
          ),
        ),
      );
    }
  });

  it('reports an ongoing fault despite successful checks elsewhere and keeps partial evidence', () => {
    const post = healthy(after);
    post.readiness.status = 'unhealthy';
    const result = assessOperationsRecovery(faulty(before), post, policy);
    expect(result).toMatchObject({
      status: 'not_recovered',
      partial: true,
      reasons: ['readiness_unhealthy'],
    });
    post.readiness.status = 'healthy';
    post.tools.alerts = complete(
      [point('alert', after.from, { alertName: 'StillFiring' })],
      true,
    );
    expect(
      assessOperationsRecovery(faulty(before), post, policy),
    ).toMatchObject({
      status: 'not_recovered',
      partial: true,
      reasons: ['firing_alert_observed'],
    });
  });

  it('withholds recovery when metrics, alert coverage, or the baseline fault is unavailable', () => {
    const post = healthy(after);
    post.tools.metrics = missing;
    expect(
      assessOperationsRecovery(faulty(before), post, policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['metrics_unavailable'],
    });
    post.tools.metrics = healthy(after).tools.metrics;
    post.tools.alerts = complete([], true);
    expect(
      assessOperationsRecovery(faulty(before), post, policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['alerts_truncated'],
    });
    expect(
      assessOperationsRecovery(healthy(before), healthy(after), policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['baseline_fault_unproven'],
    });
    const prior = faulty(before);
    prior.tools.metrics = missing;
    expect(
      assessOperationsRecovery(prior, healthy(after), policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['baseline_evidence_incomplete'],
    });
  });

  it('rejects separated baseline and followup evidence when scope or window does not match', () => {
    const post = healthy(after);
    const windows = [
      { ...post, scope: { ...scope, environment: 'production' } },
      { ...post, window: { ...post.window, from: '2026-11-29T02:04:00Z' } },
      { ...post, window: { ...post.window, from: '2026-11-29T02:11:00Z' } },
      { ...post, window: { ...post.window, from: 'invalid' } },
    ];
    expect(
      windows.map(
        (row) => assessOperationsRecovery(faulty(before), row, policy).reasons,
      ),
    ).toEqual([
      ['observation_scope_mismatch'],
      ['observation_window_mismatch'],
      ['observation_window_mismatch'],
      ['observation_window_mismatch'],
    ]);
    post.tools.alerts = complete([
      {
        ...point('alert', after.from, { alertName: 'External' }),
        environment: 'production',
      },
    ]);
    const fenced = assessOperationsRecovery(faulty(before), post, policy);
    expect(fenced).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['alerts_scope_mismatch'],
    });
    expect(JSON.stringify(fenced)).not.toContain('External');
  });

  it('requires distinct and fresh observations and preserves unresolved metric disagreement', () => {
    const post = healthy(after);
    post.tools.metrics = complete([
      point('metric', time(after.to, 120_000), { value: '0.01' }),
      point('metric', time(after.to, 121_000), { value: '0.02' }),
    ]);
    expect(
      assessOperationsRecovery(faulty(before), post, policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['metric_samples_stale'],
    });
    const timestamp = time(after.to, 10_000);
    post.tools.metrics = complete([
      point('metric', timestamp, { value: '0.02' }),
      point('metric', timestamp, { value: '0.35' }),
    ]);
    expect(
      assessOperationsRecovery(faulty(before), post, policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['metric_conflicting_values'],
    });
    post.tools.metrics = complete([
      point('metric', timestamp, { value: '0.02' }),
      point('metric', timestamp, { value: '0.01' }),
    ]);
    expect(
      assessOperationsRecovery(faulty(before), post, policy),
    ).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['metric_samples_missing'],
    });
  });

  it('supports minimum thresholds and a bounded readiness probe after the query cutoff', () => {
    const floor = {
      ...policy,
      metric: { operator: 'min', threshold: 0.03 },
    } as const;
    const baseline = healthy(before);
    const post = faulty(after);
    post.readiness = { status: 'healthy', observedAt: '2026-11-29T02:15:01Z' };
    post.tools.alerts = complete();
    expect(assessOperationsRecovery(baseline, post, floor)).toMatchObject({
      status: 'recovered',
      before: { signals: { metrics: { reason: 'metric_threshold_breach' } } },
    });
    post.readiness.observedAt = '2026-11-29T02:18:00Z';
    expect(assessOperationsRecovery(baseline, post, floor)).toMatchObject({
      status: 'insufficient_evidence',
      reasons: ['readiness_outside_freshness_window'],
    });
  });
});
