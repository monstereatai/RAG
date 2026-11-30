import ProjectAnalyticsSubscriptions from './ProjectAnalyticsSubscriptions';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { downloadCollaborationFile, requestCollaboration } from '../api';

type Choice = { id: string; label: string };
type Metric = Choice & { definition: string; requiresTimeRange?: boolean };
type Source = Choice & { metrics: Metric[]; dimensions: Choice[]; manualSql?: boolean };
type Profile = { name: string; engine: string; sources: Source[]; maxRows: number; canSchedule?: boolean };
type Cell = string | number | boolean | null;
type QueryTable = {
  status: 'completed'; sql: string; columns: string[]; rows: Cell[][]; rowCount: number; truncated: boolean;
  nonNullCounts?: number[];
  parameters?: Record<string, Cell>;
};
type QueryFailure = { status: 'failed'; code: string };
type SemanticScope = { metricId: string; dimensionIds: string[]; grain?: string; from?: string; to?: string };
type ChartConfig = { resultIndex: number; labelColumn: number; valueColumn: number; maxPoints: number };
type AnalysisSection = {
  kind: 'trend' | 'comparison' | 'contribution'; resultIndex: number;
  status: 'available' | 'insufficient_data'; reason?: string;
  columns?: string[]; rows?: string[][];
};
type Report = { version: number; charts: ChartConfig[]; analysis?: { version: 1; sections: AnalysisSection[] } };
type ReportFormat = 'md' | 'csv' | 'xlsx';
type QueryResponse = {
  projectId: string; runId?: string; taskId?: string; sourceId?: string; semanticScope?: SemanticScope; mode?: 'manual_sql';
  report?: Report | null;
  result: {
    status: 'completed' | 'partial' | 'failed' | 'clarification_required';
    results?: (QueryTable | QueryFailure)[]; code?: string; reason?: string; options?: Choice[];
  };
};
type ManualSqlInput = { sourceId: string; sql: string; maxRows: number };
type ManualSqlPreview = { normalizedSql: string; maxRows: number; ticket: string; expiresAt: string };

const reasons: Record<string, string> = {
  dataset_required: '请选择数据源。',
  dataset_ambiguous: '有多个数据源符合条件，请选择要查询的数据源。',
  dataset_not_authorized: '所选数据源不可访问。',
  metric_required: '请指定要分析的指标。',
  metric_ambiguous: '有多个指标符合条件，请明确要使用的指标口径。',
  metric_not_authorized: '所选指标不可访问。',
  dimension_ambiguous: '所用维度名称有歧义，请选择具体维度。',
  dimension_not_authorized: '所选维度不可访问。',
  field_not_authorized: '问题引用了当前数据源无权查询的字段。',
  time_range_required: '请提供开始和结束日期。',
  time_range_ambiguous: '日期条件冲突或不明确，请核对后重试。',
  time_range_out_of_bounds: '日期范围超出数据源授权区间。',
  grain_ambiguous: '有多个时间粒度符合条件，请明确选择。',
  grain_not_authorized: '所选指标不支持该时间粒度。',
};
const failureLabels: Record<string, string> = {
  timeout: '查询超时，请缩小查询范围后重试。',
  denied: '查询被数据源拒绝。',
  query_rejected: '查询未通过分析引擎校验。',
  unavailable: '数据分析服务暂不可用。',
  invalid_response: '数据分析服务返回了无法校验的结果。',
};
const grains: Record<string, string> = {
  day: '日', week: '周', month: '月', quarter: '季度', year: '年',
};
const analysisNames: Record<AnalysisSection['kind'], string> = {
  trend: '趋势分析', comparison: '对比分析', contribution: '贡献分析',
};
const insufficientReasons: Record<string, string> = {
  missing_columns: '返回结果缺少所需列。',
  no_rows: '查询没有返回数据行。',
  truncated: '查询结果已截断，完整数据才能支持此项分析。',
  invalid_values: '返回值的格式、数值或数量未达到此项分析的要求。',
  duplicate_labels: '返回结果存在重复的日期或分组。',
  incomplete_segments: '各周期的分项集合不一致。',
  non_additive: '指标尚未登记为可跨分项相加。',
};
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const displayCell = (value: Cell) => value === null ? 'NULL' : String(value);

