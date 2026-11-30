import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';

type Source = { id: string; label: string; metrics: { id: string; label: string }[] };
type Group = { id: string; name: string };
type Subscription = {
  id: string; name: string; timezone: string; hour: number; minute: number; weekday?: number;
  enabled: boolean; nextRunAt?: string | null; status: keyof typeof statuses;
  last?: { runId?: string; observedAt?: string; freshness?: keyof typeof freshness; sourceAsOf?: string; alert?: boolean; code?: string };
};
const statuses = { scheduled: '待执行', running: '正在刷新', completed: '已刷新', failed: '刷新失败', disabled: '已停用' };
const freshness = { fresh: '数据新鲜', stale: '数据已延迟', unknown: '数据更新时间未知' };
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const issues: Record<string, string> = {
  authorization_revoked: '订阅权限已撤销', refresh_failed: '查询失败', alert_not_sent: '预警未发送',
  refresh_interrupted: '刷新中断', source_unavailable: '数据源不可用',
};
const displayTime = (value: string, zone: string) => new Date(value).toLocaleString('zh-CN', { timeZone: zone });
const pad = (value: number) => String(value).padStart(2, '0');

async function listAll<T>(path: string, signal: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const page: { items: T[]; nextCursor?: string | null } = await requestCollaboration(path, {
      signal, params: { limit: 100, ...(cursor ? { cursor } : {}) },
    });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && !signal.aborted);
  return items;
}

