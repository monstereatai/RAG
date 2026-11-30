import * as XLSX from 'xlsx';
import {
  buildAnalyticsReport,
  exportAnalyticsReport,
  type AnalyticsQueryResult,
} from './analytics-report';

const query: AnalyticsQueryResult = {
  status: 'partial',
  results: [
    {
      status: 'completed',
      sql: 'SELECT 42 AS amount',
      columns: ['渠道', '金额'],
      rows: [
        ['门店', '9007199254740993.02'],
        ['=literal text', '-12.50'],
        ['含换行\n渠道', null],
      ],
      nonNullCounts: [3, 2],
      rowCount: 3,
      truncated: true,
    },
    { status: 'failed', code: 'query_rejected' },
  ],
};

describe('analytics report export', () => {
  const report = buildAnalyticsReport(query, {
    question: '查询渠道金额',
    metricRevision: 'test-metric-revision',
  })!;
  const input = {
    report,
    result: query,
    runId: 'run-1',
    taskId: 'task-1',
    sourceId: 'source-1',
    semanticScope: { metricId: 'amount' },
    resultIndex: 0,
  };

  it('preserves chart configuration and report references without recomputing the query', () => {
    expect(report).toMatchObject({
      version: 1,
      charts: [
        {
          resultIndex: 0,
          kind: 'horizontal_bar',
          labelColumn: 0,
          valueColumn: 1,
          maxPoints: 12,
        },
      ],
    });
    expect(report.queryRevision).toMatch(/^[a-f0-9]{64}$/u);
    const markdown = exportAnalyticsReport({
      ...input,
      format: 'md',
    })?.body.toString('utf8');
    expect(markdown).toContain('执行编号 run-1');
    expect(markdown).toContain('返回 3 行，已截断');
    expect(markdown).toContain('9007199254740993.02');
    expect(markdown).toContain('SELECT 42 AS amount');
    expect(markdown).toContain('样本范围不完整');
    expect(markdown).toContain('仅凭这些数据无法判断因果关系');
  });

  it('exports exact decimal text, preserves null and neutralizes spreadsheet formulas in CSV', () => {
    const csv = exportAnalyticsReport({
      ...input,
      format: 'csv',
    })?.body.toString('utf8');
    expect(csv).toBe(
      '\uFEFF"渠道","金额"\r\n"门店","9007199254740993.02"\r\n"\'=literal text","-12.50"\r\n"含换行\n渠道",\r\n',
    );
    expect(
      exportAnalyticsReport({ ...input, format: 'csv', resultIndex: 1 }),
    ).toBeNull();
  });

  it('writes workbook metadata and stored values as typed cells', () => {
    const document = exportAnalyticsReport({ ...input, format: 'xlsx' });
    expect(document).toBeDefined();
    const workbook = XLSX.read(document?.body, { type: 'buffer' });
    expect(workbook.SheetNames).toEqual(['查询证据', '分析结论', '结果 1']);
    const data = workbook.Sheets['结果 1'] as Record<string, unknown>;
    expect(data.B2).toMatchObject({ t: 's', v: '9007199254740993.02' });
    expect(data.A3).toMatchObject({ t: 's', v: '=literal text' });
    expect(data.A3).not.toHaveProperty('f');
  });
});
