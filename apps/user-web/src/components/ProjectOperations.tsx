import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';
import ProjectOperationsRunbooks from './ProjectOperationsRunbooks';
import ProjectOperationsIncidents from './ProjectOperationsIncidents';

const toolNames = { logs: '日志', traces: 'Trace', metrics: '指标', alerts: '告警', changes: '发布与变更' };
const tools = ['alerts', 'logs', 'traces', 'metrics', 'changes'] as const;
const logLevels = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'WARNING', 'ERROR', 'FATAL'];
const staleAfterMs = 15 * 60_000;
const maxLogPreviewChars = 500;
type Tool = typeof tools[number];
type Source = {
  id: string;
  label: string;
  service: string;
  environment: string;
  knowledgeBase?: { id: string; name: string };
  runbookLinks: { title: string; url: string }[];
  tools: Partial<Record<Tool, 'configured' | 'unavailable'>>;
  metricNames: string[];
};
type Profile = { name: string; canRun: boolean; sources: Source[] };
type ToolResult =
  | { status: 'completed'; evidence: Record<string, unknown>[]; limited?: boolean }
  | { status: 'failed' | 'unavailable' | 'skipped'; code: string };
type Evidence = Record<string, unknown> & { id: string; kind: string; timestamp: string };
type Report = {
  version: 1;
  evidence: Evidence[];
  gaps: { tool: Tool; reason: keyof typeof gapLabels; code?: string }[];
  conflicts: { kind: 'span_status' | 'change_outcome'; evidenceIds: string[] }[];
  hypotheses: { kind: 'trace_failure' | 'recent_change'; relationship: 'same_trace' | 'temporal_proximity'; confidence: 'limited' | 'low'; evidenceIds: string[] }[];
  conclusion: 'cause_unconfirmed';
};
type ObservationWindow = {
  sourceId?: string;
  service: string;
  environment: string;
  from: string;
  to: string;
  queriedAt?: string;
};
type Receipt = ObservationWindow & {
  runId: string;
  taskId: string;
  tools: Partial<Record<Tool, ToolResult>>;
  report?: Report | null;
};
type SharedAlert = ObservationWindow & { runId: string; evidence: Evidence };
type LinkedGroup = { id: string; name: string };
export type OperationsTarget = { runId?: string; evidenceId?: string; groupId?: string; shareId?: string; incidentId?: string };

const statusLabels = { failed: '查询失败', unavailable: '不可用', skipped: '未查询' };
const gapLabels = { ...statusLabels, empty: '窗口内无记录', truncated: '结果不完整' };
const evidenceNames: Record<string, string> = { log: '日志', span: 'Span', metric: '指标', alert: '告警', change: '变更' };
const fieldLabels: Record<string, string> = {
  timestamp: '时间', message: '消息', level: '级别', traceId: 'Trace ID',
  spanId: 'Span ID', spanName: 'Span', durationMs: '耗时（毫秒）',
  status: '状态', metric: '指标', value: '值', labels: '标签', points: '采样点',
  changeId: '变更 ID', changeType: '变更类型', outcome: '执行结果', revision: '版本', alertName: '告警名称',
  sourceId: '来源', service: '服务', environment: '环境', kind: '类型',
};
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';

function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function displayTime(timestamp: string) {
  return new Date(timestamp).toLocaleString();
}

