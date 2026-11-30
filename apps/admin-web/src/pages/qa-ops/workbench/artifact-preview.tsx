import React from 'react';
import hljs from 'highlight.js/lib/core';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { AssistantMarkdown } from '@/components/AssistantMarkdown';
import { listParsedAttachmentSections } from './parsed-attachment-sections';
import {
  canDownloadWorkspaceFile,
  invalidateWorkspacePreviewCache,
  loadWorkspacePreviewBlob,
  loadWorkspacePreviewContent,
  workspacePreviewKey,
  type WorkspaceFile,
} from './workspace-data';
import { WorkbenchState } from './workbench-state';
import styles from './workspace-panel.module.less';

hljs.registerLanguage('css', css);
hljs.registerLanguage('go', go);
hljs.registerLanguage('java', java);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('python', python);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);

type PreviewKind = 'markdown' | 'text' | 'code' | 'image' | 'pdf' | 'unsupported';
const MAX_PREVIEW_LENGTH = 200_000;
const MAX_INLINE_ARTIFACT_BYTES = 8 * 1024 * 1024;

function getCodeLanguage(filename: string) {
  const extension = filename.toLocaleLowerCase().split('.').pop();
  const languages: Record<string, string> = {
    css: 'css',
    go: 'go',
    html: 'xml',
    java: 'java',
    js: 'javascript',
    jsx: 'javascript',
    json: 'json',
    py: 'python',
    sql: 'sql',
    ts: 'typescript',
    tsx: 'typescript',
    xml: 'xml',
    yaml: 'yaml',
    yml: 'yaml',
  };
  return extension ? languages[extension] : undefined;
}

interface HighlightNode {
  className?: string;
  key?: string;
  children: Array<HighlightNode | string>;
}

function decodeHighlightedText(value: string) {
  const entities: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#x27;': "'",
  };
  return value.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => entities[entity] ?? entity);
}

function renderHighlightedLine(markup: string): React.ReactNode {
  const root: HighlightNode = { children: [] };
  const stack = [root];
  let nodeIndex = 0;
  const tokenPattern = /<span class="([^"]+)">|<\/span>|&(?:amp|lt|gt|quot|#x27);|[^<&]+|</g;

  for (const match of markup.matchAll(tokenPattern)) {
    const token = match[0];
    const className = match[1];
    const current = stack[stack.length - 1];
    if (!current) continue;
    if (className) {
      const node: HighlightNode = {
        key: `token-${nodeIndex++}`,
        className: className
          .split(/\s+/)
          .filter((name) => /^[\w-]+$/.test(name))
          .join(' '),
        children: [],
      };
      current.children.push(node);
      stack.push(node);
    } else if (token === '</span>') {
      if (stack.length > 1) stack.pop();
    } else {
      current.children.push(decodeHighlightedText(token));
    }
  }

  const renderNodes = (nodes: Array<HighlightNode | string>): React.ReactNode =>
    nodes.map((node) =>
      typeof node === 'string' ? (
        node
      ) : (
        <span className={node.className} key={node.key}>
          {renderNodes(node.children)}
        </span>
      ),
    );

  return renderNodes(root.children);
}

function highlightLine(line: string, language?: string): React.ReactNode {
  if (!language) return line;
  try {
    return renderHighlightedLine(
      hljs.highlight(line, { language, ignoreIllegals: true }).value,
    );
  } catch {
    return line;
  }
}

