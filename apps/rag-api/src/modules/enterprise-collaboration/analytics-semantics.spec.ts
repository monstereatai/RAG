import {
  analyticsSemanticDataset,
  analyticsSemanticQuestion,
  resolveAnalyticsSemantics,
} from './analytics-semantics';

const allowed = {
  id: 'commerce',
  label: '销售库',
  synonyms: ['商城'],
  tables: [
    {
      name: 'orders',
      columns: [
        { name: 'day' },
        { name: 'paid' },
        { name: 'refund' },
        { name: 'city' },
        { name: 'order_type' },
        { name: 'account_id' },
      ],
    },
  ],
  metrics: [
    {
      id: 'paid-revenue',
      label: '已付收入',
      definition: '支付金额之和',
      synonyms: ['收入', 'paid revenue'],
      fields: [{ table: 'orders', column: 'paid' }],
      requiresTimeRange: true,
      grains: ['day', 'quarter'],
    },
    {
      id: 'net-revenue',
      label: '净收入',
      definition: '支付金额减退货',
      synonyms: ['收入', 'net revenue'],
      fields: [
        { table: 'orders', column: 'paid' },
        { table: 'orders', column: 'refund' },
      ],
      requiresTimeRange: true,
      grains: ['day', 'quarter'],
    },
  ],
  dimensions: [
    {
      id: 'region',
      label: '城市',
      synonyms: ['地区'],
      field: { table: 'orders', column: 'city' },
    },
    {
      id: 'kind',
      label: '渠道',
      synonyms: ['分类'],
      field: { table: 'orders', column: 'order_type' },
    },
    {
      id: 'account',
      label: '账号',
      synonyms: ['分类'],
      field: { table: 'orders', column: 'account_id' },
    },
  ],
  dateBounds: { from: '2025-01-01', to: '2026-11-30' },
};

const sales = analyticsSemanticDataset.parse(allowed);
const finance = analyticsSemanticDataset.parse({
  ...allowed,
  id: 'finance',
  label: '财务库',
  synonyms: ['总账'],
});