function runbookHref(url: string) {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function ObservationTime({ queriedAt }: { queriedAt?: string }) {
  const observedTime = Date.parse(queriedAt ?? '');
  const [stale, setStale] = useState(() => Date.now() - observedTime >= staleAfterMs);
  useEffect(() => {
    if (!Number.isFinite(observedTime) || stale) return;
    const expiresIn = observedTime + staleAfterMs - Date.now();
    const timer = window.setTimeout(() => setStale(true), Math.max(0, Math.min(2_147_483_647, expiresIn)));
    return () => window.clearTimeout(timer);
  }, [observedTime, stale]);
  return queriedAt && Number.isFinite(observedTime) ? <p>
    查询时间 <time dateTime={queriedAt}>{displayTime(queriedAt)}</time>
    {stale && <span role="status"> · 结果已过期（超过 15 分钟）</span>}
  </p> : <p>查询时间未知。</p>;
}

function EvidenceFields({ item }: { item: Record<string, unknown> }) {
  const summary = typeof item.summary === 'string' ? Array.from(item.summary) : [];
  return <>
    <dl>{Object.entries(item).filter(([key]) => key !== 'summary' && key !== 'summaryTruncated').map(([key, value]) => <div key={key}>
      <dt>{fieldLabels[key] ?? key}</dt>
      <dd style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
    </div>)}</dl>
    {summary.length > 0 && <p style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
      {summary.slice(0, maxLogPreviewChars).join('')}
    </p>}
    {(item.summaryTruncated === true || summary.length > maxLogPreviewChars) && <p>日志摘要已截断。</p>}
  </>;
}

function ShareAlert({ endpoint, runId, evidenceId, groups }: {
  endpoint: string; runId: string; evidenceId: string; groups: LinkedGroup[];
}) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [error, setError] = useState('');
  const pending = useRef<AbortController>();
  useEffect(() => () => pending.current?.abort(), []);

  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const groupId = String(new FormData(event.currentTarget).get('groupId') ?? '');
    if (!groups.some(({ id }) => id === groupId)) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setState('sending');
    try {
      await requestCollaboration(`${endpoint}/diagnostics/${encodeURIComponent(runId)}/evidence/${encodeURIComponent(evidenceId)}/share`, {
        method: 'POST', data: { groupId }, signal: controller.signal,
      });
      if (!controller.signal.aborted) setState('sent');
    } catch (failure) {
      if (!controller.signal.aborted) { setError(errorText(failure)); setState('failed'); }
    } finally {
      if (pending.current === controller) pending.current = undefined;
    }
  }

  return <form className="collaboration-form" aria-label="分享告警到工作群" onSubmit={share}>
    <label>工作群 <select name="groupId" required defaultValue="" disabled={state === 'sending'}>
      <option value="">选择工作群</option>
      {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    <button type="submit" disabled={state === 'sending'}>发送告警</button>
    {state === 'sent' && <p role="status">告警已发送到工作群。</p>}
    {state === 'failed' && <p role="alert" className="collaboration-error">{error}</p>}
  </form>;
}

function OperationsReport({ endpoint, receipt, report, targetEvidenceId, linkedGroups }: {
  endpoint: string; receipt: Receipt; report: Report; targetEvidenceId?: string; linkedGroups: LinkedGroup[];
}) {
  const [selection, setSelection] = useState(() => targetEvidenceId ? { id: targetEvidenceId } : undefined);
  const [showEvidence, setShowEvidence] = useState(false);
  const [lookup, setLookup] = useState<{ id: string; selected?: Evidence; failure?: string }>();
  const selected = lookup?.id === selection?.id ? lookup?.selected : undefined;
  const failure = lookup?.id === selection?.id ? lookup?.failure : undefined;
  const evidenceById = useMemo(() => new Map(report.evidence.map((item) => [item.id, item])), [report.evidence]);

  useEffect(() => {
    if (!selection) return;
    const { id: selectedId } = selection;
    const controller = new AbortController();
    const url = `${endpoint}/diagnostics/${encodeURIComponent(receipt.runId)}/evidence/${encodeURIComponent(selectedId)}`;
    void requestCollaboration<Evidence>(url, { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted) setLookup(result.id === selectedId
          ? { id: selectedId, selected: result }
          : { id: selectedId, failure: '证据与所选记录不匹配。' });
      },
      (error: unknown) => { if (!controller.signal.aborted) setLookup({ id: selectedId, failure: errorText(error) }); },
    );
    return () => controller.abort();
  }, [endpoint, receipt.runId, selection]);

  function open(id: string) {
    setLookup(undefined);
    setSelection({ id });
  }

  function references(ids: string[]) {
    return ids.map((id) => {
      const item = evidenceById.get(id);
      if (!item) return null;
      return <button type="button" key={id} onClick={() => void open(id)}>
        打开{evidenceNames[item.kind] ?? '证据'} · {displayTime(item.timestamp)}
      </button>;
    });
  }

  return <section aria-label="根因排查报告">
    <h5>根因排查</h5>
    <p>根因尚未确认。证据缺失或时间接近只能用于缩小排查范围。</p>
    {report.hypotheses.length > 0 && <ul aria-label="根因假设">{report.hypotheses.map((item, index) => <li key={index}>
      <p>{item.kind === 'trace_failure' ? '同一 Trace 出现错误线索' : '症状前有发布或变更'} · {item.relationship === 'same_trace' ? '同一 Trace' : '时间接近'} · {item.confidence === 'limited' ? '依据有限' : '低置信度'}</p>
      {references(item.evidenceIds)}
    </li>)}</ul>}
    {report.conflicts.length > 0 && <ul aria-label="证据冲突">{report.conflicts.map((item, index) => <li key={index}>
      <p>{item.kind === 'span_status' ? '同一 Span 的状态冲突' : '同一变更的结果冲突'}</p>{references(item.evidenceIds)}
    </li>)}</ul>}
    {report.gaps.length > 0 && <ul aria-label="证据限制">{report.gaps.map(({ tool, reason, code }) =>
      <li key={`${tool}:${reason}`}>{toolNames[tool]} · {gapLabels[reason]}{code && <> · <code>{code}</code></>}</li>,
    )}</ul>}
    {report.evidence.length > 0 && <details onToggle={(event) => setShowEvidence(event.currentTarget.open)}>
      <summary>已保存证据（{report.evidence.length}）</summary>
      {showEvidence && <ul>{report.evidence.map((item) => <li key={item.id}>{references([item.id])}</li>)}</ul>}
    </details>}
    {selection && !selected && !failure && <p role="status">正在读取已保存证据…</p>}
    {failure && <p role="alert" className="collaboration-error">{failure}</p>}
    {selected && <section aria-label="诊断证据明细">
      <h5>诊断证据</h5>
      <EvidenceFields item={selected} />
      {selected.kind === 'alert' && linkedGroups.length > 0 &&
        <ShareAlert key={selected.id} endpoint={endpoint} runId={receipt.runId} evidenceId={selected.id} groups={linkedGroups} />}
    </section>}
  </section>;
}