function getPreviewKind(file: WorkspaceFile): PreviewKind {
  const name = file.filename.toLowerCase();
  const mime = (file.mimeType ?? '').toLowerCase();
  if (file.source === 'attachment' && file.contentSource === 'parsed-content') {
    if (mime.includes('markdown') || name.endsWith('.md') || name.endsWith('.mdx')) {
      return 'markdown';
    }
    return 'text';
  }
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (mime.includes('markdown') || name.endsWith('.md') || name.endsWith('.mdx')) {
    return 'markdown';
  }
  if (
    ['.js', '.jsx', '.ts', '.tsx', '.json', '.css', '.html', '.xml', '.py', '.go', '.java', '.sql', '.yaml', '.yml'].some(
      (extension) => name.endsWith(extension),
    )
  ) {
    return 'code';
  }
  if (
    mime.startsWith('text/') ||
    ['.txt', '.log', '.csv'].some((extension) => name.endsWith(extension))
  ) {
    return 'text';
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
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchIndex, setSearchIndex] = React.useState(0);
  const previewKind = file ? getPreviewKind(file) : 'unsupported';
  const previewKey = file ? workspacePreviewKey(file) : '';
  const isPreparing = ['queued', 'generating', 'uploading'].includes(file?.status ?? '');
  const hasFailed = ['failed', 'error'].includes(file?.status ?? '');
  const visibleContent = content.slice(0, MAX_PREVIEW_LENGTH);
  const isTruncated = content.length > MAX_PREVIEW_LENGTH;
  const language = file ? getCodeLanguage(file.filename) : undefined;
  const lines = React.useMemo(() => visibleContent.split('\n'), [visibleContent]);
  const lineEntries = React.useMemo(() => {
    const occurrences = new Map<string, number>();
    return lines.map((text) => {
      const occurrence = occurrences.get(text) ?? 0;
      occurrences.set(text, occurrence + 1);
      return { key: `${text}:${occurrence}`, text };
    });
  }, [lines]);
  const highlightedLines = React.useMemo(
    () => lines.map((line) => highlightLine(line, language)),
    [language, lines],
  );
  const searchMatches = React.useMemo(() => searchQuery.trim()
    ? lines.flatMap((line, index) =>
        line.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase())
          ? [index]
          : [],
      )
    : [], [lines, searchQuery]);
  const activeSearchLine = searchMatches.length
    ? searchMatches[searchIndex % searchMatches.length]
    : undefined;
  const refreshPreview = () => {
    if (file) invalidateWorkspacePreviewCache(file);
    setRetryKey((current) => current + 1);
  };

  React.useEffect(() => {
    let active = true;
    let nextUrl: string | undefined;
    const controller = new AbortController();
    setContent('');
    setBlobUrl(undefined);
    setError(undefined);
    setSearchQuery('');
    setSearchIndex(0);
    if (
      !file ||
      previewKind === 'unsupported' ||
      isPreparing ||
      hasFailed ||
      (file.source !== 'attachment' && file.size > MAX_INLINE_ARTIFACT_BYTES)
    ) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const load = async () => {
      try {
        if (previewKind === 'image' || previewKind === 'pdf') {
          const blob = await loadWorkspacePreviewBlob(file, controller.signal);
          if (!active) return;
          nextUrl = URL.createObjectURL(blob);
          setBlobUrl(nextUrl);
        } else {
          const value = await loadWorkspacePreviewContent(file, controller.signal);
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
      controller.abort();
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [previewKey, previewKind, retryKey, isPreparing, hasFailed]);

  React.useEffect(() => {
    if (activeSearchLine === undefined) return;
    const line = document.getElementById(`workspace-code-line-${activeSearchLine}`);
    line?.scrollIntoView?.({ block: 'nearest' });
  }, [activeSearchLine]);

  const parsedSections =
    file?.source === 'attachment' && file.contentSource === 'parsed-content'
      ? listParsedAttachmentSections(visibleContent || file.content || '')
      : [];

  if (!file) {
    return <WorkbenchState kind="empty" title="先从文件列表选择一个文件" />;
  }

  if (isPreparing) {
    return (
      <WorkbenchState kind="loading" title="文件正在准备，完成后可预览。" />
    );
  }

  if (hasFailed) {
    return (
      <WorkbenchState
        detail={
          canDownloadWorkspaceFile(file)
            ? undefined
            : '当前仅保留解析结果，无原始文件可下载'
        }
        kind="error"
        title={file.errorMessage || '该文件未能生成或上传'}
      />
    );
  }

  if (file.source !== 'attachment' && file.size > MAX_INLINE_ARTIFACT_BYTES) {
    return (
      <div className={styles.empty}>
        <div>
          <strong>文件超过在线预览上限</strong>
          <p>为避免占用过多内存，请下载后查看。</p>
          {onDownload && <button onClick={onDownload} type="button">下载文件</button>}
        </div>
      </div>
    );
  }

  if (loading) {
    return <WorkbenchState kind="loading" title="正在加载预览…" />;
  }

  if (error) {
    return (
      <WorkbenchState
        detail={
          canDownloadWorkspaceFile(file)
            ? '可重试预览，或下载原文件查看'
            : '附件仅提供解析文本；请确认解析结果未过期后重试'
        }
        kind="error"
        onRetry={refreshPreview}
        title={error}
      />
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
      <div className={styles.previewContent}>
        <PreviewHeader file={file} onRefresh={refreshPreview} />
        <img alt={file.title} className={styles.imagePreview} src={blobUrl} />
      </div>
    ) : (
      <div className={styles.empty}>图片预览不可用。</div>
    );
  }

  if (previewKind === 'pdf') {
    return blobUrl ? (
      <div className={styles.previewContent}>
        <PreviewHeader file={file} onRefresh={refreshPreview} />
        <iframe
          className={styles.pdfPreview}
          sandbox=""
          src={blobUrl}
          title={`${file.title} PDF 预览`}
        />
      </div>
    ) : (
      <div className={styles.empty}>浏览器无法预览此 PDF，请下载文件。</div>
    );
  }

  if (previewKind === 'markdown') {
    return (
      <div className={styles.previewContent}>
        <PreviewHeader file={file} onRefresh={refreshPreview} sections={parsedSections} />
        {file.truncated && <p className={styles.truncated}>附件内容已截断，仅展示已解析部分。</p>}
        {isTruncated && <p className={styles.truncated}>预览仅显示前 {MAX_PREVIEW_LENGTH} 个字符，完整文件可下载。</p>}
        <AssistantMarkdown content={visibleContent} status="done" />
      </div>
    );
  }

  if (previewKind === 'code') {
    const nextSearchMatch = () => {
      if (searchMatches.length) setSearchIndex((index) => (index + 1) % searchMatches.length);
    };
    return (
      <div className={styles.codePreview}>
        <PreviewHeader file={file} onRefresh={refreshPreview} sections={parsedSections} />
        {file.truncated && <p className={styles.truncated}>附件内容已截断，仅展示已解析部分。</p>}
        <div className={styles.codeToolbar}>
          <label>
            <span className={styles.visuallyHidden}>搜索代码</span>
            <input
              aria-label="搜索代码"
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setSearchIndex(0);
              }}
              placeholder="搜索当前文件"
              value={searchQuery}
            />
          </label>
          <span aria-live="polite">
            {searchQuery ? `${searchMatches.length} 行匹配` : language ?? '纯文本'}
          </span>
          <button disabled={!searchMatches.length} onClick={nextSearchMatch} type="button">
            下一个
          </button>
          <button
            onClick={() => void navigator.clipboard?.writeText(visibleContent)}
            type="button"
          >
            复制代码
          </button>
        </div>
        {isTruncated && <p className={styles.truncated}>预览仅显示前 {MAX_PREVIEW_LENGTH} 个字符，完整文件可下载。</p>}
        {content ? (
          <section aria-label="代码预览" className={styles.codeScroll}>
            {lineEntries.map(({ key }, index) => (
              <div
                aria-current={activeSearchLine === index ? 'location' : undefined}
                className={`${styles.codeLine}${searchMatches.includes(index) ? ` ${styles.searchMatch}` : ''}${activeSearchLine === index ? ` ${styles.activeSearchMatch}` : ''}`}
                id={`workspace-code-line-${index}`}
                key={key}
              >
                <span aria-hidden="true" className={styles.lineNumber}>{index + 1}</span>
                <code>{highlightedLines[index]}</code>
              </div>
            ))}
          </section>
        ) : (
          <div className={styles.empty}>文件内容为空。</div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.previewContent}>
      <PreviewHeader file={file} onRefresh={refreshPreview} sections={parsedSections} />
      {file.truncated && <p className={styles.truncated}>附件内容已截断，仅展示已解析部分。</p>}
      {isTruncated && <p className={styles.truncated}>预览仅显示前 {MAX_PREVIEW_LENGTH} 个字符，完整文件可下载。</p>}
      <pre className={styles.textPreview}>{visibleContent || '文件内容为空。'}</pre>
    </div>
  );
}

function PreviewHeader({
  file,
  onRefresh,
  sections = [],
}: {
  file: WorkspaceFile;
  onRefresh?: () => void;
  sections?: ReturnType<typeof listParsedAttachmentSections>;
}) {
  return (
    <div className={styles.previewHeader}>
      <div>
        <strong>{file.sourcePath ?? file.filename}</strong>
        {file.revision && <span>版本 {file.revision}</span>}
        {file.contentSource === 'parsed-content' && <span>仅提供解析结果，无原始文件</span>}
        {sections.length > 0 && (
          <ul aria-label="解析章节标记" className={styles.sectionMarkers}>
            {sections.map((section) => (
              <li data-section-kind={section.kind} key={`${section.kind}-${section.label}`}>
                {section.label}
              </li>
            ))}
          </ul>
        )}
      </div>
      {onRefresh && <button onClick={onRefresh} type="button">刷新预览</button>}
    </div>
  );
}
