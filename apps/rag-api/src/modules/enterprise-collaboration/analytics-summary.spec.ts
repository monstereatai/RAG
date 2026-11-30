import { summarizeAnalyticsTable } from './analytics-summary';

const observations = {
  columns: ['period', 'metric_value', 'segment'],
  rows: [
    ['2026-11-27', '9007199254740993.12', 'north'],
    ['2026-11-01', '-10.25', 'south'],
    ['2026-11-01', '9007199254740993.02', 'north'],
    ['2026-11-27', '-10.30', 'south'],
  ],
  truncated: false,
};

describe('analytics report summaries', () => {
  it('computes sorted period totals and contributions using exact decimal arithmetic', () => {
    const [trend, comparison, contribution] = summarizeAnalyticsTable(
      observations,
      2,
      true,
    );
    expect(trend).toMatchObject({
      kind: 'trend',
      resultIndex: 2,
      status: 'available',
      rows: [
        ['2026-11-01', '9007199254740982.77', '—', '—', ''],
        ['2026-11-27', '9007199254740982.82', '0.05', '0%', ''],
      ],
    });
    expect(comparison).toMatchObject({
      rows: [
        [
          '2026-11-01',
          '2026-11-27',
          '9007199254740982.77',
          '9007199254740982.82',
          '0.05',
          '0%',
        ],
      ],
    });
    expect(contribution).toMatchObject({
      kind: 'contribution',
      status: 'available',
      rows: [
        ['north', '9007199254740993.02', '9007199254740993.12', '0.1'],
        ['south', '-10.25', '-10.3', '-0.05'],
      ],
    });
  });

  it('ranks segments without treating them as a time series or a cause', () => {
    expect(
      summarizeAnalyticsTable(
        {
          columns: ['segment', 'metric_value'],
          rows: [
            ['low', '0.1'],
            ['high', '1.31'],
          ],
          truncated: false,
        },
        0,
        false,
      ),
    ).toMatchObject([
      { kind: 'trend', reason: 'missing_columns' },
      {
        kind: 'comparison',
        rows: [
          ['high', '1.31', '1.21'],
          ['low', '0.1', '0'],
        ],
      },
      { kind: 'contribution', reason: 'missing_columns' },
    ]);
  });

  it('omits changes in percent for zero and negative baselines', () => {
    expect(
      summarizeAnalyticsTable(
        {
          columns: ['period', 'metric_value'],
          rows: [
            ['2026-11-01', 0],
            ['2026-11-02', -2],
            ['2026-11-03', 5],
          ],
          truncated: false,
        },
        0,
        false,
      )[0],
    ).toMatchObject({
      rows: [
        ['2026-11-01', '0', '—', '—', ''],
        ['2026-11-02', '-2', '-2', '—', '基准值非正，变化率不适用'],
        ['2026-11-03', '5', '7', '—', '基准值非正，变化率不适用'],
      ],
    });
  });

  it('identifies missing observations and descriptive outliers without inserting zero rows', () => {
    const trend = summarizeAnalyticsTable(
      {
        columns: ['period', 'metric_value'],
        rows: [1, 2, 3, 4, 6, 7, 8, 9].map((day, index) => [
          `2026-11-0${day}`,
          index === 7 ? 100 : index + 1,
        ]),
        truncated: false,
      },
      0,
      false,
      'day',
    )[0];
    expect(trend).toMatchObject({
      status: 'available',
      columns: ['周期', '指标值', '较上一观测值变化', '变化率', '样本说明'],
    });
    if (trend.status !== 'available') throw new Error('Expected report rows');
    expect(trend.rows).toHaveLength(8);
    expect(trend.rows[4]).toEqual([
      '2026-11-06',
      '5',
      '1',
      '25%',
      '上一观测值之后有周期缺口',
    ]);
    expect(trend.rows[7][4]).toBe('疑似离群值');
  });

  it.each([
    {
      table: { ...observations, truncated: true },
      additive: true,
      reason: 'truncated',
    },
    { table: observations, additive: false, reason: 'non_additive' },
    {
      table: { ...observations, rows: observations.rows.slice(0, 3) },
      additive: true,
      reason: 'incomplete_segments',
    },
    {
      table: {
        ...observations,
        rows: [...observations.rows, observations.rows[0]],
      },
      additive: true,
      reason: 'duplicate_labels',
    },
    {
      table: { ...observations, rows: [['2026-11-31', null, 'north']] },
      additive: true,
      reason: 'invalid_values',
    },
    { table: { ...observations, rows: [] }, additive: true, reason: 'no_rows' },
  ])('does not infer a result for $reason', ({ table, additive, reason }) => {
    expect(summarizeAnalyticsTable(table, 1, additive)).toEqual(
      ['trend', 'comparison', 'contribution'].map((kind) => ({
        kind,
        resultIndex: 1,
        status: 'insufficient_data',
        reason,
      })),
    );
  });
});