function ToolObservations({ tool, result }: { tool: Tool; result: ToolResult }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{toolNames[tool]} · {result.status === 'completed'
      ? `${result.evidence.length} 条证据` : statusLabels[result.status]}</summary>
    {open && (result.status === 'completed' ? <>
      {result.limited && <p>查询结果不完整，显示已保存的证据。</p>}
      {result.evidence.length === 0 ? <p>时间窗口内没有返回证据。</p>
        : <ol>{result.evidence.map((item, index) => <li key={index}><EvidenceFields item={item} /></li>)}</ol>}
    </> : <p>{statusLabels[result.status]} · <code>{result.code}</code></p>)}
  </details>;
}

function OperationsReceipt({ receipt, endpoint, targetEvidenceId, linkedGroups }: {
  receipt: Receipt; endpoint: string; targetEvidenceId?: string; linkedGroups: LinkedGroup[];
}) {
  return <section className="collaboration-details" aria-label="运维诊断回执">
    <h4>诊断回执</h4>
    <p>运行 {receipt.runId} · 任务 {receipt.taskId}</p>
    <p>{receipt.service} · {receipt.environment}</p>
    <ObservationTime key={receipt.queriedAt} queriedAt={receipt.queriedAt} />
    <p><time dateTime={receipt.from}>{displayTime(receipt.from)}</time>
      {' 至 '}<time dateTime={receipt.to}>{displayTime(receipt.to)}</time></p>
    {tools.map((tool) => {
      const result = receipt.tools[tool];
      return result && <ToolObservations key={tool} tool={tool} result={result} />;
    })}
    {receipt.report && <OperationsReport receipt={receipt} endpoint={endpoint} report={receipt.report}
      targetEvidenceId={targetEvidenceId} linkedGroups={linkedGroups} />}
  </section>;
}

