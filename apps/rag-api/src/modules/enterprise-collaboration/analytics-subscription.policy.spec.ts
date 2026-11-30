import {
  evaluateSubscription,
  nextSubscriptionRun,
  subscriptionInput,
  subscriptionWindow,
} from './analytics-subscription.policy';

const input = subscriptionInput.parse({
  requestId: '3832cf5d-c967-4742-b5b5-aefa6e7078e9',
  name: '每日销售额',
  sourceId: 'settled_sales',
  metricId: 'sales',
  freshnessMetricId: 'last_updated',
  timezone: 'Asia/Shanghai',
  hour: 0,
  minute: 15,
  windowDays: 7,
  maxDelayHours: 48,
  threshold: { direction: 'above', value: '9007199254740993.01' },
  groupId: 'operations',
});
const pointed = new Date('2026-11-27T16:15:00Z');
const observedAt = new Date('2026-11-27T16:16:00Z');

describe('analytics subscription policy', () => {
  it.each([
    { requestId: 'not-id' },
    { timezone: 'Mars/Olympus' },
    { timezone: '+08:00' },
    { windowDays: 2 },
    { minute: '15' },
    { weekday: 7 },
    { maxDelayHours: 721 },
    { metricId: '' },
    { unknownProperty: true },
    { threshold: { direction: 'above', value: 'NaN' } },
    { threshold: { direction: 'above', value: '1,200' } },
    { threshold: { direction: 'below', value: '0', extra: false } },
    { freshnessMetricId: undefined },
    { groupId: undefined },
  ])('rejects invalid input patch %j', (patch) => {
    expect(subscriptionInput.safeParse({ ...input, ...patch }).success).toBe(
      false,
    );
  });

  it('allows a plain report schedule without an alert or freshness source', () => {
    expect(
      subscriptionInput.safeParse({
        ...input,
        threshold: undefined,
        groupId: undefined,
        freshnessMetricId: undefined,
        windowDays: 1,
      }).success,
    ).toBe(true);
  });

  it('uses wall clock time, skips the current slot, and restricts weekly runs', () => {
    expect(
      nextSubscriptionRun(input, new Date('2026-11-27T16:14:59Z')),
    ).toEqual(pointed);
    expect(nextSubscriptionRun(input, pointed)).toEqual(
      new Date('2026-11-28T16:15:00Z'),
    );
    expect(nextSubscriptionRun({ ...input, weekday: 0 }, pointed)).toEqual(
      new Date('2026-11-28T16:15:00Z'),
    );
    expect(nextSubscriptionRun({ ...input, weekday: 1 }, pointed)).toEqual(
      new Date('2026-11-29T16:15:00Z'),
    );
  });

  it('uses CronTime DST semantics without triggering twice in the repeated hour', () => {
    const ny = { ...input, timezone: 'America/New_York', hour: 2, minute: 30 };
    expect(nextSubscriptionRun(ny, new Date('2026-03-08T06:00:00Z'))).toEqual(
      new Date('2026-03-08T07:00:00Z'),
    );
    const first = nextSubscriptionRun(
      { ...ny, hour: 1 },
      new Date('2026-11-01T04:00:00Z'),
    );
    expect(first).toEqual(new Date('2026-11-01T05:30:00Z'));
    expect(nextSubscriptionRun({ ...ny, hour: 1 }, first)).toEqual(
      new Date('2026-11-02T06:30:00Z'),
    );
    expect(
      nextSubscriptionRun({ ...ny, hour: 1 }, new Date('2026-11-01T06:15:00Z')),
    ).toEqual(new Date('2026-11-02T06:30:00Z'));
  });

  it('uses previous closed local days and calendar arithmetic across leap days and DST', () => {
    expect(subscriptionWindow(input, pointed)).toEqual({
      from: '2026-11-21',
      to: '2026-11-27',
    });
    expect(
      subscriptionWindow(
        { ...input, windowDays: 1 },
        new Date('2024-02-29T16:00:00Z'),
      ),
    ).toEqual({ from: '2024-02-29', to: '2024-02-29' });
    expect(
      subscriptionWindow(
        { ...input, windowDays: 30, timezone: 'America/New_York' },
        new Date('2026-03-09T03:59:00Z'),
      ),
    ).toEqual({ from: '2026-02-06', to: '2026-03-07' });
  });

  it('interprets a date-only source at project local midnight and compares high precision values exactly', () => {
    expect(
      evaluateSubscription(
        input,
        '9007199254740993.01000000000001',
        '2026-11-27',
        pointed,
        observedAt,
      ),
    ).toEqual({
      freshness: 'fresh',
      alert: true,
      sourceAsOf: '2026-11-26T16:00:00.000Z',
      observedValue: '9007199254740993.01000000000001',
    });
    expect(
      evaluateSubscription(
        input,
        '9007199254740993.01000',
        '2026-11-27',
        pointed,
        observedAt,
      ).alert,
    ).toBe(false);
    const negative = {
      ...input,
      threshold: { direction: 'below' as const, value: '-.9e-32' },
    };
    expect(
      evaluateSubscription(
        negative,
        '-1e-32',
        '2026-11-27',
        pointed,
        observedAt,
      ).alert,
    ).toBe(true);
  });

  it('normalizes an offset timestamp and preserves sub-millisecond precision', () => {
    expect(
      evaluateSubscription(
        input,
        '1',
        '2026-11-28T00:00:00.1234560+08:00',
        pointed,
        observedAt,
      ),
    ).toEqual({
      freshness: 'fresh',
      alert: false,
      sourceAsOf: '2026-11-27T16:00:00.123456Z',
      observedValue: '1',
    });
  });

  it('suppresses threshold alerts for delay or incomplete source coverage', () => {
    expect(
      evaluateSubscription(
        { ...input, maxDelayHours: 1 },
        '1e30',
        '2026-11-27',
        pointed,
        observedAt,
      ),
    ).toMatchObject({ freshness: 'stale', alert: false });
    expect(
      evaluateSubscription(
        input,
        '1e30',
        '2026-11-26T23:59:00+08:00',
        pointed,
        observedAt,
      ),
    ).toMatchObject({ freshness: 'stale', alert: false });
  });

  it.each([
    undefined,
    '2026-02-29',
    '2026-11-28T00:00:00',
    '2026-11-28T00:16:00.0001+08:00',
    '2026-11-29',
  ])('rejects a missing, invalid or future source clock (%s)', (sourceAsOf) => {
    expect(
      evaluateSubscription(input, '1e30', sourceAsOf, pointed, observedAt),
    ).toEqual({
      freshness: 'unknown',
      alert: false,
      observedValue: '1e30',
    });
  });

  it('keeps freshness evidence but suppresses a non-decimal observed value', () => {
    expect(
      evaluateSubscription(input, '1,500', '2026-11-27', pointed, observedAt),
    ).toEqual({
      freshness: 'fresh',
      alert: false,
      sourceAsOf: '2026-11-26T16:00:00.000Z',
    });
  });
});
