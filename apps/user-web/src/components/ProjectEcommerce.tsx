import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';
import CommerceSalesApprovals from './CommerceSalesApprovals';
import PublishCommerceMessage from './PublishCommerceMessage';

const metrics = { sales: '销售', orders: '订单', products: '商品' } as const;
const statusLabels: Record<string, string> = {
  pending: '待处理',
  paid: '已支付',
  fulfilled: '已履约',
  cancelled: '已取消',
  refunded: '已退款',
  active: '在售',
  draft: '草稿',
  archived: '已归档',
};
type Metric = keyof typeof metrics;
const statusesForMetric: Record<Metric, string[]> = {
  sales: [], orders: ['pending', 'paid', 'fulfilled', 'cancelled', 'refunded'],
  products: ['active', 'draft', 'archived'],
};
const sortingForMetric: Record<Metric, [string, string][]> = {
  sales: [['recent', '日期从新到旧'], ['oldest', '日期从旧到新'], ['amount_desc', '金额从高到低'], ['quantity_desc', '数量从高到低']],
  orders: [['recent', '日期从新到旧'], ['oldest', '日期从旧到新'], ['amount_desc', '金额从高到低']],
  products: [['name', '商品名称'], ['quantity_desc', '库存从高到低']],
};
type Shop = { id: string; name: string; currency: string };
type Profile = {
  id: string;
  name: string;
  roles: string[];
  skills: string[];
  model?: string;
  queryStrategy?: string;
  knowledgeScope: string;
  evaluation: string[];
  canImport: boolean;
};
type Report = {
  agentId: string;
  shopId: string;
  metric: Metric;
  currency: string;
  asOf: string;
  sourceId: string;
  summary: string;
  totals: { records: number; revenueMinor?: number; units?: number };
  items: { id: string; label: string; quantity?: number; amountMinor?: number; day?: string; status?: string }[];
  truncated: boolean;
  page?: { offset: number; limit: number; nextOffset: number | null };
};
export type Overview = {
  shopId: string;
  shopName?: string;
  sourceId: string;
  currency: string;
  asOf: string;
  metricVersion: string;
  range: { from: string | null; to: string; requestedTo: string | null; endsAtSnapshot: boolean; outsideSnapshot: boolean };
  totals: { netSalesMinor: number; unitsSold: number; orderCount: number; paidOrderCount: number; averagePaidOrderValueMinor: number | null };
  trend: { day: string; sales: { netSalesMinor: number; unitsSold: number } | null; orders: { orderCount: number } | null }[];
  missingDays: { from: string; to: string }[];
  unavailable: Record<string, string | null>;
  definitions: Record<string, string>;
};
const unavailableLabels: Record<string, string> = {
  advertisingSpendMinor: '广告支出', costMinor: '成本', profitMinor: '利润', profitMargin: '利润率',
  traffic: '访问量', conversionRate: '转化率', averagePaidOrderValueMinor: '已付款订单客单价',
};
const overviewLabels: Record<string, string> = {
  netSalesMinor: '销售净额', unitsSold: '销量', orderCount: '订单数', paidOrderCount: '已付款订单数',
  ...unavailableLabels,
};
const unavailableReasons: Record<string, string> = {
  missing_advertising_spend: '缺少广告费用', missing_cost: '缺少成本', missing_cost_and_expenses: '缺少成本和费用',
  missing_profit: '利润无法计算', missing_traffic: '缺少流量数据', no_paid_orders: '没有已付款订单',
};
type Options = { profile: Profile; shops: Shop[] };

const messageOf = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';

function amount(minor: number, currency: string) {
  const format = new Intl.NumberFormat('zh-CN', { style: 'currency', currency });
  return format.format(minor / (10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)));
}