function LinkedObservation({ endpoint, target, linkedGroups, onSourceLoaded }: {
  endpoint: string; target: OperationsTarget; linkedGroups: LinkedGroup[]; onSourceLoaded: (id: string) => void;
}) {
  const { runId, evidenceId, groupId, shareId } = target;
  const shared = Boolean(groupId || shareId);
  const [payload, setPayload] = useState<{ receipt?: Receipt; alert?: SharedAlert; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    const onError = (failure: unknown) => { if (!controller.signal.aborted) setPayload({ error: errorText(failure) }); };
    if (shared) {
      if (!groupId || !shareId) return;
      void requestCollaboration<SharedAlert>(`${endpoint}/shared-alerts/${encodeURIComponent(shareId)}`, {
        params: { groupId }, signal: controller.signal,
      }).then((result) => {
        if (controller.signal.aborted) return;
        if ((runId && result.runId !== runId) || (evidenceId && result.evidence.id !== evidenceId) || result.evidence.kind !== 'alert') {
          setPayload({ error: '告警与群消息关联不匹配。' });
        } else {
          if (result.sourceId) onSourceLoaded(result.sourceId);
          setPayload({ alert: result });
        }
      }, onError);
    } else if (runId) {
      void requestCollaboration<Receipt>(`${endpoint}/diagnostics/${encodeURIComponent(runId)}`, {
        signal: controller.signal,
      }).then((result) => {
        if (!controller.signal.aborted) {
          if (result.runId !== runId) {
            setPayload({ error: '诊断回执与任务链接不匹配。' });
          } else {
            if (result.sourceId) onSourceLoaded(result.sourceId);
            setPayload({ receipt: result });
          }
        }
      }, onError);
    }
    return () => controller.abort();
  }, [endpoint, shared, runId, groupId, shareId, evidenceId, onSourceLoaded]);

  if (shared ? !groupId || !shareId : !runId) return <p role="alert">无法识别告警或诊断任务链接。</p>;
  if (!payload) return <p role="status">正在打开运维记录…</p>;
  if (payload.error) return <p role="alert" className="collaboration-error">{payload.error}</p>;
  if (payload.receipt) return <OperationsReceipt receipt={payload.receipt} endpoint={endpoint}
    targetEvidenceId={evidenceId} linkedGroups={linkedGroups} />;
  if (payload.alert) {
    const { evidence, environment, service, from, to, queriedAt } = payload.alert;
    return <section className="collaboration-details" aria-label="工作群共享告警">
      <h4>工作群告警</h4>
      <p>{service} · {environment}</p>
      <p><time dateTime={from}>{displayTime(from)}</time> 至 <time dateTime={to}>{displayTime(to)}</time></p>
      <ObservationTime queriedAt={queriedAt} />
      <EvidenceFields item={evidence} />
    </section>;
  }
}

