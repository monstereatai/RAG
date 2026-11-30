import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LEGACY_WORKBENCH_LAYOUT_STORAGE_KEY,
  normalizeWorkbenchLayoutPreferences,
  useWorkbenchLayout,
  WORKBENCH_LAYOUT_PREFERENCES_VERSION,
  WORKBENCH_LAYOUT_STORAGE_KEY,
} from './use-workbench-layout';
import {
  estimateWorkbenchAvailableWidth,
  getWorkbenchLayoutMode,
  WorkbenchLayout,
} from './workbench-layout';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('workbench layout preferences', () => {
  it('clamps saved panel sizes and falls back from invalid or unsupported data', () => {
    expect(
      normalizeWorkbenchLayoutPreferences({
        navigationSize: 900,
        workspaceSize: 30,
        navigationCollapsed: 'yes',
      }),
    ).toEqual({
      navigationSize: 360,
      workspaceSize: 300,
      navigationCollapsed: false,
      workspaceCollapsed: false,
    });
    expect(
      normalizeWorkbenchLayoutPreferences({
        version: 99,
        preferences: { navigationSize: 340 },
      }),
    ).toEqual({
      navigationSize: 280,
      workspaceSize: 360,
      navigationCollapsed: false,
      workspaceCollapsed: true,
    });
    expect(
      normalizeWorkbenchLayoutPreferences({
        version: WORKBENCH_LAYOUT_PREFERENCES_VERSION,
        preferences: { navigationSize: 340 },
      }).navigationSize,
    ).toBe(340);
  });

  it('migrates legacy preferences and stores versioned data', () => {
    localStorage.setItem(
      LEGACY_WORKBENCH_LAYOUT_STORAGE_KEY,
      JSON.stringify({ navigationSize: 320, workspaceSize: 400 }),
    );
    const { result } = renderHook(() => useWorkbenchLayout());

    expect(result.current.preferences.navigationSize).toBe(320);
    expect(result.current.preferences.workspaceSize).toBe(400);

    act(() => result.current.toggleNavigation());
    expect(
      JSON.parse(localStorage.getItem(WORKBENCH_LAYOUT_STORAGE_KEY) ?? '{}'),
    ).toMatchObject({
      version: WORKBENCH_LAYOUT_PREFERENCES_VERSION,
      preferences: {
        navigationSize: 320,
        workspaceSize: 400,
        navigationCollapsed: true,
      },
    });
  });

  it('does not persist drag frames and writes the final size on resize end', () => {
    localStorage.setItem(
      WORKBENCH_LAYOUT_STORAGE_KEY,
      JSON.stringify({
        version: WORKBENCH_LAYOUT_PREFERENCES_VERSION,
        preferences: { navigationSize: 320, workspaceSize: 400 },
      }),
    );
    const setItem = vi.spyOn(localStorage, 'setItem');
    const { result } = renderHook(() => useWorkbenchLayout());

    act(() => result.current.onResize([340, 500, 430]));
    expect(result.current.preferences.navigationSize).toBe(340);
    expect(result.current.preferences.workspaceSize).toBe(430);
    expect(setItem).not.toHaveBeenCalled();

    act(() => result.current.onResizeEnd([350, 500, 440]));
    expect(setItem).toHaveBeenCalledOnce();
    expect(
      JSON.parse(localStorage.getItem(WORKBENCH_LAYOUT_STORAGE_KEY) ?? '{}'),
    ).toMatchObject({
      preferences: { navigationSize: 350, workspaceSize: 440 },
    });
  });

  it('restores default sizes and collapse preferences', () => {
    const { result } = renderHook(() => useWorkbenchLayout());
    act(() => result.current.toggleNavigation());
    act(() => result.current.toggleWorkspace());
    act(() => result.current.resetPreferences());

    expect(result.current.preferences).toEqual({
      navigationSize: 280,
      workspaceSize: 360,
      navigationCollapsed: false,
      workspaceCollapsed: true,
    });
    expect(
      JSON.parse(localStorage.getItem(WORKBENCH_LAYOUT_STORAGE_KEY) ?? '{}'),
    ).toMatchObject({
      preferences: result.current.preferences,
    });
  });

  it('restores the final drag size after remount and falls back from invalid JSON', () => {
    const original = renderHook(() => useWorkbenchLayout());
    act(() => original.result.current.toggleWorkspace());
    act(() => original.result.current.onResizeEnd([330, 525, 410]));
    original.unmount();

    const restored = renderHook(() => useWorkbenchLayout());
    expect(restored.result.current.preferences).toMatchObject({
      navigationSize: 330,
      workspaceSize: 410,
    });
    restored.unmount();

    localStorage.setItem(WORKBENCH_LAYOUT_STORAGE_KEY, '{');
    const fallback = renderHook(() => useWorkbenchLayout());
    expect(fallback.result.current.preferences).toMatchObject({
      navigationSize: 280,
      workspaceSize: 360,
    });
  });

  it('keeps working when browser storage throws', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    const { result } = renderHook(() => useWorkbenchLayout());

    expect(result.current.preferences.navigationSize).toBe(280);
    expect(() => act(() => result.current.resetPreferences())).not.toThrow();
  });
});

