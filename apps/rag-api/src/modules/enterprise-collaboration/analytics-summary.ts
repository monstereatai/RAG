import { z } from 'zod';
import type { analyticsGrain } from './analytics-semantics';

export type AnalyticsSummaryGrain = z.infer<typeof analyticsGrain>;

type Cell = string | number | boolean | null;
type SectionKind = 'trend' | 'comparison' | 'contribution';
type Reason =
  | 'missing_columns'
  | 'no_rows'
  | 'truncated'
  | 'invalid_values'
  | 'duplicate_labels'
  | 'non_additive'
  | 'incomplete_segments';
type Section = { kind: SectionKind; resultIndex: number } & (
  | { status: 'available'; columns: string[]; rows: string[][] }
  | { status: 'insufficient_data'; reason: Reason }
);
type Table = { columns: string[]; rows: Cell[][]; truncated: boolean };
const precision = 30;
const unit = 10n ** BigInt(precision);
const day = z.iso.date();

function decimal(value: Cell): bigint | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const match =
    /^([+-]?)(\d{1,64})(?:\.(\d{1,64}))?(?:e([+-]?\d{1,2}))?$/iu.exec(
      String(value),
    );
  if (!match) return;
  const [, sign, digits, fraction = '', exponent = '0'] = match;
  const significant = fraction.replace(/0+$/u, '');
  const shift = precision + Number(exponent) - significant.length;
  if (shift < 0 || shift > 100) return;
  const magnitude = BigInt(digits + significant) * 10n ** BigInt(shift);
  return sign === '-' ? -magnitude : magnitude;
}

function display(value: bigint, scale = unit, places = precision): string {
  const magnitude = value < 0n ? -value : value;
  const fraction = (magnitude % scale)
    .toString()
    .padStart(places, '0')
    .replace(/0+$/u, '');
  return `${value < 0n ? '-' : ''}${magnitude / scale}${fraction ? `.${fraction}` : ''}`;
}

function percent(change: bigint, baseline: bigint) {
  if (baseline <= 0n) return '—';
  const magnitude = change < 0n ? -change : change;
  const rounded = (magnitude * 10_000n * 2n + baseline) / (2n * baseline);
  return `${display(change < 0n ? -rounded : rounded, 100n, 2)}%`;
}

const kinds: SectionKind[] = ['trend', 'comparison', 'contribution'];
const labelOrder = (left: string, right: string) =>
  left < right ? -1 : Number(left > right);

function followsGap(
  previous: string,
  current: string,
  grain?: AnalyticsSummaryGrain,
) {
  if (!grain) return false;
  const next = new Date(`${previous}T00:00:00Z`);
  if (grain === 'day' || grain === 'week') {
    next.setUTCDate(next.getUTCDate() + (grain === 'day' ? 1 : 7));
  } else {
    if (next.getUTCDate() !== 1) return false;
    next.setUTCMonth(
      next.getUTCMonth() + { month: 1, quarter: 3, year: 12 }[grain],
    );
  }
  return next < new Date(`${current}T00:00:00Z`);
}

function outlierRange(totals: bigint[]) {
  if (totals.length < 8) return undefined;
  const sorted = [...totals].sort((a, b) => (a < b ? -1 : Number(a > b)));
  const lower = sorted[Math.floor((sorted.length - 1) / 4)];
  const upper = sorted[Math.floor(((sorted.length - 1) * 3) / 4)];
  const spread = upper - lower;
  if (!spread) return undefined;
  return [2n * lower - 3n * spread, 2n * upper + 3n * spread] as const;
}

