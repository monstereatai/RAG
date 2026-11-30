import { useEffect, useRef, useState } from 'react';
import { requestCollaboration } from '../api';

type Signal = { status: string; reason: string; evidenceIds: string[] };
type Observation = { window: { from: string; to: string }; readiness: { observedAt: string; code?: string } };
type Evidence = { id: string; timestamp: string; value?: string; metric?: string; alertName?: string; level?: string; status?: string; summary?: string };
type Phase = { signals: Record<string, Signal>; evidence: Evidence[] };
type Report = {
  id: string; planId: string; service: string; environment: string;
  executionStatus: string; createdAt: string; diagnosticRunId?: string;
  before: Observation; after: Observation;
  assessment: {
    status: 'recovered' | 'not_recovered' | 'insufficient_evidence';
    partial: boolean; reasons: string[]; limitations: string[]; before?: Phase; after?: Phase;
  };
};
type Recovery = { status: 'unconfigured' | 'pending' | 'ready' | 'recorded'; notBefore?: string; report?: Report };

const outcomes = { recovered: '已恢复', not_recovered: '未恢复', insufficient_evidence: '证据不足' };
const signalNames: Record<string, string> = { readiness: '健康检查', metrics: '指标', alerts: '告警', logs: '日志' };
const signalStatus: Record<string, string> = { pass: '正常', fail: '异常', unknown: '待确认', observed: '参考信息' };

function ObservationPhase({ title, phase, observation }: { title: string; phase?: Phase; observation: Observation }) {
  return <section aria-label={title}>
    <h6>{title}</h6>
    <p><time dateTime={observation.window.from}>{new Date(observation.window.from).toLocaleString()}</time>
      {' 至 '}<time dateTime={observation.window.to}>{new Date(observation.window.to).toLocaleString()}</time></p>
    {phase && <dl>{Object.entries(phase.signals).map(([id, signal]) => <div key={id}>
      <dt>{signalNames[id] ?? id}</dt>
      <dd>{signalStatus[signal.status] ?? signal.status} · <code>{signal.reason}</code>
        {signal.evidenceIds.length > 0 && <details><summary>证据标识</summary><ul>
          {signal.evidenceIds.map((id) => {
            const item = phase.evidence.find((evidence) => evidence.id === id);
            return <li key={id}><code>{id}</code>{item && <p>
              {new Date(item.timestamp).toLocaleString()} · {[item.metric, item.value, item.alertName, item.level, item.status, item.summary].filter(Boolean).join(' · ')}
            </p>}</li>;
          })}
        </ul></details>}</dd>
    </div>)}</dl>}
  </section>;
}

export default function ProjectOperationsRecovery({ path, planId, canCheck }: { path: string; planId: string; canCheck: boolean }) {
  const endpoint = path + '/operations/runbooks/plans/' + encodeURIComponent(planId) + '/recovery';
  const controller = useRef<AbortController>();
  const [result, setResult] = useState<Recovery>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => { controller.current?.abort(); controller.current = undefined; }, []);

  async function load(mode: 'read' | 'check' | 'original' = 'read') {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      const url = mode === 'original' && result?.report ? endpoint + '/' + encodeURIComponent(result.report.id) : endpoint;
      const next = await requestCollaboration<Recovery>(url, {
        method: mode === 'check' ? 'POST' : 'GET', ...(mode === 'check' && { data: {} }), signal: request.signal,
      });
      if (!request.signal.aborted) setResult(next);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : '无法读取恢复报告。');
    } finally {
      if (controller.current === request) { controller.current = undefined; setBusy(false); }
    }
  }

  const report = result?.report;
  const projectId = path.slice(path.lastIndexOf('/') + 1);
  return <details onToggle={(event) => {
    if (event.currentTarget.open && !result && !error) void load();
  }}>
    <summary>恢复验证与复盘</summary>
    <button type="button" disabled={busy} onClick={() => void load()}>刷新验证状态</button>
    {busy && <p role="status">正在读取健康观测…</p>}
    {error && <p role="alert" className="collaboration-error">{error}</p>}
    {result?.status === 'unconfigured' && <p>没有可用于此计划的修复前观测。</p>}
    {result?.status === 'pending' && <p>等待完整观察窗口{result.notBefore ? ' · ' + new Date(result.notBefore).toLocaleString() : ''}。</p>}
    {result?.status === 'ready' && <p>观察窗口已就绪。</p>}
    {canCheck && (result?.status === 'ready' || result?.status === 'recorded') &&
      <button type="button" disabled={busy} onClick={() => void load('check')}>{report ? '重新验证恢复' : '验证恢复'}</button>}
    {report && <section aria-label="恢复报告">
      <h5>{outcomes[report.assessment.status]}{report.assessment.partial && ' · 部分检查通过'}</h5>
      <p>{report.service} · {report.environment} · 变更执行 <code>{report.executionStatus}</code></p>
      <p>修复计划 <code>{report.planId}</code> · 报告 <code>{report.id}</code></p>
      <button type="button" disabled={busy} onClick={() => void load('original')}>读取已保存报告</button>
      {report.diagnosticRunId && <p><a href={`/?collaborationProject=${projectId}&operationsRun=${encodeURIComponent(report.diagnosticRunId)}`}>查看原根因诊断</a></p>}
      <ObservationPhase title="修复前" phase={report.assessment.before} observation={report.before} />
      <ObservationPhase title="修复后" phase={report.assessment.after} observation={report.after} />
      {report.assessment.reasons.length > 0 && <ul aria-label="判定依据">{report.assessment.reasons.map((reason) => <li key={reason}><code>{reason}</code></li>)}</ul>}
      {report.assessment.limitations.length > 0 && <ul aria-label="证据限制">{report.assessment.limitations.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
    </section>}
  </details>;
}
