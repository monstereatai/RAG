import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';

type Artifact = { id: string; title: string; target: string; version: number | null; current: boolean; canEdit: boolean };
type ProposalStatus = 'waiting_approval' | 'success' | 'skipped' | 'failed' | 'expired';
type ProposalSummary = {
  id: string; artifactId: string; headId: string; target: string; status: ProposalStatus; expiresAt: number;
  result: { artifactId?: string; reason: string } | null;
};
type Proposal = ProposalSummary & { operation: 'schema' | 'code' | 'restore'; diff: { path: string; before?: unknown; after?: unknown }[] };
type Workspace = { artifacts: Artifact[]; proposals: ProposalSummary[]; nextCursor: string | null };

const states: Record<ProposalStatus, string> = {
  waiting_approval: '待批准', success: '已应用', skipped: '已驳回', failed: '失败', expired: '已过期',
};

function display(value: unknown) {
  if (value === undefined || value === null) return '—';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

export function ProjectVersionProposals({ endpoint, editable }: { endpoint: string; editable: boolean }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [selected, setSelected] = useState<Proposal>();
  const [artifactId, setArtifactId] = useState('');
  const [instruction, setInstruction] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController>();
  const request = useRef<{ key: string; id: string }>();
  const artifact = workspace?.artifacts.find((item) => item.id === artifactId);
  const operation = artifact?.current === false ? 'restore' : 'edit';
  const canPropose = operation === 'edit' ? artifact?.canEdit && instruction.trim() : artifact && !artifact.current;

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    void requestCollaboration<Workspace>(endpoint, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setWorkspace(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(String(failure)); })
      .finally(() => { if (active.current === controller) { active.current = undefined; setBusy(false); } });
    return () => { active.current?.abort(); active.current = undefined; };
  }, [endpoint]);

  async function run(body: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try { await body(controller.signal); }
    catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (active.current === controller) { active.current = undefined; setBusy(false); } }
  }

  function show(proposal: Proposal) {
    setSelected(proposal);
    setReason('');
    setWorkspace((previous) => previous && ({
      ...previous, proposals: [proposal, ...previous.proposals.filter((item) => item.id !== proposal.id)],
    }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPropose) return;
    const input = { artifactId, operation, ...(operation === 'edit' ? { instruction: instruction.trim() } : {}) };
    const key = JSON.stringify(input);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const requestId = request.current.id;
    void run(async (signal) => {
      const proposal = await requestCollaboration<Proposal>(endpoint, { method: 'POST', data: { ...input, requestId }, signal });
      if (!signal.aborted) { request.current = undefined; show(proposal); }
    });
  }

  function decide(decision: 'approved' | 'rejected') {
    if (!selected) return;
    if (decision === 'rejected' && !reason.trim()) { setError('请填写驳回原因'); return; }
    void run(async (signal) => {
      const result = await requestCollaboration<NonNullable<ProposalSummary['result']>>(`${endpoint}/${selected.id}/decision`, {
        method: 'POST', data: { decision, reason: reason.trim() }, signal,
      });
      if (signal.aborted) return;
      show({ ...selected, status: decision === 'approved' ? 'success' : 'skipped', result });
      const next = await requestCollaboration<Workspace>(endpoint, { signal });
      if (!signal.aborted) setWorkspace(next);
    });
  }

  return <section className="collaboration-details" aria-label="版本审批">
    {editable && <form className="collaboration-form" onSubmit={submit}>
      <label>产物版本 <select value={artifactId} disabled={busy} onChange={(event) => setArtifactId(event.target.value)}>
        <option value="">选择版本</option>
        {workspace?.artifacts.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.target}{item.version === null ? '' : ` · v${item.version}`}{item.current ? ' · 当前版本' : ''}</option>)}
      </select></label>
      {artifact?.current && artifact.canEdit && <label>修改要求 <textarea value={instruction} disabled={busy} maxLength={4000} onChange={(event) => setInstruction(event.target.value)} /></label>}
      <button type="submit" disabled={busy || !canPropose}>{operation === 'edit' ? '生成修改提议' : '生成恢复提议'}</button>
    </form>}
    {busy && <p role="status">处理中…</p>}
    {error && <p role="alert">{error}</p>}
    {workspace?.proposals.length ? <ul>{workspace.proposals.map((item) => <li key={item.id}>
      <button type="button" disabled={busy} aria-pressed={selected?.id === item.id} onClick={() => void run(async (signal) => {
        const proposal = await requestCollaboration<Proposal>(`${endpoint}/${item.id}`, { signal });
        if (!signal.aborted) show(proposal);
      })}>{item.target} · {states[item.status]} · {item.id.slice(0, 8)}</button>
    </li>)}</ul> : workspace && <p>暂无版本提议</p>}
    {workspace?.nextCursor && <button type="button" disabled={busy} onClick={() => void run(async (signal) => {
      const next = await requestCollaboration<Workspace>(endpoint, { params: { cursor: workspace.nextCursor! }, signal });
      if (!signal.aborted) setWorkspace({ ...next, proposals: [...workspace.proposals, ...next.proposals.filter((item) => !workspace.proposals.some((old) => old.id === item.id))] });
    })}>加载更多提议</button>}
    {selected && <section aria-label="版本差异">
      <p role="status">{states[selected.status]}{selected.result?.artifactId ? ` · 新版本 ${selected.result.artifactId}` : ''}</p>
      {selected.result?.reason && <p>{selected.result.reason}</p>}
      <p>来源版本 {selected.artifactId} · 基础版本 {selected.headId}</p>
      {selected.diff.length ? <ul>{selected.diff.map((change, i) => <li key={i}>
        <strong>{change.path}</strong> · {change.before == null ? '新增' : change.after == null ? '删除' : '修改'}
        <details><summary>修改前后</summary><pre className="collaboration-output-preview">{display(change.before)}</pre>
          <pre className="collaboration-output-preview">{display(change.after)}</pre></details>
      </li>)}</ul> : <p>暂无可展示的差异</p>}
      {editable && selected.status === 'waiting_approval' && <>
        <label>审批意见 <textarea value={reason} disabled={busy} maxLength={2000} onChange={(event) => setReason(event.target.value)} /></label>
        <button type="button" disabled={busy} onClick={() => decide('approved')}>{selected.operation === 'restore' ? '批准并恢复' : '批准并应用'}</button>
        <button type="button" disabled={busy} onClick={() => decide('rejected')}>驳回提议</button>
      </>}
    </section>}
  </section>;
}
