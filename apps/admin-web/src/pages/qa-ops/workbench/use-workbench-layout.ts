import React from 'react';

export const WORKBENCH_LAYOUT_STORAGE_KEY = 'qa_ops_workbench_layout_v2';
export const LEGACY_WORKBENCH_LAYOUT_STORAGE_KEY = 'qa_ops_workbench_layout_v1';
export const WORKBENCH_LAYOUT_PREFERENCES_VERSION = 2;

export const WORKBENCH_LAYOUT_BREAKPOINTS = {
  desktopMin: 1040,
  narrowMax: 640,
} as const;

export const WORKBENCH_LAYOUT_LIMITS = {
  navigationMin: 220,
  navigationMax: 360,
  navigationCollapsed: 0,
  workspaceMin: 300,
  workspaceMax: 460,
  workspaceCollapsed: 0,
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
  /** B16.02 — pure QA defaults to a collapsed right workspace. */
  workspaceCollapsed: true,
};

function clamp(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

export function normalizeWorkbenchLayoutPreferences(
  value: unknown,
): WorkbenchLayoutPreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_PREFERENCES };
  const record = value as {
    version?: unknown;
    preferences?: unknown;
  } & Partial<WorkbenchLayoutPreferences>;
  if (
    record.version !== undefined &&
    record.version !== 1 &&
    record.version !== WORKBENCH_LAYOUT_PREFERENCES_VERSION
  ) {
    return { ...DEFAULT_PREFERENCES };
  }
  const input = (
    record.preferences && typeof record.preferences === 'object'
      ? record.preferences
      : record
  ) as Partial<WorkbenchLayoutPreferences>;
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
  if (typeof window === 'undefined') return { ...DEFAULT_PREFERENCES };
  for (const key of [
    WORKBENCH_LAYOUT_STORAGE_KEY,
    LEGACY_WORKBENCH_LAYOUT_STORAGE_KEY,
  ]) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      const version =
        parsed && typeof parsed === 'object' && 'version' in parsed
          ? (parsed as { version?: unknown }).version
          : undefined;
      if (
        key === WORKBENCH_LAYOUT_STORAGE_KEY &&
        version !== WORKBENCH_LAYOUT_PREFERENCES_VERSION
      ) {
        continue;
      }
      return normalizeWorkbenchLayoutPreferences(parsed);
    } catch {
      // Try the legacy key if the current preference is malformed or inaccessible.
    }
  }
  return { ...DEFAULT_PREFERENCES };
}

function persistPreferences(preferences: WorkbenchLayoutPreferences) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      WORKBENCH_LAYOUT_STORAGE_KEY,
      JSON.stringify({
        version: WORKBENCH_LAYOUT_PREFERENCES_VERSION,
        savedAt: Date.now(),
        preferences,
      }),
    );
  } catch {
    // Layout preferences are optional when browser storage is unavailable.
  }
}

export function useWorkbenchLayout() {
  const [preferences, setPreferences] = React.useState(readPreferences);
  const preferencesRef = React.useRef(preferences);

  const updatePreferences = React.useCallback(
    (
      update: (
        current: WorkbenchLayoutPreferences,
      ) => WorkbenchLayoutPreferences,
      persist = false,
    ) => {
      const next = update(preferencesRef.current);
      preferencesRef.current = next;
      setPreferences(next);
      if (persist) persistPreferences(next);
    },
    [],
  );

  const onResize = React.useCallback(
    (sizes: number[]) => {
      if (sizes.length < 3) return;
      updatePreferences((current) => ({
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
    },
    [updatePreferences],
  );

  const onResizeEnd = React.useCallback(
    (sizes: number[]) => {
      if (sizes.length < 3) return;
      updatePreferences(
        (current) => ({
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
        }),
        true,
      );
    },
    [updatePreferences],
  );

  const toggleNavigation = React.useCallback(() => {
    updatePreferences(
      (current) => ({
        ...current,
        navigationCollapsed: !current.navigationCollapsed,
      }),
      true,
    );
  }, [updatePreferences]);

  const toggleWorkspace = React.useCallback(() => {
    updatePreferences(
      (current) => ({
        ...current,
        workspaceCollapsed: !current.workspaceCollapsed,
      }),
      true,
    );
  }, [updatePreferences]);

  const resetPreferences = React.useCallback(() => {
    const next = { ...DEFAULT_PREFERENCES };
    preferencesRef.current = next;
    setPreferences(next);
    persistPreferences(next);
  }, []);

  return {
    preferences,
    onResize,
    onResizeEnd,
    resetPreferences,
    toggleNavigation,
    toggleWorkspace,
  };
}
