import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspacePanel } from './workspace-panel';
import { buildWorkspaceFiles, useWorkspaceData } from './workspace-data';

const mocks = vi.hoisted(() => ({
  downloadArtifact: vi.fn(),
  getArtifactDownloadBlob: vi.fn(),
  getArtifacts: vi.fn(),
  getProductionArtifactSource: vi.fn(),
  getProductionWorkflowArtifacts: vi.fn(),
  downloadProductionArtifact: vi.fn(),
}));

vi.mock('../service', () => ({
  downloadArtifact: mocks.downloadArtifact,
  getArtifactDownloadBlob: mocks.getArtifactDownloadBlob,
  getArtifacts: mocks.getArtifacts,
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
  vi.clearAllMocks();
  mocks.getArtifacts.mockResolvedValue({ data: [] });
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

  it('opens a selected file and downloads it through the existing route', async () => {
    mocks.getArtifacts.mockResolvedValue({ data: [qaArtifact('report', 'thread-a')] });
    render(
      React.createElement(WorkspacePanel, { attachments: [], threadId: 'thread-a' }),
    );

    const fileButton = await screen.findByRole('button', {
      name: /report\.md.*已就绪/,
    });
    fireEvent.click(screen.getByRole('button', { name: '下载 report.md' }));
    await waitFor(() => expect(mocks.downloadArtifact).toHaveBeenCalledWith('report', 'report.md'));

    fireEvent.click(fileButton);
    await waitFor(() => expect(mocks.getArtifactDownloadBlob).toHaveBeenCalledWith('report'));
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
});
