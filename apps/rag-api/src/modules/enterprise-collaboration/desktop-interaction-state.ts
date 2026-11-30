/**
 * B19 — focus mode / multi-task tab scopes / layout presets (limited persistence).
 */

export interface LayoutSnapshot {
  workspaceCollapsed: boolean;
  panelWidths: number[];
  focusedPane: 'chat' | 'workspace' | 'tasks';
}

export interface TaskTabState {
  tabId: string;
  scopeId: string;
  openFileIds: string[];
  layout: LayoutSnapshot;
}

export interface DesktopInteractionState {
  focusMode: boolean;
  preFocusLayout?: LayoutSnapshot;
  tabs: TaskTabState[];
  activeTabId?: string;
  recentFileIds: string[];
  layoutPreset?: LayoutSnapshot;
}

export function enterFocusMode(
  state: DesktopInteractionState,
  current: LayoutSnapshot,
): DesktopInteractionState {
  if (state.focusMode) return state;
  return {
    ...state,
    focusMode: true,
    preFocusLayout: { ...current, panelWidths: [...current.panelWidths] },
  };
}

export function exitFocusMode(
  state: DesktopInteractionState,
): { state: DesktopInteractionState; restore?: LayoutSnapshot } {
  if (!state.focusMode) return { state };
  const restore = state.preFocusLayout;
  return {
    state: { ...state, focusMode: false, preFocusLayout: undefined },
    restore,
  };
}

export function upsertTaskTab(
  state: DesktopInteractionState,
  tab: TaskTabState,
): DesktopInteractionState {
  const tabs = state.tabs.filter((t) => t.tabId !== tab.tabId);
  tabs.push({
    ...tab,
    openFileIds: [...tab.openFileIds],
    layout: {
      ...tab.layout,
      panelWidths: [...tab.layout.panelWidths],
    },
  });
  return { ...state, tabs, activeTabId: tab.tabId };
}

export function switchTaskTab(
  state: DesktopInteractionState,
  tabId: string,
): DesktopInteractionState {
  if (!state.tabs.some((t) => t.tabId === tabId)) {
    throw new Error('tab_missing');
  }
  return { ...state, activeTabId: tabId };
}

export function rememberRecentFile(
  state: DesktopInteractionState,
  fileId: string,
  limit = 12,
): DesktopInteractionState {
  const recentFileIds = [
    fileId,
    ...state.recentFileIds.filter((id) => id !== fileId),
  ].slice(0, limit);
  return { ...state, recentFileIds };
}

export function saveLayoutPreset(
  state: DesktopInteractionState,
  layout: LayoutSnapshot,
): DesktopInteractionState {
  return {
    ...state,
    layoutPreset: {
      ...layout,
      panelWidths: [...layout.panelWidths],
    },
  };
}
