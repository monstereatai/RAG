import { createHash } from 'node:crypto';
import {
  operationsAlertEpisodeId,
  type OperationsAlert,
  type OperationsAlertBatch,
  type OperationsAlertReceiver,
} from './operations-alert-input';

export const operationsIncidentEpisodeLimit = 100;
const intakeHorizonMs = 24 * 60 * 60_000;
const severity = { info: 0, warning: 1, critical: 2 } as const;

type IncidentScope = Pick<
  OperationsAlertReceiver,
  'tenantId' | 'projectId' | 'service' | 'environment'
>;

export type OperationsIncidentEpisode = OperationsAlert & { id: string };
export type OperationsIncidentState = {
  scopeId: string;
  episodes: OperationsIncidentEpisode[];
  generation: number;
  queuedGeneration?: number;
  lastQueuedAt?: string;
  status: 'firing' | 'resolved' | 'unknown';
  activeCount: number;
  latestUpdatedAt: string;
  resolvedAt?: string;
  overflow: boolean;
  truncated: boolean;
  suppressionWatermark?: string;
};

type OperationsIncidentTransition = {
  state: OperationsIncidentState;
  eligible: boolean;
  recapCandidate: boolean;
  changed: boolean;
};

export function operationsIncidentScopeId(scope: IncidentScope) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        scope.tenantId,
        scope.projectId,
        scope.service,
        scope.environment,
      ]),
    )
    .digest('hex');
}

function latestEpisodes(episodes: OperationsIncidentEpisode[]) {
  const latest = new Map<string, OperationsIncidentEpisode>();
  for (const episode of episodes) {
    const previous = latest.get(episode.fingerprint);
    if (!previous || episode.startsAt > previous.startsAt)
      latest.set(episode.fingerprint, episode);
  }
  return latest;
}

function merge(
  existing: OperationsIncidentEpisode,
  incoming: OperationsIncidentEpisode,
): OperationsIncidentEpisode {
  const strongest =
    severity[incoming.severity] > severity[existing.severity]
      ? incoming.severity
      : existing.severity;

  if (existing.status === 'resolved') {
    // A reordered/retried firing notification cannot reopen a resolved episode.
    const endsAt =
      incoming.status === 'resolved' &&
      incoming.endsAt &&
      (!existing.endsAt || incoming.endsAt < existing.endsAt)
        ? incoming.endsAt
        : existing.endsAt;
    return { ...existing, severity: strongest, endsAt };
  }
  if (incoming.status === 'resolved')
    return {
      ...existing,
      status: 'resolved',
      severity: strongest,
      endsAt: incoming.endsAt,
    };
  return strongest === existing.severity
    ? existing
    : { ...existing, severity: strongest };
}

function compareTime(
  left: OperationsIncidentEpisode,
  right: OperationsIncidentEpisode,
) {
  return (
    right.startsAt.localeCompare(left.startsAt) ||
    left.id.localeCompare(right.id)
  );
}

export function markOperationsInvestigationQueued(
  state: OperationsIncidentState,
  now: Date,
): OperationsIncidentState {
  if (state.status !== 'firing' || state.queuedGeneration === state.generation)
    return state;
  const time = now.toISOString();
  return {
    ...state,
    queuedGeneration: state.generation,
    lastQueuedAt: time,
    latestUpdatedAt: time,
  };
}

export function advanceOperationsIncident(
  previous: OperationsIncidentState | undefined,
  receiver: OperationsAlertReceiver,
  batch: OperationsAlertBatch,
  now: Date,
): OperationsIncidentTransition {
  const scopeId = operationsIncidentScopeId(receiver);
  const at = now.toISOString();
  const oldest = now.getTime() - intakeHorizonMs;
  if (previous && scopeId !== previous.scopeId)
    throw new RangeError('operations_incident_scope_mismatch');

  const saved = new Map(
    previous?.episodes.map((episode) => [episode.id, episode]),
  );
  const sizeBefore = saved.size;
  for (const alert of batch.alerts) {
    if (
      alert.service !== receiver.service ||
      alert.environment !== receiver.environment
    )
      throw new RangeError('operations_incident_scope_mismatch');
    const id = operationsAlertEpisodeId(receiver, alert);
    const candidate = { ...alert, id };
    const existing = saved.get(id);
    if (existing) {
      saved.set(id, merge(existing, candidate));
      continue;
    }
    // The persisted tombstone horizon fences very old sends for unseen episodes.
    if (Date.parse(alert.startsAt) < oldest) continue;
    if (
      alert.status === 'firing' &&
      previous?.suppressionWatermark &&
      alert.startsAt <= previous.suppressionWatermark
    )
      continue;
    saved.set(id, candidate);
  }

  const candidates = [...saved.values()].sort(compareTime);
  const active = new Set(
    [...latestEpisodes(candidates).values()]
      .filter(({ status }) => status === 'firing')
      .map(({ id }) => id),
  );
  const ranked = [
    ...candidates.filter(({ id }) => active.has(id)),
    ...candidates.filter(
      ({ id, startsAt, endsAt }) =>
        !active.has(id) && Date.parse(endsAt ?? startsAt) >= oldest,
    ),
  ];
  const dropped = ranked.slice(operationsIncidentEpisodeLimit);
  const episodes = ranked
    .slice(0, operationsIncidentEpisodeLimit)
    .sort(compareTime);
  let suppressionWatermark = previous?.suppressionWatermark;
  for (const episode of dropped) {
    if (!suppressionWatermark || episode.startsAt > suppressionWatermark)
      suppressionWatermark = episode.startsAt;
  }
  const overflow = Boolean(previous?.overflow || dropped.length);
  const truncated = Boolean(
    previous?.truncated ||
    (batch.truncated &&
      (saved.size > sizeBefore || previous?.status !== 'resolved')),
  );
  const activeCount = episodes.filter(({ id }) => active.has(id)).length;
  const status =
    activeCount > 0 ? 'firing' : overflow || truncated ? 'unknown' : 'resolved';
  const priorGeneration = previous?.generation ?? 0;
  const generation =
    activeCount > 0 &&
    (priorGeneration === 0 || previous?.status === 'resolved')
      ? priorGeneration + 1
      : priorGeneration;
  const recapCandidate =
    status === 'resolved' && previous?.status === 'firing' && generation > 0;
  const resolvedAt = recapCandidate
    ? at
    : status === 'firing'
      ? undefined
      : previous?.resolvedAt;
  const state: OperationsIncidentState = {
    scopeId,
    episodes,
    generation,
    queuedGeneration: previous?.queuedGeneration,
    lastQueuedAt: previous?.lastQueuedAt,
    status,
    activeCount,
    latestUpdatedAt: previous?.latestUpdatedAt ?? at,
    resolvedAt,
    overflow,
    truncated,
    suppressionWatermark,
  };
  const changed =
    !previous || JSON.stringify(state) !== JSON.stringify(previous);
  if (changed) state.latestUpdatedAt = at;
  const eligible =
    receiver.enabled &&
    state.status === 'firing' &&
    state.queuedGeneration !== state.generation &&
    (!state.lastQueuedAt ||
      now.getTime() - Date.parse(state.lastQueuedAt) >=
        receiver.cooldownSeconds * 1_000);
  return { state, eligible, recapCandidate, changed };
}
