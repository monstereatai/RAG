/**
 * F14 — business field dictionary / metric semantic layer with versioning.
 */

export interface MetricDefinition {
  metricId: string;
  name: string;
  unit: string;
  dimensions: string[];
  version: string;
  owner: string;
  formula: string;
  timeGrain: 'day' | 'week' | 'month';
  sourceSystem: string;
  lineage: string[];
  freshnessSlaMinutes: number;
}

export interface MetricCatalog {
  metrics: MetricDefinition[];
}

export function resolveMetricByName(
  catalog: MetricCatalog,
  name: string,
  preferredVersion?: string,
): MetricDefinition {
  const matches = catalog.metrics.filter(
    (item) => item.name === name || item.metricId === name,
  );
  if (!matches.length) throw new Error(`metric_not_found:${name}`);
  if (preferredVersion) {
    const exact = matches.find((item) => item.version === preferredVersion);
    if (!exact) throw new Error(`metric_version_missing:${name}@${preferredVersion}`);
    return exact;
  }
  return matches.sort((a, b) => b.version.localeCompare(a.version))[0]!;
}

export function assertMetricFreshness(input: {
  metric: MetricDefinition;
  sourceUpdatedAt: string;
  now?: Date;
}): { fresh: boolean; ageMinutes: number } {
  const now = input.now ?? new Date();
  const updated = Date.parse(input.sourceUpdatedAt);
  const ageMinutes = Number.isFinite(updated)
    ? (now.getTime() - updated) / 60_000
    : Number.POSITIVE_INFINITY;
  return {
    fresh: ageMinutes <= input.metric.freshnessSlaMinutes,
    ageMinutes,
  };
}

export function describeMetricForReport(metric: MetricDefinition): {
  label: string;
  unit: string;
  version: string;
  source: string;
  lineage: string[];
} {
  return {
    label: metric.name,
    unit: metric.unit,
    version: metric.version,
    source: metric.sourceSystem,
    lineage: [...metric.lineage],
  };
}

export const DEFAULT_BUSINESS_METRICS: MetricDefinition[] = [
  {
    metricId: 'gmv',
    name: 'GMV',
    unit: 'minor_currency',
    dimensions: ['shopId', 'day'],
    version: '2026.11.1',
    owner: 'ecommerce-owner',
    formula: 'sum(sale.amount)',
    timeGrain: 'day',
    sourceSystem: 'ecommerce.shop',
    lineage: ['ecommerce.sale', 'shop.day'],
    freshnessSlaMinutes: 60,
  },
  {
    metricId: 'order_count',
    name: '订单数',
    unit: 'count',
    dimensions: ['shopId', 'day'],
    version: '2026.11.1',
    owner: 'ecommerce-owner',
    formula: 'count(sale.id)',
    timeGrain: 'day',
    sourceSystem: 'ecommerce.shop',
    lineage: ['ecommerce.sale'],
    freshnessSlaMinutes: 60,
  },
];
