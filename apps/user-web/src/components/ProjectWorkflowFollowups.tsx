import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';

type Role = 'product' | 'design' | 'frontend' | 'backend' | 'qa' | 'operations';
type Disposition = 'review_required' | 'reuse_candidate' | 'unclassified';
type Decision = 'confirm' | 'cancel';
type Followup = {
  id: string; runId: string; version: number; baseRevision: number; brief: string; planHash: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  changedRoles: Role[];
  preview: {
    executionBatches?: Role[][];
    roles: { role: Role; affected: boolean; reusable: boolean; reuseArtifactId?: string | null; dependsOn: Role[]; tasks: { id: string; status: string }[] }[];
    artifacts: { id: string; title: string; disposition: Disposition }[];
  };
};
type Page = { items: Followup[]; nextCursor: string | null; selectedRoles: Role[] };

const labels = {
  batches: '计划执行顺序',
  reuseArtifact: '复用产物',
  panel: '追加需求',
  loading: '正在读取追加需求…',
  refresh: '刷新追加需求',
  empty: '暂无追加需求',
  waitForRun: '原工作流完成后可追加需求',
  brief: '追加说明',
  roles: '直接变更岗位',
  generate: '预览影响范围',
  more: '加载更多追加需求',
  originalRun: '原运行',
  originalRevision: '基础修订',
  version: '需求版本',
  affected: '受影响',
  direct: '直接变更',
  reusable: '可复用',
  unchanged: '未波及',
  dependsOn: '依赖',
  artifacts: '相关产物',
  confirm: '确认差异计划',
  cancel: '取消差异计划',
  confirmationNote: '确认后将提交执行，工作流会按计划运行需要更新的岗位。',
  pending: '待确认',
  confirmed: '已确认',
  cancelled: '已取消',
  review_required: '需复核',
  reuse_candidate: '可候选复用',
  unclassified: '待核对',
  product: '产品',
  design: '设计',
  frontend: '前端',
  backend: '后端',
  qa: '测试',
  operations: '运营',
};

export function ProjectWorkflowFollowups({ endpoint, editable }: { endpoint: string; editable: boolean }) {
  const [page, setPage] = useState<Page>();
  const [selected, setSelected] = useState<string>();
  const [brief, setBrief] = useState('');
  const [changedRoles, setChangedRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | undefined>(undefined);
  const retry = useRef<{ key: string; requestId: string } | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Page>(endpoint, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setPage(result); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); pending.current?.abort(); };
  }, [endpoint]);

  async function work(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await operation(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (pending.current === controller) pending.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function load(cursor?: string) {
    void work(async (signal) => {
      const incoming = await requestCollaboration<Page>(endpoint, { ...(cursor && { params: { cursor } }), signal });
      if (signal.aborted) return;
      setPage((current) => cursor && current ? {
        ...incoming,
        items: [...current.items, ...incoming.items.filter((item) => !current.items.some((prior) => prior.id === item.id))],
      } : incoming);
    });
  }

  function store(item: Followup) {
    setPage((current) => current && { ...current, items: [item, ...current.items.filter((prior) => prior.id !== item.id)] });
    setSelected(item.id);
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const roles = page?.selectedRoles.filter((role) => changedRoles.includes(role)) ?? [];
    if (!brief.trim() || !roles.length) return;
    void work(async (signal) => {
      const key = JSON.stringify([brief.trim(), roles]);
      if (retry.current?.key !== key) retry.current = { key, requestId: crypto.randomUUID() };
      const proposal = await requestCollaboration<Followup>(endpoint, {
        method: 'POST', data: { requestId: retry.current.requestId, brief: brief.trim(), changedRoles: roles }, signal,
      });
      if (!signal.aborted) {
        store(proposal);
        retry.current = undefined;
        setBrief('');
        setChangedRoles([]);
      }
    });
  }

  function decide(item: Followup, decision: Decision) {
    void work(async (signal) => {
      const updated = await requestCollaboration<Followup>(`${endpoint}/${item.id}/decision`, {
        method: 'POST', data: { planHash: item.planHash, decision }, signal,
      });
      if (!signal.aborted) store(updated);
    });
  }

  const current = page?.items.find((item) => item.id === selected);
  return <section className="collaboration-details" aria-label={labels.panel}>
    {loading && <p role="status">{labels.loading}</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={loading || busy} onClick={() => load()}>{labels.refresh}</button>
    {editable && page && (page.selectedRoles.length ? <form className="collaboration-form" onSubmit={propose}>
      <label>{labels.brief}<textarea rows={4} maxLength={12_000} required value={brief} disabled={busy}
        onChange={(event) => setBrief(event.currentTarget.value)} /></label>
      <fieldset disabled={busy}>
        <legend>{labels.roles}</legend>
        {page.selectedRoles.map((role) => <label key={role}>
          <input type="checkbox" checked={changedRoles.includes(role)} onChange={(event) => {
            const checked = event.currentTarget.checked;
            setChangedRoles((previous) => checked ? [...previous, role] : previous.filter((item) => item !== role));
          }} /> {labels[role]}
        </label>)}
      </fieldset>
      <button type="submit" disabled={busy || !brief.trim() || !changedRoles.some((role) => page.selectedRoles.includes(role))}>{labels.generate}</button>
    </form> : <p>{labels.waitForRun}</p>)}
    {page?.items.length ? <ul>{page.items.map((item) => <li key={item.id}>
      <button type="button" aria-pressed={item.id === selected} onClick={() => setSelected(item.id)}>
        {labels.version} {item.version} · {labels[item.status]}
      </button>
    </li>)}</ul> : page && <p>{labels.empty}</p>}
    {page?.nextCursor && <button type="button" disabled={busy} onClick={() => load(page.nextCursor!)}>{labels.more}</button>}
    {current && <article>
      <p>{labels.originalRun} <code>{current.runId}</code> · {labels.originalRevision} {current.baseRevision}</p>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{current.brief}</p>
      {!!current.preview.executionBatches?.length && <p>{labels.batches} {current.preview.executionBatches.map((batch) => batch.map((role) => labels[role]).join(' / ')).join(' → ')}</p>}
      <ul>{current.preview.roles.map((step) => <li key={step.role}>
        <strong>{labels[step.role]}</strong> · {current.changedRoles.includes(step.role) ? labels.direct : step.affected ? labels.affected : step.reusable ? labels.reusable : labels.unchanged}
        {step.dependsOn.length > 0 && <p>{labels.dependsOn} {step.dependsOn.map((role) => labels[role]).join(' / ')}</p>}
        {step.reuseArtifactId && <p>{labels.reuseArtifact} <code>{step.reuseArtifactId}</code></p>}
        {!!step.tasks.length && <ul>{step.tasks.map((task) => <li key={task.id}><code>{task.id}</code> · {task.status}</li>)}</ul>}
      </li>)}</ul>
      {!!current.preview.artifacts.length && <details><summary>{labels.artifacts} ({current.preview.artifacts.length})</summary>
        <ul>{current.preview.artifacts.map((item) => <li key={item.id}>{item.title} · {labels[item.disposition]}</li>)}</ul>
      </details>}
      {editable && current.status === 'pending' && <>
        <p>{labels.confirmationNote}</p>
        <button type="button" disabled={busy || !page?.selectedRoles.length} onClick={() => decide(current, 'confirm')}>{labels.confirm}</button>
        <button type="button" disabled={busy} onClick={() => decide(current, 'cancel')}>{labels.cancel}</button>
      </>}
    </article>}
  </section>;
}
