import { useEffect, useRef, useState, type FormEvent } from 'react';
import { downloadCollaborationFile, requestCollaboration } from '../api';

type QaDecision = 'approved' | 'rejected';
type QaCheckStatus = 'passed' | 'failed' | 'not_run' | 'not_applicable';
type VerificationCheck = {
  name: 'lint' | 'test' | 'build'; status: QaCheckStatus; command: string | null;
  exitCode?: number | null; summary?: string; reason?: string | null; outputTruncated?: boolean;
};
type CodingVerification = {
  checkedAt: string | null;
  checks: VerificationCheck[];
  delivery?: { artifactId: string; filesSha256: string } | null;
  changes: {
    added: { path: string; sha256: string }[];
    modified: { path: string; seedSha256: string; workspaceSha256: string }[];
    deleted: { path: string; sha256: string }[];
    truncated: boolean;
  } | null;
};
type FileComparison = { baseId: string; headId: string | null } & (
  | { kind: 'summary' }
  | { kind: 'lines'; lines: { type: 'context' | 'added' | 'removed'; text: string; oldLine: number | null; newLine: number | null; terminated: boolean }[] }
);
type QaReport = {
  artifactVersion: string | null;
  status: QaCheckStatus | 'incomplete' | null;
  checks: VerificationCheck[];
  diagnosis: string | null;
  suggestedFixes: string[];
  canReview: boolean;
  reportAvailable: boolean;
  logsAvailable: boolean;
  sourceAvailable: boolean;
  review: { decision: QaDecision; reviewerUserId: string; reviewedAt: string; comment?: string | null } | null;
};

type TaskDetail = {
  taskId: string;
  runId: string;
  parentRunId: string | null;
  status: string;
  attempt: number;
  summary: string | null;
  qa?: QaReport;
  codingVerification?: CodingVerification;
};
type TaskAction = 'resume' | 'cancel';
const messageOf = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';
const cancellable = new Set(['queued', 'running']);
const qaStatus = { passed: '通过', failed: '失败', not_run: '未运行', not_applicable: '不适用', incomplete: '检查未完成' };

