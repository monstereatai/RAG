import { z } from 'zod';

const identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/u);
const key = z.string().trim().min(1).max(64);
const label = z.string().trim().min(1).max(120);
const synonyms = z.array(label).max(24).optional();
export const analyticsGrain = z.enum([
  'day',
  'week',
  'month',
  'quarter',
  'year',
]);
const field = z.object({ table: identifier, column: identifier }).strict();
const day = z.iso.date();
const bounds = z.object({ from: day.optional(), to: day.optional() }).strict();
const symbol = z.object({ id: key, label, synonyms }).strict();
const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;
const fieldKey = ({ table, column }: z.infer<typeof field>) =>
  `${table}.${column}`;
const grainList = z
  .array(analyticsGrain)
  .min(1)
  .max(5)
  .refine(unique)
  .optional();

export const analyticsSemanticDataset = symbol
  .extend({
    tables: z
      .array(
        z
          .object({
            name: identifier,
            columns: z
              .array(
                z
                  .object({
                    name: identifier,
                    label: label.optional(),
                    synonyms,
                  })
                  .strict(),
              )
              .min(1)
              .max(200),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    metrics: z
      .array(
        symbol.extend({
          definition: z.string().trim().min(1).max(1_000),
          requiresTimeRange: z.boolean().optional(),
          additive: z.boolean().optional(),
          grains: grainList,
          fields: z.array(field).min(1).max(32).optional(),
        }),
      )
      .min(1)
      .max(100),
    dimensions: z.array(symbol.extend({ field })).max(100).optional(),
    grains: grainList,
    dateBounds: bounds.optional(),
  })
  .superRefine((dataset, context) => {
    const { tables, metrics, dimensions = [], grains, dateBounds } = dataset;
    const issue = (path: PropertyKey[], message: string) =>
      context.addIssue({ code: 'custom', path, message });
    if (!unique(tables.map(({ name }) => name.toLowerCase())))
      issue(['tables'], '数据表名称不能重复');
    const allowed = new Set<string>();
    tables.forEach(({ name, columns }, index) => {
      if (!unique(columns.map((column) => column.name.toLowerCase())))
        issue(['tables', index, 'columns'], '同一数据表的字段名称不能重复');
      columns.forEach((column) =>
        allowed.add(fieldKey({ table: name, column: column.name })),
      );
    });
    if (!unique(metrics.map(({ id }) => id)))
      issue(['metrics'], '指标标识不能重复');
    if (!unique(dimensions.map(({ id }) => id)))
      issue(['dimensions'], '维度标识不能重复');
    if (dateBounds?.from && dateBounds.to && dateBounds.from > dateBounds.to)
      issue(['dateBounds'], '数据源日期上下界不合法');
    metrics.forEach((metric, index) => {
      if (metric.fields?.some((item) => !allowed.has(fieldKey(item))))
        issue(['metrics', index, 'fields'], '指标字段不在授权目录内');
      if (grains && metric.grains?.some((item) => !grains.includes(item)))
        issue(['metrics', index, 'grains'], '指标粒度超出数据源定义');
    });
    dimensions.forEach((dimension, index) => {
      if (!allowed.has(fieldKey(dimension.field)))
        issue(['dimensions', index, 'field'], '维度字段不在授权目录内');
    });
  });

export type AnalyticsSemanticDataset = z.infer<typeof analyticsSemanticDataset>;
export const analyticsSemanticQuestion = bounds.extend({
  question: z.string().trim().min(1).max(2_000),
  datasetId: key.optional(),
  metric: label.optional(),
  dimensions: z.array(label).max(12).optional(),
  fields: z.array(field).max(20).optional(),
  grain: analyticsGrain.optional(),
});
export type AnalyticsSemanticQuestion = z.infer<
  typeof analyticsSemanticQuestion
>;

type Named = { id: string; label: string; synonyms?: string[] };
type Grain = z.infer<typeof analyticsGrain>;
type Reason =
  | 'dataset_required'
  | 'dataset_ambiguous'
  | 'dataset_not_authorized'
  | 'metric_required'
  | 'metric_ambiguous'
  | 'metric_not_authorized'
  | 'dimension_ambiguous'
  | 'dimension_not_authorized'
  | 'field_not_authorized'
  | 'time_range_required'
  | 'time_range_ambiguous'
  | 'time_range_out_of_bounds'
  | 'grain_ambiguous'
  | 'grain_not_authorized';
export type AnalyticsSemanticResolution =
  | {
      status: 'clarification_required';
      reason: Reason;
      options: Array<{ id: string; label: string }>;
    }
  | {
      status: 'resolved';
      datasetId: string;
      metricId: string;
      dimensionIds: string[];
      grain?: Grain;
      from?: string;
      to?: string;
    };

const normalize = (value: string) =>
  value.normalize('NFKC').trim().toLowerCase();
const aliases = ({ id, label: title, synonyms = [] }: Named) =>
  [id, title, ...synonyms].map(normalize);
const words = (value: string) => /[a-z0-9_]/u.test(value);
function matchingSpans(question: string, alias: string) {
  const spans: Array<{ from: number; to: number }> = [];
  let from = question.indexOf(alias);
  while (from >= 0) {
    const to = from + alias.length;
    if (
      (!words(alias[0]) || !words(question[from - 1] ?? '')) &&
      (!words(alias.at(-1) ?? '') || !words(question[to] ?? ''))
    )
      spans.push({ from, to });
    from = question.indexOf(alias, to);
  }
  return spans;
}

// Keep the longest match at each start and drop matches contained in an earlier one.
function mentionGroups<T extends Named>(symbols: T[], question: string): T[][] {
  const matches = new Map<number, { to: number; symbols: Set<T> }>();
  for (const symbol of symbols) {
    for (const alias of aliases(symbol)) {
      for (const { from, to } of matchingSpans(question, alias)) {
        const existing = matches.get(from);
        if (!existing || existing.to < to)
          matches.set(from, { to, symbols: new Set([symbol]) });
        else if (existing.to === to) existing.symbols.add(symbol);
      }
    }
  }
  const result: T[][] = [];
  let coveredUntil = 0;
  for (const start of [...matches.keys()].sort((left, right) => left - right)) {
    const match = matches.get(start)!;
    if (match.to <= coveredUntil) continue;
    result.push([...match.symbols]);
    coveredUntil = match.to;
  }
  return result;
}

function mentioned<T extends Named>(symbols: T[], question: string): T[] {
  const matched = new Set(mentionGroups(symbols, question).flat());
  return symbols.filter((symbol) => matched.has(symbol));
}
function named<T extends Named>(symbols: T[], name: string): T[] {
  const exact = symbols.find((item) => item.id === name);
  return exact
    ? [exact]
    : symbols.filter((item) => aliases(item).includes(normalize(name)));
}
const clarify = (
  reason: Reason,
  options: readonly Named[] = [],
): AnalyticsSemanticResolution => ({
  status: 'clarification_required',
  reason,
  options: options.map(({ id, label: title }) => ({ id, label: title })),
});

const grainNames: Record<Grain, string[]> = {
  day: ['按天', '按日', '每日', 'by day', 'daily'],
  week: ['按周', '每周', 'by week', 'weekly'],
  month: ['按月', '每月', 'by month', 'monthly'],
  quarter: ['按季度', '按季', '每季度', 'by quarter', 'quarterly'],
  year: ['按年', '每年', 'by year', 'yearly'],
};
const grainOptions = analyticsGrain.options.map((id) => ({
  id,
  label: grainNames[id][0],
  synonyms: grainNames[id],
}));
const relativeRanges = [
  '今天',
  '昨天',
  '本周',
  '上周',
  '本月',
  '上月',
] as const;
function relativeRange(
  text: (typeof relativeRanges)[number],
  referenceDay: string,
) {
  const reference = new Date(`${referenceDay}T00:00:00.000Z`);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const shift = (date: Date, days: number) => {
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + days);
    return next;
  };
  if (text === '今天' || text === '昨天') {
    const date = iso(shift(reference, text === '昨天' ? -1 : 0));
    return { from: date, to: date };
  }
  if (text === '本周' || text === '上周') {
    const monday = shift(reference, -((reference.getUTCDay() + 6) % 7));
    const start = shift(monday, text === '上周' ? -7 : 0);
    return {
      from: iso(start),
      to: text === '上周' ? iso(shift(start, 6)) : referenceDay,
    };
  }
  const start = new Date(reference);
  start.setUTCDate(1);
  if (text === '本月') return { from: iso(start), to: referenceDay };
  const end = shift(start, -1);
  end.setUTCDate(1);
  return { from: iso(end), to: iso(shift(start, -1)) };
}

function questionDates(question: string, referenceDay?: string) {
  const dates = [...question.matchAll(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/gu)];
  const relative = relativeRanges.filter((phrase) => question.includes(phrase));
  if (
    dates.some(([value]) => !day.safeParse(value).success) ||
    dates.length > 2 ||
    relative.length > 1 ||
    (relative.length && dates.length) ||
    (relative.length && !day.safeParse(referenceDay).success)
  )
    return null;
  if (relative.length && referenceDay)
    return relativeRange(relative[0], referenceDay);
  if (dates.length === 2) {
    const [first, last] = dates;
    if (
      !/^(?:至|到|~|～|—|–|-|to)$/u.test(
        question.slice(first.index + first[0].length, last.index).trim(),
      )
    )
      return null;
    return { from: first[0], to: last[0] };
  }
  if (dates.length === 1) {
    const [value] = dates[0];
    if (/截至|截止|不晚于|\bbefore\b/u.test(question)) return { to: value };
    if (/起始|自从|不早于|\bsince\b/u.test(question)) return { from: value };
    return { from: value, to: value };
  }
  return {};
}

export function resolveAnalyticsSemantics(
  catalog: AnalyticsSemanticDataset[],
  input: AnalyticsSemanticQuestion,
  referenceDay?: string,
): AnalyticsSemanticResolution {
  const question = normalize(input.question);
  if (!catalog.length) return clarify('dataset_required');
  const hinted = mentioned(catalog, question);
  const explicit = input.datasetId ? named(catalog, input.datasetId) : [];
  if (input.datasetId && !explicit.length)
    return clarify('dataset_not_authorized');
  if (
    explicit.length > 1 ||
    hinted.length > 1 ||
    (explicit.length && hinted.length && hinted[0] !== explicit[0])
  ) {
    return clarify(
      'dataset_ambiguous',
      catalog.filter(
        (item) => explicit.includes(item) || hinted.includes(item),
      ),
    );
  }
  const matchesFor = (source: AnalyticsSemanticDataset) =>
    input.metric
      ? named(source.metrics, input.metric)
      : mentioned(source.metrics, question);
  const sources = explicit.length ? explicit : hinted.length ? hinted : catalog;
  const supporting = sources.filter((item) => matchesFor(item).length > 0);
  if (supporting.length > 1 || (sources.length > 1 && !supporting.length)) {
    return clarify(
      'dataset_ambiguous',
      supporting.length ? supporting : sources,
    );
  }
  const source = supporting[0] ?? sources[0];
  const metrics = matchesFor(source);
  if (!metrics.length)
    return input.metric
      ? clarify('metric_not_authorized')
      : clarify('metric_required', source.metrics);
  if (metrics.length > 1) return clarify('metric_ambiguous', metrics);
  const metric = metrics[0];
  const mentionedMetrics = input.metric
    ? mentioned(source.metrics, question)
    : [];
  if (mentionedMetrics.length && !mentionedMetrics.includes(metric)) {
    return clarify('metric_ambiguous', [metric, ...mentionedMetrics]);
  }

  const dimensions = source.dimensions ?? [];
  const dimensionMatches = input.dimensions
    ? input.dimensions.map((name) => named(dimensions, name))
    : mentionGroups(dimensions, question);
  if (dimensionMatches.some((items) => !items.length))
    return clarify('dimension_not_authorized');
  const ambiguousDimension = dimensionMatches.find((items) => items.length > 1);
  if (ambiguousDimension)
    return clarify('dimension_ambiguous', ambiguousDimension);
  const dimensionIds = [
    ...new Set(dimensionMatches.flat().map((item) => item.id)),
  ];
  const permittedFields = new Set(
    source.tables.flatMap((table) =>
      table.columns.map((column) =>
        normalize(fieldKey({ table: table.name, column: column.name })),
      ),
    ),
  );
  const referenced = [
    ...(input.fields ?? []).map(fieldKey),
    ...[
      ...question.matchAll(
        /(?<![a-z0-9_.])[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*(?![a-z0-9_.])/gu,
      ),
    ].map(([value]) => value),
  ];
  if (referenced.some((item) => !permittedFields.has(normalize(item))))
    return clarify('field_not_authorized');

  const grains = mentioned(grainOptions, question);
  if (
    grains.length > 1 ||
    (input.grain && grains[0] && input.grain !== grains[0].id)
  )
    return clarify('grain_ambiguous', grains);
  const grain = input.grain ?? grains[0]?.id;
  const allowedGrains =
    metric.grains ?? source.grains ?? analyticsGrain.options;
  if (grain && !allowedGrains.includes(grain))
    return clarify(
      'grain_not_authorized',
      grainOptions.filter(({ id }) => allowedGrains.includes(id)),
    );

  const dates = questionDates(question, referenceDay);
  if (
    !dates ||
    (input.from && dates.from && input.from !== dates.from) ||
    (input.to && dates.to && input.to !== dates.to)
  ) {
    return clarify('time_range_ambiguous');
  }
  const from = input.from ?? dates.from;
  const to = input.to ?? dates.to;
  if (
    (from && !day.safeParse(from).success) ||
    (to && !day.safeParse(to).success) ||
    (from && to && from > to)
  ) {
    return clarify('time_range_ambiguous');
  }
  if (
    [from, to].some(
      (value) =>
        value &&
        ((source.dateBounds?.from && value < source.dateBounds.from) ||
          (source.dateBounds?.to && value > source.dateBounds.to)),
    )
  )
    return clarify('time_range_out_of_bounds');
  if (
    (metric.requiresTimeRange ||
      grain ||
      source.dateBounds?.from ||
      source.dateBounds?.to) &&
    (!from || !to)
  )
    return clarify('time_range_required');

  return {
    status: 'resolved',
    datasetId: source.id,
    metricId: metric.id,
    dimensionIds,
    ...(grain ? { grain } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}
