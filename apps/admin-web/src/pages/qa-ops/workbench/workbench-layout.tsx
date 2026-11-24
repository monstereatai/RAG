import { Splitter } from "antd";
import React from "react";
import styles from "./workbench-layout.module.less";
import {
  useWorkbenchLayout,
  WORKBENCH_LAYOUT_LIMITS,
} from "./use-workbench-layout";

type WorkbenchPanel = "navigation" | "chat" | "workspace";
type CompactPanel = Exclude<WorkbenchPanel, "chat"> | null;

export interface WorkbenchLayoutProps {
  header: React.ReactNode;
  navigation: React.ReactNode;
  chat: React.ReactNode;
  workspace: React.ReactNode;
}

function getLayoutMode(width: number): "desktop" | "compact" | "narrow" {
  if (width <= 760) return "narrow";
  if (width <= 1180) return "compact";
  return "desktop";
}

export function WorkbenchLayout({
  header,
  navigation,
  chat,
  workspace,
}: WorkbenchLayoutProps) {
  const {
    preferences,
    onResize,
    onResizeEnd,
    toggleNavigation,
    toggleWorkspace,
  } = useWorkbenchLayout();
  const [layoutMode, setLayoutMode] = React.useState(() =>
    getLayoutMode(typeof window === "undefined" ? 1440 : window.innerWidth),
  );
  const [narrowPanel, setNarrowPanel] = React.useState<WorkbenchPanel>("chat");
  const [compactPanel, setCompactPanel] = React.useState<CompactPanel>(null);

  React.useEffect(() => {
    const updateLayoutMode = () => setLayoutMode(getLayoutMode(window.innerWidth));
    window.addEventListener("resize", updateLayoutMode);
    return () => window.removeEventListener("resize", updateLayoutMode);
  }, []);

  const toggleCompactPanel = (panel: Exclude<WorkbenchPanel, "chat">) => {
    setCompactPanel((current) => (current === panel ? null : panel));
  };

  return (
    <div className={styles.workbench}>
      <header className={styles.header}>
        <div className={styles.headerContent}>{header}</div>
        {layoutMode === "desktop" ? (
          <div className={styles.headerActions}>
            <button
              aria-expanded={!preferences.navigationCollapsed}
              aria-label={`${preferences.navigationCollapsed ? "展开" : "收起"}会话栏`}
              className={styles.headerButton}
              onClick={toggleNavigation}
              type="button"
            >
              {preferences.navigationCollapsed ? "展开会话栏" : "收起会话栏"}
            </button>
            <button
              aria-expanded={!preferences.workspaceCollapsed}
              aria-label={`${preferences.workspaceCollapsed ? "展开" : "收起"}工作区`}
              className={styles.headerButton}
              onClick={toggleWorkspace}
              type="button"
            >
              {preferences.workspaceCollapsed ? "展开工作区" : "收起工作区"}
            </button>
          </div>
        ) : layoutMode === "compact" ? (
          <div className={styles.headerActions}>
            <button
              aria-expanded={compactPanel === "navigation"}
              className={styles.headerButton}
              onClick={() => toggleCompactPanel("navigation")}
              type="button"
            >
              会话
            </button>
            <button
              aria-expanded={compactPanel === "workspace"}
              className={styles.headerButton}
              onClick={() => toggleCompactPanel("workspace")}
              type="button"
            >
              工作区
            </button>
          </div>
        ) : null}
      </header>

      {layoutMode === "desktop" ? (
        <Splitter
          className={styles.splitter}
          onResize={onResize}
          onResizeEnd={onResizeEnd}
        >
          <Splitter.Panel
            className={styles.splitterPanel}
            max={preferences.navigationCollapsed ? 0 : WORKBENCH_LAYOUT_LIMITS.navigationMax}
            min={preferences.navigationCollapsed ? 0 : WORKBENCH_LAYOUT_LIMITS.navigationMin}
            resizable={!preferences.navigationCollapsed}
            size={preferences.navigationCollapsed ? 0 : preferences.navigationSize}
          >
            <div className={styles.panelContent}>{navigation}</div>
          </Splitter.Panel>
          <Splitter.Panel className={styles.splitterPanel} min={480}>
            <div className={styles.panelContent}>{chat}</div>
          </Splitter.Panel>
          <Splitter.Panel
            className={styles.splitterPanel}
            max={preferences.workspaceCollapsed ? 0 : WORKBENCH_LAYOUT_LIMITS.workspaceMax}
            min={preferences.workspaceCollapsed ? 0 : WORKBENCH_LAYOUT_LIMITS.workspaceMin}
            resizable={!preferences.workspaceCollapsed}
            size={preferences.workspaceCollapsed ? 0 : preferences.workspaceSize}
          >
            <div className={styles.panelContent}>{workspace}</div>
          </Splitter.Panel>
        </Splitter>
      ) : layoutMode === "compact" ? (
        <div className={styles.compactLayout}>
          <div className={styles.compactChat}>{chat}</div>
          {compactPanel && (
            <div
              aria-label="关闭工作区面板"
              className={styles.overlayBackdrop}
              onClick={() => setCompactPanel(null)}
              role="presentation"
            >
              <aside
                aria-label={compactPanel === "navigation" ? "会话列表" : "工作区"}
                className={styles.overlayPanel}
                onClick={(event) => event.stopPropagation()}
              >
                {compactPanel === "navigation" ? navigation : workspace}
              </aside>
            </div>
          )}
        </div>
      ) : (
        <div className={styles.narrowLayout}>
          <nav aria-label="工作台面板切换" className={styles.narrowSwitcher}>
            {(
              [
                ["navigation", "会话"],
                ["chat", "对话"],
                ["workspace", "工作区"],
              ] as const
            ).map(([panel, label]) => (
              <button
                aria-pressed={narrowPanel === panel}
                className={styles.switcherButton}
                key={panel}
                onClick={() => setNarrowPanel(panel)}
                type="button"
              >
                {label}
              </button>
            ))}
          </nav>
          <section className={styles.narrowPanel}>
            {narrowPanel === "navigation"
              ? navigation
              : narrowPanel === "workspace"
                ? workspace
                : chat}
          </section>
        </div>
      )}
    </div>
  );
}
