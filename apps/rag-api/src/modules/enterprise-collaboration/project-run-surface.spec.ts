import { projectRunUrl, sameProjectRun } from './project-run-surface';

describe('project-run-surface (G05)', () => {
  it('keeps one run identity across entrypoints', () => {
    const group = {
      runId: 'r1',
      threadId: 'th1',
      projectId: 'p1',
      source: 'group' as const,
    };
    const web = { ...group, source: 'web' as const };
    expect(sameProjectRun(group, web)).toBe(true);
    expect(projectRunUrl(group)).toContain('th1');
    expect(projectRunUrl(group)).toContain('projectId=p1');
  });
});
