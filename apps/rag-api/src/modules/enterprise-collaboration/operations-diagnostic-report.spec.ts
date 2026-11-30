import type { OperationsEvidence } from './operations-observability';
import { buildOperationsReport } from './operations-diagnostic-report';

const common = {
  sourceId: 'telemetry-source',
  service: 'checkout',
  environment: 'staging',
  timestamp: '2026-11-28T05:10:00.000Z',
};
const traceId = '1'.repeat(32);
const spanId = '2'.repeat(16);
const log = { ...common, kind: 'log', traceId, level: 'ERROR' } as const;
const span = {
  ...common,
  kind: 'span',
  traceId,
  spanId,
  status: 'ERROR',
} as const;
const release = {
  ...common,
  timestamp: '2026-11-28T05:00:00.000Z',
  kind: 'change',
  changeId: 'deploy-checkout-123',
  changeType: 'deployment',
  outcome: 'succeeded',
} as const;

function completed(evidence: OperationsEvidence[], limited = false) {
  return { status: 'completed' as const, evidence, limited };
}

describe('operations diagnostic evidence report', () => {
  it('distinguishes absent configuration, queries with zero evidence, failed/skipped queries and limits', () => {
    const report = buildOperationsReport({
      logs: completed([]),
      traces: { status: 'skipped', code: 'trace_id_required' },
      metrics: { status: 'failed', code: 'provider_timeout' },
      changes: completed([release], true),
    });
    expect(report.gaps).toEqual([
      { tool: 'alerts', reason: 'unavailable' },
      { tool: 'logs', reason: 'empty' },
      { tool: 'traces', reason: 'skipped', code: 'trace_id_required' },
      { tool: 'metrics', reason: 'failed', code: 'provider_timeout' },
      { tool: 'changes', reason: 'truncated' },
    ]);
    expect(report.evidence).toHaveLength(1);
    expect(report.hypotheses).toEqual([]);
    expect(report.conclusion).toBe('cause_unconfirmed');
  });

  it('keeps stable evidence IDs across key and input order and links matching trace and preceding change exactly', () => {
    const reordered = {
      level: 'ERROR',
      traceId,
      kind: 'log',
      ...common,
    } as const;
    const receipt = buildOperationsReport({
      logs: completed([log, reordered]),
      traces: completed([span]),
      changes: completed([release]),
    });
    const repeat = buildOperationsReport({
      changes: completed([release]),
      traces: completed([span]),
      logs: completed([reordered, log]),
    });
    expect(receipt).toEqual(repeat);
    expect(receipt.evidence).toHaveLength(3);
    expect(receipt.evidence[0]).toMatchObject(release);
    const id = (kind: OperationsEvidence['kind']) =>
      receipt.evidence.find((item) => item.kind === kind)?.id;
    expect(id('log')).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt.hypotheses).toEqual([
      {
        kind: 'trace_failure',
        relationship: 'same_trace',
        confidence: 'limited',
        evidenceIds: [id('span'), id('log')],
      },
      {
        kind: 'recent_change',
        relationship: 'temporal_proximity',
        confidence: 'low',
        evidenceIds: [id('change'), id('log')],
      },
    ]);
    expect(receipt.conclusion).toBe('cause_unconfirmed');
  });

  it('includes displayed log summary and truncation in the immutable evidence identity', () => {
    const report = buildOperationsReport({
      logs: completed([
        { ...log, summary: 'Approved status summary' },
        { ...log, summary: 'Approved status summary', summaryTruncated: true },
        { ...log, summary: 'Different approved status summary' },
      ]),
    });

    expect(report.evidence).toHaveLength(3);
    expect(new Set(report.evidence.map(({ id }) => id)).size).toBe(3);
    expect(report.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          summary: 'Approved status summary',
          summaryTruncated: true,
        }),
      ]),
    );
  });

  it('reports conflicting terminal statuses for the same span and change observation', () => {
    const report = buildOperationsReport({
      logs: completed([log]),
      traces: completed([
        span,
        { ...span, status: 'OK' },
        { ...span, timestamp: '2026-11-28T05:11:00.000Z' },
      ]),
      changes: completed([release, { ...release, outcome: 'failed' }]),
    });
    expect(report.conflicts.map(({ kind }) => kind)).toEqual(
      expect.arrayContaining(['span_status', 'change_outcome']),
    );
    for (const conflict of report.conflicts) {
      const pair = conflict.evidenceIds.map((id) =>
        report.evidence.find((item) => item.id === id),
      );
      if (conflict.kind === 'span_status') {
        expect(pair).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ spanId, status: 'OK' }),
            expect.objectContaining({ spanId, status: 'ERROR' }),
          ]),
        );
      } else {
        expect(pair).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              changeId: release.changeId,
              outcome: 'failed',
            }),
            expect.objectContaining({
              changeId: release.changeId,
              outcome: 'succeeded',
            }),
          ]),
        );
      }
    }
    expect(report.hypotheses).toEqual([]);
  });

  it('treats separate change phases or types as distinct observations', () => {
    const report = buildOperationsReport({
      changes: completed([
        release,
        { ...release, outcome: 'started' },
        { ...release, outcome: 'failed', changeType: 'rollback' },
        {
          ...release,
          outcome: 'cancelled',
          timestamp: '2026-11-28T05:09:00.000Z',
        },
      ]),
    });
    expect(report.evidence).toHaveLength(4);
    expect(report.conflicts).toEqual([]);
  });

  it('does not infer a relationship across scope, backwards or distant timestamps, or from a metric value alone', () => {
    const report = buildOperationsReport({
      logs: completed([{ ...log, environment: 'prod' }]),
      traces: completed([
        { ...span, service: 'catalog' },
        { ...span, sourceId: 'unrelated-source' },
      ]),
      metrics: completed([
        {
          ...common,
          kind: 'metric',
          metric: 'checkout_requests_total',
          value: '2000',
        },
      ]),
      changes: completed([
        release,
        {
          ...release,
          environment: 'prod',
          timestamp: '2026-11-28T04:00:00.000Z',
        },
        {
          ...release,
          environment: 'prod',
          timestamp: '2026-11-28T05:11:00.000Z',
          outcome: 'failed',
        },
      ]),
    });
    expect(report.conflicts).toEqual([]);
    expect(report.hypotheses).toEqual([]);
    expect(report.conclusion).toBe('cause_unconfirmed');
  });

  it('uses a firing alert as a symptom but never asserts a cause from proximity', () => {
    const report = buildOperationsReport({
      alerts: completed([
        { ...common, kind: 'alert', alertName: 'CheckoutDown' },
      ]),
      changes: completed([release]),
    });
    expect(report.hypotheses).toEqual([
      {
        kind: 'recent_change',
        relationship: 'temporal_proximity',
        confidence: 'low',
        evidenceIds: report.evidence.map(({ id }) => id),
      },
    ]);
    expect(report.conclusion).toBe('cause_unconfirmed');
  });
});
