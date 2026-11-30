/**
 * I15 — unify AG-UI/SSE-like events with sequence + run scope.
 */

export interface UnifiedFeedEvent {
  sequence: number;
  runId: string;
  type: string;
  payload?: Record<string, unknown>;
}

export function appendFeedEvent(
  feed: UnifiedFeedEvent[],
  event: Omit<UnifiedFeedEvent, 'sequence'> & { sequence?: number },
): UnifiedFeedEvent[] {
  const last = feed[feed.length - 1];
  const sequence = event.sequence ?? (last ? last.sequence + 1 : 1);
  if (last && sequence <= last.sequence) {
    throw new Error('sequence_must_increase');
  }
  if (last && last.runId !== event.runId) {
    throw new Error('run_scope_mismatch');
  }
  return [...feed, { ...event, sequence }];
}
