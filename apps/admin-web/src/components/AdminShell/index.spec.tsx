import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { history } from '@umijs/max';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminShell, ModulePage } from './index';

vi.mock('@umijs/max', () => ({
  history: {
    location: { pathname: '/qa-ops' },
    push: vi.fn(),
  },
  Link: ({
    children,
    to,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/pages/system/notifications/service', () => ({
  getNotifications: vi.fn().mockResolvedValue({ data: [] }),
  markAllAsRead: vi.fn().mockResolvedValue(undefined),
  markAsRead: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe('ModulePage navigation', () => {
  it('does not render pathless navigation items without an action', () => {
    render(
      <ModulePage
        activeKey="history"
        navItems={[{ key: 'history', label: '历史会话', icon: <span /> }]}
        title="AI问答"
      >
        <div>page content</div>
      </ModulePage>,
    );

    expect(
      screen.queryByRole('button', { name: '历史会话' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: '历史会话' }),
    ).not.toBeInTheDocument();
  });

  it('runs the supplied action for pathless items and exposes a working collapse control', () => {
    const onNavChange = vi.fn();
    render(
      <ModulePage
        activeKey="history"
        navItems={[
          { key: 'history', label: '历史会话', icon: <span /> },
          {
            key: 'model',
            label: '模型配置',
            icon: <span />,
            path: '/qa-ops/model',
          },
        ]}
        onNavChange={onNavChange}
        title="AI问答"
      >
        <div>page content</div>
      </ModulePage>,
    );

    fireEvent.click(screen.getByRole('button', { name: '历史会话' }));
    expect(onNavChange).toHaveBeenCalledWith('history');
    fireEvent.click(screen.getByRole('button', { name: '收起模块菜单' }));

    expect(
      screen.getByRole('button', { name: '展开模块菜单' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: '模型配置' })).toBeInTheDocument();
  });
});

describe('AdminShell narrow navigation', () => {
  it('keeps primary module navigation available when the desktop nav is hidden', async () => {
    render(
      <AdminShell>
        <div>content</div>
      </AdminShell>,
    );

    fireEvent.click(screen.getByRole('button', { name: '打开主导航' }));
    const qaItem = await screen.findByRole('menuitem', { name: 'AI智能问答' });
    fireEvent.click(qaItem);
    await waitFor(() => expect(history.push).toHaveBeenCalledWith('/qa-ops'));
  });
});
