import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtifactPreview } from './artifact-preview';
import type { WorkspaceFile } from './workspace-data';

const mocks = vi.hoisted(() => ({
  canDownloadWorkspaceFile: vi.fn(),
  invalidateWorkspacePreviewCache: vi.fn(),
  loadWorkspacePreviewBlob: vi.fn(),
  loadWorkspacePreviewContent: vi.fn(),
  workspacePreviewKey: vi.fn(),
}));

vi.mock('./workspace-data', () => ({
  canDownloadWorkspaceFile: mocks.canDownloadWorkspaceFile,
  invalidateWorkspacePreviewCache: mocks.invalidateWorkspacePreviewCache,
  loadWorkspacePreviewBlob: mocks.loadWorkspacePreviewBlob,
  loadWorkspacePreviewContent: mocks.loadWorkspacePreviewContent,
  workspacePreviewKey: mocks.workspacePreviewKey,
}));

const makeFile = (overrides: Partial<WorkspaceFile> = {}): WorkspaceFile => ({
  key: 'qa-artifact:report',
  id: 'report',
  threadId: 'thread-a',
  source: 'qa-artifact',
  title: 'Report',
  filename: 'report.md',
  mimeType: 'text/markdown',
  size: 20,
  status: 'ready',
  createdAt: '',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canDownloadWorkspaceFile.mockReturnValue(true);
  mocks.workspacePreviewKey.mockImplementation(
    (file: WorkspaceFile) => `${file.source}:${file.id}:${file.revision ?? ''}:${file.mimeType ?? ''}`,
  );
  mocks.loadWorkspacePreviewContent.mockResolvedValue('# Report body');
  mocks.loadWorkspacePreviewBlob.mockResolvedValue(new Blob(['file']));
});