export default function ProjectAnalyticsSubscriptions({ path, sources, canSchedule, busy, onOpenReceipt }: {
  path: string; sources: Source[]; canSchedule: boolean; busy: boolean; onOpenReceipt: (runId: string) => void;
}) {
  const endpoint = `${path}/analytics/subscriptions`;
  const [items, setItems] = useState<Subscription[]>();
  const [groups, setGroups] = useState<Group[]>([]);
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? '');
  const [threshold, setThreshold] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController>();
  const draft = useRef<{ key: string; id: string }>();
  const source = sources.find(({ id }) => id === sourceId);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  useEffect(() => () => pending.current?.abort(), []);

  async function work(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setLoading(true);
    try { await operation(controller.signal); }
    catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '订阅操作失败。');
    } finally {
      pending.current = undefined;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function load() {
    void work(async (signal) => {
      const data = await requestCollaboration<{ items: Subscription[] }>(endpoint, { signal });
      if (!signal.aborted) setItems(data.items);
      if (!canSchedule) return;
      const [linked, directory] = await Promise.all([
        listAll<{ resourceId: string }>(`${path}/groups`, signal),
        listAll<Group>('groups', signal),
      ]);
      if (!signal.aborted) {
        const ids = new Set(linked.map(({ resourceId }) => resourceId));
        setGroups(directory.filter(({ id }) => ids.has(id)));
      }
    });
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || !canSchedule) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      name: String(data.get('name')).trim(), sourceId, metricId: String(data.get('metricId')),
      timezone: String(data.get('timezone')).trim(), hour: Number(String(data.get('time')).split(':')[0]),
      minute: Number(String(data.get('time')).split(':')[1]), windowDays: Number(data.get('windowDays')),
      maxDelayHours: Number(data.get('maxDelayHours')),
      ...(data.get('weekday') !== '' ? { weekday: Number(data.get('weekday')) } : {}),
      ...(data.get('freshnessMetricId') ? { freshnessMetricId: String(data.get('freshnessMetricId')) } : {}),
      ...(threshold ? { groupId: String(data.get('groupId')), threshold: { direction: String(data.get('direction')), value: String(data.get('thresholdValue')).trim() } } : {}),
    };
    const key = JSON.stringify(input);
    if (draft.current?.key !== key) draft.current = { key, id: crypto.randomUUID() };
    const requestId = draft.current.id;
    void work(async (signal) => {
      const created = await requestCollaboration<Subscription>(endpoint, { method: 'POST', signal, data: { ...input, requestId } });
      if (signal.aborted) return;
      draft.current = undefined;
      form.reset();
      setThreshold(false);
      setItems((previous) => [created, ...(previous ?? []).filter(({ id }) => id !== created.id)]);
    });
  }

  function toggle(item: Subscription) {
    void work(async (signal) => {
      const updated = await requestCollaboration<Subscription>(`${endpoint}/${encodeURIComponent(item.id)}`, {
        method: 'PATCH', signal, data: { enabled: !item.enabled },
      });
      if (!signal.aborted) setItems((previous) => previous?.map((value) => value.id === updated.id ? updated : value));
    });
  }

  return <details onToggle={(event) => { if (event.currentTarget.open && !items) load(); }}>
    <summary>定时分析订阅</summary>
    <button type="button" onClick={load} disabled={loading}>刷新订阅</button>
    {loading && <p role="status">正在处理订阅…</p>}
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && <p>暂无定时分析订阅。</p>}
    {items?.map((item) => <section className="collaboration-details" key={item.id}>
      <h4>{item.name}</h4>
      <p>{statuses[item.status]} · {item.weekday === undefined ? '每天' : weekdays[item.weekday]} {pad(item.hour)}:{pad(item.minute)} · {item.timezone}</p>
      {item.nextRunAt && <p>下次执行 <time dateTime={item.nextRunAt}>{displayTime(item.nextRunAt, item.timezone)}</time></p>}
      {item.last?.observedAt && <p>刷新时间 <time dateTime={item.last.observedAt}>{displayTime(item.last.observedAt, item.timezone)}</time></p>}
      {item.last?.freshness && <p>{freshness[item.last.freshness]}{item.last.sourceAsOf && ` · 数据时间 ${displayTime(item.last.sourceAsOf, item.timezone)}`}</p>}
      {item.last?.alert && <p>已通知关联工作群。</p>}
      {item.last?.code && <p role="status">{issues[item.last.code] ?? item.last.code}</p>}
      {item.last?.runId && <button type="button" disabled={busy} onClick={() => onOpenReceipt(item.last!.runId!)}>打开订阅回执</button>}
      {canSchedule && <button type="button" disabled={loading} onClick={() => toggle(item)}>{item.enabled ? '停用订阅' : '启用订阅'}</button>}
    </section>)}
    {canSchedule && !!sources.length && <form className="collaboration-form" onSubmit={create}>
      <label>订阅名称<input name="name" required maxLength={120} disabled={loading} /></label>
      <label>订阅数据源<select value={sourceId} onChange={(event) => setSourceId(event.target.value)} disabled={loading}>
        {sources.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
      </select></label>
      <label>订阅指标<select key={sourceId} name="metricId" required disabled={loading}>
        {source?.metrics.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
      </select></label>
      <label>数据更新时间指标<select key={sourceId + '-freshness'} name="freshnessMetricId" required={threshold} disabled={loading}>
        <option value="">不设置</option>
        {source?.metrics.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
      </select></label>
      <label>订阅时区<input name="timezone" defaultValue={zone} required maxLength={80} disabled={loading} /></label>
      <label>计划时刻<input name="time" type="time" defaultValue="08:00" required disabled={loading} /></label>
      <label>订阅周期<select name="weekday" disabled={loading}><option value="">每天</option>
        {weekdays.map((label, index) => <option value={index} key={label}>{label}</option>)}
      </select></label>
      <label>统计天数<select name="windowDays" disabled={loading}><option>1</option><option>7</option><option>30</option></select></label>
      <label>允许延迟（小时）<input name="maxDelayHours" type="number" min={1} max={720} defaultValue={24} required disabled={loading} /></label>
      <label><input type="checkbox" checked={threshold} onChange={(event) => setThreshold(event.target.checked)} disabled={loading} />开启阈值预警</label>
      {threshold && <>
        <label>预警条件<select name="direction" disabled={loading}><option value="above">高于</option><option value="below">低于</option></select></label>
        <label>预警阈值<input name="thresholdValue" required disabled={loading} /></label>
        <label>关联工作群<select name="groupId" required disabled={loading}><option value="">请选择工作群</option>
          {groups.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select></label>
      </>}
      <button type="submit" disabled={loading || !source}>创建订阅</button>
    </form>}
  </details>;
}
