import { resolveWorkspaceVisibility } from './workspace-visibility';

describe('workspace-visibility (B16)', () => {
  it('collapses pure QA and opens execution when data exists', () => {
    expect(resolveWorkspaceVisibility({ taskKind: 'qa' }).defaultCollapsed).toBe(
      true,
    );
    expect(
      resolveWorkspaceVisibility({
        taskKind: 'execution',
        hasExecution: true,
      }),
    ).toMatchObject({
      defaultCollapsed: false,
      allowExecution: true,
    });
    expect(
      resolveWorkspaceVisibility({
        taskKind: 'qa',
        hasDiff: true,
      }).allowChanges,
    ).toBe(false);
  });
});
