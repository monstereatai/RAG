/**
 * H05.02 — short-lived sandbox command log (Redis, no schema).
 */

export const COMMAND_LOG_TTL_SECONDS = 6 * 60 * 60;
export const COMMAND_LOG_MAX_ENTRIES = 20;

export interface WorkspaceCommandLogEntry {
  at: string;
  command: string;
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  outputTruncated: boolean;
  durationMs?: number;
}

export function commandLogKey(
  threadId: string,
  userId: string,
  tenantId?: string | null,
): string {
  const tenant = tenantId?.trim() || '_';
  return `workspace:cmdlog:v1:${tenant}:${userId}:${threadId}`;
}

export function appendCommandLogEntry(
  existing: WorkspaceCommandLogEntry[],
  entry: WorkspaceCommandLogEntry,
  max = COMMAND_LOG_MAX_ENTRIES,
): WorkspaceCommandLogEntry[] {
  return [...existing, entry].slice(-max);
}

export function parseDiskLimitToBytes(limit: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*(Ki|Mi|Gi|Ti|K|M|G|T|B)?$/i.exec(
    limit.trim(),
  );
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const unit = (match[2] ?? 'B').toLowerCase();
  const mult: Record<string, number> = {
    b: 1,
    k: 1024,
    ki: 1024,
    m: 1024 ** 2,
    mi: 1024 ** 2,
    g: 1024 ** 3,
    gi: 1024 ** 3,
    t: 1024 ** 4,
    ti: 1024 ** 4,
  };
  return Math.floor(value * (mult[unit] ?? 1));
}

/** Soft application-layer guard — not a Docker hard quota proof. */
export function assertSoftDiskUsage(input: {
  usedBytes: number;
  limitLabel: string;
}): void {
  const limit = parseDiskLimitToBytes(input.limitLabel);
  if (limit === undefined) {
    throw new Error(`invalid_disk_limit:${input.limitLabel}`);
  }
  if (input.usedBytes > limit) {
    throw new Error(
      `soft_disk_exceeded:${input.usedBytes}>${limit}`,
    );
  }
}
