import { useCallback, useEffect, useRef, useState } from 'react';
import { requestCollaboration } from '../api';

type Takeover = { generation: number; userId: string; at: string };
type Episode = { id: string; alertName: string; severity: string; status: 'firing' | 'resolved'; startsAt: string; endsAt?: string };
type Incident = {
  id: string; service: string; environment: string;
  state: { status: 'firing' | 'resolved' | 'unknown'; activeCount: number; latestUpdatedAt: string;
    episodes: Episode[]; overflow: boolean; truncated: boolean; generation: number };
  investigationStatus?: string; diagnosisRunId?: string; recapCandidate: boolean; takeover?: Takeover;
};
type IncidentList = { canTakeOver: boolean; items: Incident[] };

const stateLabels = { firing: '告警中', resolved: '告警已恢复', unknown: '告警状态未知' };
const investigationLabels: Record<string, string> = {
  queued: '调查已排队', running: '正在只读调查', completed: '调查已完成', failed: '调查失败', cancelled: '调查已取消',
};
const severityLabels: Record<string, string> = { critical: '严重', warning: '警告', info: '提示' };
const errorText = (error: unknown) => error instanceof Error ? error.message : '无法读取告警事件。';
const formatTime = (value: string) => new Date(value).toLocaleString();

export default function ProjectOperationsIncidents({ path, active, incidentId }: {
  path: string; active: boolean; incidentId?: string;
}) {
  const endpoint = path + '/operations/incidents';
  const projectId = path.slice(path.lastIndexOf('/') + 1);
  const [expanded, setExpanded] = useState(!!incidentId);
  const [selected, setSelected] = useState(incidentId);
  const [result, setResult] = useState<IncidentList>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const pending = useRef<AbortController>();
  const focused = useRef<HTMLElement>(null);

  useEffect(() => () => { pending.current?.abort(); pending.current = undefined; }, []);
  useEffect(() => {
    if (selected && focused.current) {
      focused.current.focus({ preventScroll: true });
      focused.current.scrollIntoView({ block: 'nearest' });
    }
  }, [selected, result]);

  const load = useCallback(async (takeoverId?: string) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure('');
    try {
      if (takeoverId) {
        const takeover = await requestCollaboration<Takeover>(endpoint + '/' + encodeURIComponent(takeoverId) + '/takeover', {
          method: 'POST', data: {}, signal: controller.signal,
        });
        if (!controller.signal.aborted) setResult((previous) => previous && ({
          ...previous, items: previous.items.map((item) => item.id === takeoverId ? { ...item, takeover } : item),
        }));
      }
      const next = await requestCollaboration<IncidentList>(endpoint, { signal: controller.signal });
      if (!controller.signal.aborted) setResult(next);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorText(error));
    } finally {
      if (pending.current === controller) { pending.current = undefined; setBusy(false); }
    }
  }, [endpoint]);

  useEffect(() => {
    if (incidentId) void load();
  }, [incidentId, load]);

  const incident = result?.items.find((item) => item.id === selected);
  const takeover = incident && incident.takeover?.generation === incident.state.generation ? incident.takeover : undefined;
  const canTakeOver = active && result?.canTakeOver && incident && incident.state.generation > 0 &&
    incident.state.status !== 'resolved' && !takeover;

  return <details className="collaboration-details" open={expanded} onToggle={(event) => {
    setExpanded(event.currentTarget.open);
    if (event.currentTarget.open && !result && !failure) void load();
  }}>
    <summary>告警事件与调查</summary>
    <button type="button" disabled={busy} onClick={() => void load()}>刷新告警事件</button>
    {busy && <p role="status">正在读取告警事件…</p>}
    {failure && <p role="alert" className="collaboration-error">{failure}</p>}
    {result?.items.length === 0 && <p>暂无告警事件。</p>}
    {result && selected && !incident && <p role="status">当前项目未返回该告警事件。</p>}
    {!!result?.items.length && <ul aria-label="告警事件列表">
      {result.items.map((item) => <li key={item.id}><button type="button" aria-pressed={item.id === selected}
        onClick={() => setSelected(item.id)}>{item.service} · {item.environment} · {stateLabels[item.state.status]}</button></li>)}
    </ul>}
    {incident && <section aria-label="告警事件明细" ref={focused} tabIndex={-1}>
      <h5>{incident.service} · {incident.environment} · {stateLabels[incident.state.status]}</h5>
      <p>已知活动告警 {incident.state.activeCount} · 更新于 <time dateTime={incident.state.latestUpdatedAt}>{formatTime(incident.state.latestUpdatedAt)}</time></p>
      {(incident.state.overflow || incident.state.truncated) && <p>告警记录存在截断，活动数仅包含已知告警。</p>}
      {incident.investigationStatus && <p>{investigationLabels[incident.investigationStatus] ?? incident.investigationStatus}</p>}
      {incident.diagnosisRunId && <p><a href={`/?collaborationProject=${projectId}&operationsRun=${encodeURIComponent(incident.diagnosisRunId)}`}>查看只读调查证据</a></p>}
      {incident.recapCandidate && <p>复盘候选。告警恢复信号已记录。</p>}
      {takeover && <p>已由 {takeover.userId} 接管 · <time dateTime={takeover.at}>{formatTime(takeover.at)}</time></p>}
      {canTakeOver && <button type="button" disabled={busy} onClick={() => void load(incident.id)}>接管告警调查</button>}
      {incident.state.episodes.length > 0 && <ul aria-label="告警证据">
        {incident.state.episodes.map((episode) => <li key={episode.id}>
          {episode.alertName} · {severityLabels[episode.severity] ?? episode.severity} · {stateLabels[episode.status]}
          {' · '}<time dateTime={episode.startsAt}>{formatTime(episode.startsAt)}</time>
          {episode.endsAt && <> 至 <time dateTime={episode.endsAt}>{formatTime(episode.endsAt)}</time></>}
        </li>)}
      </ul>}
    </section>}
  </details>;
}
