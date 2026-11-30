import { Splitter } from 'antd';
import React from 'react';
import {
  useWorkbenchLayout,
  WORKBENCH_LAYOUT_BREAKPOINTS,
  WORKBENCH_LAYOUT_LIMITS,
} from './use-workbench-layout';
import styles from './workbench-layout.module.less';

type WorkbenchPanel = 'navigation' | 'chat' | 'workspace';
type CompactPanel = Exclude<WorkbenchPanel, 'chat'> | null;
type LayoutMode = 'desktop' | 'compact' | 'narrow';

export interface WorkbenchLayoutProps {
  header: React.ReactNode;
  navigation: React.ReactNode;
  chat: React.ReactNode;
  workspace: React.ReactNode;
  revealWorkspaceRequestId?: number;
}

/** Estimate QA workbench container width from a browser viewport. */
export function estimateWorkbenchAvailableWidth(
  viewportWidth: number,
  shellSidebarWidth = 220,
  chromePadding = 20,
) {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0;
  return Math.max(0, Math.round(viewportWidth - shellSidebarWidth - chromePadding));
}

export function getWorkbenchLayoutMode(width: number): LayoutMode {
  if (width <= WORKBENCH_LAYOUT_BREAKPOINTS.narrowMax) return 'narrow';
  if (width < WORKBENCH_LAYOUT_BREAKPOINTS.desktopMin) return 'compact';
  return 'desktop';
}