export function summarizeAnalyticsTable(
  table: Table,
  resultIndex: number,
  additive: boolean,
  grain?: AnalyticsSummaryGrain,
): Section[] {
  const missing = (kind: SectionKind, reason: Reason): Section => ({
    kind,
    resultIndex,
    status: 'insufficient_data',
    reason,
  });
  const available = (
    kind: SectionKind,
    columns: string[],
    rows: string[][],
  ): Section => ({ kind, resultIndex, status: 'available', columns, rows });
  const absent = (reason: Reason) => kinds.map((kind) => missing(kind, reason));
  if (table.truncated) return absent('truncated');
  if (!table.rows.length) return absent('no_rows');

  const metric = table.columns.indexOf('metric_value');
  const period = table.columns.indexOf('period');
  const segment = table.columns.indexOf('segment');
  if (
    metric < 0 ||
    (period < 0 && segment < 0) ||
    table.columns.length !== 1 + Number(period >= 0) + Number(segment >= 0)
  )
    return absent('missing_columns');

  const periods = new Map<string, Map<string, bigint>>();
  for (const row of table.rows) {
    const value = decimal(row[metric]);
    const date = period < 0 ? '' : row[period];
    const label = segment < 0 ? '' : row[segment];
    if (
      value === undefined ||
      typeof date !== 'string' ||
      (period >= 0 && !day.safeParse(date).success) ||
      typeof label !== 'string' ||
      (segment >= 0 && !label.trim())
    )
      return absent('invalid_values');
    const values = periods.get(date) ?? new Map<string, bigint>();
    if (values.has(label)) return absent('duplicate_labels');
    values.set(label, value);
    periods.set(date, values);
  }

  if (period < 0) {
    const values = [...periods.values()][0];
    if (values.size < 2) return absent('no_rows');
    const ordered = [...values.entries()].sort(([left, a], [right, b]) =>
      a > b ? -1 : a < b ? 1 : labelOrder(left, right),
    );
    return [
      missing('trend', 'missing_columns'),
      available(
        'comparison',
        ['分项', '指标值', '相对最低值差额'],
        ordered.map(([label, value]) => [
          label,
          display(value),
          display(value - ordered[ordered.length - 1][1]),
        ]),
      ),
      missing('contribution', 'missing_columns'),
    ];
  }

  const dates = [...periods.keys()].sort();
  if (dates.length < 2) return absent('no_rows');
  const baseline = periods.get(dates[0])!;
  const current = periods.get(dates[dates.length - 1])!;
  if (segment >= 0) {
    if (!additive) return absent('non_additive');
    const labels = [...baseline.keys()];
    if (
      [...periods.values()].some(
        (values) =>
          values.size !== labels.length ||
          labels.some((label) => !values.has(label)),
      )
    ) {
      return absent('incomplete_segments');
    }
  }

  const totals = dates.map((date) =>
    [...periods.get(date)!.values()].reduce(
      (total, value) => total + value,
      0n,
    ),
  );
  const range = outlierRange(totals);
  const trend = available(
    'trend',
    ['周期', '指标值', '较上一观测值变化', '变化率', '样本说明'],
    dates.map((date, index) => {
      const value = totals[index];
      const notes = [];
      if (range && (2n * value < range[0] || 2n * value > range[1])) {
        notes.push('疑似离群值');
      }
      if (!index) return [date, display(value), '—', '—', notes.join('；')];
      const previous = totals[index - 1];
      if (followsGap(dates[index - 1], date, grain))
        notes.push('上一观测值之后有周期缺口');
      if (previous <= 0n) notes.push('基准值非正，变化率不适用');
      return [
        date,
        display(value),
        display(value - previous),
        percent(value - previous, previous),
        notes.join('；'),
      ];
    }),
  );
  const first = totals[0];
  const last = totals[totals.length - 1];
  const comparison = available(
    'comparison',
    ['基准周期', '对比周期', '基准值', '对比值', '变化', '变化率'],
    [
      [
        dates[0],
        dates[dates.length - 1],
        display(first),
        display(last),
        display(last - first),
        percent(last - first, first),
      ],
    ],
  );
  const contribution =
    segment < 0
      ? missing('contribution', 'missing_columns')
      : available(
          'contribution',
          ['分项', dates[0], dates[dates.length - 1], '变化贡献'],
          [...baseline.keys()].sort(labelOrder).map((label) => {
            const before = baseline.get(label)!;
            const after = current.get(label)!;
            return [
              label,
              display(before),
              display(after),
              display(after - before),
            ];
          }),
        );
  return [trend, comparison, contribution];
}
