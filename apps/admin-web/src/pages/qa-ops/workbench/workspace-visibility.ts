/**
 * B16 — right workspace visibility by task shape (data-driven, not fake tabs).
 */
export type WorkspaceTaskKind =
  | 'qa'
  | 'files'
  | 'code'
  | 'execution'
  | 'approval'
  | 'delivery';

export interface WorkspaceVisibility {
  defaultCollapsed: boolean;
  allowFiles: boolean;
  allowPreview: boolean;
  allowChanges: boolean;
  allowExecution: boolean;
}

export function resolveWorkspaceVisibility(input: {
  taskKind?: WorkspaceTaskKind;
  hasFiles?: boolean;
  hasPreview?: boolean;
  hasDiff?: boolean;
  hasExecution?: boolean;
}): WorkspaceVisibility {
  const kind = input.taskKind ?? 'qa';
  const pureQa = kind === 'qa' && !input.hasFiles && !input.hasExecution;
  return {
    defaultCollapsed: pureQa,
    allowFiles: true,
    allowPreview: Boolean(input.hasPreview || input.hasFiles),
    allowChanges: Boolean(input.hasDiff) && (kind === 'code' || kind === 'files'),
    allowExecution:
      Boolean(input.hasExecution) &&
      (kind === 'execution' || kind === 'code' || kind === 'approval'),
  };
}
