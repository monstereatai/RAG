import React from 'react';
import { Input, Select } from 'antd';
import {
  getArtifactShares,
  revokeArtifactShare,
  type ArtifactShare,
  type ConversationAttachment,
  type GeneratedArtifact,
} from '../service';
import {
  canDownloadWorkspaceFile,
  downloadWorkspaceFile,
  type WorkspaceFile,
  useWorkspaceData,
} from './workspace-data';
import type { WorkbenchTask } from './workbench-tasks';
import { ArtifactPreview } from './artifact-preview';
import { WorkbenchState } from './workbench-state';
import styles from './workspace-panel.module.less';

export type WorkspaceTab = 'files' | 'preview' | 'changes' | 'execution';
export type WorkspaceSourceFilter = 'all' | WorkspaceFile['source'];
export type WorkspaceFileSort = 'newest' | 'oldest' | 'name';

export interface WorkspaceViewState {
  activeTab: WorkspaceTab;
  selectedFileKey?: string;
  fileQuery?: string;
  sourceFilter?: WorkspaceSourceFilter;
  fileSort?: WorkspaceFileSort;
}

export function filterWorkspaceFiles(
  files: WorkspaceFile[],
  options: {
    query?: string;
    source?: WorkspaceSourceFilter;
    sort?: WorkspaceFileSort;
  } = {},
) {
  const query = options.query?.trim().toLocaleLowerCase() ?? '';
  const source = options.source ?? 'all';
  const sort = options.sort ?? 'newest';
  const filtered = files.filter((file) => {
    if (source !== 'all' && file.source !== source) return false;
    if (!query) return true;
    return `${file.title} ${file.filename}`.toLocaleLowerCase().includes(query);
  });

  return filtered.sort((left, right) => {
    if (sort === 'name') {
      const leftName = left.filename.toLocaleLowerCase();
      const rightName = right.filename.toLocaleLowerCase();
      return leftName < rightName ? -1 : leftName > rightName ? 1 : 0;
    }
    const difference =
      new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
    return sort === 'oldest' ? difference : -difference;
  });
}

export interface WorkspacePanelProps {
  threadId?: string;
  attachments: ConversationAttachment[];
  isWorkflow?: boolean;
  refreshKey?: number;
  cacheScope?: string;
  mountExecutionPanel?: boolean;
  workflowLookupFailed?: boolean;
  executionPanel?: React.ReactNode;
  onShareArtifact?: (artifact: GeneratedArtifact) => void;
  onArtifactsChange?: (threadId: string, artifacts: GeneratedArtifact[]) => void;
  onFilesChange?: (threadId: string, files: WorkspaceFile[]) => void;
  searchSelection?: WorkspaceSearchSelection;
  onSearchSelectionConsumed?: (requestId: number) => void;
  viewState?: WorkspaceViewState;
  onViewStateChange?: (state: WorkspaceViewState) => void;
  activeTask?: WorkbenchTask;
  activeTaskKey?: string;
}

export interface WorkspaceSearchSelection {
  requestId: number;
  threadId: string;
  tab: 'preview' | 'execution';
  fileKey?: string;
  taskKey?: string;
}

const TAB_LABELS: Array<{ key: WorkspaceTab; label: string }> = [
  { key: 'files', label: '文件' },
  { key: 'preview', label: '预览' },
  { key: 'changes', label: '变更' },
  { key: 'execution', label: '执行' },
];

const statusLabels: Record<string, string> = {
  queued: '排队中',
  generating: '生成中',
  ready: '已就绪',
  failed: '失败',
  uploading: '上传中',
  error: '上传失败',
};