describe('WorkbenchLayout', () => {
  it('reveals a collapsed workspace once per search request', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1440,
    });
    const props = {
      chat: <div>chat slot</div>,
      header: <div>current context</div>,
      navigation: <div>navigation slot</div>,
      workspace: <div>workspace slot</div>,
    };
    const { rerender } = render(<WorkbenchLayout {...props} />);
    expect(screen.getByRole('button', { name: '展开工作区' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    rerender(<WorkbenchLayout {...props} revealWorkspaceRequestId={1} />);
    expect(screen.getByRole('button', { name: '收起工作区' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: '收起工作区' }));
    rerender(<WorkbenchLayout {...props} revealWorkspaceRequestId={1} />);
    expect(screen.getByRole('button', { name: '展开工作区' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('renders the three panels, collapse controls, and reset action on desktop', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1440,
    });
    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
    );

    expect(screen.getByText('current context')).toBeInTheDocument();
    expect(screen.getByText('navigation slot')).toBeInTheDocument();
    expect(screen.getByText('chat slot')).toBeInTheDocument();
    expect(screen.getByText('workspace slot')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '收起会话栏' }));
    expect(screen.getByRole('button', { name: '展开会话栏' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: '恢复默认布局' }));
    expect(screen.getByRole('button', { name: '收起会话栏' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('uses the observed container width and disconnects the observer', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1440,
    });
    let emitWidth!: (width: number) => void;
    const disconnectMock = vi.fn();
    const observeMock = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          emitWidth = (width) =>
            callback(
              [{ contentRect: { width } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            );
        }
        observe = observeMock;
        disconnect = disconnectMock;
      },
    );
    const view = render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
    );

    act(() => emitWidth(900));
    expect(
      view.container.querySelector('.qa-workbench-layout'),
    ).toHaveAttribute('data-layout-mode', 'compact');
    const workspaceTrigger = screen.getByRole('button', {
      name: /^工作区$/,
    });
    fireEvent.click(workspaceTrigger);
    const closeWorkspaceButton = screen.getByRole('button', {
      name: '关闭工作区',
    });
    expect(closeWorkspaceButton).toBeInTheDocument();
    closeWorkspaceButton.focus();
    fireEvent.keyDown(closeWorkspaceButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(closeWorkspaceButton);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(workspaceTrigger).toHaveAttribute('aria-expanded', 'false'),
    );
    expect(document.activeElement).toBe(workspaceTrigger);

    view.unmount();
    expect(observeMock).toHaveBeenCalledOnce();
    expect(disconnectMock).toHaveBeenCalledOnce();
  });

  it('keeps workspace state mounted while changing layout modes', () => {
    let emitWidth!: (width: number) => void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          emitWidth = (width) =>
            callback(
              [{ contentRect: { width } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            );
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    function StatefulWorkspace() {
      const [count, setCount] = React.useState(0);
      return (
        <button onClick={() => setCount((value) => value + 1)} type="button">
          Workspace state {count}
        </button>
      );
    }
    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<StatefulWorkspace />}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '展开工作区' }));
    fireEvent.click(screen.getByRole('button', { name: 'Workspace state 0' }));
    act(() => emitWidth(900));
    fireEvent.click(screen.getByRole('button', { name: /^工作区$/ }));

    expect(
      screen.getByRole('button', { name: 'Workspace state 1' }),
    ).toBeInTheDocument();
  });

  it('switches to one panel on narrow screens and exposes selected tab state', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 600,
    });
    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
    );

    expect(screen.getByRole('tab', { name: '对话' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(screen.getByRole('tab', { name: '工作区' }));
    expect(screen.getByRole('tab', { name: '工作区' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel', { name: '工作区' })).toContainElement(
      screen.getByText('workspace slot'),
    );
  });

  it('selects breakpoints from available width', () => {
    expect(getWorkbenchLayoutMode(1200)).toBe('desktop');
    expect(getWorkbenchLayoutMode(900)).toBe('compact');
    expect(getWorkbenchLayoutMode(600)).toBe('narrow');
  });

  it('maps common viewports and zoom factors to container modes without overflow assumptions', () => {
    // Available width ≈ CSS viewport - AdminShell sidebar (220) - content padding (20).
    // Zoom shrinks the CSS viewport (device pixels / zoom).
    const cases: Array<{
      viewport: number;
      zoom: number;
      mode: ReturnType<typeof getWorkbenchLayoutMode>;
    }> = [
      { viewport: 1181, zoom: 1, mode: 'compact' },
      { viewport: 1181, zoom: 1.25, mode: 'compact' },
      { viewport: 1280, zoom: 1, mode: 'desktop' },
      { viewport: 1280, zoom: 1.25, mode: 'compact' },
      { viewport: 1440, zoom: 1, mode: 'desktop' },
      { viewport: 1440, zoom: 1.5, mode: 'compact' },
      { viewport: 1920, zoom: 1, mode: 'desktop' },
      // 1920@150% → CSS 1280 → available 1040 → desktop (boundary inclusive)
      { viewport: 1920, zoom: 1.5, mode: 'desktop' },
    ];

    for (const item of cases) {
      const cssViewport = item.viewport / item.zoom;
      const available = estimateWorkbenchAvailableWidth(cssViewport);
      expect(getWorkbenchLayoutMode(available)).toBe(item.mode);
    }
    expect(estimateWorkbenchAvailableWidth(1280)).toBe(1040);
    expect(estimateWorkbenchAvailableWidth(1181)).toBe(941);
  });


  it('exits focus mode with Escape and restores the document scroll position', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    Object.defineProperty(window, 'scrollX', { configurable: true, value: 11 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 28 });
    const shell = document.createElement('div');
    shell.className = 'rag-admin-shell';
    document.body.appendChild(shell);
    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
      { container: shell },
    );

    fireEvent.click(screen.getByRole('button', { name: '进入专注模式' }));
    expect(shell).toHaveClass('rag-admin-focused');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(shell).not.toHaveClass('rag-admin-focused'));
    expect(window.scrollTo).toHaveBeenCalledWith(11, 28);
  });

  it('requests full screen and exits it on Escape', async () => {
    const originalFullscreen = Object.getOwnPropertyDescriptor(
      document,
      'fullscreenElement',
    );
    const originalExit = Object.getOwnPropertyDescriptor(
      document,
      'exitFullscreen',
    );
    const originalRequest = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestFullscreen',
    );
    const requestFullscreen = vi.fn(function (this: HTMLElement) {
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: this,
      });
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    const exitFullscreen = vi.fn(() => {
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: null,
      });
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null,
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });

    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '进入全屏' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '退出全屏' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '进入全屏' })).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    );
    expect(requestFullscreen).toHaveBeenCalledOnce();
    expect(exitFullscreen).toHaveBeenCalledOnce();

    if (originalFullscreen) {
      Object.defineProperty(document, 'fullscreenElement', originalFullscreen);
    } else {
      Reflect.deleteProperty(document, 'fullscreenElement');
    }
    if (originalExit) {
      Object.defineProperty(document, 'exitFullscreen', originalExit);
    } else {
      Reflect.deleteProperty(document, 'exitFullscreen');
    }
    if (originalRequest) {
      Object.defineProperty(
        HTMLElement.prototype,
        'requestFullscreen',
        originalRequest,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
    }
  });
});
