import React from "react";

export const WORKBENCH_LAYOUT_STORAGE_KEY = "qa_ops_workbench_layout_v1";

export const WORKBENCH_LAYOUT_LIMITS = {
  navigationMin: 220,
  navigationMax: 360,
  workspaceMin: 300,
  workspaceMax: 460,
} as const;

export interface WorkbenchLayoutPreferences {
  navigationSize: number;
  workspaceSize: number;
  navigationCollapsed: boolean;
  workspaceCollapsed: boolean;
}

const DEFAULT_PREFERENCES: WorkbenchLayoutPreferences = {
  navigationSize: 280,
  workspaceSize: 360,
  navigationCollapsed: false,
  workspaceCollapsed: false,
};

function clamp(value: unknown, minimum: number, maximum: number, fallback: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

export function normalizeWorkbenchLayoutPreferences(
  value: unknown,
): WorkbenchLayoutPreferences {
  if (!value || typeof value !== "object") return { ...DEFAULT_PREFERENCES };
  const input = value as Partial<WorkbenchLayoutPreferences>;
  return {
    navigationSize: clamp(
      input.navigationSize,
      WORKBENCH_LAYOUT_LIMITS.navigationMin,
      WORKBENCH_LAYOUT_LIMITS.navigationMax,
      DEFAULT_PREFERENCES.navigationSize,
    ),
    workspaceSize: clamp(
      input.workspaceSize,
      WORKBENCH_LAYOUT_LIMITS.workspaceMin,
      WORKBENCH_LAYOUT_LIMITS.workspaceMax,
      DEFAULT_PREFERENCES.workspaceSize,
    ),
    navigationCollapsed: input.navigationCollapsed === true,
    workspaceCollapsed: input.workspaceCollapsed === true,
  };
}

function readPreferences(): WorkbenchLayoutPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(WORKBENCH_LAYOUT_STORAGE_KEY);
    return raw
      ? normalizeWorkbenchLayoutPreferences(JSON.parse(raw))
      : { ...DEFAULT_PREFERENCES };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function useWorkbenchLayout() {
  const [preferences, setPreferences] = React.useState(readPreferences);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(
        WORKBENCH_LAYOUT_STORAGE_KEY,
        JSON.stringify(preferences),
      );
    } catch {
      // Layout preferences are optional when browser storage is unavailable.
    }
  }, [preferences]);

  const onResize = React.useCallback((sizes: number[]) => {
    if (sizes.length < 3) return;
    setPreferences((current) => ({
      ...current,
      navigationSize: current.navigationCollapsed
        ? current.navigationSize
        : clamp(
            sizes[0],
            WORKBENCH_LAYOUT_LIMITS.navigationMin,
            WORKBENCH_LAYOUT_LIMITS.navigationMax,
            current.navigationSize,
          ),
      workspaceSize: current.workspaceCollapsed
        ? current.workspaceSize
        : clamp(
            sizes[2],
            WORKBENCH_LAYOUT_LIMITS.workspaceMin,
            WORKBENCH_LAYOUT_LIMITS.workspaceMax,
            current.workspaceSize,
          ),
    }));
  }, []);

  const onResizeEnd = onResize;

  const toggleNavigation = React.useCallback(() => {
    setPreferences((current) => ({
      ...current,
      navigationCollapsed: !current.navigationCollapsed,
    }));
  }, []);

  const toggleWorkspace = React.useCallback(() => {
    setPreferences((current) => ({
      ...current,
      workspaceCollapsed: !current.workspaceCollapsed,
    }));
  }, []);

  return {
    preferences,
    onResize,
    onResizeEnd,
    toggleNavigation,
    toggleWorkspace,
  };
}
