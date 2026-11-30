import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestCollaboration } from '../api';

async function loadAll<T>(path: string, signal: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const result: { items: T[]; nextCursor?: string | null } = await requestCollaboration(path, {
      params: { limit: 100, ...(cursor ? { cursor } : {}) }, signal,
    });
    items.push(...result.items);
    cursor = result.nextCursor ?? undefined;
  } while (cursor && !signal.aborted);
  return items;
}

export default function PublishCommerceMessage({ requestPath, projectPath, payload, label }: {
  requestPath: string;
  projectPath: string;
  payload?: Record<string, string>;
  label: string;
}) {
  const [groups, setGroups] = useState<{ id: string; name: string }[]>();
  const [groupId, setGroupId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController>();
  useEffect(() => () => pending.current?.abort(), []);

  async function load() {
    if (groups || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const [linked, directory] = await Promise.all([
        loadAll<{ resourceId: string }>(`${projectPath}/groups`, controller.signal),
        loadAll<{ id: string; name: string }>('groups', controller.signal),
      ]);
      if (!controller.signal.aborted) {
        const linkedIds = new Set(linked.map(({ resourceId }) => resourceId));
        setGroups(directory.filter(({ id }) => linkedIds.has(id)));
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '读取群列表失败');
    } finally {
      if (pending.current === controller) pending.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!groupId || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await requestCollaboration(requestPath, {
        method: 'POST', data: { ...payload, groupId }, signal: controller.signal,
      });
      if (!controller.signal.aborted) setNotice(`${label}已发到所选工作群。`);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : `发送${label}失败`);
    } finally {
      if (pending.current === controller) pending.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <details onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
    <summary>发送{label}到工作群</summary>
    {busy && <p role="status">正在处理…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {groups?.length ? <form className="collaboration-form" onSubmit={(event) => void publish(event)}>
      <label>关联工作群 <select required value={groupId} onChange={(event) => setGroupId(event.target.value)} disabled={busy}>
        <option value="">请选择</option>
        {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <button type="submit" disabled={busy || !groupId}>发送{label}</button>
    </form> : groups && <p>没有可发送的关联工作群。</p>}
  </details>;
}
