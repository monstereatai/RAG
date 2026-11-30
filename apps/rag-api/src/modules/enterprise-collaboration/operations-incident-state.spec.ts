import {
  operationsAlertEpisodeId,
  operationsAlertReceiverInput,
  type OperationsAlert,
} from './operations-alert-input';
import {
  advanceOperationsIncident,
  markOperationsInvestigationQueued,
  operationsIncidentEpisodeLimit,
  operationsIncidentScopeId,
  type OperationsIncidentState,
} from './operations-incident-state';

const receiver = operationsAlertReceiverInput.parse({
  id: 'receiver-a',
  tenantId: 'tenant-a',
  projectId: 'operations-project',
  actorId: 'incident-operator',
  sourceId: 'monitor-a',
  service: 'checkout',
  environment: 'test',
  credentialEnv: 'OPS_FIXTURE',
  cooldownSeconds: 60,
});

const clock = new Date('2026-11-29T02:00:00.000Z');
const timestamp = (offsetSeconds: number) =>
  new Date(clock.getTime() + offsetSeconds * 1_000).toISOString();
const at = (offsetSeconds: number) => new Date(timestamp(offsetSeconds));

function firing(index: number, started = -30): OperationsAlert {
  return {
    fingerprint: index.toString(16).padStart(16, '0'),
    alertName: 'CheckoutErrors',
    service: receiver.service,
    environment: receiver.environment,
    severity: 'warning',
    status: 'firing',
    startsAt: timestamp(started),
  };
}

function resolve(alert: OperationsAlert, ended = -5): OperationsAlert {
  return { ...alert, status: 'resolved', endsAt: timestamp(ended) };
}

function advance(
  alerts: OperationsAlert[],
  previous?: OperationsIncidentState,
  elapsed = 0,
  truncated = false,
) {
  return advanceOperationsIncident(
    previous,
    receiver,
    { alerts, truncated },
    at(elapsed),
  );
}

