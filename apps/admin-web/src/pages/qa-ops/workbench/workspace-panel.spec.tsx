import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { filterWorkspaceFiles, WorkspacePanel } from './workspace-panel';
import type { WorkspaceFile } from './workspace-data';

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
});
