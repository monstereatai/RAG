import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';
import ProjectOperationsRecovery from './ProjectOperationsRecovery';

type Runbook = {
  id: string; label: string; service: string; environment: string; setting: string;
  allowedValues: boolean[]; risk: 'medium' | 'high'; impact: string; available: boolean;
};
type Snapshot = { value: boolean; revision: string; operationId?: string };
type Plan = {
  id: string; taskId: string; planHash: string; label: string; service: string; environment: string;
  setting: string; before: boolean; after: boolean; risk: Runbook['risk']; impact: string;
  status: keyof typeof statusLabels; expiresAt: string; requesterId: string;
  decision?: { userId: string; decidedAt: string; reason?: string };
  execution?: { code?: string; finishedAt?: string; applied?: Snapshot; rollback?: Snapshot };
};
type Catalog = { items: Runbook[]; canApprove: boolean };

const statusLabels = {
  waiting_approval: '待审批', running: '正在执行', applied: '已提交目标变更', rejected: '已驳回',
  failed: '执行失败', rolled_back: '已回滚', unknown: '结果待核对',
};
const displayValue = (value: boolean) => value ? '开启' : '关闭';
const riskLabel = (risk: Runbook['risk']) => risk === 'high' ? '高' : '中';
const errorText = (error: unknown) => error instanceof Error ? error.message : '运行手册请求失败。';

type Diagnostic = { runId: string; service: string; environment: string };

