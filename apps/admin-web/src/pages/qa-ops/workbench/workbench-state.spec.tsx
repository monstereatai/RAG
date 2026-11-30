import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkbenchState } from './workbench-state';

describe('WorkbenchState', () => {
  it('renders loading as a polite status region', () => {
    render(<WorkbenchState kind="loading" title="正在加载当前会话文件…" />);
    expect(screen.getByRole('status')).toHaveAttribute('data-state-kind', 'loading');
    expect(screen.getByText('正在加载当前会话文件…')).toBeInTheDocument();
  });

  it('renders error and forbidden alerts with retry', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <WorkbenchState
        detail="请确认登录态后重试"
        kind="error"
        onRetry={onRetry}
        title="文件列表刷新失败"
      />,
    );
    expect(screen.getByRole('alert')).toHaveAttribute('data-state-kind', 'error');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(
      <WorkbenchState kind="forbidden" title="无权访问此工作区资源" />,
    );
    expect(screen.getByRole('alert')).toHaveAttribute('data-state-kind', 'forbidden');
  });

  it('supports offline and stale states without forcing retry', () => {
    const { rerender } = render(
      <WorkbenchState kind="offline" title="网络已断开" detail="恢复后自动刷新" />,
    );
    expect(screen.getByRole('alert')).toHaveAttribute('data-state-kind', 'offline');
    rerender(<WorkbenchState kind="stale" title="数据可能已过期" />);
    expect(screen.getByRole('status')).toHaveAttribute('data-state-kind', 'stale');
  });
});
