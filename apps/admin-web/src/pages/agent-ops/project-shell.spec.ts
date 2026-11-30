import { describe, expect, it } from 'vitest';
import {
  projectShellSlots,
  resolveVisibleProjectPanels,
  restoreProjectShellState,
} from './project-shell';

describe('project-shell (G06)', () => {
  it('filters panels by permission/capability and restores UI state', () => {
    const visible = resolveVisibleProjectPanels({
      permissions: ['admin:qa-ops:read'],
      capabilities: [],
    });
    expect(projectShellSlots(visible)).toContain('overview');
    expect(projectShellSlots(visible)).not.toContain('approvals');
    expect(projectShellSlots(visible)).not.toContain('specialty');

    const withSpecialty = resolveVisibleProjectPanels({
      permissions: ['admin:qa-ops:read', 'admin:qa-ops:write'],
      capabilities: ['project.specialty'],
      specialtyLoadError: true,
    });
    expect(projectShellSlots(withSpecialty)).toContain('specialty');

    const restored = restoreProjectShellState({
      activePanel: 'files',
      selectedFileId: 'f1',
      scrollTopByPanel: { files: 120, bogus: 1 },
    });
    expect(restored).toEqual({
      activePanel: 'files',
      selectedFileId: 'f1',
      scrollTopByPanel: { files: 120 },
    });
  });
});
