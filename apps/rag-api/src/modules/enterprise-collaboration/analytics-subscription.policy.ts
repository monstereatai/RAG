import { CronTime } from 'cron';
import { z } from 'zod';
import { resourceId } from './collaboration.dto';

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const dateOnly = z.iso.date();
const offsetDateTime = z.iso.datetime({ offset: true });
const decimalPattern =
  /^([+-]?)(\d{1,64}(?:\.\d{1,64})?|\.\d{1,64})(?:e([+-]?\d{1,3}))?$/iu;

function decimal(value: string): bigint | undefined {
  const match = decimalPattern.exec(value);
  if (!match) return;
  const [, sign, mantissa, exponent = '0'] = match;
  const [digits, fraction = ''] = mantissa.split('.');
  // All accepted decimal places and exponents fit this exact integer scale.
  const places = 1063 + Number(exponent) - fraction.length;
  const magnitude = BigInt(digits + fraction) * 10n ** BigInt(places);
  return sign === '-' ? -magnitude : magnitude;
}

function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const subscriptionInput = z
  .object({
    requestId: z.uuid(),
    name: z.string().trim().min(1).max(160),
    sourceId: resourceId,
    metricId: resourceId,
    freshnessMetricId: resourceId.optional(),
    timezone: z.string().trim().min(1).max(80).refine(isTimeZone),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
    weekday: z.number().int().min(0).max(6).optional(),
    windowDays: z.literal([1, 7, 30]),
    maxDelayHours: z.number().int().min(1).max(720),
    threshold: z
      .object({
        direction: z.enum(['above', 'below']),
        value: z.string().trim().max(140).regex(decimalPattern),
      })
      .strict()
      .optional(),
    groupId: resourceId.optional(),
  })
  .strict()
  .refine(
    ({ threshold, groupId, freshnessMetricId }) =>
      !threshold || (groupId !== undefined && freshnessMetricId !== undefined),
    {
      path: ['threshold'],
      message: '异常阈值需要指定数据更新时间指标和通知工作群',
    },
  );

export type AnalyticsSubscriptionInput = z.infer<typeof subscriptionInput>;

export function nextSubscriptionRun(
  {
    hour,
    minute,
    weekday,
    timezone,
  }: Pick<
    AnalyticsSubscriptionInput,
    'hour' | 'minute' | 'weekday' | 'timezone'
  >,
  after: Date,
): Date {
  const schedule = new CronTime(
    `0 ${minute} ${hour} * * ${weekday ?? '*'}`,
    timezone,
  );
  const next = schedule.getNextDateFrom(after, timezone);
  const date = next.toISODate();
  const start = date ? localDayStart(date, timezone) : undefined;
  if (start) {
    // A backward clock change can produce a second instant for the same local slot.
    const first = schedule.getNextDateFrom(
      new Date(start.getTime() - 1),
      timezone,
    );
    if (first.toMillis() < next.toMillis())
      return schedule.getNextDateFrom(next.toJSDate(), timezone).toJSDate();
  }
  return next.toJSDate();
}

function dateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

export function subscriptionWindow(
  {
    timezone,
    windowDays,
  }: Pick<AnalyticsSubscriptionInput, 'timezone' | 'windowDays'>,
  slot: Date,
): { from: string; to: string } {
  const localDay = Date.parse(`${dateInZone(slot, timezone)}T00:00:00Z`);
  const dayBefore = (days: number) =>
    new Date(localDay - days * dayMs).toISOString().slice(0, 10);
  return { from: dayBefore(windowDays), to: dayBefore(1) };
}

function localDayStart(value: string, timezone: string): Date | undefined {
  const [, month, day] = value.split('-').map(Number);
  const previousDay = new Date(Date.parse(`${value}T00:00:00Z`) - dayMs);
  const first = new CronTime(
    `0 0 0 ${day} ${month} *`,
    timezone,
  ).getNextDateFrom(previousDay, timezone);
  return first.toISODate() === value ? first.toJSDate() : undefined;
}

function sourceInstant(value: string, timezone: string) {
  if (dateOnly.safeParse(value).success) {
    const instant = localDayStart(value, timezone);
    if (instant) {
      return {
        instant,
        normalized: instant.toISOString(),
        additionalPrecision: false,
      };
    }
    return;
  }
  if (value.length > 64 || !offsetDateTime.safeParse(value).success) return;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return;
  const fraction = /\.(\d+)/u.exec(value)?.[1] ?? '';
  const subMilliseconds = fraction.slice(3).replace(/0+$/u, '');
  return {
    instant,
    normalized: instant.toISOString().replace(/Z$/u, `${subMilliseconds}Z`),
    additionalPrecision: subMilliseconds.length > 0,
  };
}

export type AnalyticsSubscriptionEvaluation = {
  freshness: 'fresh' | 'stale' | 'unknown';
  alert: boolean;
  sourceAsOf?: string;
  observedValue?: string;
};

export function evaluateSubscription(
  input: Pick<
    AnalyticsSubscriptionInput,
    'timezone' | 'windowDays' | 'maxDelayHours' | 'threshold'
  >,
  observedValue: string | undefined,
  sourceAsOf: string | undefined,
  slot: Date,
  observedAt: Date,
): AnalyticsSubscriptionEvaluation {
  const observed =
    observedValue === undefined ? undefined : decimal(observedValue);
  const observation = observed === undefined ? {} : { observedValue };
  const source = sourceAsOf
    ? sourceInstant(sourceAsOf, input.timezone)
    : undefined;
  if (
    !source ||
    source.instant > observedAt ||
    (source.additionalPrecision &&
      source.instant.getTime() === observedAt.getTime()) ||
    !Number.isFinite(slot.getTime()) ||
    !Number.isFinite(observedAt.getTime()) ||
    slot > observedAt
  ) {
    return { ...observation, freshness: 'unknown', alert: false };
  }
  const evidence = { ...observation, sourceAsOf: source.normalized };
  if (
    observedAt.getTime() - source.instant.getTime() >
      input.maxDelayHours * hourMs ||
    dateInZone(source.instant, input.timezone) <
      subscriptionWindow(input, slot).to
  ) {
    return { ...evidence, freshness: 'stale', alert: false };
  }
  const threshold = input.threshold && decimal(input.threshold.value);
  const alert =
    threshold !== undefined &&
    observed !== undefined &&
    (input.threshold?.direction === 'above'
      ? observed > threshold
      : observed < threshold);
  return { ...evidence, freshness: 'fresh', alert };
}