export function ProjectCodingTaskForm({ endpoint, artifact, onAccepted, onClose }: {
  endpoint: string;
  artifact: { id: string; title: string };
  onAccepted: (task: TaskDetail) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ key: string; id: string }>();
  const inFlight = useRef<AbortController>();
  useEffect(() => () => inFlight.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const fields = new FormData(event.currentTarget);
    const role = String(fields.get('role'));
    const instruction = String(fields.get('instruction')).trim();
    if (!instruction) {
      setError('请输入任务说明');
      return;
    }
    const key = JSON.stringify([role, instruction]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setError('');
    try {
      const task = await requestCollaboration<TaskDetail>(endpoint, {
        method: 'POST',
        data: { artifactId: artifact.id, role, task: role === 'qa' ? 'verify' : 'code', instruction, requestId: request.current.id },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) onAccepted(task);
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure));
    } finally {
      inFlight.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <form className="collaboration-form" aria-label="提交编码或验证任务" onSubmit={(event) => void submit(event)}>
    <p>{artifact.title}</p>
    <label>任务类型<select name="role" disabled={busy}>
      <option value="frontend">前端编码</option>
      <option value="backend">后端编码</option>
      <option value="qa">QA 验证</option>
    </select></label>
    <label>任务说明<textarea name="instruction" rows={3} required maxLength={4000} disabled={busy} /></label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="collaboration-primary" disabled={busy}>提交任务</button>
    <button type="button" disabled={busy} onClick={onClose}>关闭表单</button>
  </form>;
}

export function ProjectCodingTaskDetail({ endpoint, canResume, onChanged }: {
  endpoint: string;
  canResume: boolean;
  onChanged: (task: TaskDetail) => void;
}) {
  const [task, setTask] = useState<TaskDetail>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [revision, setRevision] = useState(0);
  const action = useRef<AbortController>();

  useEffect(() => () => action.current?.abort(), [endpoint]);
  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<TaskDetail>(endpoint, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setTask(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(messageOf(failure)); });
    return () => controller.abort();
  }, [endpoint, revision]);

  function refresh() {
    setError('');
    setRevision((value) => value + 1);
  }

  async function mutate(operation: TaskAction) {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    setError('');
    try {
      const updated = await requestCollaboration<TaskDetail>(`${endpoint}/${operation}`, {
        method: 'POST', signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setConfirmCancel(false);
        setTask((value) => value && { ...value, status: updated.status, attempt: updated.attempt ?? value.attempt });
        refresh();
        onChanged(updated);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure));
    } finally {
      action.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section aria-label="编码任务详情">
    {error && <p role="alert">{error}</p>}
    {!task && !error && <p role="status">加载中…</p>}
    {task && <>
      <p>任务 {task.taskId} · Run {task.runId} · {task.status}</p>
      {task.parentRunId && <p>产研 Run {task.parentRunId}</p>}
      {task.summary && <p>{task.summary}</p>}
    </>}
    {task?.qa && <ProjectQaDetails endpoint={endpoint} qa={task.qa} editable={canResume} onReview={(updated) => {
      setTask((value) => value?.qa ? { ...value, status: updated.status, qa: { ...value.qa, canReview: false } } : value);
      refresh();
      onChanged(updated);
    }} />}
    {task?.codingVerification && <CodingVerificationDetails endpoint={endpoint} verification={task.codingVerification} />}
    <button type="button" disabled={busy} onClick={refresh}>刷新编码任务</button>
    {task && canResume && ['failed', 'blocked'].includes(task.status) &&
      <button type="button" disabled={busy} onClick={() => void mutate('resume')}>从检查点恢复</button>}
    {task && cancellable.has(task.status) && (confirmCancel ? <>
      <button type="button" disabled={busy} onClick={() => void mutate('cancel')}>确认取消编码任务</button>
      <button type="button" disabled={busy} onClick={() => setConfirmCancel(false)}>保留任务</button>
    </> : <button type="button" disabled={busy} onClick={() => setConfirmCancel(true)}>取消编码任务</button>)}
  </section>;
}

function CheckResults({ checks }: { checks: VerificationCheck[] }) {
  if (!checks.length) return null;
  return <ul>{checks.map((check) => <li key={check.name}>
    <p>{check.name} · {qaStatus[check.status]}{check.exitCode == null ? '' : ` · 退出码 ${check.exitCode}`}</p>
    {check.command && <code>{check.command}</code>}
    {check.reason && <p>{check.reason}</p>}
    {check.summary && <details><summary>查看检查输出</summary><pre className="collaboration-output-preview">{check.summary}</pre></details>}
    {check.outputTruncated && <p>检查输出已截断</p>}
  </li>)}</ul>;
}

const changeLabels = { added: '新增', modified: '修改', deleted: '删除' };

function CodingVerificationDetails({ endpoint, verification }: { endpoint: string; verification: CodingVerification }) {
  const { checks, changes, checkedAt, delivery } = verification;
  const [selectedPath, setSelectedPath] = useState<string>();
  const download = useRef<AbortController | undefined>(undefined);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  useEffect(() => () => download.current?.abort(), [endpoint]);

  async function downloadDelivery() {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setDownloading(true);
    setDownloadError('');
    try {
      await downloadCollaborationFile(`${endpoint}/files/delivery`, controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setDownloadError(messageOf(failure));
    } finally {
      if (download.current === controller) download.current = undefined;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }
  return <section className="collaboration-details" aria-label="编码验证结果">
    <h4>编码验证结果</h4>
    {checkedAt && <p><time dateTime={checkedAt}>{new Date(checkedAt).toLocaleString()}</time></p>}
    {!checks.length && <p>暂无检查结果</p>}
    <CheckResults checks={checks} />
    {delivery && <>
      <button type="button" disabled={downloading} onClick={() => void downloadDelivery()}>下载关联检查的交付 ZIP</button>
      <details><summary>交付版本与源码摘要</summary>
        <pre className="collaboration-output-preview">{delivery.artifactId}{'\n'}{delivery.filesSha256}</pre>
      </details>
      {downloadError && <p role="alert">{downloadError}</p>}
    </>}
    {changes && <section aria-label="文件变更摘要">
      <h4>文件变更摘要</h4>
      <p>根据文件路径和 SHA-256 记录。</p>
      {!changes.added.length && !changes.modified.length && !changes.deleted.length && <p>没有记录到文件变更</p>}
      {(['added', 'modified', 'deleted'] as const).map((kind) => changes[kind].length > 0 && (
        <details key={kind}>
          <summary>{changeLabels[kind]} · {changes[kind].length}</summary>
          <ul>{changes[kind].map((file) => <li key={file.path}>
            <code>{file.path}</code>
            <pre className="collaboration-output-preview">{'seedSha256' in file
              ? `原 SHA-256 ${file.seedSha256}\n当前 SHA-256 ${file.workspaceSha256}`
              : `SHA-256 ${file.sha256}`}</pre>
            <button type="button" aria-expanded={selectedPath === file.path}
              onClick={() => setSelectedPath((path) => path === file.path ? undefined : file.path)}>比较文件版本</button>
            {selectedPath === file.path && <WorkspaceFileComparison endpoint={endpoint} path={file.path} />}
          </li>)}</ul>
        </details>
      ))}
      {changes.truncated && <p>每类最多显示 100 项</p>}
    </section>}
  </section>;
}

function WorkspaceFileComparison({ endpoint, path }: { endpoint: string; path: string }) {
  const [file, setFile] = useState<FileComparison>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void requestCollaboration<FileComparison>(`${endpoint}/changes`, { params: { path }, signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setFile(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(messageOf(failure)); });
    return () => controller.abort();
  }, [endpoint, path]);

  if (error) return <p role="alert">{error}</p>;
  if (!file) return <p role="status">正在比较文件版本…</p>;
  if (file.kind === 'summary') return <p role="status">当前只能取得文件路径和哈希。</p>;
  return <section aria-label="文件行级差异">
    <p>基础产物 {file.baseId}</p>
    <p>结果产物 {file.headId}</p>
    <pre className="collaboration-output-preview">{file.lines.map((line) => {
      const sign = line.type === 'added' ? '+' : line.type === 'removed' ? '−' : ' ';
      return `${line.oldLine ?? ''}\t${line.newLine ?? ''}\t${sign} ${line.text}${line.terminated ? '' : ' [行尾无换行]'}`;
    }).join('\n')}</pre>
  </section>;
}

function ProjectQaDetails({ endpoint, qa, editable, onReview }: {
  endpoint: string;
  qa: QaReport;
  editable: boolean;
  onReview: (result: TaskDetail) => void;
}) {
  const [decision, setDecision] = useState<QaDecision>('approved');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController>();
  const reviewRequest = useRef<{ key: string; id: string }>();
  useEffect(() => () => pending.current?.abort(), [endpoint]);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await operation(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure));
    } finally {
      pending.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const comment = String(new FormData(event.currentTarget).get('comment') ?? '').trim();
    if (decision === 'rejected' && !comment) {
      setError('驳回时请填写审阅意见');
      return;
    }
    void run(async (signal) => {
      const key = JSON.stringify([decision, comment]);
      if (reviewRequest.current?.key !== key) reviewRequest.current = { id: crypto.randomUUID(), key };
      const result = await requestCollaboration<TaskDetail>(`${endpoint}/review`, {
        method: 'POST', data: { reviewId: reviewRequest.current.id, decision, comment }, signal,
      });
      if (!signal.aborted) onReview(result);
    });
  }

  return <section className="collaboration-details" aria-label="QA 验证结果">
    <h4>QA 验证结果</h4>
    <p>{qa.status ? qaStatus[qa.status] : '暂无检查结果'}</p>
    {qa.artifactVersion && <p>源码版本 {qa.artifactVersion}</p>}
    {qa.sourceAvailable && <button type="button" disabled={busy} onClick={() =>
      void run((signal) => downloadCollaborationFile(`${endpoint}/files/source`, signal))}>下载验证源码</button>}
    {qa.diagnosis && <p>{qa.diagnosis}</p>}
    <CheckResults checks={qa.checks} />
    {qa.suggestedFixes.length > 0 && <>
      <h4>修复建议</h4>
      <ul>{qa.suggestedFixes.map((fix, index) => <li key={index}>{fix}</li>)}</ul>
    </>}
    {qa.reportAvailable && <button type="button" disabled={busy} onClick={() =>
      void run((signal) => downloadCollaborationFile(`${endpoint}/files/report`, signal))}>下载 QA 报告</button>}
    {qa.logsAvailable && <button type="button" disabled={busy} onClick={() =>
      void run((signal) => downloadCollaborationFile(`${endpoint}/files/logs`, signal))}>下载检查日志</button>}
    {qa.review && <p>QA 审阅{qa.review.decision === 'approved' ? '已批准' : '已驳回'} · {qa.review.reviewerUserId}
      {' · '}<time dateTime={qa.review.reviewedAt}>{new Date(qa.review.reviewedAt).toLocaleString()}</time>
      {qa.review.comment && <> · {qa.review.comment}</>}
    </p>}
    {error && <p role="alert">{error}</p>}
    {editable && qa.canReview && <form className="collaboration-form" aria-label="QA 审阅" onSubmit={submit}>
      <label>审阅结果<select value={decision} disabled={busy} onChange={(event) => setDecision(event.target.value === 'rejected' ? 'rejected' : 'approved')}>
        <option value="approved">批准</option>
        <option value="rejected">驳回</option>
      </select></label>
      <label>审阅意见<textarea name="comment" rows={3} maxLength={2000} required={decision === 'rejected'} disabled={busy} /></label>
      <button type="submit" className="collaboration-primary" disabled={busy}>提交 QA 审阅</button>
    </form>}
  </section>;
}
