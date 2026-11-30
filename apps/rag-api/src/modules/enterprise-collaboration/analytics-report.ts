import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import {
  summarizeAnalyticsTable,
  type AnalyticsSummaryGrain,
} from './analytics-summary';
import type { AnalyticsText2SqlClient } from './analytics-text2sql.client';

export type AnalyticsQueryResult = Awaited<
  ReturnType<AnalyticsText2SqlClient['query']>
>;
type Table = Extract<
  AnalyticsQueryResult['results'][number],
  { status: 'completed' }
>;
type Cell = Table['rows'][number][number];
export type AnalyticsReport = {
  version: 1;
  analysis?: {
    version: 1;
    sections: ReturnType<typeof summarizeAnalyticsTable>;
  };
  metricRevision: string;
  queryRevision: string;
  charts: {
    resultIndex: number;
    kind: 'horizontal_bar';
    labelColumn: 0;
    valueColumn: 1;
    maxPoints: 12;
  }[];
};
export type AnalyticsReportFormat = 'md' | 'csv' | 'xlsx';
const exactNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function canPlot([label, value]: Cell[]) {
  return (
    typeof label === 'string' &&
    !!label.trim() &&
    (typeof value === 'number' ||
      (typeof value === 'string' && exactNumber.test(value))) &&
    Number.isFinite(Number(value))
  );
}

export function buildAnalyticsReport(
  result: AnalyticsQueryResult,
  query: {
    question: string;
    metricRevision: string;
    additive?: boolean;
    grain?: AnalyticsSummaryGrain;
  },
): AnalyticsReport | null {
  if (result.status === 'clarification_required') return null;
  return {
    version: 1,
    metricRevision: query.metricRevision,
    queryRevision: createHash('sha256')
      .update(
        JSON.stringify({
          question: query.question,
          sql: result.results.map((part) =>
            part.status === 'completed' ? [part.sql, part.parameters] : null,
          ),
        }),
      )
      .digest('hex'),
    analysis: {
      version: 1,
      sections: result.results.flatMap((table, index) =>
        table.status === 'completed'
          ? summarizeAnalyticsTable(
              table,
              index,
              query.additive === true,
              query.grain,
            )
          : [],
      ),
    },
    charts: result.results.flatMap((table, resultIndex) =>
      table.status === 'completed' &&
      table.rows.some(canPlot) &&
      new Set(table.rows.map(([label]) => label)).size === table.rows.length
        ? [
            {
              resultIndex,
              kind: 'horizontal_bar',
              labelColumn: 0,
              valueColumn: 1,
              maxPoints: 12,
            },
          ]
        : [],
    ),
  };
}

