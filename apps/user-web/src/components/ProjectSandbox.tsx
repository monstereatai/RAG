import { useEffect, useRef, useState, type FormEvent } from 'react';
import { downloadCollaborationFile, requestCollaboration } from '../api';

type Role = 'frontend' | 'backend' | 'qa';
type Source = {
  id: string;
  title: string;
  roles: Role[];
  repository: { provider: string; name: string } | null;
};
type Sources = { items: Source[]; nextCursor: string | null };
type Status = {
  active: boolean;
  ready: boolean;
  expired?: boolean;
  artifactId?: string;
  repository?: { fullName: string; branch: string };
};

const roles: Record<Role, string> = { frontend: '前端', backend: '后端', qa: '测试' };
type Command = 'lint' | 'test' | 'build';
type CommandResult = { command: string; output: string; exitCode: number | null; timedOut: boolean; outputTruncated: boolean };
type Export = { id: string; filename: string };

export function ProjectSandbox({ endpoint, editable }: { endpoint: string; editable: boolean }) {
  const [status, setStatus] = useState<Status>();
  const [sources, setSources] = useState<Sources>();
  const [selection, setSelection] = useState('');
  const [role, setRole] = useState<Role>();
  const [origin, setOrigin] = useState<'zip' | 'git'>('zip');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [log, setLog] = useState<CommandResult>();
  const [archive, setArchive] = useState<Export>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => pending.current?.abort(), []);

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

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Status>(endpoint, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setStatus(value); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [endpoint]);

  const selected = sources?.items.find((item) => item.id === selection);
  function loadSources(cursor?: string) {
    void work(async (signal) => {
      const page = await requestCollaboration<Sources>(`${endpoint}/sources`, {
        ...(cursor ? { params: { cursor } } : {}),
        signal,
      });
      if (!signal.aborted) setSources((current) => cursor && current ? {
        items: [...current.items, ...page.items.filter((item) => !current.items.some((prior) => prior.id === item.id))],
        nextCursor: page.nextCursor,
      } : page);
    });
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !role) return;
    void work(async (signal) => {
      const next = await requestCollaboration<Status>(endpoint, {
        method: 'POST', data: { artifactId: selected.id, origin, role }, signal,
      });
      if (!signal.aborted) setStatus(next);
    });
  }

  function runCommand(task: Command) {
    void work(async (signal) => {
      setLog(undefined);
      const result = await requestCollaboration<CommandResult>(`${endpoint}/commands`, {
        method: 'POST', data: { task }, signal,
      });
      if (!signal.aborted) setLog(result);
    });
  }

  function exportWorkspace() {
    void work(async (signal) => {
      const result = await requestCollaboration<Export>(`${endpoint}/export`, { method: 'POST', signal });
      if (!signal.aborted) setArchive(result);
    });
  }

  function discardWorkspace() {
    void work(async (signal) => {
      await requestCollaboration(`${endpoint}/destroy`, { method: 'POST', data: { confirmDiscard: true }, signal });
      if (!signal.aborted) {
        setStatus({ active: false, ready: false });
        setConfirmDiscard(false);
        setLog(undefined);
      }
    });
  }

  return <section className="collaboration-details" aria-label="Sandbox 工作区">
    <p role="status">{status ? status.expired ? '工作区已过期' : status.ready ? '工作区已就绪' :
      status.active ? '工作区暂不可用' : '尚未启动工作区' : '正在读取工作区状态…'}</p>
    {status?.artifactId && <p>基础产物 <code>{status.artifactId}</code></p>}
    {status?.repository && <p>{status.repository.fullName} · <code>{status.repository.branch}</code></p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={() => void work(async (signal) => {
      const value = await requestCollaboration<Status>(endpoint, { signal });
      if (!signal.aborted) setStatus(value);
    })}>刷新工作区</button>
    {editable && status?.active && !status.expired && <button type="button" disabled={busy} onClick={() =>
      void work(async (signal) => {
        const value = await requestCollaboration<Status>(`${endpoint}/resume`, { method: 'POST', signal });
        if (!signal.aborted) setStatus(value);
      })}>恢复工作区</button>}
    {editable && status?.ready && <>
      {(['lint', 'test', 'build'] as const).map((task) => <button key={task} type="button" disabled={busy}
        onClick={() => runCommand(task)}>{`npm run ${task}`}</button>)}
      <button type="button" disabled={busy} onClick={exportWorkspace}>导出工作区快照</button>
    </>}
    {archive && <button type="button" disabled={busy} onClick={() => void work((signal) =>
      downloadCollaborationFile(`${endpoint.slice(0, -'/sandbox'.length)}/outputs/artifact/${encodeURIComponent(archive.id)}`, signal)
    )}>下载 {archive.filename}</button>}
    {log && <section aria-label="Sandbox 命令输出">
      <p>{log.command} · {log.timedOut ? '超时' : log.exitCode === null ? '没有退出码' : `退出码 ${log.exitCode}`}</p>
      <pre className="collaboration-output-preview">{log.output}</pre>
      {log.outputTruncated && <p>输出已截断</p>}
    </section>}
    {editable && status?.active && (confirmDiscard ? <div>
      <p>销毁会丢弃沙箱中的未导出更改。</p>
      <button type="button" disabled={busy} onClick={discardWorkspace}>确认销毁</button>
      <button type="button" disabled={busy} onClick={() => setConfirmDiscard(false)}>取消销毁</button>
    </div> : <button type="button" disabled={busy} onClick={() => setConfirmDiscard(true)}>销毁工作区</button>)}
    {editable && status && !status.active && <>
      {!sources && <button type="button" disabled={busy} onClick={() => loadSources()}>选择工作区源码</button>}
      {sources && <form className="collaboration-form" onSubmit={start}>
        <label>基础产物 <select value={selection} disabled={busy} onChange={(event) => {
          const id = event.currentTarget.value;
          setSelection(id);
          setRole(sources.items.find((item) => item.id === id)?.roles[0]);
          setOrigin('zip');
        }}>
          <option value="">选择可用源码</option>
          {sources.items.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {selected && <label>岗位 <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value as Role)}>
          {selected.roles.map((value) => <option key={value} value={value}>{roles[value]}</option>)}
        </select></label>}
        {selected?.repository && <label>来源 <select value={origin} disabled={busy} onChange={(event) =>
          setOrigin(event.target.value === 'git' ? 'git' : 'zip')}>
          <option value="zip">Git 基线 ZIP</option>
          <option value="git">从 {selected.repository.name} 启动 Git 工作分支</option>
        </select></label>}
        {sources.nextCursor && <button type="button" disabled={busy} onClick={() => loadSources(sources.nextCursor!)}>加载更多源码</button>}
        {sources.items.length === 0 && !sources.nextCursor && <p>此工作流没有可用的源码产物</p>}
        <button type="submit" disabled={busy || !selected || !role}>启动工作区</button>
      </form>}
    </>}
  </section>;
}
