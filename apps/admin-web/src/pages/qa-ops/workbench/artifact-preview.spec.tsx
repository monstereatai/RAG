import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtifactPreview } from './artifact-preview';
import type { WorkspaceFile } from './workspace-data';

const mocks = vi.hoisted(() => ({
  canDownloadWorkspaceFile: vi.fn(),
  loadWorkspacePreviewBlob: vi.fn(),
  loadWorkspacePreviewContent: vi.fn(),
}));

vi.mock('./workspace-data', () => ({
  canDownloadWorkspaceFile: mocks.canDownloadWorkspaceFile,
  loadWorkspacePreviewBlob: mocks.loadWorkspacePreviewBlob,
  loadWorkspacePreviewContent: mocks.loadWorkspacePreviewContent,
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
  mocks.loadWorkspacePreviewContent.mockResolvedValue('# Report body');
  mocks.loadWorkspacePreviewBlob.mockResolvedValue(new Blob(['file']));
});

describe('ArtifactPreview', () => {
  it('renders markdown content from the selected artifact', async () => {
    render(<ArtifactPreview file={makeFile()} />);
    await waitFor(() => expect(mocks.loadWorkspacePreviewContent).toHaveBeenCalled());
    expect(await screen.findByText('Report body')).toBeInTheDocument();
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
});