const exportTypes = {
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function csvCell(value: Cell) {
  if (value === null) return '';
  const text = String(value);
  const literal =
    typeof value === 'string' &&
    !exactNumber.test(value) &&
    /^(?:[\t\r\n]|\s*[=+\-@])/u.test(value)
      ? "'" + value
      : text;
  return '"' + literal.replaceAll('"', '""') + '"';
}

function markdownCell(value: Cell) {
  if (value === null) return 'NULL';
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\`*_[\]{}()#!|]/gu, '\\$&')
    .replace(/[\r\n]+/gu, ' ');
}

export function exportAnalyticsReport(input: {
  report: AnalyticsReport;
  result: AnalyticsQueryResult;
  runId: string;
  taskId: string;
  sourceId: string;
  semanticScope: unknown;
  format: AnalyticsReportFormat;
  resultIndex: number;
}) {
  const { report, result, runId, taskId, sourceId, format } = input;
  const table = result.results[input.resultIndex];
  const completed = result.results.flatMap((table, index) =>
    table.status === 'completed' ? [{ table, index }] : [],
  );
  if (!completed.length || (format === 'csv' && table?.status !== 'completed'))
    return null;
  const reference = [
    ['执行编号', runId],
    ['任务编号', taskId],
    ['数据源', sourceId],
    ['报告版本', String(report.version)],
    ['指标版本', report.metricRevision],
    ['查询版本', report.queryRevision],
    ['语义范围', JSON.stringify(input.semanticScope ?? {})],
    ['图表配置', JSON.stringify(report.charts)],
    ['查询状态', result.status],
  ];
  const headings = {
    trend: '趋势',
    comparison: '对比',
    contribution: '变化分解',
  };
  const reasons = {
    missing_columns: '缺少计算所需的周期、分项或指标值列。',
    no_rows: '有效观测不足。',
    truncated: '结果已截断，样本范围不完整。',
    invalid_values: '周期、分项或指标值存在缺失或格式不支持。',
    duplicate_labels: '同一周期和分项有重复记录。',
    non_additive: '指标尚未登记为可跨分项相加。',
    incomplete_segments: '各周期的分项集合不一致。',
  };
  const conclusion =
    '变化分解用于核对总变化与各分项变化的算术关系。仅凭这些数据无法判断因果关系。';
  const sections = (report.analysis?.sections ?? []).map<{
    title: string;
    table?: string[][];
    reason?: string;
  }>((section) => ({
    title: `结果 ${section.resultIndex + 1} · ${headings[section.kind]}`,
    ...(section.status === 'available'
      ? { table: [section.columns, ...section.rows] }
      : { reason: reasons[section.reason] }),
  }));
  let body: Buffer;
  if (format === 'csv' && table?.status === 'completed') {
    body = Buffer.from(
      '\uFEFF' +
        [table.columns, ...table.rows]
          .map((row) => row.map(csvCell).join(','))
          .join('\r\n') +
        '\r\n',
    );
  } else if (format === 'xlsx') {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ...reference,
        ...completed.flatMap(({ table, index }) => [
          [`结果 ${index + 1} SQL`, table.sql],
          [
            `结果 ${index + 1} SQL 参数`,
            JSON.stringify(table.parameters ?? {}),
          ],
          [
            `结果 ${index + 1} 行数`,
            table.rowCount,
            table.truncated ? '已截断' : '完整返回',
          ],
        ]),
      ]),
      '查询证据',
    );
    if (sections.length) {
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet([
          [conclusion],
          ...sections.flatMap(({ title, table, reason }) => [
            [title],
            ...(table ?? [[reason ?? '']]),
            [],
          ]),
        ]),
        '分析结论',
      );
    }
    for (const { table, index } of completed) {
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.aoa_to_sheet([table.columns, ...table.rows]),
        `结果 ${index + 1}`,
      );
    }
    body = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  } else {
    const renderRow = (row: Cell[]) =>
      '| ' + row.map(markdownCell).join(' | ') + ' |';
    const findings = sections.flatMap(({ title, table, reason }) => [
      `## ${title}`,
      '',
      ...(table?.length
        ? [
            renderRow(table[0]),
            renderRow(table[0].map(() => '---')),
            ...table.slice(1).map(renderRow),
          ]
        : [reason ?? '']),
      '',
    ]);
    const parts = completed.flatMap(({ table, index }) => [
      `## 结果 ${index + 1}`,
      '',
      `返回 ${table.rowCount} 行${table.truncated ? '，已截断' : ''}。`,
      '',
      renderRow(table.columns),
      renderRow(table.columns.map(() => '---')),
      ...table.rows.map(renderRow),
      '',
      '### 数据库查询',
      '',
      ...table.sql.split(/\r?\n/u).map((line) => '    ' + line),
      '',
      `参数 ${markdownCell(JSON.stringify(table.parameters ?? {}))}`,
      '',
    ]);
    body = Buffer.from(
      [
        '# 数据分析报告',
        '',
        ...reference.map(([key, value]) => `- ${key} ${markdownCell(value)}`),
        '',
        conclusion,
        '',
        ...findings,
        ...parts,
      ].join('\n'),
    );
  }
  return {
    body,
    contentType: exportTypes[format],
    filename: `analysis-${runId}${format === 'csv' ? `-result-${input.resultIndex + 1}` : ''}.${format}`,
  };
}
