import React from 'react';
import { AssistantMarkdown } from '@/components/AssistantMarkdown';
import {
  canDownloadWorkspaceFile,
  loadWorkspacePreviewBlob,
  loadWorkspacePreviewContent,
  type WorkspaceFile,
} from './workspace-data';
import styles from './workspace-panel.module.less';

type PreviewKind = 'markdown' | 'text' | 'code' | 'image' | 'pdf' | 'unsupported';

function getPreviewKind(file: WorkspaceFile): PreviewKind {
  const name = file.filename.toLowerCase();
  const mime = (file.mimeType ?? '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (mime.includes('markdown') || name.endsWith('.md') || name.endsWith('.mdx')) {
    return 'markdown';
  }
  if (
    mime.startsWith('text/') ||
    ['.txt', '.log', '.csv'].some((extension) => name.endsWith(extension))
  ) {
    return 'text';
  }
  if (
    ['.js', '.jsx', '.ts', '.tsx', '.json', '.css', '.html', '.xml', '.py', '.go', '.java', '.sql', '.yaml', '.yml'].some(
      (extension) => name.endsWith(extension),
    )
  ) {
    return 'code';
  }
  return 'unsupported';
}

export interface ArtifactPreviewProps {
  file?: WorkspaceFile;
  onDownload?: () => void;
}

export function ArtifactPreview({ file, onDownload }: ArtifactPreviewProps) {
  const [content, setContent] = React.useState('');
  const [blobUrl, setBlobUrl] = React.useState<string>();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string>();
  const [retryKey, setRetryKey] = React.useState(0);
  const previewKind = file ? getPreviewKind(file) : 'unsupported';

  React.useEffect(() => {
    let active = true;
    let nextUrl: string | undefined;
    setContent('');
    setBlobUrl(undefined);
    setError(undefined);
    if (!file || previewKind === 'unsupported' || file.status === 'failed') {
      setLoading(false);
      return;
    }

    setLoading(true);
    const load = async () => {
      try {
        if (previewKind === 'image' || previewKind === 'pdf') {
          const blob = await loadWorkspacePreviewBlob(file);
          if (!active) return;
          nextUrl = URL.createObjectURL(blob);
          setBlobUrl(nextUrl);
        } else {
          const value = await loadWorkspacePreviewContent(file);
          if (!active) return;
          setContent(value);
        }
      } catch (cause) {
        if (active) {
          setError(cause instanceof Error ? cause.message : '文件预览加载失败');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();

    return () => {
      active = false;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [file, previewKind, retryKey]);

  if (!file) {
    return <div className={styles.empty}>先从文件列表选择一个文件</div>;
  }

  if (file.status === 'queued' || file.status === 'generating' || file.status === 'uploading') {
    return <div className={styles.empty}>文件正在准备，完成后可预览。</div>;
  }

  if (file.status === 'failed' || file.status === 'error') {
    return (
      <div className={styles.empty}>
        <div>
          <strong>{file.errorMessage || '该文件未能生成或上传'}</strong>
          {onDownload && <button onClick={onDownload} type="button">下载文件</button>}
        </div>
      </div>
    );
  }

  if (loading) return <div className={styles.empty}>正在加载预览…</div>;

  if (error) {
    return (
      <div className={styles.empty}>
        <div>
          <strong>{error}</strong>
          <button onClick={() => setRetryKey((current) => current + 1)} type="button">
            重试
          </button>
          {onDownload && <button onClick={onDownload} type="button">下载文件</button>}
        </div>
      </div>
    );
  }

  if (previewKind === 'unsupported') {
    return (
      <div className={styles.empty}>
        <div>
          <strong>{file.filename}</strong>
          <p>{file.mimeType || '未知文件类型'} · {file.size > 0 ? `${file.size} bytes` : '大小未知'}</p>
          <p>此格式不支持在线预览，可以下载后打开。</p>
          {canDownloadWorkspaceFile(file) && onDownload && (
            <button onClick={onDownload} type="button">下载文件</button>
          )}
        </div>
      </div>
    );
  }

  if (previewKind === 'image') {
    return blobUrl ? (
      <img alt={file.title} className={styles.imagePreview} src={blobUrl} />
    ) : (
      <div className={styles.empty}>图片预览不可用。</div>
    );
  }

  if (previewKind === 'pdf') {
    return blobUrl ? (
      <iframe
        className={styles.pdfPreview}
        sandbox=""
        src={blobUrl}
        title={`${file.title} PDF 预览`}
      />
    ) : (
      <div className={styles.empty}>浏览器无法预览此 PDF，请下载文件。</div>
    );
  }

  if (previewKind === 'markdown') {
    return <AssistantMarkdown content={content} status="done" />;
  }

  return <pre className={styles.textPreview}>{content || '文件内容为空。'}</pre>;
}