describe('project analytics semantic resolution', () => {
  it('maps authorized aliases to canonical IDs, date range, dimensions and quarter grain', () => {
    expect(
      resolveAnalyticsSemantics(
        [sales],
        analyticsSemanticQuestion.parse({
          question:
            '商城 2026-10-01 到 2026-11-30 按季度和地区查询净收入（orders.refund）',
        }),
      ),
    ).toEqual({
      status: 'resolved',
      datasetId: 'commerce',
      metricId: 'net-revenue',
      dimensionIds: ['region'],
      grain: 'quarter',
      from: '2026-10-01',
      to: '2026-11-30',
    });
  });

  it('asks before guessing a shared metric or shared dimension and accepts explicit IDs', () => {
    const dates = { from: '2026-10-01', to: '2026-11-22' };
    expect(
      resolveAnalyticsSemantics([sales], { question: '收入', ...dates }),
    ).toEqual({
      status: 'clarification_required',
      reason: 'metric_ambiguous',
      options: [
        { id: 'paid-revenue', label: '已付收入' },
        { id: 'net-revenue', label: '净收入' },
      ],
    });
    expect(
      resolveAnalyticsSemantics([sales], {
        question: '按分类统计净收入',
        ...dates,
      }),
    ).toMatchObject({
      status: 'clarification_required',
      reason: 'dimension_ambiguous',
    });
    expect(
      resolveAnalyticsSemantics([sales], {
        question: '收入汇总',
        metric: 'paid-revenue',
        dimensions: ['kind'],
        ...dates,
      }),
    ).toMatchObject({
      status: 'resolved',
      metricId: 'paid-revenue',
      dimensionIds: ['kind'],
    });
  });

  it('asks about multiple eligible sources without leaking an unauthorized source', () => {
    const query = { question: '净收入', from: '2026-10-01', to: '2026-11-30' };
    expect(resolveAnalyticsSemantics([sales, finance], query)).toEqual({
      status: 'clarification_required',
      reason: 'dataset_ambiguous',
      options: [
        { id: 'commerce', label: '销售库' },
        { id: 'finance', label: '财务库' },
      ],
    });
    expect(
      resolveAnalyticsSemantics([sales, finance], {
        ...query,
        question: '总账净收入',
      }),
    ).toMatchObject({ status: 'resolved', datasetId: 'finance' });
    expect(
      resolveAnalyticsSemantics([sales], { ...query, datasetId: 'finance' }),
    ).toEqual({
      status: 'clarification_required',
      reason: 'dataset_not_authorized',
      options: [],
    });
  });

  it('requires a full range and rejects invalid, conflicting and out-of-policy dates', () => {
    expect(
      resolveAnalyticsSemantics([sales], { question: '查询净收入' }),
    ).toMatchObject({ reason: 'time_range_required' });
    expect(
      resolveAnalyticsSemantics([sales], {
        question: '截至 2026-11-29 的净收入',
      }),
    ).toMatchObject({ reason: 'time_range_required' });
    expect(
      resolveAnalyticsSemantics([sales], { question: '2026-02-29 的净收入' }),
    ).toMatchObject({ reason: 'time_range_ambiguous' });
    expect(
      resolveAnalyticsSemantics([sales], {
        question: '2026-11-29 的净收入',
        from: '2026-11-28',
      }),
    ).toMatchObject({ reason: 'time_range_ambiguous' });
    expect(
      resolveAnalyticsSemantics([sales], {
        question: '2026-11-29 至 2026-12-01 的净收入',
      }),
    ).toMatchObject({ reason: 'time_range_out_of_bounds' });
    expect(
      resolveAnalyticsSemantics(
        [sales],
        { question: '本月按天查询净收入' },
        '2026-11-27',
      ),
    ).toMatchObject({
      status: 'resolved',
      from: '2026-11-01',
      to: '2026-11-27',
      grain: 'day',
    });
    expect(
      resolveAnalyticsSemantics(
        [sales],
        { question: '上周查询净收入' },
        '2026-11-02',
      ),
    ).toMatchObject({
      status: 'resolved',
      from: '2026-10-26',
      to: '2026-11-01',
    });
  });

  it('rejects unauthorized fields and grains without echoing the attempted column', () => {
    const query = { question: '净收入', from: '2026-10-01', to: '2026-11-30' };
    expect(
      resolveAnalyticsSemantics([sales], {
        ...query,
        fields: [{ table: 'orders', column: 'secret_cost' }],
      }),
    ).toEqual({
      status: 'clarification_required',
      reason: 'field_not_authorized',
      options: [],
    });
    expect(
      resolveAnalyticsSemantics([sales], {
        ...query,
        question: '净收入 orders.secret_cost',
      }),
    ).toMatchObject({ reason: 'field_not_authorized' });
    expect(
      resolveAnalyticsSemantics([sales], { ...query, dimensions: ['工资'] }),
    ).toMatchObject({ reason: 'dimension_not_authorized' });
    expect(
      resolveAnalyticsSemantics([sales], {
        ...query,
        metric: 'secret_payroll',
      }),
    ).toMatchObject({ reason: 'metric_not_authorized' });
    expect(
      resolveAnalyticsSemantics([sales], { ...query, question: '净收入按月' }),
    ).toMatchObject({ reason: 'grain_not_authorized' });
  });

  it('rejects catalog definitions outside registered fields', () => {
    expect(
      analyticsSemanticDataset.safeParse({
        ...allowed,
        dimensions: [
          {
            id: 'secret',
            label: '工资',
            field: { table: 'payroll', column: 'income' },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      analyticsSemanticDataset.safeParse({
        ...allowed,
        metrics: [
          {
            id: 'secret',
            label: '工资',
            definition: '隐藏指标',
            fields: [{ table: 'orders', column: 'salary' }],
          },
        ],
      }).success,
    ).toBe(false);
  });
});