function NetSalesTrend({ overview }: { overview: Overview }) {
  const days = overview.trend.filter((day): day is typeof day & { sales: NonNullable<typeof day.sales> } => day.sales !== null).slice(-30);
  const scale = Math.max(1, ...days.map((day) => Math.abs(day.sales.netSalesMinor)));
  if (!days.length) return null;
  return <figure className="collaboration-sales-chart" aria-label="净销售额图表">
    <figcaption>最近 {days.length} 个有销售记录的日期</figcaption>
    <ol>{days.map(({ day, sales }) => {
      const value = sales.netSalesMinor;
      const width = Math.abs(value) / scale * 50;
      return <li key={day}>
        <time dateTime={day}>{day}</time>
        <span className="collaboration-sales-axis" aria-hidden="true"><span
          className={value < 0 ? 'collaboration-sales-bar negative' : 'collaboration-sales-bar'}
          style={{ width: `${width}%`, left: `${value < 0 ? 50 - width : 50}%` }} /></span>
        <span>{amount(value, overview.currency)}</span>
      </li>;
    })}</ol>
  </figure>;
}

export function CommerceMetricsReport({ overview, shopName }: { overview: Overview; shopName?: string }) {
  return <section className="collaboration-details" aria-label="电商经营指标">
      <h4>{shopName ?? overview.shopName ?? overview.shopId} · 经营指标</h4>
      <p>快照日期 {overview.asOf} · 币种 {overview.currency} · 指标版本 <code>{overview.metricVersion}</code></p>
      <p>数据源 <code>{overview.sourceId}</code></p>
      {overview.range.outsideSnapshot ? <p>开始日期晚于快照日期，所选范围暂无数据。</p> : <p>
        统计区间 {overview.range.from ?? '无记录'} 至 {overview.range.to}
        {overview.range.endsAtSnapshot && `（请求截至 ${overview.range.requestedTo}，快照只覆盖至 ${overview.asOf}）`}
      </p>}
      {!overview.range.outsideSnapshot && <dl>
        <dt>销售净额</dt><dd>{amount(overview.totals.netSalesMinor, overview.currency)}</dd>
        <dt>销量</dt><dd>{overview.totals.unitsSold}</dd>
        <dt>订单数</dt><dd>{overview.totals.orderCount}</dd>
        <dt>已付款订单数</dt><dd>{overview.totals.paidOrderCount}</dd>
        <dt>已付款订单客单价</dt><dd>{overview.totals.averagePaidOrderValueMinor === null
          ? '不可计算' : amount(overview.totals.averagePaidOrderValueMinor, overview.currency)}</dd>
      </dl>}
      <NetSalesTrend overview={overview} />
      {overview.trend.length > 0 && <details open><summary>每日趋势</summary><ul>
        {overview.trend.map((day) => <li key={day.day}>{day.day} · {day.sales === null
          ? '无销售记录' : `销售净额 ${amount(day.sales.netSalesMinor, overview.currency)} · 销量 ${day.sales.unitsSold}`}
          {' · '}{day.orders === null ? '无订单记录' : `订单 ${day.orders.orderCount}`}</li>)}
      </ul></details>}
      {!!overview.missingDays.length && <details><summary>无记录日期</summary><ul>
        {overview.missingDays.map(({ from, to }) => <li key={from}>{from === to ? from : `${from} 至 ${to}`}</li>)}
      </ul></details>}
      <details open><summary>无法计算的指标</summary><ul>
        {Object.entries(overview.unavailable).flatMap(([key, reason]) => reason ? [
          <li key={key}>{unavailableLabels[key] ?? key} · {unavailableReasons[reason] ?? reason}</li>,
        ] : [])}
      </ul></details>
      <details><summary>指标口径</summary><dl>
        {Object.entries(overview.definitions).map(([key, definition]) => <div key={key}>
          <dt>{overviewLabels[key] ?? key}</dt><dd>{definition}</dd>
        </div>)}
      </dl></details>
    </section>;
}

function MarketingReport({ overview }: { overview: Overview }) {
  const reason = overview.unavailable.advertisingSpendMinor;
  return <section className="collaboration-details" aria-label="广告和营销">
    <h4>广告和营销</h4>
    <p>快照日期 {overview.asOf} · 币种 {overview.currency} · 数据源 <code>{overview.sourceId}</code></p>
    {overview.range.outsideSnapshot ? <p>所选日期晚于快照，暂无数据。</p>
      : <p>统计区间 {overview.range.from ?? '无记录'} 至 {overview.range.to}</p>}
    {reason && <p>广告支出无法计算。{unavailableReasons[reason] ?? reason}。</p>}
    {overview.unavailable.conversionRate && <p>转化率无法计算。{unavailableReasons[overview.unavailable.conversionRate] ?? overview.unavailable.conversionRate}。</p>}
  </section>;
}