describe('ArtifactPreview', () => {
  it('renders markdown content from the selected artifact', async () => {
    render(<ArtifactPreview file={makeFile()} />);
    await waitFor(() => expect(mocks.loadWorkspacePreviewContent).toHaveBeenCalled());
    expect(await screen.findByText('Report body')).toBeInTheDocument();
  });

  it.each([
    ['contract.pdf', 'application/pdf'],
    ['diagram.png', 'image/png'],
    ['policy.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ])('shows parsed text for %s without requesting the original file', async (filename, mimeType) => {
    mocks.loadWorkspacePreviewContent.mockResolvedValue('parsed attachment text');
    render(
      <ArtifactPreview
        file={makeFile({
          key: `attachment:${filename}`,
          id: filename,
          source: 'attachment',
          title: filename,
          filename,
          mimeType,
          contentSource: 'parsed-content',
          content: 'parsed attachment text',
        })}
      />,
    );

    expect(await screen.findByText('parsed attachment text')).toBeInTheDocument();
    expect(screen.getByText('仅提供解析结果，无原始文件')).toBeInTheDocument();
    expect(mocks.loadWorkspacePreviewContent).toHaveBeenCalledOnce();
    expect(mocks.loadWorkspacePreviewBlob).not.toHaveBeenCalled();
  });

  it('surfaces page and OCR markers for parsed attachments', async () => {
    const content = '## 第 1 页\n正文\n## OCR 文字\n识别结果';
    mocks.loadWorkspacePreviewContent.mockResolvedValue(content);
    mocks.canDownloadWorkspaceFile.mockReturnValue(false);
    render(
      <ArtifactPreview
        file={makeFile({
          key: 'attachment:scan.pdf',
          id: 'scan.pdf',
          source: 'attachment',
          title: 'scan.pdf',
          filename: 'scan.pdf',
          mimeType: 'application/pdf',
          contentSource: 'parsed-content',
          content,
          truncated: true,
        })}
      />,
    );

    expect(await screen.findByLabelText('解析章节标记')).toBeInTheDocument();
    expect(screen.getByText('第1页')).toBeInTheDocument();
    expect(screen.getByText('OCR')).toBeInTheDocument();
    expect(screen.getByText(/识别结果/)).toBeInTheDocument();
    expect(screen.getByText('附件内容已截断，仅展示已解析部分。')).toBeInTheDocument();
    expect(mocks.loadWorkspacePreviewBlob).not.toHaveBeenCalled();
  });


  it('does not attempt to render unknown binary formats and offers download', () => {
    const onDownload = vi.fn();
    render(
      <ArtifactPreview
        file={makeFile({ filename: 'archive.zip', mimeType: 'application/zip' })}
        onDownload={onDownload}
      />,
    );

    expect(screen.getByText(/不支持在线预览/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下载文件' }));
    expect(onDownload).toHaveBeenCalledOnce();
    expect(mocks.loadWorkspacePreviewBlob).not.toHaveBeenCalled();
  });

  it('shows a failed artifact message without loading the file', () => {
    render(
      <ArtifactPreview
        file={makeFile({ status: 'failed', errorMessage: '生成失败' })}
      />,
    );
    expect(screen.getByText('生成失败')).toBeInTheDocument();
    expect(mocks.loadWorkspacePreviewContent).not.toHaveBeenCalled();
  });

  it('offers download instead of loading an oversized artifact into memory', () => {
    const onDownload = vi.fn();
    render(
      <ArtifactPreview
        file={makeFile({ size: 9 * 1024 * 1024 })}
        onDownload={onDownload}
      />,
    );

    expect(screen.getByText('文件超过在线预览上限')).toBeInTheDocument();
    expect(mocks.loadWorkspacePreviewContent).not.toHaveBeenCalled();
    expect(mocks.loadWorkspacePreviewBlob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '下载文件' }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it('loads an image using an object URL and revokes it after switching', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });
    const { rerender } = render(
      <ArtifactPreview file={makeFile({ filename: 'screen.png', mimeType: 'image/png' })} />,
    );
    expect(await screen.findByRole('img', { name: 'Report' })).toHaveAttribute(
      'src',
      'blob:preview',
    );
    rerender(<ArtifactPreview file={undefined} />);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview'));
  });

  it('does not reload the same file revision over three list refreshes', async () => {
    const file = makeFile();
    const { rerender } = render(<ArtifactPreview file={file} />);
    await waitFor(() => expect(mocks.loadWorkspacePreviewContent).toHaveBeenCalledOnce());
    for (let refresh = 0; refresh < 3; refresh += 1) {
      rerender(<ArtifactPreview file={{ ...file }} />);
    }
    expect(mocks.loadWorkspacePreviewContent).toHaveBeenCalledOnce();
  });

  it('does not read an artifact while it is queued', () => {
    render(<ArtifactPreview file={makeFile({ status: 'queued' })} />);
    expect(mocks.loadWorkspacePreviewContent).not.toHaveBeenCalled();
    expect(mocks.loadWorkspacePreviewBlob).not.toHaveBeenCalled();
  });

  it('ignores an older preview response after switching files', async () => {
    let resolveOld!: (value: string) => void;
    mocks.loadWorkspacePreviewContent.mockImplementation((file: WorkspaceFile) =>
      file.id === 'old'
        ? new Promise((resolve) => { resolveOld = resolve; })
        : Promise.resolve('new file content'),
    );
    const { rerender } = render(<ArtifactPreview file={makeFile({ id: 'old' })} />);
    rerender(<ArtifactPreview file={makeFile({ id: 'new', filename: 'new.md' })} />);
    expect(await screen.findByText('new file content')).toBeInTheDocument();
    resolveOld('old file content');
    await waitFor(() => expect(screen.queryByText('old file content')).not.toBeInTheDocument());
    expect(mocks.loadWorkspacePreviewContent).toHaveBeenCalledTimes(2);
  });

  it('highlights code safely, supports line search, and memoizes syntax highlighting', async () => {
    const highlighter = await import('highlight.js/lib/core');
    const spy = vi.spyOn(highlighter.default, 'highlight');
    mocks.loadWorkspacePreviewContent.mockResolvedValue('const first = 1;\nconst second = "<img onerror=alert(1)>";');
    render(<ArtifactPreview file={makeFile({ filename: 'sample.ts', mimeType: 'text/typescript' })} />);

    await waitFor(() =>
      expect(document.getElementById('workspace-code-line-1')).toHaveTextContent('2'),
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    const highlightCalls = spy.mock.calls.length;
    fireEvent.change(screen.getByRole('textbox', { name: '搜索代码' }), {
      target: { value: 'second' },
    });
    expect(screen.getByText('1 行匹配')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(highlightCalls);
    spy.mockRestore();
  });
});