function formatBytes(size: number) {
  if (!Number.isFinite(size) || size <= 0) return '大小未知';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileTypeLabel(filename: string, mimeType?: string | null) {
  const name = filename.toLocaleLowerCase();
  const mime = (mimeType ?? '').toLocaleLowerCase();
  if (mime.startsWith('image/')) return 'IMG';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'PDF';
  if (name.endsWith('.md') || mime.includes('markdown')) return 'MD';
  if (/\.(js|jsx|ts|tsx|json|css|html|xml|py|go|java|sql|ya?ml)$/.test(name)) {
    return 'CODE';
  }
  return 'FILE';
}

function getShareStatus(share: ArtifactShare) {
  if (share.revokedAt) return '已撤销';
  if (share.expiresAt && Date.parse(share.expiresAt) <= Date.now()) return '已过期';
  if (share.maxDownloads !== null && share.maxDownloads !== undefined && share.downloadCount >= share.maxDownloads) {
    return '已达下载上限';
  }
  return '有效';
}

function getTaskDiffSummary(task?: WorkbenchTask) {
  const verification = task?.verification;
  if (!verification || !('diff' in verification)) return undefined;
  return [
    ...verification.diff.added.map((item) => ({ path: item.path, hash: item.sha256, change: '新增' })),
    ...verification.diff.modified.map((item) => ({
      path: item.path,
      hash: `${item.seedSha256} → ${item.workspaceSha256}`,
      change: '修改',
    })),
    ...verification.diff.deleted.map((item) => ({ path: item.path, hash: item.sha256, change: '删除' })),
  ];
}

function artifactForFile(file: WorkspaceFile | undefined) {
  return file?.source === 'qa-artifact' ? file.qaArtifact : undefined;
}

export function WorkspacePanel({
  threadId,
  attachments,
  isWorkflow = false,
  refreshKey = 0,
  mountExecutionPanel = false,
  cacheScope,
  workflowLookupFailed = false,
  executionPanel,
  onShareArtifact,
  onArtifactsChange,
  onFilesChange,
  searchSelection,
  onSearchSelectionConsumed,
  viewState,
  onViewStateChange,
  activeTask,
  activeTaskKey,
}: WorkspacePanelProps) {
  const [localViewState, setLocalViewState] = React.useState<WorkspaceViewState>({
    activeTab: 'files',
  });
  const currentViewState = viewState ?? localViewState;
  const requestedActiveTab = currentViewState.activeTab;
  const selectedKey = currentViewState.selectedFileKey;
  const fileQuery = currentViewState.fileQuery ?? '';
  const sourceFilter = currentViewState.sourceFilter ?? 'all';
  const fileSort = currentViewState.fileSort ?? 'newest';
  const taskDiffSummary = getTaskDiffSummary(activeTask);
  const [downloadError, setDownloadError] = React.useState<string>();
  const downloadController = React.useRef<AbortController | undefined>(undefined);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [selectionNotice, setSelectionNotice] = React.useState<string>();
  const [shareArtifact, setShareArtifact] = React.useState<GeneratedArtifact>();
  const [artifactShares, setArtifactShares] = React.useState<ArtifactShare[]>([]);
  const [shareLoading, setShareLoading] = React.useState(false);
  const [shareError, setShareError] = React.useState<string>();
  const [pendingRevokeShareId, setPendingRevokeShareId] = React.useState<string>();
  const shareRequestVersion = React.useRef(0);
  const consumedSearchRequestId = React.useRef<number | undefined>(undefined);
  const data = useWorkspaceData(
    threadId,
    attachments,
    isWorkflow,
    refreshKey + reloadKey,
    cacheScope,
  );
  const taskArtifactIds = activeTask
    ? [
        activeTask.artifactId,
        activeTask.outputArtifactId ?? undefined,
        activeTask.verification && 'artifactId' in activeTask.verification
          ? activeTask.verification.artifactId
          : undefined,
        activeTask.verification && 'logsArtifactId' in activeTask.verification
          ? activeTask.verification.logsArtifactId ?? undefined
          : undefined,
      ].filter((id): id is string => Boolean(id))
    : [];
  const taskScopeRequested = Boolean(activeTaskKey || activeTask);
  const taskDataPending = Boolean(activeTaskKey && !activeTask);
  const scopedFiles = taskScopeRequested
    ? activeTask
      ? data.files.filter(
        (file) => file.taskId === activeTask.id || taskArtifactIds.includes(file.id),
      )
      : []
    : data.files;
  const selectedFile = scopedFiles.find((file) => file.key === selectedKey);
  const availableTabs = TAB_LABELS.filter((tab) => {
    if (tab.key === 'files') return true;
    if (tab.key === 'preview') return Boolean(selectedFile);
    if (tab.key === 'changes') return taskDiffSummary !== undefined;
    return Boolean(executionPanel);
  });
  const activeTab = availableTabs.some((tab) => tab.key === requestedActiveTab)
    ? requestedActiveTab
    : 'files';
  const visibleFiles = React.useMemo(
    () => filterWorkspaceFiles(scopedFiles, { query: fileQuery, source: sourceFilter, sort: fileSort }),
    [fileQuery, fileSort, scopedFiles, sourceFilter],
  );

  React.useEffect(() => {
    if (viewState) return;
    setLocalViewState({ activeTab: 'files' });
    setDownloadError(undefined);
  }, [threadId, viewState]);

  React.useEffect(() => {
    const version = ++shareRequestVersion.current;
    setShareArtifact(undefined);
    setArtifactShares([]);
    setShareLoading(false);
    setPendingRevokeShareId(undefined);
    setShareError(undefined);
    return () => {
      if (shareRequestVersion.current === version) shareRequestVersion.current += 1;
    };
  }, [activeTask?.id, threadId]);

  React.useEffect(
    () => () => downloadController.current?.abort(),
    [activeTask?.id, threadId],
  );

  React.useEffect(() => {
    if (taskDataPending) return;
    if (!selectedKey || scopedFiles.some((file) => file.key === selectedKey)) return;
    const next = { ...currentViewState, selectedFileKey: undefined };
    if (!viewState) setLocalViewState(next);
    onViewStateChange?.(next);
  }, [currentViewState, onViewStateChange, scopedFiles, selectedKey, taskDataPending, viewState]);

  React.useEffect(() => {
    if (
      activeTab === requestedActiveTab ||
      taskDataPending ||
      data.threadId !== (threadId ?? '') ||
      data.loading
    ) return;
    updateViewState({ activeTab: 'files' });
  }, [activeTab, data.loading, data.threadId, requestedActiveTab, taskDataPending, threadId]);

  React.useEffect(() => {
    if (!threadId || data.threadId !== threadId || data.loading || data.error) {
      return;
    }
    onArtifactsChange?.(threadId, data.qaArtifacts);
  }, [data.error, data.loading, data.qaArtifacts, data.threadId, onArtifactsChange, threadId]);

  React.useEffect(() => {
    if (!threadId || data.threadId !== threadId || data.loading || data.error) {
      return;
    }
    onFilesChange?.(threadId, data.files);
  }, [data.error, data.files, data.loading, data.threadId, onFilesChange, threadId]);

  React.useEffect(() => {
    if (!searchSelection || searchSelection.threadId !== threadId) return;
    if (consumedSearchRequestId.current === searchSelection.requestId) return;
    if (searchSelection.fileKey) {
      if (taskDataPending || data.threadId !== threadId || data.loading) return;
      const file = scopedFiles.find((item) => item.key === searchSelection.fileKey);
      if (!file) {
        setSelectionNotice(
          data.error
            ? '文件列表刷新失败，暂时无法定位此搜索结果。'
            : '搜索结果已不在当前工作区，文件列表已更新。',
        );
        consumedSearchRequestId.current = searchSelection.requestId;
        onSearchSelectionConsumed?.(searchSelection.requestId);
        return;
      }
      updateViewState({ selectedFileKey: file.key, activeTab: 'preview' });
      consumedSearchRequestId.current = searchSelection.requestId;
      onSearchSelectionConsumed?.(searchSelection.requestId);
    } else {
      if (currentViewState.activeTab !== searchSelection.tab) {
        updateViewState({ activeTab: searchSelection.tab });
      }
      consumedSearchRequestId.current = searchSelection.requestId;
      return;
    }
  }, [
    data.error,
    data.loading,
    data.threadId,
    currentViewState.activeTab,
    onSearchSelectionConsumed,
    scopedFiles,
    searchSelection,
    taskDataPending,
    threadId,
  ]);

  const updateViewState = (patch: Partial<WorkspaceViewState>) => {
    const next = { ...currentViewState, ...patch };
    if (!viewState) setLocalViewState(next);
    onViewStateChange?.(next);
  };

  const selectFile = (file: WorkspaceFile) => {
    updateViewState({ selectedFileKey: file.key, activeTab: 'preview' });
    setDownloadError(undefined);
    setSelectionNotice(undefined);
  };

  const handleDownload = async (file: WorkspaceFile) => {
    downloadController.current?.abort();
    const controller = new AbortController();
    downloadController.current = controller;
    try {
      setDownloadError(undefined);
      await downloadWorkspaceFile(file, controller.signal);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setDownloadError(
          error instanceof Error ? error.message : '下载失败，请重试',
        );
      }
    } finally {
      if (downloadController.current === controller) downloadController.current = undefined;
    }
  };

  const loadArtifactShares = async (artifact: GeneratedArtifact) => {
    const version = ++shareRequestVersion.current;
    setShareArtifact(artifact);
    setShareLoading(true);
    setShareError(undefined);
    setPendingRevokeShareId(undefined);
    try {
      const response = await getArtifactShares(artifact.id);
      if (shareRequestVersion.current !== version) return;
      if (!response.available) throw new Error(response.error || '分享列表接口暂不可用');
      setArtifactShares(response.data ?? []);
    } catch (cause) {
      if (shareRequestVersion.current !== version) return;
      setArtifactShares([]);
      setShareError(cause instanceof Error ? cause.message : '分享列表加载失败');
    } finally {
      if (shareRequestVersion.current === version) setShareLoading(false);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    if (!shareArtifact) return;
    const version = ++shareRequestVersion.current;
    setShareLoading(true);
    setShareError(undefined);
    try {
      const response = await revokeArtifactShare(shareArtifact.id, shareId);
      if (shareRequestVersion.current !== version) return;
      if (!response.available) throw new Error(response.error || '撤销分享失败');
      setArtifactShares((current) =>
        current.map((share) => (share.id === shareId ? response.data : share)),
      );
      setPendingRevokeShareId(undefined);
    } catch (cause) {
      if (shareRequestVersion.current !== version) return;
      setShareError(cause instanceof Error ? cause.message : '撤销分享失败');
    } finally {
      if (shareRequestVersion.current === version) setShareLoading(false);
    }
  };

  const copyShareLink = async (share: ArtifactShare) => {
    if (!share.token) return;
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/shared/artifacts/${encodeURIComponent(share.token)}`,
      );
    } catch {
      setShareError('复制分享链接失败，请检查剪贴板权限。');
    }
  };

  return (
    <div className={styles.workspace}>
      <div aria-label="工作区标签" className={styles.tabs} role="tablist">
        {availableTabs.map((tab) => (
          <button
            aria-selected={activeTab === tab.key}
            className={styles.tab}
            id={`workspace-tab-${tab.key}`}
            key={tab.key}
            onClick={() => updateViewState({ activeTab: tab.key })}
            role="tab"
            type="button"
          >
            {tab.label}
          </button>
        ))}
        <button
          aria-label="刷新工作区文件"
          className={styles.refreshButton}
          onClick={() => setReloadKey((current) => current + 1)}
          type="button"
        >
          刷新
        </button>
      </div>

      {activeTab === 'files' && (
        <section
          aria-labelledby="workspace-tab-files"
          className={styles.tabPanel}
          role="tabpanel"
        >
          {shareArtifact && (
            <section aria-label={`${shareArtifact.filename} 分享列表`} className={styles.shareManager}>
              <div className={styles.shareHeading}>
                <strong>分享链接：{shareArtifact.filename}</strong>
                <button
                  disabled={shareLoading}
                  onClick={() => void loadArtifactShares(shareArtifact)}
                  type="button"
                >
                  刷新列表
                </button>
                <button onClick={() => setShareArtifact(undefined)} type="button">关闭</button>
              </div>
              {shareLoading ? (
                <p>正在读取分享状态…</p>
              ) : artifactShares.length === 0 ? (
                <p>没有后端返回的分享记录。</p>
              ) : (
                <ul>
                  {artifactShares.map((share) => {
                    const shareUrl = share.token
                      ? `${window.location.origin}/shared/artifacts/${encodeURIComponent(share.token)}`
                      : undefined;
                    const shareStatus = getShareStatus(share);
                    return (
                      <li key={share.id}>
                        <div>
                          <strong>{share.visibility === 'external' ? '外部分享' : '内部分享'} · {shareStatus}</strong>
                          <small>
                            {share.expiresAt ? `有效期至 ${share.expiresAt}` : '未返回过期时间'}
                            {' · '}
                            已下载 {share.downloadCount}
                            {share.maxDownloads !== null && share.maxDownloads !== undefined
                              ? ` / ${share.maxDownloads}`
                              : ''}
                          </small>
                          {share.revokedAt && <small>撤销于 {share.revokedAt}</small>}
                        </div>
                        {shareUrl && (
                          <div className={styles.shareLinkActions}>
                            <a href={shareUrl} rel="noreferrer" target="_blank">打开链接</a>
                            <button onClick={() => void copyShareLink(share)} type="button">复制链接</button>
                          </div>
                        )}
                        {shareStatus === '有效' && (
                          pendingRevokeShareId === share.id ? (
                            <div className={styles.revokePrompt}>
                              <span>确认撤销这条分享链接？</span>
                              <button disabled={shareLoading} onClick={() => void handleRevokeShare(share.id)} type="button">确认撤销</button>
                              <button onClick={() => setPendingRevokeShareId(undefined)} type="button">取消</button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setPendingRevokeShareId(share.id)}
                              type="button"
                            >
                              撤销分享
                            </button>
                          )
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {shareError && <p className={styles.error}>{shareError}</p>}
            </section>
          )}
          {data.loading && scopedFiles.length === 0 ? (
            <WorkbenchState kind="loading" title="正在加载当前会话文件…" />
          ) : taskDataPending ? (
            <WorkbenchState
              detail="任务返回后只显示可确认归属的关联文件。"
              kind="loading"
              title="正在加载所选任务数据，暂不展示会话级文件"
            />
          ) : activeTask && scopedFiles.length === 0 ? (
            <WorkbenchState
              detail="当前任务与工作区文件缺少可匹配的关联 ID。"
              kind="empty"
              title="该任务没有可确认归属的文件"
            />
          ) : data.files.length === 0 ? (
            <WorkbenchState
              kind="empty"
              title={
                threadId
                  ? '当前会话暂无附件或产物'
                  : '选择或创建会话后，这里会显示关联文件'
              }
            />
          ) : (
            <>
              <div className={styles.fileControls}>
                <Input
                  aria-label="搜索当前会话文件"
                  onChange={(event) => updateViewState({ fileQuery: event.target.value })}
                  placeholder="搜索文件名"
                  value={fileQuery}
                />
                <Select
                  aria-label="按文件来源筛选"
                  onChange={(value) => updateViewState({ sourceFilter: value })}
                  options={[
                    { label: '全部来源', value: 'all' },
                    { label: '会话附件', value: 'attachment' },
                    { label: 'QA 产物', value: 'qa-artifact' },
                    { label: 'Workflow 产物', value: 'production-artifact' },
                  ]}
                  value={sourceFilter}
                />
                <Select
                  aria-label="文件排序方式"
                  onChange={(value) => updateViewState({ fileSort: value })}
                  options={[
                    { label: '最新在前', value: 'newest' },
                    { label: '最早在前', value: 'oldest' },
                    { label: '名称排序', value: 'name' },
                  ]}
                  value={fileSort}
                />
              </div>
              {visibleFiles.length === 0 ? (
                <div className={styles.empty}>没有符合筛选条件的文件。</div>
              ) : (
                <div className={styles.fileList}>
                  {visibleFiles.map((file) => (
                <article className={styles.fileItem} key={file.key}>
                  <button
                    className={`${styles.fileSelect}${selectedKey === file.key ? ` ${styles.selected}` : ''}`}
                    onClick={() => selectFile(file)}
                    title={file.filename}
                    type="button"
                  >
                    <span className={styles.fileType}>{getFileTypeLabel(file.filename, file.mimeType)}</span>
                    <strong>{file.title}</strong>
                    <span>{file.status ? statusLabels[file.status] ?? file.status : '文件'}</span>
                    <small>{formatBytes(file.size)}</small>
                    <small>{file.sourcePath ?? file.filename}</small>
                    {file.revision && <small>版本 {file.revision}</small>}
                    {file.source === 'production-artifact' && !file.revision && <small>后端未返回版本号</small>}
                    {file.createdAt && <small>创建于 {file.createdAt}</small>}
                    {file.updatedAt && <small>更新于 {file.updatedAt}</small>}
                  </button>
                  <div className={styles.fileActions}>
                    {canDownloadWorkspaceFile(file) && (
                      <button
                        aria-label={`下载 ${file.filename}`}
                        className={styles.actionButton}
                        onClick={() => void handleDownload(file)}
                        type="button"
                      >
                        下载
                      </button>
                    )}
                    {artifactForFile(file) && onShareArtifact && (
                      <button
                        aria-label={`分享 ${file.filename}`}
                        className={styles.actionButton}
                        onClick={() => {
                          const artifact = artifactForFile(file);
                          if (artifact) onShareArtifact?.(artifact);
                        }}
                        type="button"
                      >
                        分享
                      </button>
                    )}
                    {artifactForFile(file) && (
                      <button
                        aria-label={`管理分享 ${file.filename}`}
                        className={styles.actionButton}
                        onClick={() => {
                          const artifact = artifactForFile(file);
                          if (artifact) void loadArtifactShares(artifact);
                        }}
                        type="button"
                      >
                        管理分享
                      </button>
                    )}
                  </div>
                </article>
                  ))}
                </div>
              )}
            </>
          )}
          {data.error && <p className={styles.error}>{data.error}</p>}
          {selectionNotice && <p className={styles.error}>{selectionNotice}</p>}
          {downloadError && <p className={styles.error}>{downloadError}</p>}
        </section>
      )}

      {activeTab === 'preview' && (
        <section
          aria-labelledby="workspace-tab-preview"
          className={styles.tabPanel}
          role="tabpanel"
        >
          <ArtifactPreview
            file={selectedFile}
            onDownload={
              selectedFile && canDownloadWorkspaceFile(selectedFile)
                ? () => void handleDownload(selectedFile)
                : undefined
            }
          />
          {downloadError && <p className={styles.error}>{downloadError}</p>}
        </section>
      )}

      {activeTab === 'changes' && (
        <section
          aria-labelledby="workspace-tab-changes"
          className={styles.tabPanel}
          role="tabpanel"
        >
          <div className={styles.changeSummary}>
            {taskDiffSummary !== undefined ? (
              <>
                <strong>文件变更摘要</strong>
                <p>后端仅提供路径和哈希信息，当前数据不支持行级 Diff。</p>
                {taskDiffSummary.length ? (
                  <ul>
                    {taskDiffSummary.map((item) => (
                      <li key={`${item.change}:${item.path}`}>
                        <span>{item.change}</span>
                        <code>{item.path}</code>
                        <small>{item.hash}</small>
                        {scopedFiles.find((file) => (file.sourcePath ?? file.filename) === item.path) && (
                          <button
                            onClick={() => {
                              const file = scopedFiles.find(
                                (candidate) => (candidate.sourcePath ?? candidate.filename) === item.path,
                              );
                              if (file) selectFile(file);
                            }}
                            type="button"
                          >
                            打开文件
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>后端没有返回文件变更记录。</p>
                )}
              </>
            ) : (
              <div className={styles.empty}>
                {activeTask
                  ? '当前任务没有提供真实的文件变更记录。'
                  : selectedFile
                    ? `当前产物${selectedFile.revision ? `版本 ${selectedFile.revision}` : '未返回版本号'}；后端没有提供版本历史或版本差异记录。`
                    : '当前接口没有为所选文件提供真实版本差异。'}
              </div>
            )}
          </div>
        </section>
      )}

      {(activeTab === 'execution' || (mountExecutionPanel && executionPanel)) && (
        <section
          aria-labelledby="workspace-tab-execution"
          className={styles.tabPanel}
          hidden={activeTab !== 'execution'}
          role="tabpanel"
        >
          {executionPanel ?? (
            <div className={styles.empty}>当前会话没有可展示的 Agent 任务。</div>
          )}
        </section>
      )}

      {workflowLookupFailed && (
        <p className={styles.error}>无法确认当前会话关联的产研工作流。</p>
      )}
      {data.error && activeTab !== 'files' && (
        <p className={styles.error}>{data.error}</p>
      )}
    </div>
  );
}
