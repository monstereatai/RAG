/**
 * G05.04 — normalize the same run identity across group / project / web entrypoints.
 */
export interface ProjectRunRef {
  runId: string;
  threadId: string;
  projectId: string;
  source: 'group' | 'project' | 'web';
}

export function sameProjectRun(
  left: ProjectRunRef,
  right: ProjectRunRef,
): boolean {
  return (
    left.runId === right.runId &&
    left.threadId === right.threadId &&
    left.projectId === right.projectId
  );
}

export function projectRunUrl(ref: ProjectRunRef): string {
  return `/agent-ops/workflows/${encodeURIComponent(ref.threadId)}?projectId=${encodeURIComponent(ref.projectId)}&runId=${encodeURIComponent(ref.runId)}`;
}
