import { ProjectWorkflowFollowups } from './ProjectWorkflowFollowups';
import { ProjectSandbox } from './ProjectSandbox';
import { ProjectVersionProposals } from './ProjectVersionProposals';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { downloadCollaborationFile, getWorkflowApproval, requestCollaboration, startProjectWorkflow, submitWorkflowAction, type WorkflowApprovalCheckpoint } from '../api';
import { ProjectCodingTaskDetail, ProjectCodingTaskForm } from './ProjectCodingTask';

const labels = { thread: '会话', task: '任务', run: '运行记录', workflow: '产研工作流', artifact: '产物', approval: '审批项', verification: '验证记录', data_source: '飞书数据源' };
type ResourceType = keyof typeof labels;
type Candidate = { id: string; label: string };
type ResourceLink = { id: string; resourceType: ResourceType; resourceId: string };
type Page<T> = { items: T[]; nextCursor: string | null };
const runStatus = {
  running: '运行中',
  waiting_approval: '待审批',
  revision_required: '待修订',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
type ResourceLocation = { id: string; runId?: string | null; threadId?: string; provider?: string };
const locationKinds: ReadonlySet<ResourceType> = new Set(['approval', 'verification', 'data_source']);
type WorkflowRun = { runId: string; status: keyof typeof runStatus };

const messageOf = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';

export default function OwnedProjectResources({ path, editable, productionProject, onOpenOperations }: {
  path: string; editable: boolean; productionProject?: { id: string; name: string };
  onOpenOperations?: (runId: string) => void;
}) {
  const [type, setType] = useState<ResourceType>('thread');
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Page<Candidate>>();
  const [links, setLinks] = useState<Page<ResourceLink>>();
  const [selectedWorkflow, setSelectedWorkflow] = useState<string>();
  const [selectedResource, setSelectedResource] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [workflowBrief, setWorkflowBrief] = useState('');
  const [accepted, setAccepted] = useState<string>();
  const [showAcceptedRun, setShowAcceptedRun] = useState(false);
  const workflowRequest = useRef<{ key: string; id: string }>();

  function launchWorkflow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const brief = workflowBrief.trim();
    if (!productionProject || brief.length < 10) return;
    const name = Array.from(productionProject.name).slice(0, 128).join('');
    const key = JSON.stringify([productionProject.id, name, brief]);
    void run(async () => {
      if (workflowRequest.current?.key !== key) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        workflowRequest.current = { key, id: [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-') };
      }
      const workflow = await startProjectWorkflow({
        collaborationProjectId: productionProject.id, projectId: name,
        brief, requestId: workflowRequest.current.id,
      });
      workflowRequest.current = undefined;
      setWorkflowBrief('');
      setAccepted(workflow.threadId);
      setShowAcceptedRun(true);
      setRevision((value) => value + 1);
    });
  }

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Page<ResourceLink>>(`${path}/resources`, { signal: controller.signal })
      .then((page) => { if (!controller.signal.aborted) setLinks(page); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(messageOf(failure)); });
    return () => controller.abort();
  }, [path, revision]);

  useEffect(() => {
    if (!editable) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void requestCollaboration<Page<Candidate>>(`${path}/resource-candidates`, {
        params: { type, q: query.trim(), limit: 25 },
        signal: controller.signal,
      }).then((page) => {
        if (!controller.signal.aborted) setCandidates(page);
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setCandidates(undefined);
          setError(messageOf(failure));
        }
      });
    }, 240);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, editable, type, query]);

  async function run(operation: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function link(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const id = new FormData(form).get('resourceId');
    if (typeof id !== 'string' || !id) return;
    void run(async () => {
      await requestCollaboration(`${path}/resources/${type}/${encodeURIComponent(id)}`, { method: 'PUT' });
      setRevision((value) => value + 1);
      form.reset();
    });
  }

  return (
    <section className="collaboration-details" aria-label="项目资源">
      <h3>项目资源</h3>
      {editable && productionProject && <form className="collaboration-form" aria-label="启动产研工作流" onSubmit={launchWorkflow}>
        <label>产研需求<textarea rows={3} minLength={10} maxLength={50_000} required value={workflowBrief}
          disabled={busy} onChange={(event) => setWorkflowBrief(event.target.value)} /></label>
        <button type="submit" className="collaboration-primary" disabled={busy || workflowBrief.trim().length < 10}>启动产研工作流</button>
      </form>}
      {accepted && <div className="collaboration-details">
        <p role="status">产研工作流已提交</p>
        <button type="button" aria-expanded={showAcceptedRun} onClick={() => setShowAcceptedRun((value) => !value)}>
          {showAcceptedRun ? '收起运行' : '查看已提交运行'}
        </button>
        {showAcceptedRun && <LatestWorkflowRun key={accepted} path={path} threadId={accepted} editable={editable} />}
      </div>}
      {error && <p className="collaboration-error" role="alert">{error}</p>}
      {!links ? <p>加载中…</p> : links.items.length ? (
        <ul>{links.items.map((item) => (
          <li key={item.id}>
            <span>{labels[item.resourceType]} · {item.resourceId}</span>
            {onOpenOperations && (item.resourceType === 'task' || item.resourceType === 'run') && (
              <button type="button" disabled={busy} onClick={() => void run(async () => {
                const runId = item.resourceType === 'run' ? item.resourceId :
                  (await requestCollaboration<{ runId: string }>(`${path}/operations/tasks/${encodeURIComponent(item.resourceId)}`)).runId;
                onOpenOperations(runId);
              })}>查看运维诊断</button>
            )}
            {item.resourceType === 'workflow' && (
              <>
                <button type="button" aria-expanded={selectedWorkflow === item.id} onClick={() =>
                  setSelectedWorkflow((selected) => selected === item.id ? undefined : item.id)
                }>最近一次运行</button>
                {selectedWorkflow === item.id && <LatestWorkflowRun path={path} threadId={item.resourceId} editable={editable} />}
              </>
            )}
            {locationKinds.has(item.resourceType) && <>
              <button type="button" aria-expanded={selectedResource === item.id} onClick={() =>
                setSelectedResource((selected) => selected === item.id ? undefined : item.id)
              }>查看来源定位</button>
              {selectedResource === item.id && <ProjectResourceLocation path={path} link={item} />}
            </>}
            {editable && <button type="button" disabled={busy} onClick={() => void run(async () => {
              await requestCollaboration(`${path}/resources/${item.resourceType}/${encodeURIComponent(item.resourceId)}`, { method: 'DELETE' });
              setRevision((value) => value + 1);
            })}>解除资源关联</button>}
          </li>
        ))}</ul>
      ) : <p className="collaboration-empty">暂无可访问的项目资源</p>}
      {links?.nextCursor && <button type="button" disabled={busy} onClick={() => void run(async () => {
        const cursor = links.nextCursor;
        if (!cursor) return;
        const next = await requestCollaboration<Page<ResourceLink>>(`${path}/resources`, { params: { cursor } });
        setLinks({ items: [...links.items, ...next.items], nextCursor: next.nextCursor });
      })}>加载更多资源</button>}
      {editable && (
        <form className="collaboration-form" onSubmit={link}>
          <label>资源类型
            <select value={type} disabled={busy} onChange={(event) => {
              const next = event.target.value as ResourceType;
              setCandidates(undefined);
              setType(next);
            }}>
              {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>搜索原资源<input value={query} disabled={busy} maxLength={160} onChange={(event) => {
            setCandidates(undefined);
            setQuery(event.target.value);
          }} /></label>
          <label>选择资源
            <select name="resourceId" disabled={busy || !candidates?.items.length} defaultValue="" required>
              <option value="">{candidates?.items.length ? '请选择资源' : '暂无匹配资源'}</option>
              {candidates?.items.map(({ id, label }) => (
                <option key={id} value={id}>{label || labels[type]} · {id}</option>
              ))}
            </select>
          </label>
          {candidates?.nextCursor && <button type="button" disabled={busy} onClick={() => void run(async () => {
            const cursor = candidates.nextCursor;
            if (!cursor) return;
            const page = await requestCollaboration<Page<Candidate>>(`${path}/resource-candidates`, { params: { type, q: query.trim(), cursor, limit: 25 } });
            setCandidates({ items: [...candidates.items, ...page.items], nextCursor: page.nextCursor });
          })}>加载更多候选</button>}
          <button type="submit" disabled={busy || !candidates?.items.length}>关联资源</button>
        </form>
      )}
    </section>
  );
}

function LatestWorkflowRun({ path, threadId, editable }: {
  path: string; threadId: string; editable: boolean;
}) {
  const [run, setRun] = useState<WorkflowRun>();
  const [error, setError] = useState('');
  const [approval, setApproval] = useState<WorkflowApprovalCheckpoint>();
  const [feedback, setFeedback] = useState('');
  const [cancel, setCancel] = useState<string>();
  const [submitted, setSubmitted] = useState<WorkflowRun & { approvalCheckpoint?: string }>();
  const [revision, setRevision] = useState(0);
  const [showFollowups, setShowFollowups] = useState(false);
  const [showSandbox, setShowSandbox] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [showOutputs, setShowOutputs] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const deadline = Date.now() + 30_000;
    let timer: number | undefined;
    const read = async () => {
      try {
        let current = await requestCollaboration<WorkflowRun>(`${path}/workflows/${encodeURIComponent(threadId)}/latest-run`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        let stage: WorkflowApprovalCheckpoint | undefined;
        if (editable && current.status === 'waiting_approval') {
          stage = await getWorkflowApproval(threadId, controller.signal).catch(() => undefined);
          if (controller.signal.aborted) return;
          if (stage?.runId === current.runId && stage.status === 'revision_required')
            current = { ...current, status: 'revision_required' };
        }
        setRun(current);
        if (submitted && (current.runId !== submitted.runId || current.status !== submitted.status ||
          (submitted.approvalCheckpoint && stage?.runId === current.runId &&
            stage.approvalCheckpoint !== submitted.approvalCheckpoint))) {
          setSubmitted(undefined);
        } else if (Date.now() < deadline && (submitted || current.status === 'running')) {
          timer = window.setTimeout(() => void read(), 2_000);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(messageOf(failure));
      }
    };
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, threadId, editable, revision, submitted]);

  async function transfer(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (failure) {
      setApproval(undefined);
      setCancel(undefined);
      setError(messageOf(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function act(input: Parameters<typeof submitWorkflowAction>[1]) {
    if (!run) return;
    void transfer(async () => {
      await submitWorkflowAction(threadId, input);
      setApproval(undefined);
      setCancel(undefined);
      setSubmitted('approvalCheckpoint' in input ? { ...run, approvalCheckpoint: input.approvalCheckpoint } : run);
    });
  }

  const checkpoint = approval?.approvalCheckpoint;
  const actionable = editable && !submitted && !error &&
    (run?.status === 'running' || run?.status === 'waiting_approval' || run?.status === 'revision_required');
  return <div className="collaboration-details">
    <span role="status">{run ? `${runStatus[run.status]} · ${run.runId}` : '正在读取运行状态…'}</span>
    {error && <p role="alert">{error}</p>}
    {submitted && <p role="status">操作已提交，等待运行状态更新</p>}
    <button type="button" disabled={busy} onClick={() => {
      setError(''); setApproval(undefined); setCancel(undefined); setRevision((value) => value + 1);
    }}>刷新运行状态</button>
    {run && !error && <button type="button" aria-expanded={showOutputs} onClick={() => setShowOutputs((value) => !value)}>
      任务与产物
    </button>}
    {run && !error && <button type="button" aria-expanded={showVersions} onClick={() => setShowVersions(!showVersions)}>版本审批</button>}
    {run && !error && <button type="button" aria-expanded={showFollowups} onClick={() => setShowFollowups(!showFollowups)}>追加需求</button>}
    {showFollowups && run && !error && <ProjectWorkflowFollowups key={`${path}:${threadId}:${run.runId}`}
      endpoint={`${path}/workflows/${encodeURIComponent(threadId)}/followups`} editable={editable} />}
    {run && !error && <button type="button" aria-expanded={showSandbox} onClick={() => setShowSandbox(!showSandbox)}>Sandbox 工作区</button>}
    {showSandbox && run && !error && <ProjectSandbox key={`${path}:${threadId}`} endpoint={`${path}/workflows/${encodeURIComponent(threadId)}/sandbox`} editable={editable} />}
    {showVersions && run && !error && <ProjectVersionProposals key={`${path}:${threadId}`} endpoint={`${path}/workflows/${encodeURIComponent(threadId)}/version-proposals`} editable={editable} />}
    {showOutputs && run && !error && <WorkflowOutputs path={path} threadId={threadId} editable={editable} />}
    {actionable && !approval && !cancel && <>
      {run.status === 'waiting_approval' && <button type="button" disabled={busy} onClick={() => void transfer(async () => {
        const details = await getWorkflowApproval(threadId);
        if (details.runId !== run.runId) throw new Error('运行已更新，请刷新后审批');
        if (!details.approvalCheckpoint) throw new Error('当前工作流没有待审批批次');
        setFeedback('');
        setApproval(details);
      })}>查看待审批</button>}
      <button type="button" disabled={busy} onClick={() => setCancel(run.runId)}>取消工作流</button>
    </>}
    {actionable && checkpoint && approval && run.runId === approval.runId && run.status === 'waiting_approval' && <div>
      <p>待审批岗位 · {approval.pendingApprovalRoles.join('、')}</p>
      <label>审批意见（驳回时必填）<textarea aria-label="审批意见" rows={2} maxLength={4_000} value={feedback}
        disabled={busy} onChange={(event) => setFeedback(event.currentTarget.value)} /></label>
      <button type="button" disabled={busy} onClick={() => act({ approval: 'approved', approvalCheckpoint: checkpoint, feedback: feedback.trim() || undefined })}>批准并继续</button>
      <button type="button" disabled={busy || !feedback.trim()} onClick={() => act({ approval: 'rejected', approvalCheckpoint: checkpoint, feedback: feedback.trim() })}>驳回</button>
      <button type="button" disabled={busy} onClick={() => setApproval(undefined)}>返回</button>
    </div>}
    {actionable && cancel === run.runId && <div>
      <p>取消当前运行？</p>
      <button type="button" disabled={busy} onClick={() => act({ expectedRunId: cancel })}>确认取消</button>
      <button type="button" disabled={busy} onClick={() => setCancel(undefined)}>返回</button>
    </div>}
  </div>;
}

function ProjectResourceLocation({ path, link }: { path: string; link: ResourceLink }) {
  const [location, setLocation] = useState<ResourceLocation>();
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<ResourceLocation>(`${path}/resources/${link.resourceType}/${encodeURIComponent(link.resourceId)}/location`, {
      signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted) setLocation(result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    });
    return () => controller.abort();
  }, [path, link.resourceType, link.resourceId]);

  if (error) return <span role="alert">{error}</span>;
  if (!location) return <span role="status">正在读取来源…</span>;
  return <span role="status">
    {[
      location.provider && '飞书知识库连接器',
      location.threadId && `会话 ID ${location.threadId}`,
      location.runId && `运行 ID ${location.runId}`,
      `${labels[link.resourceType]} ID ${location.id}`,
    ].filter(Boolean).join(' · ')}
  </span>;
}

type WorkflowOutput = { id: string; title: string; status: string; runId?: string | null; role?: string; kind?: string; downloadable?: boolean };
type OutputPreview = { preview: string; truncated: boolean };

function WorkflowOutputs({ path, threadId, editable }: { path: string; threadId: string; editable: boolean }) {
  const endpoint = `${path}/workflows/${encodeURIComponent(threadId)}/outputs`;
  const codingEndpoint = `${path}/workflows/${encodeURIComponent(threadId)}/coding-tasks`;
  const [kind, setKind] = useState<'task' | 'artifact'>('task');
  const [page, setPage] = useState<Page<WorkflowOutput>>();
  const [cursor, setCursor] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [preview, setPreview] = useState<OutputPreview>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [previewError, setPreviewError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const download = useRef<AbortController>();
  const [codingArtifact, setCodingArtifact] = useState<WorkflowOutput>();
  const [selectedTask, setSelectedTask] = useState<string>();
  const [acceptedTask, setAcceptedTask] = useState<string>();
  const [revision, setRevision] = useState(0);

  useEffect(() => () => download.current?.abort(), [endpoint]);

  async function saveArtifact(id: string) {
    if (download.current && !download.current.signal.aborted) return;
    const controller = new AbortController();
    download.current = controller;
    setDownloading(true);
    setError('');
    try {
      await downloadCollaborationFile(`${endpoint}/artifact/${encodeURIComponent(id)}`, controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure));
    } finally {
      if (download.current === controller) {
        download.current = undefined;
        if (!controller.signal.aborted) setDownloading(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<Page<WorkflowOutput>>(`${endpoint}/${kind}`, {
      params: cursor ? { cursor } : undefined, signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted)
        setPage((previous) => cursor && previous ? {
          items: [...previous.items, ...result.items], nextCursor: result.nextCursor,
        } : result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, kind, cursor, revision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    void requestCollaboration<OutputPreview>(`${endpoint}/artifact/${encodeURIComponent(selected)}`, {
      signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted) setPreview(result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setPreviewError(messageOf(failure));
    });
    return () => controller.abort();
  }, [endpoint, selected]);

  return <section className="collaboration-details" aria-label="工作流任务与产物">
    {(['task', 'artifact'] as const).map((value) => (
      <button key={value} type="button" aria-pressed={kind === value} onClick={() => {
        if (kind === value) return;
        setKind(value); setPage(undefined); setCursor(undefined); setSelected(undefined); setPreview(undefined);
        setError(''); setPreviewError(''); setLoading(true);
        setCodingArtifact(undefined); setSelectedTask(undefined); setAcceptedTask(undefined);
      }}>{value === 'task' ? '编码与验证任务' : '产物'}</button>
    ))}
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">加载中…</p>}
    {acceptedTask && <p role="status">任务已提交</p>}
    {selectedTask && <ProjectCodingTaskDetail
      key={selectedTask}
      endpoint={`${codingEndpoint}/${encodeURIComponent(selectedTask)}`}
      canResume={editable}
      onChanged={(task) => setPage((current) => current && ({
        ...current, items: current.items.map((item) => item.id === task.taskId ? { ...item, status: task.status } : item),
      }))}
    />}
    {page?.items.length ? <ul>{page.items.map((item) => <li key={item.id}>
      <strong>{item.title}</strong>
      <span> · {item.status}{item.runId ? ` · Run ${item.runId}` : ''}</span>
      {kind === 'artifact' && item.status === 'ready' && item.downloadable &&
        <button type="button" disabled={downloading} onClick={() => void saveArtifact(item.id)}>下载产物</button>}
      {kind === 'artifact' && editable && item.status === 'ready' && item.kind === 'code' && item.downloadable &&
        <button type="button" onClick={() => setCodingArtifact(item)}>从产物发起任务</button>}
      {kind === 'task' && <button type="button" aria-expanded={selectedTask === item.id} onClick={() =>
        setSelectedTask((value) => value === item.id ? undefined : item.id)}>查看编码任务</button>}
      {kind === 'artifact' && item.status === 'ready' && item.kind !== 'image' &&
        <button type="button" aria-expanded={selected === item.id} onClick={() => {
          setPreview(undefined); setPreviewError(''); setSelected((current) => current === item.id ? undefined : item.id);
        }}>查看文本产物</button>}
      {selected === item.id && (previewError ? <p role="alert">{previewError}</p> : preview ? <>
        <pre className="collaboration-output-preview">{preview.preview}</pre>
        {preview.truncated && <p>仅展示前 4,000 个字符</p>}
      </> : <p role="status">加载中…</p>)}
    </li>)}</ul> : !loading && !error && <p>暂无记录</p>}
    {codingArtifact && <ProjectCodingTaskForm
      key={codingArtifact.id}
      endpoint={codingEndpoint}
      artifact={codingArtifact}
      onClose={() => setCodingArtifact(undefined)}
      onAccepted={({ taskId }) => {
        setCodingArtifact(undefined); setSelected(undefined); setPreview(undefined); setPreviewError('');
        setKind('task'); setPage(undefined); setCursor(undefined); setLoading(true);
        setSelectedTask(taskId); setAcceptedTask(taskId); setRevision((value) => value + 1);
      }}
    />}
    {page?.nextCursor && <button type="button" disabled={loading} onClick={() => {
      setLoading(true); setError(''); setCursor(page.nextCursor ?? undefined);
    }}>加载更多</button>}
  </section>;
}