function AnalyticsSections({ sections }: { sections: AnalysisSection[] }) {
  return <section className="collaboration-details" aria-label="报告分析">
    {sections.map(({ kind, resultIndex, status, reason, columns, rows }) => {
      const name = analysisNames[kind];
      return <section key={`${resultIndex}:${kind}`} aria-label={`${name}（查询 ${resultIndex + 1}）`}>
        <h4>{name}（查询 {resultIndex + 1}）</h4>
        {kind === 'contribution' && <p>分项贡献来自查询结果的算术分解。因果影响仍需其他证据验证。</p>}
        {status === 'available' && columns && rows ?
          <div role="region" aria-label={`${name}数据表`} tabIndex={0} style={{ overflow: 'auto' }}>
            <table aria-label={name}>
              <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
              <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody>
            </table>
          </div> : <p>证据不足。{reason && insufficientReasons[reason]}</p>}
      </section>;
    })}
  </section>;
}

function AnalyticsChart({ result, chart }: { result: QueryTable; chart: ChartConfig }) {
  if (!result.columns[chart.labelColumn] || !result.columns[chart.valueColumn]) return null;
  const points = result.rows.flatMap((row) => {
    const label = row[chart.labelColumn];
    const value = row[chart.valueColumn];
    if (typeof label !== 'string' || !label.trim() ||
      (typeof value !== 'number' && !(typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)))) return [];
    const numeric = Number(value);
    return Number.isFinite(numeric) ? [{ label, value, numeric }] : [];
  });
  const displayed = points.slice(0, chart.maxPoints);
  if (!displayed.length) return null;
  const scale = Math.max(...displayed.map(({ numeric }) => Math.abs(numeric))) || 1;
  return <figure aria-label="结果条形图">
    <figcaption>{result.columns[chart.labelColumn]}与{result.columns[chart.valueColumn]}。显示前 {displayed.length} 条可绘制结果，共 {points.length} 条。</figcaption>
    {displayed.map(({ label, value, numeric }, index) => <div key={index}
      style={{ display: 'grid', gridTemplateColumns: 'minmax(5rem, 1fr) 2fr minmax(4rem, 1fr)', alignItems: 'center', gap: '0.5rem', margin: '0.4rem 0' }}>
      <span>{label}</span>
      <span aria-hidden="true" style={{ position: 'relative', border: '1px solid currentColor', height: '0.75rem' }}>
        <span style={{ position: 'absolute', insetBlock: 0, borderLeft: '1px solid currentColor', insetInlineStart: '50%' }} />
        <span style={{ position: 'absolute', insetBlock: '1px', backgroundColor: 'currentColor',
          width: `${Math.abs(numeric) / scale * 50}%`, ...(numeric < 0 ? { right: '50%' } : { left: '50%' }) }} />
      </span>
      <span>{displayCell(value)}</span>
    </div>)}
  </figure>;
}

function AnalyticsTable({ result, index, chart, onDownload }: {
  result: QueryTable; index: number; chart?: ChartConfig; onDownload?: () => void;
}) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLocaleLowerCase();
  const rows = needle ? result.rows.filter((row) => row.some((cell) =>
    displayCell(cell).toLocaleLowerCase().includes(needle))) : result.rows;
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  return <section className="collaboration-details" aria-label={`分析结果 ${index + 1}`}>
    <details>
      <summary>只读 SQL</summary>
      <pre className="collaboration-output-preview"><code>{result.sql}</code></pre>
      {result.parameters && Object.keys(result.parameters).length > 0 && <>
        <p>绑定参数</p>
        <pre className="collaboration-output-preview"><code>{JSON.stringify(result.parameters, null, 2)}</code></pre>
      </>}
    </details>
    <p role="status">返回 {result.rowCount} 行{needle && `，当前匹配 ${rows.length} 行`}。
      {result.truncated && ' 数据源已截断结果，筛选和翻页只处理已返回的数据。'}</p>
    {!!result.nonNullCounts?.length && <details>
      <summary>返回列统计</summary>
      <dl>{result.nonNullCounts.map((count, index) => <div key={result.columns[index]}>
        <dt>{result.columns[index]}</dt><dd>{count} 个非空值</dd>
      </div>)}</dl>
    </details>}
    {chart && <AnalyticsChart result={result} chart={chart} />}
    {onDownload && <button type="button" onClick={onDownload}>下载结果 {index + 1} CSV</button>}
    {result.rows.length > 0 && <label>筛选已返回的数据
      <input type="search" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }} />
    </label>}
    {!rows.length ? <p>{needle ? '没有匹配的行。' : '没有返回数据行。'}</p> :
      <div role="region" aria-label="可滚动的结果表" tabIndex={0} style={{ overflow: 'auto' }}>
        <table>
          <caption>分析结果 {index + 1}</caption>
          <thead><tr>{result.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map((row, rowIndex) =>
            <tr key={page * pageSize + rowIndex}>{row.map((cell, columnIndex) =>
              <td key={result.columns[columnIndex]}>{displayCell(cell)}</td>)}</tr>)}</tbody>
        </table>
      </div>}
    {pages > 1 && <div className="collaboration-panel-heading">
      <button type="button" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>上一页</button>
      <span>第 {page + 1} / {pages} 页</span>
      <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((value) => value + 1)}>下一页</button>
    </div>}
  </section>;
}

