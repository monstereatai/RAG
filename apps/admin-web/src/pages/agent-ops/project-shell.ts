/**
 * G06 — ProjectShell layout contract (no business logic inside the shell).
 */

export type ProjectShellPanelId =
  | 'overview'
  | 'chat'
  | 'tasks'
  | 'knowledge'
  | 'files'
  | 'approvals'
  | 'delivery'
  | 'specialty';

export interface ProjectShellCapability {
  panelId: ProjectShellPanelId;
  requiredPermission?: string;
  /** Specialty panels (ecommerce/analytics/ops) opt in by capability key. */
  capabilityKey?: string;
}

export interface ProjectShellState {
  activePanel: ProjectShellPanelId;
  selectedFileId?: string;
  scrollTopByPanel: Partial<Record<ProjectShellPanelId, number>>;
}

export const DEFAULT_PROJECT_SHELL_PANELS: ProjectShellCapability[] = [
  { panelId: 'overview' },
  { panelId: 'chat', requiredPermission: 'admin:qa-ops:read' },
  { panelId: 'tasks', requiredPermission: 'admin:qa-ops:read' },
  { panelId: 'knowledge', requiredPermission: 'admin:qa-ops:read' },
  { panelId: 'files', requiredPermission: 'admin:qa-ops:read' },
  { panelId: 'approvals', requiredPermission: 'admin:qa-ops:write' },
  { panelId: 'delivery', requiredPermission: 'admin:qa-ops:read' },
  {
    panelId: 'specialty',
    requiredPermission: 'admin:qa-ops:read',
    capabilityKey: 'project.specialty',
  },
];

export function resolveVisibleProjectPanels(input: {
  panels?: ProjectShellCapability[];
  permissions: string[];
  capabilities: string[];
  specialtyLoadError?: boolean;
}): ProjectShellCapability[] {
  const panels = input.panels ?? DEFAULT_PROJECT_SHELL_PANELS;
  return panels.filter((panel) => {
    if (
      panel.requiredPermission &&
      !input.permissions.includes(panel.requiredPermission)
    ) {
      return false;
    }
    if (
      panel.capabilityKey &&
      !input.capabilities.includes(panel.capabilityKey)
    ) {
      return false;
    }
    if (panel.panelId === 'specialty' && input.specialtyLoadError) {
      // Keep slot but callers render independent degraded empty state.
      return true;
    }
    return true;
  });
}

export function restoreProjectShellState(
  raw: unknown,
  fallback: ProjectShellState = {
    activePanel: 'overview',
    scrollTopByPanel: {},
  },
): ProjectShellState {
  if (!raw || typeof raw !== 'object') return { ...fallback, scrollTopByPanel: {} };
  const record = raw as Record<string, unknown>;
  const activePanel =
    typeof record.activePanel === 'string' &&
    DEFAULT_PROJECT_SHELL_PANELS.some((item) => item.panelId === record.activePanel)
      ? (record.activePanel as ProjectShellPanelId)
      : fallback.activePanel;
  const selectedFileId =
    typeof record.selectedFileId === 'string'
      ? record.selectedFileId
      : undefined;
  const scrollTopByPanel: ProjectShellState['scrollTopByPanel'] = {};
  const scrollRaw = record.scrollTopByPanel;
  if (scrollRaw && typeof scrollRaw === 'object') {
    for (const [key, value] of Object.entries(
      scrollRaw as Record<string, unknown>,
    )) {
      if (
        DEFAULT_PROJECT_SHELL_PANELS.some((item) => item.panelId === key) &&
        typeof value === 'number' &&
        Number.isFinite(value)
      ) {
        scrollTopByPanel[key as ProjectShellPanelId] = value;
      }
    }
  }
  return { activePanel, selectedFileId, scrollTopByPanel };
}

/** Shell only composes slots — business panels stay external components. */
export function projectShellSlots(
  visible: ProjectShellCapability[],
): ProjectShellPanelId[] {
  return visible.map((item) => item.panelId);
}
