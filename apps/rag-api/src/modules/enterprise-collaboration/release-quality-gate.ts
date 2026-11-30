/**
 * O17 — accessibility + release quality checklist (never mark unrun as passed).
 */

export type QualityCheckKind =
  | 'keyboard'
  | 'aria'
  | 'focus'
  | 'contrast'
  | 'build'
  | 'typecheck'
  | 'lint'
  | 'unit'
  | 'integration'
  | 'e2e';

export type QualityCheckStatus = 'passed' | 'failed' | 'blocked' | 'not_run';

export interface QualityCheck {
  kind: QualityCheckKind;
  status: QualityCheckStatus;
  evidence?: string;
  blocker?: string;
}

export interface ReleaseChecklist {
  checks: QualityCheck[];
  environmentNotes: string[];
}

export function assertNoUnrunPassed(checks: QualityCheck[]): void {
  for (const check of checks) {
    if (check.status === 'not_run') continue;
    if (check.status === 'passed' && !check.evidence) {
      throw new Error(`passed_without_evidence:${check.kind}`);
    }
  }
}

export function summarizeReleaseGate(checklist: ReleaseChecklist): {
  ready: boolean;
  blockers: string[];
  failed: string[];
  notRun: string[];
} {
  assertNoUnrunPassed(checklist.checks);
  const blockers = checklist.checks
    .filter((c) => c.status === 'blocked')
    .map((c) => c.blocker ?? c.kind);
  const failed = checklist.checks
    .filter((c) => c.status === 'failed')
    .map((c) => c.kind);
  const notRun = checklist.checks
    .filter((c) => c.status === 'not_run')
    .map((c) => c.kind);
  return {
    ready: blockers.length === 0 && failed.length === 0 && notRun.length === 0,
    blockers,
    failed,
    notRun,
  };
}