export default function ProjectEcommerce({ path }: { path: string }) {
  const endpoint = `${path}/ecommerce`;
  const [options, setOptions] = useState<Options>();
  const [shopId, setShopId] = useState('');
  const [metric, setMetric] = useState<Metric>('sales');
  const [queryMode, setQueryMode] = useState<'metric' | 'question' | 'overview' | 'marketing'>('metric');
  const [question, setQuestion] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<Report>();
  const [overview, setOverview] = useState<Overview>();
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<'report' | 'import'>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [showApprovals, setShowApprovals] = useState(false);
  const [source, setSource] = useState('');
  const active = useRef<AbortController | undefined>();
  const importRequest = useRef<{ source: string; id: string }>();

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      requestCollaboration<Profile>(`${endpoint}/profile`, { signal: controller.signal }),
      requestCollaboration<{ items: Shop[] }>(`${endpoint}/shops`, { signal: controller.signal }),
    ]).then(([profile, { items }]) => {
      if (controller.signal.aborted) return;
      setOptions({ profile, shops: items });
      setShopId((prior) => items.some(({ id }) => id === prior) ? prior : items[0]?.id ?? '');
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [endpoint, revision]);

  function clearResults() {
    setReport(undefined);
    setOverview(undefined);
  }

  function refresh() {
    setLoading(true);
    setError('');
    setRevision((value) => value + 1);
  }

  async function work(action: 'report' | 'import', execute: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(action);
    setError('');
    setNotice('');
    try {
      await execute(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure));
    } finally {
      if (active.current === controller) active.current = undefined;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  const reportQuery = (offset: number, sourceId?: string) => ({
    shopId, metric, offset, limit: 25,
    ...(sourceId ? { sourceId } : {}),
    ...(search.trim() ? { q: search.trim() } : {}),
    ...(status ? { status } : {}),
    ...(sort ? { sort } : {}),
    ...(showDates && from ? { from } : {}),
    ...(showDates && to ? { to } : {}),
  });

  function changeReportPage(offset: number) {
    if (!report?.sourceId) return;
    void work('report', async (signal) => {
      const result = await requestCollaboration<Report>(`${endpoint}/reports`, {
        method: 'POST', data: reportQuery(offset, report.sourceId), signal,
      });
      if (!signal.aborted) setReport(result);
    });
  }

  function query(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shopId || invalidDates || (queryMode === 'question' && !question.trim())) return;
    void work('report', async (signal) => {
      clearResults();
      const dates = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
      if (queryMode === 'overview' || queryMode === 'marketing') {
        const result = await requestCollaboration<Overview>(`${endpoint}/metrics`, {
          method: 'POST',
          data: { shopId, ...dates },
          signal,
        });
        if (!signal.aborted) setOverview(result);
        return;
      }
      const resource = queryMode === 'question' ? 'ask' : 'reports';
      const response = await requestCollaboration<Report>(`${endpoint}/${resource}`, {
        method: 'POST',
        data: queryMode === 'question'
          ? { shopId, question: question.trim(), ...dates }
          : reportQuery(0),
        signal,
      });
      if (!signal.aborted) setReport(response);
    });
  }

  function importSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source.trim()) return;
    void work('import', async (signal) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(source) as unknown;
      } catch {
        throw new Error('JSON 格式无效，请检查括号、引号与逗号。');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('数据源必须是 JSON 对象。');
      }
      if (importRequest.current?.source !== source) {
        importRequest.current = { source, id: crypto.randomUUID() };
      }
      const imported = await requestCollaboration<{ shop: Shop }>(`${endpoint}/sources`, {
        method: 'POST',
        data: { ...parsed, requestId: importRequest.current.id },
        signal,
      });
      if (signal.aborted) return;
      setNotice('数据源已导入。');
      setShopId(imported.shop.id);
      setSource('');
      clearResults();
      importRequest.current = undefined;
      refresh();
    });
  }

  const busy = loading || !!pending;
  const showDates = queryMode !== 'metric' || metric !== 'products';
  const invalidDates = showDates && !!from && !!to && from > to;
  const reportedShop = options?.shops.find(({ id }) => id === report?.shopId);
  return <section className="collaboration-details" aria-label="电商数字员工">
    <div className="collaboration-panel-heading">
      <h3>{options?.profile.name ?? '电商数字员工'}</h3>
      <button type="button" onClick={refresh} disabled={busy}>刷新店铺</button>
    </div>
    {loading && <p role="status">正在读取电商项目…</p>}
    {pending === 'report' && <p role="status">正在生成查询结果…</p>}
    {pending === 'import' && <p role="status">正在导入数据源…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="collaboration-error" role="alert">{error}</p>}
    {options && <details>
      <summary>数字员工配置</summary>
      <ul>
        {!!options.profile.roles.length && <li>职责 {options.profile.roles.join('、')}</li>}
        {!!options.profile.skills.length && <li>技能 <code>{options.profile.skills.join(' · ')}</code></li>}
        <li>模型 <code>{options.profile.model ?? '未配置'}</code></li>
        {options.profile.queryStrategy && <li>查询策略 <code>{options.profile.queryStrategy}</code></li>}
        <li>知识范围 {options.profile.knowledgeScope}</li>
        {!!options.profile.evaluation.length && <li>评测 <code>{options.profile.evaluation.join(' · ')}</code></li>}
      </ul>
    </details>}
    {options && !loading && !options.shops.length && <p className="collaboration-empty">当前项目没有可查询的店铺数据。</p>}
    {!!options?.shops.length && <form className="collaboration-form" onSubmit={query}>
      <label>店铺<select required value={shopId} disabled={busy} onChange={(event) => {
        setShopId(event.target.value);
        clearResults();
      }}>
        {options.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}（{shop.currency}）</option>)}
      </select></label>
      <label>查询方式<select value={queryMode} disabled={busy} onChange={(event) => {
        const mode = event.target.value;
        setQueryMode(mode === 'question' || mode === 'overview' || mode === 'marketing' ? mode : 'metric');
        clearResults();
      }}>
        <option value="metric">按数据类型</option>
        <option value="question">自然语言提问</option>
        <option value="overview">趋势和经营报告</option>
        <option value="marketing">广告和营销</option>
      </select></label>
      {queryMode === 'question'
        ? <label>问题<input value={question} required maxLength={500} placeholder="查询销售额"
          disabled={busy} onChange={(event) => { setQuestion(event.target.value); clearResults(); }} /></label>
        : queryMode === 'metric' && <label>查询内容<select value={metric} disabled={busy} onChange={(event) => {
          setMetric(event.target.value as Metric);
          setStatus('');
          setSort('');
          clearResults();
        }}>
          {Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>}
      {showDates && <>
        <label>开始日期<input type="date" value={from} disabled={busy} onChange={(event) => { setFrom(event.target.value); clearResults(); }} /></label>
        <label>结束日期<input type="date" value={to} disabled={busy} onChange={(event) => { setTo(event.target.value); clearResults(); }} /></label>
      </>}
      {queryMode === 'metric' && <details>
        <summary>筛选和排序</summary>
        <label>编号或名称<input type="search" maxLength={120} value={search} disabled={busy}
          onChange={(event) => { setSearch(event.target.value); clearResults(); }} /></label>
        {!!statusesForMetric[metric].length && <label>状态<select value={status} disabled={busy}
          onChange={(event) => { setStatus(event.target.value); clearResults(); }}>
          <option value="">全部</option>
          {statusesForMetric[metric].map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}
        </select></label>}
        <label>排序<select value={sort} disabled={busy}
          onChange={(event) => { setSort(event.target.value); clearResults(); }}>
          <option value="">默认顺序</option>
          {sortingForMetric[metric].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </details>}
      {invalidDates && <p role="alert">结束日期应等于或晚于开始日期。</p>}
      <button className="collaboration-primary" type="submit"
        disabled={busy || !shopId || invalidDates || (queryMode === 'question' && !question.trim())}>查询</button>
    </form>}
    {overview && queryMode === 'marketing' && <MarketingReport overview={overview} />}
    {overview && queryMode === 'overview' && <>
      <CommerceMetricsReport overview={overview} shopName={options?.shops.find(({ id }) => id === overview.shopId)?.name} />
      {!overview.range.outsideSnapshot && <PublishCommerceMessage
        key={JSON.stringify([overview.sourceId, from, to])}
        requestPath={`${endpoint}/metrics/publish`}
        projectPath={path}
        payload={{ shopId: overview.shopId, sourceId: overview.sourceId, ...(from ? { from } : {}), ...(to ? { to } : {}) }}
        label="经营指标" />}
    </>}
    {report && <section className="collaboration-details" aria-label="电商查询结果">
      <h4>{reportedShop?.name ?? report.shopId} · {metrics[report.metric]}</h4>
      <p>{report.summary}</p>
      <p>截至 <time dateTime={report.asOf}>{report.asOf}</time> · {report.totals.records} 条记录
        {report.totals.units !== undefined && ` · 数量 ${report.totals.units}`}
        {report.totals.revenueMinor !== undefined && ` · 金额 ${amount(report.totals.revenueMinor, report.currency)}`}
      </p>
      {showDates && to && to > report.asOf && <p role="status">请求截至 {to}，当前快照只覆盖至 {report.asOf}。</p>}
      {report.items.length ? <ul>{report.items.map((item) => <li key={item.id}>
        <strong>{item.label}</strong>
        {item.day && ` · ${item.day}`}
        {item.status && ` · ${statusLabels[item.status] ?? item.status}`}
        {item.quantity !== undefined && ` · 数量 ${item.quantity}`}
        {item.amountMinor !== undefined && ` · ${amount(item.amountMinor, report.currency)}`}
      </li>)}</ul> : <p className="collaboration-empty">没有符合当前查询条件的记录。</p>}
      {queryMode === 'metric' && report.page && <nav aria-label="电商明细分页">
        <button type="button" disabled={busy || report.page.offset === 0}
          onClick={() => { if (report.page) changeReportPage(Math.max(0, report.page.offset - report.page.limit)); }}>上一页</button>
        <span> 第 {Math.floor(report.page.offset / report.page.limit) + 1} 页 </span>
        <button type="button" disabled={busy || report.page.nextOffset === null}
          onClick={() => { if (report.page?.nextOffset != null) changeReportPage(report.page.nextOffset); }}>下一页</button>
      </nav>}
      {report.truncated && (queryMode === 'question' || !report.page) && <p className="collaboration-empty">明细只显示前 {report.items.length} 条，上方合计覆盖全部符合条件的记录。</p>}
      <details><summary>结果来源</summary><ul>
        <li>数据源 <code>{report.sourceId}</code></li>
        <li>数字员工 <code>{report.agentId}</code></li>
      </ul></details>
    </section>}
    {!!options?.shops.length && <>
      <button type="button" aria-expanded={showApprovals} onClick={() => setShowApprovals(!showApprovals)}>销售审批</button>
      {showApprovals && shopId && <CommerceSalesApprovals
        key={shopId} endpoint={endpoint} shopId={shopId}
        currency={options.shops.find((shop) => shop.id === shopId)?.currency ?? ''}
        sourceId={report?.shopId === shopId ? report.sourceId : overview?.shopId === shopId ? overview.sourceId : undefined}
        canApprove={options.profile.canImport} onApplied={clearResults}
      />}
    </>}
    {options?.profile.canImport && <details>
      <summary>导入店铺数据</summary>
      <form className="collaboration-form" onSubmit={importSource}>
        <label>店铺数据 JSON<textarea rows={7} value={source} required disabled={busy}
          onChange={(event) => setSource(event.target.value)} /></label>
        <p>填写店铺 ID、名称、币种和数据日期。销售、订单和商品各最多 500 条。金额使用币种最小单位。</p>
        <details><summary>查看 JSON 示例</summary>
          <pre className="collaboration-output-preview">{JSON.stringify({
            shop: { id: 'shop-001', name: '示例店铺', currency: 'CNY' },
            asOf: '2026-11-27',
            sales: [{ id: 'sale-001', day: '2026-11-27', amountMinor: 1299, quantity: 1 }],
            orders: [{ id: 'order-001', day: '2026-11-27', amountMinor: 1299, quantity: 1, status: 'paid' }],
            products: [{ id: 'sku-001', name: '示例商品', quantity: 12, status: 'active' }],
          }, null, 2)}</pre>
        </details>
        <button type="submit" disabled={busy || !source.trim()}>导入数据源</button>
      </form>
    </details>}
  </section>;
}
