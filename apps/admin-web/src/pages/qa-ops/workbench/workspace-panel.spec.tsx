import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterWorkspaceFiles, WorkspacePanel } from './workspace-panel';
import type { WorkspaceFile } from './workspace-data';

const workspaceDataMock = vi.hoisted(() => ({
  useWorkspaceData: vi.fn(),
}));

vi.mock('./workspace-data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./workspace-data')>();
  return { ...actual, useWorkspaceData: workspaceDataMock.useWorkspaceData };
});

const workspaceFile = (
  key: string,
  filename: string,
  source: WorkspaceFile['source'],
  createdAt: string,
): WorkspaceFile => ({
  key,
  id: key,
  threadId: 'thread-a',
  source,
  title: filename,
  filename,
  size: 10,
  createdAt,
});

beforeEach(() => {
  workspaceDataMock.useWorkspaceData.mockReturnValue({
    threadId: '',
    files: [],
    qaArtifacts: [],
    loading: false,
  });
});

describe('workspace file filters', () => {
  it('mounts task polling only for the execution tab or active search', () => {
    const executionPanel = <div>execution panel</div>;
    const { rerender } = render(
      <WorkspacePanel attachments={[]} executionPanel={executionPanel} />,
    );

    expect(screen.queryByText('execution panel')).not.toBeInTheDocument();
    rerender(
      <WorkspacePanel
        attachments={[]}
        executionPanel={executionPanel}
        mountExecutionPanel
      />,
    );
    expect(screen.getByText('execution panel')).toBeInTheDocument();

    rerender(
      <WorkspacePanel attachments={[]} executionPanel={executionPanel} />,
    );
    expect(screen.queryByText('execution panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '执行' }));
    expect(screen.getByText('execution panel')).toBeInTheDocument();
  });

  it('filters files by name and source, then sorts by date or name', () => {
    const files = [
      workspaceFile('qa', 'Weekly Report.md', 'qa-artifact', '2026-03-01'),
      workspaceFile('attachment', 'brief.pdf', 'attachment', '2026-01-01'),
      workspaceFile('production', 'Build Log.txt', 'production-artifact', '2026-02-01'),
    ];

    expect(filterWorkspaceFiles(files, { sort: 'newest' }).map((file) => file.key)).toEqual([
      'qa',
      'production',
      'attachment',
    ]);
    expect(filterWorkspaceFiles(files, { sort: 'oldest' }).map((file) => file.key)).toEqual([
      'attachment',
      'production',
      'qa',
    ]);
    expect(filterWorkspaceFiles(files, { sort: 'name' }).map((file) => file.filename)).toEqual([
      'brief.pdf',
      'Build Log.txt',
      'Weekly Report.md',
    ]);
    expect(
      filterWorkspaceFiles(files, {
        query: 'weekly',
        source: 'qa-artifact',
      }).map((file) => file.key),
    ).toEqual(['qa']);
  });

  it('shows only tabs backed by selected files, real diff data, or an execution panel', async () => {
    const onViewStateChange = vi.fn();
    const { rerender } = render(
      <WorkspacePanel
        attachments={[]}
        viewState={{ activeTab: 'preview' }}
        onViewStateChange={onViewStateChange}
      />,
    );
    expect(screen.getByRole('tab', { name: '文件' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '预览' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '变更' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '执行' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(onViewStateChange).toHaveBeenCalledWith(expect.objectContaining({ activeTab: 'files' })),
    );

    rerender(
      <WorkspacePanel attachments={[]} executionPanel={<div>execution panel</div>} />,
    );
    expect(screen.getByRole('tab', { name: '执行' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '预览' })).not.toBeInTheDocument();
  });

  it('shows Changes only when the active task has a real verification diff', () => {
    render(
      <WorkspacePanel
        activeTask={{
          id: 'task-a',
          threadId: 'thread-a',
          source: 'coding-task',
          title: '编码任务',
          rawStatus: 'completed',
          status: 'completed',
          verification: {
            checkedAt: '2026-11-24T00:00:00.000Z',
            diff: {
              added: [{ path: 'src/new.ts', sha256: 'sha-new' }],
              modified: [],
              deleted: [],
            },
            checks: {
              lint: { status: 'passed', command: 'pnpm lint', exitCode: 0, output: '' },
              test: { status: 'not_run', command: null, exitCode: null, output: '' },
              build: { status: 'not_applicable', command: null, exitCode: null, output: '' },
            },
          },
        }}
        attachments={[]}
        viewState={{ activeTab: 'changes' }}
      />,
    );
    expect(screen.getByRole('tab', { name: '变更' })).toBeInTheDocument();
    expect(screen.getByText('后端仅提供路径和哈希信息，当前数据不支持行级 Diff。')).toBeInTheDocument();
    expect(screen.getByText('src/new.ts')).toBeInTheDocument();
  });

  it('does not expose thread files while the selected task is unresolved', () => {
    workspaceDataMock.useWorkspaceData.mockReturnValue({
      threadId: 'thread-a',
      files: [workspaceFile('thread-file', 'thread-notes.md', 'attachment', '2026-11-24')],
      qaArtifacts: [],
      loading: false,
    });

    render(
      <WorkspacePanel
        activeTaskKey="coding-task:task-a"
        attachments={[]}
        threadId="thread-a"
      />,
    );

    expect(screen.getByText(/正在加载所选任务数据/)).toBeInTheDocument();
    expect(screen.queryByText('thread-notes.md')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '预览' })).not.toBeInTheDocument();
  });
});
