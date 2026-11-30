/**
 * G09 — project overview aggregation with partial-failure stale markers.
 */

export interface ProjectStatusSlice {
  key: 'tasks' | 'verification' | 'approvals' | 'artifacts';
  ok: boolean;
  summary: string;
  stale?: boolean;
  error?: string;
  recoveryActions?: string[];
}

export interface ProjectDeliveryLink {
  runId: string;
  version: string;
  verificationId?: string;
}

export function aggregateProjectOverview(input: {
  slices: ProjectStatusSlice[];
  deliveries: ProjectDeliveryLink[];
}): {
  known: ProjectStatusSlice[];
  failedKeys: string[];
  stale: boolean;
  deliveries: ProjectDeliveryLink[];
} {
  const known = input.slices.filter((slice) => slice.ok || slice.stale);
  const failedKeys = input.slices
    .filter((slice) => !slice.ok && !slice.stale)
    .map((slice) => slice.key);
  return {
    known,
    failedKeys,
    stale: input.slices.some((slice) => slice.stale),
    deliveries: [...input.deliveries],
  };
}

export function recoveryHintsForSlice(slice: ProjectStatusSlice): string[] {
  if (slice.ok) return [];
  return (
    slice.recoveryActions ??
    (slice.key === 'verification'
      ? ['rerun_verification']
      : slice.key === 'tasks'
        ? ['retry_failed_tasks']
        : ['refresh_panel'])
  );
}
