import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspacePanel } from './workspace-panel';
import {
  buildWorkspaceFiles,
  getWorkspacePreviewCacheSize,
  getWorkspacePreviewCacheBytes,
  getWorkspacePollDelay,
  invalidateWorkspacePreviewCache,
  loadWorkspacePreviewContent,
  safeWorkspaceFilename,
  useWorkspaceData,
  workspacePreviewKey,
} from './workspace-data';

const mocks = vi.hoisted(() => ({
  downloadArtifact: vi.fn(),
  getArtifactDownloadBlob: vi.fn(),
  getArtifacts: vi.fn(),
  getArtifactShares: vi.fn(),
  revokeArtifactShare: vi.fn(),
  getProductionArtifactSource: vi.fn(),
  getProductionWorkflowArtifacts: vi.fn(),
  downloadProductionArtifact: vi.fn(),
}));

vi.mock('../service', () => ({
  downloadArtifact: mocks.downloadArtifact,
  getArtifactDownloadBlob: mocks.getArtifactDownloadBlob,
  getArtifacts: mocks.getArtifacts,
  getArtifactShares: mocks.getArtifactShares,
  revokeArtifactShare: mocks.revokeArtifactShare,
}));

vi.mock('../../agent-ops/service', () => ({
  downloadProductionArtifact: mocks.downloadProductionArtifact,
  getProductionArtifactSource: mocks.getProductionArtifactSource,
  getProductionWorkflowArtifacts: mocks.getProductionWorkflowArtifacts,
  unwrapData: (value: unknown) =>
    value && typeof value === 'object' && 'data' in value
      ? (value as { data: unknown }).data
      : value,
}));

const qaArtifact = (id: string, threadId: string) => ({
  id,
  threadId,
  title: `${id}.md`,
  kind: 'markdown' as const,
  status: 'ready' as const,
  filename: `${id}.md`,
  contentType: 'text/markdown',
  size: 16,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
});

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  invalidateWorkspacePreviewCache();
  mocks.getArtifacts.mockResolvedValue({ data: [] });
  mocks.getArtifactShares.mockResolvedValue({ data: [], available: true });
  mocks.revokeArtifactShare.mockResolvedValue({ data: {}, available: true });
  mocks.getProductionWorkflowArtifacts.mockResolvedValue({ data: [] });
  mocks.getArtifactDownloadBlob.mockResolvedValue(new Blob(['# Preview']));
  mocks.downloadArtifact.mockResolvedValue(undefined);
});