export function WorkbenchLayout({
  header,
  navigation,
  chat,
  workspace,
  revealWorkspaceRequestId,
}: WorkbenchLayoutProps) {
  const {
    preferences,
    onResize,
    onResizeEnd,
    resetPreferences,
    toggleNavigation,
    toggleWorkspace,
  } = useWorkbenchLayout();
  const workbenchRef = React.useRef<HTMLDivElement>(null);
  const previousScrollPositionRef = React.useRef<
    { x: number; y: number } | undefined
  >(undefined);
  const navigationContentRef = React.useRef<HTMLDivElement>(null);
  const workspaceContentRef = React.useRef<HTMLDivElement>(null);
  const compactReturnFocusRef = React.useRef<HTMLElement | null>(null);
  const revealedWorkspaceRequest = React.useRef<number>(undefined);
  const [containerWidth, setContainerWidth] = React.useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  const [narrowPanel, setNarrowPanel] = React.useState<WorkbenchPanel>('chat');
  const [compactPanel, setCompactPanel] = React.useState<CompactPanel>(null);
  const [focusMode, setFocusMode] = React.useState(false);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [fullscreenError, setFullscreenError] = React.useState<string>();
  const layoutMode = getWorkbenchLayoutMode(containerWidth);

  React.useEffect(() => {
    if (
      revealWorkspaceRequestId === undefined ||
      revealedWorkspaceRequest.current === revealWorkspaceRequestId
    ) {
      return;
    }
    revealedWorkspaceRequest.current = revealWorkspaceRequestId;
    if (layoutMode === 'narrow') {
      setNarrowPanel('workspace');
    } else if (layoutMode === 'compact') {
      setCompactPanel('workspace');
    } else if (preferences.workspaceCollapsed) {
      toggleWorkspace();
    }
  }, [
    layoutMode,
    preferences.workspaceCollapsed,
    revealWorkspaceRequestId,
    toggleWorkspace,
  ]);

  React.useEffect(() => {
    const element = workbenchRef.current;
    if (!element) return;

    const updateWidth = (width?: number) => {
      const measuredWidth =
        width ?? (element.getBoundingClientRect().width || element.clientWidth);
      const nextWidth = Math.round(measuredWidth);
      if (nextWidth > 0) {
        setContainerWidth((current) =>
          current === nextWidth ? current : nextWidth,
        );
      }
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        updateWidth(entries[0]?.contentRect.width);
      });
      observer.observe(element);
      return () => observer.disconnect();
    }

    const handleWindowResize = () => updateWidth();
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  React.useEffect(() => {
    if (layoutMode !== 'compact' && compactPanel) setCompactPanel(null);
  }, [compactPanel, layoutMode]);

  React.useEffect(() => {
    const page = workbenchRef.current?.closest('.rag-module-page');
    const shell = workbenchRef.current?.closest('.rag-admin-shell');
    if (focusMode && !previousScrollPositionRef.current) {
      previousScrollPositionRef.current = {
        x: window.scrollX,
        y: window.scrollY,
      };
    }
    page?.classList.toggle('rag-module-page-focused', focusMode);
    shell?.classList.toggle('rag-admin-focused', focusMode);
    if (!focusMode && previousScrollPositionRef.current) {
      window.scrollTo(
        previousScrollPositionRef.current.x,
        previousScrollPositionRef.current.y,
      );
      previousScrollPositionRef.current = undefined;
    }
    return () => {
      page?.classList.remove('rag-module-page-focused');
      shell?.classList.remove('rag-admin-focused');
      if (previousScrollPositionRef.current) {
        window.scrollTo(
          previousScrollPositionRef.current.x,
          previousScrollPositionRef.current.y,
        );
        previousScrollPositionRef.current = undefined;
      }
    };
  }, [focusMode]);

  React.useEffect(() => {
    const handleFullscreenChange = () => {
      const active = document.fullscreenElement === workbenchRef.current;
      setIsFullscreen(active);
      if (!active) setFocusMode(false);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () =>
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  React.useEffect(() => {
    if (compactPanel) {
      const target =
        compactPanel === 'navigation'
          ? navigationContentRef.current
          : workspaceContentRef.current;
      target?.focus();
      return;
    }
    compactReturnFocusRef.current?.focus();
    compactReturnFocusRef.current = null;
  }, [compactPanel]);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (compactPanel && event.key === 'Tab') {
        const panelId =
          compactPanel === 'navigation'
            ? 'workbench-navigation'
            : 'workbench-workspace';
        const panel = document.getElementById(panelId);
        const panelFrame = panel?.closest(`.${styles.panelFrame}`);
        const focusable = panelFrame?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        const first = focusable?.[0];
        const last = focusable?.[focusable.length - 1];
        if (!first || !last) {
          event.preventDefault();
          panel?.focus();
          return;
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (event.key !== 'Escape') return;
      if (compactPanel) {
        setCompactPanel(null);
        return;
      }
      if (document.fullscreenElement === workbenchRef.current) {
        void document.exitFullscreen();
        return;
      }
      if (focusMode) setFocusMode(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [compactPanel, focusMode]);

  const toggleCompactPanel = (
    panel: Exclude<WorkbenchPanel, 'chat'>,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    compactReturnFocusRef.current = event.currentTarget;
    setCompactPanel((current) => (current === panel ? null : panel));
  };

  const closeCompactPanel = () => setCompactPanel(null);
  const navigationVisible =
    layoutMode === 'desktop'
      ? !preferences.navigationCollapsed
      : layoutMode === 'compact'
        ? compactPanel === 'navigation'
        : narrowPanel === 'navigation';
  const workspaceVisible =
    layoutMode === 'desktop'
      ? !preferences.workspaceCollapsed
      : layoutMode === 'compact'
        ? compactPanel === 'workspace'
        : narrowPanel === 'workspace';
  const chatVisible = layoutMode !== 'narrow' || narrowPanel === 'chat';

  const handleResize = React.useCallback(
    (sizes: number[]) => {
      if (layoutMode === 'desktop') onResize(sizes);
    },
    [layoutMode, onResize],
  );
  const handleResizeEnd = React.useCallback(
    (sizes: number[]) => {
      if (layoutMode === 'desktop') onResizeEnd(sizes);
    },
    [layoutMode, onResizeEnd],
  );

  const toggleFullscreen = async () => {
    const element = workbenchRef.current;
    if (!element) return;
    setFullscreenError(undefined);
    try {
      if (document.fullscreenElement === element) {
        await document.exitFullscreen();
      } else if (element.requestFullscreen) {
        await element.requestFullscreen();
      } else {
        setFullscreenError('当前浏览器不支持全屏');
      }
    } catch {
      setFullscreenError('无法切换到全屏模式');
    }
  };

  return (
    <div
      className={`qa-workbench-layout ${styles.workbench} ${styles[layoutMode] ?? ''}`}
      data-compact-panel={compactPanel ?? undefined}
      data-focus-mode={focusMode ? 'true' : undefined}
      data-layout-mode={layoutMode}
      data-narrow-panel={narrowPanel}
      ref={workbenchRef}
    >
      <header className={styles.header}>
        <div className={styles.headerContent}>{header}</div>
        <div className={styles.headerActions}>
          {layoutMode === 'desktop' ? (
            <>
              <button
                aria-controls="workbench-navigation"
                aria-expanded={navigationVisible}
                className={styles.headerButton}
                onClick={toggleNavigation}
                type="button"
              >
                {preferences.navigationCollapsed ? '展开会话栏' : '收起会话栏'}
              </button>
              <button
                aria-controls="workbench-workspace"
                aria-expanded={workspaceVisible}
                className={styles.headerButton}
                onClick={toggleWorkspace}
                type="button"
              >
                {preferences.workspaceCollapsed ? '展开工作区' : '收起工作区'}
              </button>
            </>
          ) : layoutMode === 'compact' ? (
            <>
              <button
                aria-controls="workbench-navigation"
                aria-expanded={compactPanel === 'navigation'}
                className={styles.headerButton}
                onClick={(event) => toggleCompactPanel('navigation', event)}
                type="button"
              >
                会话
              </button>
              <button
                aria-controls="workbench-workspace"
                aria-expanded={compactPanel === 'workspace'}
                className={styles.headerButton}
                onClick={(event) => toggleCompactPanel('workspace', event)}
                type="button"
              >
                工作区
              </button>
            </>
          ) : null}
          <button
            aria-label={focusMode ? '退出专注模式' : '进入专注模式'}
            aria-pressed={focusMode}
            className={styles.headerButton}
            onClick={() => setFocusMode((current) => !current)}
            type="button"
          >
            {focusMode ? '退出专注' : '专注模式'}
          </button>
          <button
            aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
            aria-pressed={isFullscreen}
            className={styles.headerButton}
            onClick={() => void toggleFullscreen()}
            type="button"
          >
            {isFullscreen ? '退出全屏' : '全屏'}
          </button>
          <button
            aria-label="恢复默认布局"
            className={styles.headerButton}
            onClick={() => {
              resetPreferences();
              setCompactPanel(null);
              setNarrowPanel('chat');
            }}
            title="恢复默认布局"
            type="button"
          >
            默认布局
          </button>
        </div>
      </header>

      <div className={styles.body}>
        {layoutMode === 'compact' && compactPanel && (
          <button
            aria-label="关闭侧边面板"
            className={styles.overlayBackdrop}
            onClick={closeCompactPanel}
            type="button"
          />
        )}

        {layoutMode === 'narrow' && (
          <div
            aria-label="工作台面板切换"
            className={styles.narrowSwitcher}
            role="tablist"
          >
            {(
              [
                ['navigation', '会话'],
                ['chat', '对话'],
                ['workspace', '工作区'],
              ] as const
            ).map(([panel, label]) => (
              <button
                aria-controls={`workbench-${panel}`}
                aria-selected={narrowPanel === panel}
                className={styles.switcherButton}
                id={`workbench-tab-${panel}`}
                key={panel}
                onClick={() => setNarrowPanel(panel)}
                role="tab"
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <Splitter
          className={styles.splitter}
          onResize={handleResize}
          onResizeEnd={handleResizeEnd}
        >
          <Splitter.Panel
            className={`${styles.splitterPanel} ${styles.navigationPanel}`}
            max={
              layoutMode === 'desktop' && !preferences.navigationCollapsed
                ? WORKBENCH_LAYOUT_LIMITS.navigationMax
                : WORKBENCH_LAYOUT_LIMITS.navigationCollapsed
            }
            min={
              layoutMode === 'desktop' && !preferences.navigationCollapsed
                ? WORKBENCH_LAYOUT_LIMITS.navigationMin
                : WORKBENCH_LAYOUT_LIMITS.navigationCollapsed
            }
            resizable={
              layoutMode === 'desktop' && !preferences.navigationCollapsed
            }
            size={
              layoutMode === 'desktop' && !preferences.navigationCollapsed
                ? preferences.navigationSize
                : WORKBENCH_LAYOUT_LIMITS.navigationCollapsed
            }
          >
            <div
              aria-hidden={!navigationVisible}
              className={styles.panelFrame}
              inert={!navigationVisible}
            >
              {layoutMode === 'compact' && compactPanel === 'navigation' && (
                <button
                  aria-label="关闭会话导航"
                  className={styles.panelCloseButton}
                  onClick={closeCompactPanel}
                  type="button"
                >
                  关闭
                </button>
              )}
              <section
                aria-labelledby={
                  layoutMode === 'narrow'
                    ? 'workbench-tab-navigation'
                    : 'workbench-navigation-heading'
                }
                className={styles.panelContent}
                id="workbench-navigation"
                role={layoutMode === 'narrow' ? 'tabpanel' : 'region'}
                ref={navigationContentRef}
                tabIndex={compactPanel === 'navigation' ? -1 : undefined}
              >
                <h2
                  className={styles.visuallyHidden}
                  id="workbench-navigation-heading"
                >
                  会话导航
                </h2>
                {navigation}
              </section>
            </div>
          </Splitter.Panel>
          <Splitter.Panel
            className={`${styles.splitterPanel} ${styles.chatPanel}`}
            min={layoutMode === 'desktop' ? 480 : 0}
          >
            <section
              aria-hidden={!chatVisible}
              aria-labelledby={
                layoutMode === 'narrow'
                  ? 'workbench-tab-chat'
                  : 'workbench-chat-heading'
              }
              className={styles.panelContent}
              id="workbench-chat"
              inert={!chatVisible}
              role={layoutMode === 'narrow' ? 'tabpanel' : 'region'}
            >
              <h2 className={styles.visuallyHidden} id="workbench-chat-heading">
                AI 对话
              </h2>
              {chat}
            </section>
          </Splitter.Panel>
          <Splitter.Panel
            className={`${styles.splitterPanel} ${styles.workspacePanel}`}
            max={
              layoutMode === 'desktop' && !preferences.workspaceCollapsed
                ? WORKBENCH_LAYOUT_LIMITS.workspaceMax
                : WORKBENCH_LAYOUT_LIMITS.workspaceCollapsed
            }
            min={
              layoutMode === 'desktop' && !preferences.workspaceCollapsed
                ? WORKBENCH_LAYOUT_LIMITS.workspaceMin
                : WORKBENCH_LAYOUT_LIMITS.workspaceCollapsed
            }
            resizable={
              layoutMode === 'desktop' && !preferences.workspaceCollapsed
            }
            size={
              layoutMode === 'desktop' && !preferences.workspaceCollapsed
                ? preferences.workspaceSize
                : WORKBENCH_LAYOUT_LIMITS.workspaceCollapsed
            }
          >
            <div
              aria-hidden={!workspaceVisible}
              className={styles.panelFrame}
              inert={!workspaceVisible}
            >
              {layoutMode === 'compact' && compactPanel === 'workspace' && (
                <button
                  aria-label="关闭工作区"
                  className={styles.panelCloseButton}
                  onClick={closeCompactPanel}
                  type="button"
                >
                  关闭
                </button>
              )}
              <section
                aria-labelledby={
                  layoutMode === 'narrow'
                    ? 'workbench-tab-workspace'
                    : 'workbench-workspace-heading'
                }
                className={styles.panelContent}
                id="workbench-workspace"
                role={layoutMode === 'narrow' ? 'tabpanel' : 'region'}
                ref={workspaceContentRef}
                tabIndex={compactPanel === 'workspace' ? -1 : undefined}
              >
                <h2
                  className={styles.visuallyHidden}
                  id="workbench-workspace-heading"
                >
                  工作区
                </h2>
                {workspace}
              </section>
            </div>
          </Splitter.Panel>
        </Splitter>
      </div>
      {fullscreenError && (
        <div aria-live="polite" className={styles.layoutStatus} role="status">
          {fullscreenError}
        </div>
      )}
    </div>
  );
}