function ManualSqlEditor({ endpoint, sources, maxRows, busy, onExecute }: {
  endpoint: string; sources: Source[]; maxRows: number; busy: boolean;
  onExecute: (input: ManualSqlInput & { ticket: string }) => void;
}) {
  const [sourceId, setSourceId] = useState(sources.length === 1 ? sources[0].id : '');
  const [sql, setSql] = useState('');
  const [rowLimit, setRowLimit] = useState(String(maxRows));
  const [preview, setPreview] = useState<{ input: ManualSqlInput; result: ManualSqlPreview }>();
  const [expired, setExpired] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController>();
  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(preview.result.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [preview]);

  function clearPreview() {
    setPreview(undefined);
    setExpired(false);
    setError('');
  }

  const selected = sources.some(({ id }) => id === sourceId);
  const valid = selected && !!sql.trim() && Number.isInteger(Number(rowLimit)) && Number(rowLimit) >= 1 && Number(rowLimit) <= maxRows;

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    clearPreview();
    setChecking(true);
    try {
      const input = { sourceId, sql, maxRows: Number(rowLimit) };
      const result = await requestCollaboration<ManualSqlPreview>(`${endpoint}/sql/preview`, {
        method: 'POST', signal: controller.signal, data: input,
      });
      if (!controller.signal.aborted) setPreview({ input, result });
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorText(failure));
    } finally {
      pending.current = undefined;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  function execute() {
    if (!preview || busy || checking || !valid || expired) return;
    if (!(Date.parse(preview.result.expiresAt) > Date.now())) {
      setExpired(true);
      return;
    }
    clearPreview();
    onExecute({ ...preview.input, ticket: preview.result.ticket });
  }

  return <details>
    <summary>手动 SQL</summary>
    <p>仅执行通过网关校验的只读语句。修改数据源、语句或行数后需重新校验。</p>
    <form className="collaboration-form" onSubmit={(event) => void check(event)}>
      <label>SQL 数据源<select value={sourceId} onChange={(event) => { setSourceId(event.target.value); clearPreview(); }} disabled={busy || checking} required>
        <option value="">请选择数据源</option>
        {sources.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>SQL 语句<textarea value={sql} maxLength={16384} rows={5} spellCheck={false} required disabled={busy || checking}
        onChange={(event) => { setSql(event.target.value); clearPreview(); }} /></label>
      <label>SQL 最多返回行数<input type="number" value={rowLimit} min={1} max={maxRows} step={1} required disabled={busy || checking}
        onChange={(event) => { setRowLimit(event.target.value); clearPreview(); }} /></label>
      <button type="submit" disabled={!valid || busy || checking}>校验只读 SQL</button>
      {checking && <p role="status">正在校验 SQL…</p>}
      {error && <p role="alert">{error}</p>}
      {preview && <section aria-label="SQL 安全校验结果">
        {expired ? <p role="status">校验已过期，请重新校验。</p> :
          <p role="status">网关只读校验通过，最多返回 {preview.result.maxRows} 行。</p>}
        <pre className="collaboration-output-preview"><code>{preview.result.normalizedSql}</code></pre>
      </section>}
      <button type="button" className="collaboration-primary" onClick={execute}
        disabled={!valid || !preview || expired || busy || checking}>执行已校验的 SQL</button>
    </form>
  </details>;
}

export default function ProjectAnalytics({ path, active }: { path: string; active: boolean }) {
  const endpoint = `${path}/analytics`;
  const [profile, setProfile] = useState<Profile>();
  const [profileError, setProfileError] = useState('');
  const [revision, setRevision] = useState(0);
  const [sourceId, setSourceId] = useState('');
  const [metric, setMetric] = useState('');
  const [dimensions, setDimensions] = useState<string[]>([]);
  const [grain, setGrain] = useState('');
  const [response, setResponse] = useState<QueryResponse>();
  const [responseVersion, setResponseVersion] = useState(0);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Profile>(`${endpoint}/profile`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setProfile(result); })
      .catch((error: unknown) => { if (!controller.signal.aborted) setProfileError(errorText(error)); });
    return () => controller.abort();
  }, [endpoint, revision]);

  useEffect(() => () => pending.current?.abort(), []);

  function chooseSource(value: string) {
    setSourceId(value);
    setMetric('');
    setDimensions([]);
  }

  const source = profile?.sources.find((item) => item.id === sourceId) ??
    (profile?.sources.length === 1 ? profile.sources[0] : undefined);
  const chosenMetric = source?.metrics.find(({ id }) => id === metric);
  const manualSources = profile?.sources.filter((item) => item.manualSql === true) ?? [];

  async function run(request: (signal: AbortSignal) => Promise<QueryResponse>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure('');
    setResponse(undefined);
    try {
      const result = await request(controller.signal);
      if (!controller.signal.aborted) {
        setResponse(result);
        setResponseVersion((value) => value + 1);
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorText(error));
    } finally {
      if (pending.current === controller) pending.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function execute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !profile?.sources.length) return;
    const fields = new FormData(event.currentTarget);
    const question = String(fields.get('question') ?? '').trim();
    const from = String(fields.get('from') ?? '');
    const to = String(fields.get('to') ?? '');
    const maxRows = Number(fields.get('maxRows'));
    if (!question || (from && to && from > to)) {
      setFailure(!question ? '请输入查询问题。' : '开始日期不能晚于结束日期。');
      return;
    }
    void run((signal) => requestCollaboration<QueryResponse>(`${endpoint}/queries`, {
      method: 'POST', signal, data: {
        question, maxRows,
        ...(sourceId ? { sourceId } : {}), ...(metric ? { metric } : {}),
        ...(dimensions.length ? { dimensions } : {}), ...(grain ? { grain } : {}),
        ...(from ? { from } : {}), ...(to ? { to } : {}),
      },
    }));
  }

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const runId = String(new FormData(event.currentTarget).get('runId') ?? '').trim();
    if (runId) void run((signal) => requestCollaboration<QueryResponse>(
      `${endpoint}/queries/${encodeURIComponent(runId)}`, { signal },
    ));
  }

  async function download(format: ReportFormat, resultIndex = 0) {
    if (!response?.runId || !response.report || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure('');
    try {
      await downloadCollaborationFile(`${endpoint}/queries/${encodeURIComponent(response.runId)}/report`, controller.signal, {
        format, result: resultIndex,
      });
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorText(error));
    } finally {
      if (pending.current === controller) pending.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const scope = response?.semanticScope;
  const result = response?.result;
  const receiptSource = profile?.sources.find(({ id }) => id === response?.sourceId);
  const clarification = result?.status === 'clarification_required';
  const chooseOption = result?.reason === 'dataset_ambiguous' ? chooseSource
    : result?.reason === 'metric_ambiguous' || result?.reason === 'metric_required' ? setMetric
    : result?.reason === 'grain_ambiguous' || result?.reason === 'grain_not_authorized' ? setGrain
    : result?.reason === 'dimension_ambiguous' ? (id: string) => setDimensions((values) => [...new Set([...values, id])])
    : undefined;

  return <section className="collaboration-details" aria-label="项目数据分析">
    <h3>{profile?.name ?? '数据分析 Agent'}</h3>
    {profile && <p>分析引擎 {profile.engine}</p>}
    {!profile && !profileError && <p role="status">正在读取分析数据源…</p>}
    {profileError && <>
      <p role="alert">{profileError}</p>
      <button type="button" onClick={() => { setProfileError(''); setRevision((value) => value + 1); }}>重新读取</button>
    </>}
    {profile && !profile.sources.length && <p>当前项目暂无已授权的分析数据源。</p>}
    {!active && <p>项目已归档，可查看已有回执。</p>}
    {active && !!profile?.sources.length && <form className="collaboration-form" onSubmit={execute}>
      <label>分析问题<textarea name="question" required maxLength={2000} rows={3} disabled={busy} /></label>
      <label>数据源<select value={sourceId} onChange={(event) => chooseSource(event.target.value)} disabled={busy}>
        <option value="">自动识别</option>
        {profile.sources.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      {source && <>
        <label>指标<select value={metric} onChange={(event) => setMetric(event.target.value)} disabled={busy}>
          <option value="">自动识别</option>
          {source.metrics.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        {chosenMetric && <p>{chosenMetric.definition}{chosenMetric.requiresTimeRange && '。此指标需要日期范围。'}</p>}
        {source.dimensions.length > 0 && <fieldset disabled={busy}>
          <legend>维度（可选）</legend>
          {source.dimensions.map(({ id, label }) => <label key={id} style={{ display: 'block' }}>
            <input type="checkbox" checked={dimensions.includes(id)} onChange={(event) => {
              const checked = event.target.checked;
              setDimensions((values) => checked ? [...values, id].slice(0, 12) : values.filter((value) => value !== id));
            }} /> {label}
          </label>)}
        </fieldset>}
      </>}
      <label>时间粒度<select value={grain} onChange={(event) => setGrain(event.target.value)} disabled={busy}>
        <option value="">自动识别</option>
        {Object.entries(grains).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>开始日期<input type="date" name="from" disabled={busy} /></label>
      <label>结束日期<input type="date" name="to" disabled={busy} /></label>
      <label>最多返回行数<input type="number" name="maxRows" defaultValue={profile.maxRows} min={1} max={profile.maxRows} step={1} required disabled={busy} /></label>
      <button className="collaboration-primary" type="submit" disabled={busy}>执行只读查询</button>
    </form>}
    {active && profile && <ProjectAnalyticsSubscriptions path={path} sources={profile.sources}
      canSchedule={profile.canSchedule === true} busy={busy}
      onOpenReceipt={(runId) => void run((signal) => requestCollaboration<QueryResponse>(
        `${endpoint}/queries/${encodeURIComponent(runId)}`, { signal },
      ))} />}
    {active && profile && manualSources.length > 0 && <ManualSqlEditor
      endpoint={endpoint} sources={manualSources} maxRows={profile.maxRows} busy={busy}
      onExecute={(input) => void run((signal) => requestCollaboration<QueryResponse>(`${endpoint}/sql/execute`, {
        method: 'POST', signal, data: input,
      }))} />}
    <details>
      <summary>查找我的执行回执</summary>
      <form className="collaboration-form" onSubmit={lookup}>
        <label>运行 ID<input name="runId" required maxLength={64} disabled={busy} /></label>
        <button type="submit" disabled={busy}>打开回执</button>
      </form>
    </details>
    {busy && <p role="status">正在读取分析结果…</p>}
    {failure && <p role="alert">{failure}</p>}
    {response?.runId && <p>运行 <code>{response.runId}</code>{response.taskId && <> · 任务 <code>{response.taskId}</code></>}
      {response.mode === 'manual_sql' && ' · 手动 SQL'}
    </p>}
    {response?.sourceId && <p>数据源 {receiptSource?.label ?? response.sourceId}
      {scope && <> · 指标 {receiptSource?.metrics.find(({ id }) => id === scope.metricId)?.label ?? scope.metricId}
        {scope.dimensionIds.length > 0 && <> · 维度 {scope.dimensionIds.map((id) => receiptSource?.dimensions.find((item) => item.id === id)?.label ?? id).join('、')}</>}
        {scope.grain && <> · 按{grains[scope.grain] ?? scope.grain}</>}
        {scope.from && <> · 开始 {scope.from}</>}{scope.to && <> · 结束 {scope.to}</>}
      </>}</p>}
    {clarification && <>
      <p role="status">{(result.reason && reasons[result.reason]) || '分析引擎需要更明确的指标、维度或日期条件。'}</p>
      {!!result.options?.length && <ul>{result.options.map((option) => <li key={option.id}>
        {chooseOption ? <button type="button" onClick={() => chooseOption(option.id)}>{option.label}</button> : option.label}
      </li>)}</ul>}
    </>}
    {result?.status === 'failed' && <p role="alert">{failureLabels[result.code ?? ''] ?? '分析查询失败。'}</p>}
    {response?.report && <p>
      报告版本 {response.report.version}{' '}
      <button type="button" disabled={busy} onClick={() => void download('md')}>下载分析报告</button>{' '}
      <button type="button" disabled={busy} onClick={() => void download('xlsx')}>下载 Excel</button>
    </p>}
    {!!response?.report?.analysis?.sections.length && <AnalyticsSections sections={response.report.analysis.sections} />}
    {result?.status === 'partial' && <p role="status">部分查询成功，失败的查询单独标出。</p>}
    {result?.results?.map((item, index) => item.status === 'failed' ?
      <p role="alert" key={index}>查询 {index + 1} 失败。{failureLabels[item.code] ?? ''}</p> :
      <AnalyticsTable key={`${responseVersion}:${index}`} result={item} index={index}
        chart={response?.report ? response.report.charts.find(({ resultIndex }) => resultIndex === index)
          : { resultIndex: index, labelColumn: 0, valueColumn: 1, maxPoints: 12 }}
        onDownload={response?.report && !busy ? () => void download('csv', index) : undefined} />)}
  </section>;
}