describe('operations incident intake state', () => {
  it('persists one bounded generation and one queued investigation under repeated deliveries', () => {
    const first = advance([firing(1)]);
    expect(first).toMatchObject({
      eligible: true,
      changed: true,
      recapCandidate: false,
      state: {
        generation: 1,
        activeCount: 1,
        status: 'firing',
        latestUpdatedAt: timestamp(0),
      },
    });
    const claimed = markOperationsInvestigationQueued(first.state, at(1));
    expect(claimed).toMatchObject({
      queuedGeneration: 1,
      lastQueuedAt: timestamp(1),
    });
    let previous = claimed;
    for (let i = 2; i < 202; i++) {
      const replay = advance([firing(1), firing(1)], previous, i);
      expect(replay).toMatchObject({
        eligible: false,
        changed: false,
        recapCandidate: false,
      });
      previous = replay.state;
    }
    expect(previous).toEqual(claimed);
    expect(markOperationsInvestigationQueued(previous, at(202))).toBe(previous);
  });

  it('makes resolution terminal despite cross-delivery reordering and keeps generations distinct', () => {
    const alert = firing(5);
    const fired = advance([alert]);
    const resolution = advance([resolve(alert), alert], fired.state, 4);
    expect(resolution).toMatchObject({
      eligible: false,
      recapCandidate: true,
      state: {
        status: 'resolved',
        activeCount: 0,
        generation: 1,
        resolvedAt: timestamp(4),
      },
    });
    const reversed = advance([resolve(alert), alert]);
    expect(reversed).toMatchObject({
      eligible: false,
      state: { status: 'resolved', generation: 0 },
    });
    expect(advance([alert], reversed.state, 20)).toMatchObject({
      changed: false,
      recapCandidate: false,
    });
    const newer = firing(5, 20);
    const fresh = advance([newer, resolve(alert)], resolution.state, 25);
    expect(fresh).toMatchObject({
      eligible: true,
      state: {
        status: 'firing',
        generation: 2,
        activeCount: 1,
        resolvedAt: undefined,
      },
    });
    expect(fresh.state.episodes.map(({ id }) => id)).toEqual([
      operationsAlertEpisodeId(receiver, newer),
      operationsAlertEpisodeId(receiver, alert),
    ]);
    expect(advance([resolve(alert)], fresh.state, 26).state.activeCount).toBe(
      1,
    );
  });

  it('suppresses new admissions during cooldown and disabled policies while recording incident state', () => {
    const first = firing(3);
    const initial = markOperationsInvestigationQueued(
      advance([first]).state,
      at(0),
    );
    const closed = advance([resolve(first, 1)], initial, 1);
    const second = firing(4, 5);
    const cooldown = advance([second], closed.state, 10);
    expect(cooldown).toMatchObject({
      eligible: false,
      state: { status: 'firing', generation: 2, queuedGeneration: 1 },
    });
    expect(advance([second], cooldown.state, 59).eligible).toBe(false);
    expect(advance([second], cooldown.state, 60).eligible).toBe(true);
    const disabled = advanceOperationsIncident(
      cooldown.state,
      { ...receiver, enabled: false },
      { alerts: [second], truncated: false },
      at(61),
    );
    expect(disabled).toMatchObject({
      eligible: false,
      changed: false,
      state: { status: 'firing' },
    });
  });

  it('retains unresolved episodes first and never infers recovery after truncated or overflowing evidence', () => {
    const oldResolved = Array.from({ length: 150 }, (_, i) =>
      resolve(firing(i + 1, -40), -10),
    );
    const oldActive = firing(800, -150);
    const overflow = advance([...oldResolved, oldActive]);
    expect(overflow.state.episodes).toHaveLength(
      operationsIncidentEpisodeLimit,
    );
    expect(overflow.state.episodes).toContainEqual(
      expect.objectContaining({
        fingerprint: oldActive.fingerprint,
        status: 'firing',
      }),
    );
    expect(overflow).toMatchObject({
      eligible: true,
      state: { overflow: true, activeCount: 1, status: 'firing' },
    });
    const closed = advance([resolve(oldActive, 3)], overflow.state, 4);
    expect(closed).toMatchObject({
      eligible: false,
      recapCandidate: false,
      state: { overflow: true, status: 'unknown', activeCount: 0 },
    });
    const truncated = advance([oldActive], undefined, 0, true);
    const closedTruncated = advance(
      [resolve(oldActive, 3)],
      truncated.state,
      4,
    );
    expect(closedTruncated).toMatchObject({
      recapCandidate: false,
      state: { truncated: true, overflow: false, status: 'unknown' },
    });
  });

  it('fences untracked old firing without losing a legitimate resolution of a long-running known incident', () => {
    const ancient = firing(1, -86_401);
    const recent = firing(2, -50);
    const first = advance([ancient, recent]);
    expect(first.state.episodes.map(({ fingerprint }) => fingerprint)).toEqual([
      recent.fingerprint,
    ]);
    const longTerm = advance(
      [resolve(recent, 90_000), ancient],
      first.state,
      90_001,
    );
    expect(longTerm).toMatchObject({
      recapCandidate: true,
      state: { status: 'resolved', activeCount: 0 },
    });
    expect(longTerm.state.episodes).toContainEqual(
      expect.objectContaining({
        fingerprint: recent.fingerprint,
        status: 'resolved',
      }),
    );
  });

  it('keeps one investigation while distinct firing alerts fill and overflow the incident', () => {
    let state: OperationsIncidentState | undefined;
    let admitted = 0;
    for (let batch = 0; batch < 16; batch++) {
      const alerts = Array.from({ length: 10 }, (_, index) =>
        firing(batch * 10 + index, batch - 60),
      );
      const transition = advance(alerts, state, batch);
      if (transition.eligible) admitted++;
      state = transition.eligible
        ? markOperationsInvestigationQueued(transition.state, at(batch))
        : transition.state;
    }
    expect(admitted).toBe(1);
    expect(state).toMatchObject({
      overflow: true,
      activeCount: 100,
      status: 'firing',
      generation: 1,
    });
    const closedKnown = advance(
      state?.episodes.map((episode) => resolve(episode, 21)) ?? [],
      state,
      22,
    );
    expect(closedKnown).toMatchObject({
      recapCandidate: false,
      state: { status: 'unknown', activeCount: 0 },
    });
    expect(advance([firing(0, -60)], closedKnown.state, 90)).toMatchObject({
      eligible: false,
      changed: false,
    });
  });

  it('binds incident state and admitted observations to the registered service and environment', () => {
    const alert = firing(1);
    const current = advance([alert]).state;
    expect(current.scopeId).toBe(operationsIncidentScopeId(receiver));
    const other = { ...receiver, environment: 'other' };
    expect(operationsIncidentScopeId(other)).not.toBe(current.scopeId);
    expect(() =>
      advanceOperationsIncident(
        current,
        other,
        { alerts: [], truncated: false },
        at(3),
      ),
    ).toThrow('operations_incident_scope_mismatch');
    expect(() => advance([{ ...alert, environment: 'other' }])).toThrow(
      'operations_incident_scope_mismatch',
    );
  });
});