export default function ProjectOperations({ path, active, target, linkedGroups = [] }: {
  path: string; active: boolean; target?: OperationsTarget; linkedGroups?: LinkedGroup[];
}) {
  const endpoint = `${path}/operations`;
  const [profile, setProfile] = useState<Profile>();
  const [profileError, setProfileError] = useState('');
  const [profileRevision, setProfileRevision] = useState(0);
  const [sourceId, setSourceId] = useState('');
  const [receipt, setReceipt] = useState<Receipt>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [initialWindow] = useState(() => {
    const now = Date.now();
    return { from: localMinute(new Date(now - 60 * 60_000)), to: localMinute(new Date(now)) };
  });
  const pending = useRef<AbortController | undefined>(undefined);
  const source = profile?.sources.find(({ id }) => id === sourceId) ?? profile?.sources[0];
  const canRun = active && profile?.canRun && source && tools.some((tool) => source.tools[tool] === 'configured');

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Profile>(`${endpoint}/profile`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setProfile(result); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setProfileError(errorText(failure)); });
    return () => controller.abort();
  }, [endpoint, profileRevision]);

  useEffect(() => () => pending.current?.abort(), []);

  async function run(url: string, data?: unknown) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setWorking(true);
    setError('');
    setReceipt(undefined);
    try {
      const result = await requestCollaboration<Receipt>(url, {
        method: data === undefined ? 'GET' : 'POST', data, signal: controller.signal,
      });
      if (!controller.signal.aborted) setReceipt(result);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorText(failure));
    } finally {
      if (pending.current === controller) pending.current = undefined;
      if (!controller.signal.aborted) setWorking(false);
    }
  }

  function diagnose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRun) return;
    const fields = new FormData(event.currentTarget);
    const from = new Date(String(fields.get('from') ?? ''));
    const to = new Date(String(fields.get('to') ?? ''));
    if (!(from < to)) {
      setError('结束时间必须晚于开始时间。');
      return;
    }
    const traceId = String(fields.get('traceId') ?? '').trim().toLowerCase();
    const metric = String(fields.get('metric') ?? '');
    const logLevel = String(fields.get('logLevel') ?? '');
    void run(`${endpoint}/diagnostics`, {
      sourceId: source.id, from: from.toISOString(), to: to.toISOString(),
      ...(traceId && { traceId }), ...(metric && { metric }), ...(logLevel && { logLevel }),
    });
  }

  function readReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get('receiptId') ?? '').trim();
    if (id) void run(`${endpoint}/diagnostics/${encodeURIComponent(id)}`);
  }

  return <section className="collaboration-details" aria-label="项目运维">
    <h3>{profile?.name ?? '运维 Agent'}</h3>
    {!profile && !profileError && <p role="status">正在加载授权监控源…</p>}
    {profileError && <>
      <p role="alert" className="collaboration-error">{profileError}</p>
      <button type="button" onClick={() => { setProfileError(''); setProfileRevision((value) => value + 1); }}>重新加载</button>
    </>}
    {profile && !source && <p>当前项目没有已授权的监控源。</p>}
    {source && <>
      <section aria-label="服务概览" className="collaboration-details">
        <h4>服务概览</h4>
        <label>监控源 <select disabled={working} value={source.id} onChange={(event) => setSourceId(event.target.value)}>
          {profile?.sources.map(({ id, label, service, environment }) =>
            <option key={id} value={id}>{label} · {service} · {environment}</option>)}
        </select></label>
        <ul aria-label="监控工具配置">
          {tools.map((tool) => <li key={tool}>{toolNames[tool]} · {source.tools[tool] === 'configured' ? '已配置' : '不可用'}</li>)}
        </ul>
      </section>
      {canRun && <form className="collaboration-form" aria-label="只读运维诊断" key={source.id} onSubmit={diagnose}>
        <label>开始时间（本地）<input name="from" type="datetime-local" defaultValue={initialWindow.from} required disabled={working} /></label>
        <label>结束时间（本地）<input name="to" type="datetime-local" defaultValue={initialWindow.to} required disabled={working} /></label>
        {source.tools.logs === 'configured' && <label>日志级别
          <select name="logLevel" defaultValue="" disabled={working}>
            <option value="">全部级别</option>
            {logLevels.map((level) => <option key={level}>{level}</option>)}
          </select>
        </label>}
        {source.tools.traces === 'configured' && <label>Trace ID（可选）
          <input name="traceId" pattern="[a-fA-F0-9]{32}" maxLength={32} disabled={working} />
        </label>}
        {source.tools.metrics === 'configured' && source.metricNames.length > 0 && <label>指标
          <select name="metric" disabled={working}>{source.metricNames.map((metric) => <option key={metric}>{metric}</option>)}</select>
        </label>}
        <button type="submit" disabled={working}>运行只读诊断</button>
      </form>}
      {!active && <p>项目已归档。</p>}
      {active && !profile?.canRun && <p>当前项目角色无权发起诊断。</p>}
    </>}
    {profile && <form className="collaboration-search" aria-label="打开运维诊断回执" onSubmit={readReceipt}>
      <input name="receiptId" aria-label="诊断运行 ID" maxLength={64} required disabled={working} />
      <button type="submit" disabled={working}>打开回执</button>
    </form>}
    {working && <p role="status">正在读取诊断结果…</p>}
    {error && <p role="alert" className="collaboration-error">{error}</p>}
    {receipt && <OperationsReceipt key={receipt.runId} receipt={receipt} endpoint={endpoint}
      linkedGroups={active ? linkedGroups : []} />}
    {(target?.runId || target?.shareId) && <LinkedObservation key={JSON.stringify([target.runId, target.evidenceId, target.groupId, target.shareId])}
      endpoint={endpoint} target={target} linkedGroups={active ? linkedGroups : []} onSourceLoaded={setSourceId} />}
    <ProjectOperationsIncidents key={target?.incidentId ?? 'incidents'} path={path} active={active} incidentId={target?.incidentId} />
    <ProjectOperationsRunbooks path={path} active={active} diagnosis={receipt} />
    {source && <section aria-label="修复参考" className="collaboration-details">
      <h4>修复参考</h4>
      {!source.knowledgeBase && source.runbookLinks.length === 0 && <p>当前服务暂无已配置的修复参考。</p>}
      {source.knowledgeBase && <p>关联知识库 · {source.knowledgeBase.name}</p>}
      {source.runbookLinks.length > 0 && <ul aria-label="运维手册">
        {source.runbookLinks.map(({ title, url }) => {
          const href = runbookHref(url);
          return <li key={url}>{href ? <a href={href} target="_blank" rel="noreferrer">{title}</a> : title}</li>;
        })}
      </ul>}
    </section>}
  </section>;
}
