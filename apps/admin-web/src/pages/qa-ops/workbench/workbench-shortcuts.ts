export interface WorkbenchShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  defaultPrevented?: boolean;
}

const hasWorkbenchModifier = (event: WorkbenchShortcutEvent) =>
  event.ctrlKey === true || event.metaKey === true;

export function isWorkbenchSearchShortcut(event: WorkbenchShortcutEvent) {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    hasWorkbenchModifier(event) &&
    event.key.toLowerCase() === 'k'
  );
}

export function isWorkbenchSendShortcut(event: WorkbenchShortcutEvent) {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    hasWorkbenchModifier(event) &&
    event.key === 'Enter'
  );
}
