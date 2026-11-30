import { describe, expect, it } from 'vitest';
import {
  isWorkbenchSearchShortcut,
  isWorkbenchSendShortcut,
} from './workbench-shortcuts';

describe('workbench shortcuts', () => {
  it('recognizes Cmd/Ctrl+K regardless of letter case', () => {
    expect(isWorkbenchSearchShortcut({ key: 'k', metaKey: true })).toBe(true);
    expect(isWorkbenchSearchShortcut({ key: 'K', ctrlKey: true })).toBe(true);
    expect(isWorkbenchSearchShortcut({ key: 'k' })).toBe(false);
  });

  it('recognizes Cmd/Ctrl+Enter and ignores IME composition', () => {
    expect(isWorkbenchSendShortcut({ key: 'Enter', metaKey: true })).toBe(true);
    expect(isWorkbenchSendShortcut({ key: 'Enter', ctrlKey: true })).toBe(true);
    expect(
      isWorkbenchSendShortcut({ key: 'Enter', ctrlKey: true, isComposing: true }),
    ).toBe(false);
    expect(
      isWorkbenchSendShortcut({ key: 'Enter', metaKey: true, keyCode: 229 }),
    ).toBe(false);
  });

  it('does not handle a shortcut that another listener already consumed', () => {
    expect(
      isWorkbenchSearchShortcut({ key: 'k', metaKey: true, defaultPrevented: true }),
    ).toBe(false);
  });
});