describe('workspace file data', () => {
  it('keeps only artifacts associated with the requested thread', () => {
    const files = buildWorkspaceFiles({
      threadId: 'thread-a',
      qaArtifacts: [
        qaArtifact('current', 'thread-a'),
        qaArtifact('other', 'thread-b'),
        { ...qaArtifact('unassigned', 'thread-a'), threadId: undefined },
      ],
    });

    expect(files.map((file) => file.id)).toEqual(['current']);
  });

  it('reports only current-thread artifacts to the conversation state owner', async () => {
    const onArtifactsChange = vi.fn();
    mocks.getArtifacts.mockResolvedValue({
      data: [qaArtifact('current', 'thread-a'), qaArtifact('stale', 'thread-b')],
    });
    render(
      React.createElement(WorkspacePanel, {
        attachments: [],
        onArtifactsChange,
        threadId: 'thread-a',
      }),
    );

    await waitFor(() =>
      expect(onArtifactsChange).toHaveBeenLastCalledWith('thread-a', [
        qaArtifact('current', 'thread-a'),
      ]),
    );
  });

  it('ignores an artifact response that arrives after switching threads', async () => {
    let resolveOld!: (value: unknown) => void;
    mocks.getArtifacts.mockImplementation((threadId: string) => {
      if (threadId === 'thread-a') {
        return new Promise((resolve) => {
          resolveOld = resolve;
        });
      }
      return Promise.resolve({ data: [qaArtifact('new', 'thread-b')] });
    });
    const { result, rerender } = renderHook(
      ({ activeThread }) => useWorkspaceData(activeThread),
      { initialProps: { activeThread: 'thread-a' as string | undefined } },
    );

    rerender({ activeThread: 'thread-b' });
    await waitFor(() => expect(result.current.files.map((file) => file.id)).toEqual(['new']));
    await act(async () => {
      resolveOld({ data: [qaArtifact('old', 'thread-a')] });
      await Promise.resolve();
    });

    expect(result.current.threadId).toBe('thread-b');
    expect(result.current.files.map((file) => file.id)).toEqual(['new']);
  });

  it('retains the last successful list, backs off, and clears stale state on recovery', async () => {
    vi.useFakeTimers();
    const report = { ...qaArtifact('report', 'thread-a'), status: 'generating' };
    mocks.getArtifacts
      .mockResolvedValueOnce({ data: [report] })
      .mockResolvedValueOnce({ available: false, status: 502, data: null })
      .mockResolvedValueOnce({ data: [qaArtifact('report', 'thread-a')] });
    const { result, unmount } = renderHook(() => useWorkspaceData('thread-a'));

    try {
      await act(() => vi.advanceTimersByTimeAsync(2_500));
      expect(result.current.qaArtifacts).toEqual([report]);
      expect(result.current.error).toContain('可能已过期');
      await act(() => vi.advanceTimersByTimeAsync(4_999));
      expect(mocks.getArtifacts).toHaveBeenCalledTimes(2);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(mocks.getArtifacts).toHaveBeenCalledTimes(3);
      expect(result.current.qaArtifacts[0]?.status).toBe('ready');
      expect(result.current.error).toBeUndefined();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('aborts both list requests when the thread changes', async () => {
    const { rerender } = renderHook(
      ({ threadId }) => useWorkspaceData(threadId, [], true),
      { initialProps: { threadId: 'thread-a' } },
    );
    const [, qaSignal] = mocks.getArtifacts.mock.calls[0];
    const [, productionSignal] = mocks.getProductionWorkflowArtifacts.mock.calls[0];
    expect(productionSignal).toBe(qaSignal);
    expect(qaSignal.aborted).toBe(false);

    await act(async () => rerender({ threadId: 'thread-b' }));
    expect(qaSignal.aborted).toBe(true);
  });

  it('opens a selected file and downloads it through the existing route', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:download');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mocks.getArtifacts.mockResolvedValue({ data: [qaArtifact('report', 'thread-a')] });
    render(
      React.createElement(WorkspacePanel, { attachments: [], threadId: 'thread-a' }),
    );

    const fileButton = await screen.findByRole('button', {
      name: /report\.md.*已就绪/,
    });
    fireEvent.click(screen.getByRole('button', { name: '下载 report.md' }));
    await waitFor(() =>
      expect(mocks.getArtifactDownloadBlob).toHaveBeenCalledWith(
        'report',
        expect.any(AbortSignal),
      ),
    );

    fireEvent.click(fileButton);
    await waitFor(() =>
      expect(mocks.getArtifactDownloadBlob).toHaveBeenCalledWith(
        'report',
        expect.any(AbortSignal),
      ),
    );
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(mocks.getArtifacts).toHaveBeenCalledWith('thread-a', expect.any(AbortSignal));
  });

  it('shows a useful empty state for a thread without files', async () => {
    render(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-empty',
      }),
    );
    expect(await screen.findByText('当前会话暂无附件或产物')).toBeInTheDocument();
  });

  it('consumes a search selection once and keeps the user-selected tab after refresh', async () => {
    mocks.getArtifacts.mockResolvedValue({ data: [qaArtifact('report', 'thread-a')] });
    const searchSelection = {
      requestId: 41,
      threadId: 'thread-a',
      tab: 'preview' as const,
      fileKey: 'qa-artifact:report',
    };
    const { rerender } = render(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-a',
        searchSelection,
      }),
    );
    expect(await screen.findByText('Preview')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '文件' }));
    rerender(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-a',
        searchSelection: { ...searchSelection },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: '刷新工作区文件' }));

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true'),
    );
  });

  it('notifies when a search file target is missing and keeps the current tab', async () => {
    mocks.getArtifacts.mockResolvedValue({ data: [qaArtifact('report', 'thread-a')] });
    const onSearchSelectionConsumed = vi.fn();
    render(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-a',
        searchSelection: {
          requestId: 77,
          threadId: 'thread-a',
          tab: 'preview' as const,
          fileKey: 'qa-artifact:missing',
        },
        onSearchSelectionConsumed,
        viewState: { activeTab: 'files' },
      }),
    );
    expect(await screen.findByText('搜索结果已不在当前工作区，文件列表已更新。')).toBeInTheDocument();
    expect(onSearchSelectionConsumed).toHaveBeenCalledWith(77);
    expect(screen.getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true');
  });

  it('lists production workflow artifacts on the files tab without mounting execution', async () => {
    mocks.getProductionWorkflowArtifacts.mockResolvedValue({
      data: [{
        id: 'prod-1',
        title: 'Build Log',
        filename: 'Build Log.txt',
        size: 32,
        status: 'ready',
        createdAt: '2026-11-24T00:00:00.000Z',
        metadata: { version: 'v1' },
      }],
    });
    const { rerender } = render(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-a',
        isWorkflow: true,
        mountExecutionPanel: false,
        viewState: { activeTab: 'files' },
        executionPanel: React.createElement('div', null, 'execution panel'),
      }),
    );
    expect(await screen.findByText(/Build Log\.txt/)).toBeInTheDocument();
    expect(screen.queryByText('execution panel')).not.toBeInTheDocument();
    expect(mocks.getProductionWorkflowArtifacts).toHaveBeenCalled();

    rerender(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-a',
        isWorkflow: true,
        mountExecutionPanel: false,
        refreshKey: 2,
        viewState: { activeTab: 'files' },
        executionPanel: React.createElement('div', null, 'execution panel'),
      }),
    );
    expect(await screen.findByText(/Build Log\.txt/)).toBeInTheDocument();
    expect(screen.queryByText('execution panel')).not.toBeInTheDocument();
  });

  it('restores controlled file selection and reports view changes to the owner', async () => {
    mocks.getArtifacts.mockResolvedValue({ data: [qaArtifact('report', 'thread-a')] });
    const onViewStateChange = vi.fn();
    render(
      React.createElement(WorkspacePanel, {
        attachments: [],
        threadId: 'thread-a',
        viewState: { activeTab: 'preview', selectedFileKey: 'qa-artifact:report' },
        onViewStateChange,
      }),
    );
    expect(await screen.findByText('Preview')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '文件' }));
    expect(onViewStateChange).toHaveBeenCalledWith(
      expect.objectContaining({ activeTab: 'files', selectedFileKey: 'qa-artifact:report' }),
    );
  });

  it('loads real share records and confirms before revoking one', async () => {
    const activeShare = {
      id: 'share-1',
      artifactId: 'report',
      visibility: 'external' as const,
      token: 'share-token',
      expiresAt: '2099-01-01T00:00:00.000Z',
      maxDownloads: 10,
      downloadCount: 2,
      revokedAt: null,
    };
    mocks.getArtifacts.mockResolvedValue({ data: [qaArtifact('report', 'thread-a')] });
    mocks.getArtifactShares.mockResolvedValue({ data: [activeShare], available: true });
    mocks.revokeArtifactShare.mockResolvedValue({
      data: { ...activeShare, revokedAt: '2026-11-24T00:00:00.000Z' },
      available: true,
    });
    render(React.createElement(WorkspacePanel, { attachments: [], threadId: 'thread-a' }));

    fireEvent.click(await screen.findByRole('button', { name: '管理分享 report.md' }));
    expect(await screen.findByText('外部分享 · 有效')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '撤销分享' }));
    expect(screen.getByText('确认撤销这条分享链接？')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认撤销' }));
    await waitFor(() => expect(mocks.revokeArtifactShare).toHaveBeenCalledWith('report', 'share-1'));
    expect(await screen.findByText('外部分享 · 已撤销')).toBeInTheDocument();
  });

  it('caches the same file revision and bounds the preview cache', async () => {
    const file = {
      key: 'attachment:source',
      id: 'source',
      threadId: 'thread-a',
      source: 'attachment' as const,
      title: 'source.ts',
      filename: 'source.ts',
      mimeType: 'text/typescript',
      size: 10,
      createdAt: '2026-11-24T00:00:00.000Z',
      previewRevision: 'r1',
      content: 'const value = 1;',
    };
    expect(await loadWorkspacePreviewContent({ ...file })).toBe('const value = 1;');
    expect(await loadWorkspacePreviewContent({ ...file })).toBe('const value = 1;');
    expect(getWorkspacePreviewCacheSize()).toBe(1);
    expect(workspacePreviewKey(file)).not.toBe(
      workspacePreviewKey({ ...file, previewRevision: 'r2' }),
    );
    expect(workspacePreviewKey(file)).not.toBe(
      workspacePreviewKey({ ...file, threadId: 'thread-b' }),
    );
    expect(workspacePreviewKey({ ...file, cacheScope: 'tenant-a:user' })).not.toBe(
      workspacePreviewKey({ ...file, cacheScope: 'tenant-b:user' }),
    );
    expect(workspacePreviewKey(file)).not.toBe(
      workspacePreviewKey({ ...file, status: 'queued' }),
    );
    invalidateWorkspacePreviewCache(file);
    expect(getWorkspacePreviewCacheSize()).toBe(0);

    for (let index = 0; index < 20; index += 1) {
      await loadWorkspacePreviewContent({
        ...file,
        id: `source-${index}`,
        key: `attachment:source-${index}`,
      });
    }
    expect(getWorkspacePreviewCacheSize()).toBeLessThanOrEqual(12);
    expect(getWorkspacePreviewCacheBytes()).toBeLessThanOrEqual(64 * 1024 * 1024);
    invalidateWorkspacePreviewCache();
    await loadWorkspacePreviewContent({ ...file, id: 'oversized', content: 'x'.repeat(4_500_000) });
    expect(getWorkspacePreviewCacheSize()).toBe(0);
  });

  it('ignores a preview response after its AbortSignal is aborted', async () => {
    let resolveBlob!: (value: Blob) => void;
    mocks.getArtifactDownloadBlob.mockImplementation(
      () => new Promise((resolve) => { resolveBlob = resolve; }),
    );
    const file = buildWorkspaceFiles({
      threadId: 'thread-a',
      qaArtifacts: [qaArtifact('abortable', 'thread-a')],
    })[0];
    const controller = new AbortController();
    const pending = loadWorkspacePreviewContent(file, controller.signal);
    await Promise.resolve();
    controller.abort();
    resolveBlob(new Blob(['late content']));

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(getWorkspacePreviewCacheSize()).toBe(0);
  });

  it('sanitizes download file names without exposing path segments', () => {
    expect(safeWorkspaceFilename('../../private/report.txt')).toBe('report.txt');
    expect(safeWorkspaceFilename('..')).toBe('download');
  });

  it('polls pending artifacts quickly and terminal artifacts at a lower rate', () => {
    const base = {
      threadId: 'thread-a',
      qaArtifacts: [],
      productionArtifacts: [],
    };
    expect(getWorkspacePollDelay({
      ...base,
      qaArtifacts: [qaArtifact('pending', 'thread-a')],
    }, 'visible')).toBe(30_000);
    expect(getWorkspacePollDelay({
      ...base,
      qaArtifacts: [{ ...qaArtifact('pending', 'thread-a'), status: 'generating' }],
    }, 'visible')).toBe(2_500);
    expect(getWorkspacePollDelay({
      ...base,
      qaArtifacts: [{ ...qaArtifact('pending', 'thread-a'), status: 'generating' }],
    }, 'hidden')).toBe(30_000);
  });
});
