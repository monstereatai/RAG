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
  devServer?: { port: number; startedAt: string } | null;
};

const roles: Record<Role, string> = { frontend: '前端', backend: '后端', qa: '测试' };
type Command = 'lint' | 'test' | 'build';
type CommandResult = {
  command: string;
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  outputTruncated: boolean;
  at?: string;
};
type Export = { id: string; filename: string };
type PreviewTicket = { ticket: string; expiresAt?: number; port?: number };

const PREVIEW_PORTS = [5173, 4173, 3000, 8080] as const;

export function ProjectSandbox({ endpoint, editable }: { endpoint: string; editable: boolean }) {
  const [status, setStatus] = useState<Status>();
  const [sources, setSources] = useState<Sources>();
  const [selection, setSelection] = useState('');
  const [role, setRole] = useState<Role>();
  const [origin, setOrigin] = useState<'zip' | 'git'>('zip');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logs, setLogs] = useState<CommandResult[]>([]);
  const [archive, setArchive] = useState<Export>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [previewPort, setPreviewPort] = useState<(typeof PREVIEW_PORTS)[number]>(5173);
  const [previewScript, setPreviewScript] = useState<'dev' | 'preview'>('dev');
  const [previewUrl, setPreviewUrl] = useState('');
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

  async function refreshHistory(signal: AbortSignal) {
    const history = await requestCollaboration<{ items: CommandResult[] }>(
      `${endpoint}/commands/history`,
      { signal },
    );
    if (!signal.aborted) setLogs(history.items);
  }

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Status>(endpoint, { signal: controller.signal })
      .then(async (value) => {
        if (controller.signal.aborted) return;
        setStatus(value);
        if (value.active) await refreshHistory(controller.signal);
      })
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
      await requestCollaboration<CommandResult>(`${endpoint}/commands`, {
        method: 'POST', data: { task }, signal,
      });
      if (!signal.aborted) await refreshHistory(signal);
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
        setLogs([]);
        setPreviewUrl('');
      }
    });
  }

  function startPreview() {
    void work(async (signal) => {
      const next = await requestCollaboration<Status>(`${endpoint}/dev-server/start`, {
        method: 'POST',
        data: { port: previewPort, script: previewScript },
        signal,
      });
      if (!signal.aborted) setStatus(next);
    });
  }

  function stopPreview() {
    void work(async (signal) => {
      await requestCollaboration(`${endpoint}/dev-server/stop`, { method: 'POST', signal });
      const next = await requestCollaboration<Status>(endpoint, { signal });
      if (!signal.aborted) {
        setStatus(next);
        setPreviewUrl('');
      }
    });
  }

  function openPreview() {
    void work(async (signal) => {
      const ticket = await requestCollaboration<PreviewTicket>(`${endpoint}/preview-ticket`, {
        method: 'POST',
        data: { port: previewPort },
        signal,
      });
      if (!signal.aborted) {
        setPreviewUrl(`${endpoint}/preview/${encodeURIComponent(ticket.ticket)}/`);
      }
    });
  }

  return <section className="collaboration-details" aria-label="Sandbox 工作区">
    <p role="status">{status ? status.expired ? '工作区已过期' : status.ready ? '工作区已就绪' :
      status.active ? '工作区暂不可用' : '尚未启动工作区' : '正在读取工作区状态…'}</p>
    {status?.artifactId && <p>基础产物 <code>{status.artifactId}</code></p>}
    {status?.repository && <p>{status.repository.fullName} · <code>{status.repository.branch}</code></p>}
    {status?.devServer && <p role="status">开发预览运行中 · 端口 {status.devServer.port}</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={() => void work(async (signal) => {
      const value = await requestCollaboration<Status>(endpoint, { signal });
      if (!signal.aborted) {
        setStatus(value);
        if (value.active) await refreshHistory(signal);
      }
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
      <label>预览脚本 <select value={previewScript} disabled={busy}
        onChange={(event) => setPreviewScript(event.target.value === 'preview' ? 'preview' : 'dev')}>
        <option value="dev">npm run dev</option>
        <option value="preview">npm run preview</option>
      </select></label>
      <label>预览端口 <select value={previewPort} disabled={busy}
        onChange={(event) => setPreviewPort(Number(event.target.value) as (typeof PREVIEW_PORTS)[number])}>
        {PREVIEW_PORTS.map((port) => <option key={port} value={port}>{port}</option>)}
      </select></label>
      <button type="button" disabled={busy} onClick={startPreview}>启动开发预览</button>
      <button type="button" disabled={busy || !status.devServer} onClick={stopPreview}>停止开发预览</button>
      <button type="button" disabled={busy || !status.devServer} onClick={openPreview}>打开预览</button>
    </>}
    {previewUrl && <iframe title="Sandbox 开发预览" src={previewUrl} className="collaboration-preview-frame" />}
    {archive && <button type="button" disabled={busy} onClick={() => void work((signal) =>
      downloadCollaborationFile(`${endpoint.slice(0, -'/sandbox'.length)}/outputs/artifact/${encodeURIComponent(archive.id)}`, signal)
    )}>下载 {archive.filename}</button>}
    {logs.length > 0 && <section aria-label="Sandbox 命令日志">
      {logs.map((log, index) => <article key={`${log.command}-${log.at ?? index}`}>
        <p>{log.command} · {log.timedOut ? '超时' : log.exitCode === null ? '没有退出码' : `退出码 ${log.exitCode}`}</p>
        <pre className="collaboration-output-preview">{log.output}</pre>
        {log.outputTruncated && <p>输出已截断</p>}
      </article>)}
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
