import React from 'react';
import { Input, Select } from 'antd';
import type { ConversationAttachment, GeneratedArtifact } from '../service';
import {
  canDownloadWorkspaceFile,
  downloadWorkspaceFile,
  type WorkspaceFile,
  useWorkspaceData,
} from './workspace-data';
import { ArtifactPreview } from './artifact-preview';
import styles from './workspace-panel.module.less';

type WorkspaceTab = 'files' | 'preview' | 'changes' | 'execution';
type WorkspaceSourceFilter = 'all' | WorkspaceFile['source'];
type WorkspaceFileSort = 'newest' | 'oldest' | 'name';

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
  mountExecutionPanel?: boolean;
  executionPanel?: React.ReactNode;
  onShareArtifact?: (artifact: GeneratedArtifact) => void;
  onArtifactsChange?: (threadId: string, artifacts: GeneratedArtifact[]) => void;
  onFilesChange?: (threadId: string, files: WorkspaceFile[]) => void;
  searchSelection?: WorkspaceSearchSelection;
}

export interface WorkspaceSearchSelection {
  requestId: number;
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

function artifactForFile(file: WorkspaceFile | undefined) {
  return file?.source === 'qa-artifact' ? file.qaArtifact : undefined;
}

export function WorkspacePanel({
  threadId,
  attachments,
  isWorkflow = false,
  refreshKey = 0,
  mountExecutionPanel = false,
  executionPanel,
  onShareArtifact,
  onArtifactsChange,
  onFilesChange,
  searchSelection,
}: WorkspacePanelProps) {
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>('files');
  const [selectedKey, setSelectedKey] = React.useState<string>();
  const [downloadError, setDownloadError] = React.useState<string>();
  const [reloadKey, setReloadKey] = React.useState(0);
  const [fileQuery, setFileQuery] = React.useState('');
  const [sourceFilter, setSourceFilter] = React.useState<WorkspaceSourceFilter>('all');
  const [fileSort, setFileSort] = React.useState<WorkspaceFileSort>('newest');
  const data = useWorkspaceData(
    threadId,
    attachments,
    isWorkflow,
    refreshKey + reloadKey,
  );
  const selectedFile = data.files.find((file) => file.key === selectedKey);
  const visibleFiles = React.useMemo(
    () => filterWorkspaceFiles(data.files, { query: fileQuery, source: sourceFilter, sort: fileSort }),
    [data.files, fileQuery, fileSort, sourceFilter],
  );

  React.useEffect(() => {
    setSelectedKey(undefined);
    setActiveTab('files');
    setDownloadError(undefined);
  }, [threadId]);

  React.useEffect(() => {
    if (selectedKey && data.files.some((file) => file.key === selectedKey)) return;
    setSelectedKey(undefined);
  }, [data.files, selectedKey]);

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
    if (!searchSelection) return;
    if (searchSelection.fileKey) {
      const file = data.files.find((item) => item.key === searchSelection.fileKey);
      if (!file) return;
      setSelectedKey(file.key);
    }
    setActiveTab(searchSelection.tab);
  }, [data.files, searchSelection]);

  const selectFile = (file: WorkspaceFile) => {
    setSelectedKey(file.key);
    setActiveTab('preview');
    setDownloadError(undefined);
  };

  const handleDownload = async (file: WorkspaceFile) => {
    try {
      setDownloadError(undefined);
      await downloadWorkspaceFile(file);
    } catch (error) {
      setDownloadError(
        error instanceof Error ? error.message : '下载失败，请重试',
      );
    }
  };

  return (
    <div className={styles.workspace}>
      <div aria-label="工作区标签" className={styles.tabs} role="tablist">
        {TAB_LABELS.map((tab) => (
          <button
            aria-selected={activeTab === tab.key}
            className={styles.tab}
            id={`workspace-tab-${tab.key}`}
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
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
          {data.loading && data.files.length === 0 ? (
            <div className={styles.empty}>正在加载当前会话文件…</div>
          ) : data.files.length === 0 ? (
            <div className={styles.empty}>
              {threadId ? '当前会话暂无附件或产物' : '选择或创建会话后，这里会显示关联文件'}
            </div>
          ) : (
            <>
              <div className={styles.fileControls}>
                <Input
                  aria-label="搜索当前会话文件"
                  onChange={(event) => setFileQuery(event.target.value)}
                  placeholder="搜索文件名"
                  value={fileQuery}
                />
                <Select
                  aria-label="按文件来源筛选"
                  onChange={setSourceFilter}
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
                  onChange={setFileSort}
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
                    <strong>{file.title}</strong>
                    <span>{file.status ? statusLabels[file.status] ?? file.status : '文件'}</span>
                    <small>{formatBytes(file.size)}</small>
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
                  </div>
                </article>
                  ))}
                </div>
              )}
            </>
          )}
          {data.error && <p className={styles.error}>{data.error}</p>}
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
          <div className={styles.empty}>
            当前接口没有为所选文件提供真实版本差异。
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

      {data.error && activeTab !== 'files' && (
        <p className={styles.error}>{data.error}</p>
      )}
    </div>
  );
}