export default function ProjectOperationsRunbooks({ path, active, diagnosis }: { path: string; active: boolean; diagnosis?: Diagnostic }) {
  const endpoint = path + '/operations/runbooks';
  const requests = useRef<AbortController>();
  const draft = useRef<{ key: string; requestId: string }>();
  const [data, setData] = useState<{ catalog: Catalog; plans: Plan[] }>();
  const [runbookId, setRunbookId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = data?.catalog.items.find(({ id }) => id === runbookId);
  const diagnosticRunId = selected?.service === diagnosis?.service && selected?.environment === diagnosis?.environment
    ? diagnosis?.runId : undefined;
  const canApprove = active && data?.catalog.canApprove;

  const load = useCallback(async (signal: AbortSignal) => {
    const [catalog, { items: plans }] = await Promise.all([
      requestCollaboration<Catalog>(endpoint, { signal }),
      requestCollaboration<{ items: Plan[] }>(endpoint + '/plans', { signal }),
    ]);
    if (!signal.aborted) setData({ catalog, plans });
  }, [endpoint]);

  const submit = useCallback(async (url?: string, method?: 'POST' | 'PATCH', payload?: object) => {
    if (requests.current) return;
    const controller = new AbortController();
    requests.current = controller;
    setError('');
    setBusy(true);
    try {
      if (url && method) {
        const plan = await requestCollaboration<Plan>(url, { method, data: payload, signal: controller.signal });
        if (method === 'POST') draft.current = undefined;
        if (!controller.signal.aborted) setData((previous) => previous && {
          ...previous, plans: [plan, ...previous.plans.filter(({ id }) => id !== plan.id)],
        });
      }
      await load(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorText(failure));
    } finally {
      if (requests.current === controller) {
        requests.current = undefined;
        setBusy(false);
      }
    }
  }, [load]);

  useEffect(() => () => { requests.current?.abort(); requests.current = undefined; }, []);

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !selected?.available) return;
    const input = new FormData(event.currentTarget).get('value');
    if (input !== 'true' && input !== 'false') return;
    const value = input === 'true';
    const key = JSON.stringify([selected.id, value, diagnosticRunId]);
    if (draft.current?.key !== key) draft.current = { key, requestId: crypto.randomUUID() };
    void submit(endpoint + '/plans', 'POST', { requestId: draft.current.requestId, runbookId: selected.id, value, ...(diagnosticRunId && { diagnosticRunId }) });
  }

  function decide(form: HTMLFormElement | null, plan: Plan, decision: 'approve' | 'reject') {
    if (!canApprove || plan.status !== 'waiting_approval') return;
    if (!form) return;
    const reason = String(new FormData(form).get('reason') ?? '').trim();
    if (decision === 'reject' && !reason) {
      setError('请填写驳回理由。');
      return;
    }
    void submit(endpoint + '/plans/' + encodeURIComponent(plan.id) + '/decision', 'PATCH', {
      decision, planHash: plan.planHash, ...(reason && { reason }),
    });
  }

  return <details className="collaboration-details" onToggle={(event) => {
    if (event.currentTarget.open && !data && !busy && !error) void submit();
  }}>
    <summary>受控修复与审批</summary>
    <button type="button" disabled={busy} onClick={() => void submit()}>刷新修复计划</button>
    {busy && <p role="status">正在处理修复计划…</p>}
    {error && <p role="alert" className="collaboration-error">{error}</p>}
    {data?.catalog.items.length === 0 && <p>当前项目没有登记可执行的修复手册。</p>}
    {active && !!data?.catalog.items.length && <form className="collaboration-form" onSubmit={propose} aria-label="创建修复计划">
      <label>修复手册<select required disabled={busy} value={runbookId} onChange={(event) => setRunbookId(event.target.value)}>
        <option value="">选择修复手册</option>
        {data.catalog.items.map((item) => <option key={item.id} value={item.id}>
          {item.label} · {item.service} · {item.environment}{!item.available ? ' · 不可用' : ''}
        </option>)}
      </select></label>
      {selected && <>
        <p>{selected.setting} · {riskLabel(selected.risk)}风险 · {selected.impact}</p>
        {diagnosticRunId && <p>关联当前诊断 <code>{diagnosticRunId}</code></p>}
        <label>目标值<select name="value" key={selected.id} defaultValue="" required disabled={!selected.available || busy}>
          <option value="">选择允许值</option>
          {selected.allowedValues.map((value) => <option key={String(value)} value={String(value)}>{displayValue(value)}</option>)}
        </select></label>
      </>}
      <button type="submit" disabled={!selected?.available || busy}>生成修复计划</button>
    </form>}
    {data?.plans.length === 0 && <p>暂无修复计划。</p>}
    {data?.plans.map((plan) => <article key={plan.id} className="collaboration-details">
      <h6>{plan.label} · {statusLabels[plan.status]}</h6>
      <p>{plan.service} · {plan.environment} · {plan.setting} · {displayValue(plan.before)} → {displayValue(plan.after)}</p>
      <p>{riskLabel(plan.risk)}风险 · {plan.impact}</p>
      <p>任务 <code>{plan.taskId}</code> · 提交人 {plan.requesterId}</p>
      {plan.decision && <p>审批人 {plan.decision.userId}{plan.decision.reason && ' · ' + plan.decision.reason}</p>}
      {plan.execution?.code && <p>执行回执 <code>{plan.execution.code}</code></p>}
      {plan.execution?.applied && <p>目标返回 {displayValue(plan.execution.applied.value)} · {plan.execution.applied.revision}</p>}
      {plan.execution?.rollback && <p>回滚返回 {displayValue(plan.execution.rollback.value)} · {plan.execution.rollback.revision}</p>}
      {plan.status === 'unknown' && <p>需要核对目标实际状态。系统不会自动重复执行。</p>}
      {['applied', 'failed', 'rolled_back', 'unknown'].includes(plan.status) &&
        <ProjectOperationsRecovery path={path} planId={plan.id} canCheck={!!canApprove} />}
      {canApprove && plan.status === 'waiting_approval' && <form className="collaboration-form" onSubmit={(event) => event.preventDefault()}>
        <p>计划 <code>{plan.planHash}</code> · 有效至 {new Date(plan.expiresAt).toLocaleString()}</p>
        <label>审批说明<textarea name="reason" maxLength={500} rows={2} disabled={busy} /></label>
        <button type="button" disabled={busy} onClick={(event) => decide(event.currentTarget.form, plan, 'approve')}>批准并执行</button>
        <button type="button" disabled={busy} onClick={(event) => decide(event.currentTarget.form, plan, 'reject')}>驳回计划</button>
      </form>}
    </article>)}
  </details>;
}
