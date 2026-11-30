import {
  DEFAULT_BUSINESS_METRICS,
  assertMetricFreshness,
  describeMetricForReport,
  resolveMetricByName,
} from './business-semantic-layer';

describe('business-semantic-layer (F14)', () => {
  const catalog = {
    metrics: [
      ...DEFAULT_BUSINESS_METRICS,
      {
        ...DEFAULT_BUSINESS_METRICS[0]!,
        version: '2026.10.1',
        formula: 'sum(legacy.amount)',
      },
    ],
  };

  it('resolves same-named metrics by version and reports freshness/source', () => {
    const latest = resolveMetricByName(catalog, 'GMV');
    expect(latest.version).toBe('2026.11.1');
    const legacy = resolveMetricByName(catalog, 'GMV', '2026.10.1');
    expect(legacy.formula).toContain('legacy');
    const freshness = assertMetricFreshness({
      metric: latest,
      sourceUpdatedAt: '2026-11-30T11:30:00.000Z',
      now: new Date('2026-11-30T12:00:00.000Z'),
    });
    expect(freshness.fresh).toBe(true);
    expect(describeMetricForReport(latest).source).toBe('ecommerce.shop');
  });
});
