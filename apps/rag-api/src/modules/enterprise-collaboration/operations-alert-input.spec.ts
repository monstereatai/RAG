import {
  normalizeOperationsAlertBatch,
  operationsAlertEpisodeId,
  operationsAlertReceiverInput,
  verifyOperationsAlertBearer,
} from './operations-alert-input';

const now = new Date('2026-11-29T01:10:00Z');
const before = '2026-11-29T08:55:00+08:00';
const after = '2026-11-29T01:09:00.456Z';
const receiver = operationsAlertReceiverInput.parse({
  id: 'receiver-a',
  tenantId: 'tenant-a',
  projectId: 'operations-project',
  actorId: 'automation-user',
  sourceId: 'synthetic-monitor',
  service: 'checkout',
  environment: 'isolated',
  credentialEnv: 'ALERT_FIXTURE_TOKEN',
});
const annotations = {
  description: 'raw secret notes',
  runbook: 'http://private.invalid/not-forwarded',
};
const labels = {
  alertname: 'CheckoutErrors',
  service: receiver.service,
  environment: receiver.environment,
  severity: ' WARN ',
  arbitraryLabel: 'labels are not copied',
};
const firing = {
  status: 'firing',
  labels,
  annotations,
  startsAt: before,
  endsAt: '0001-01-01T00:00:00Z',
  generatorURL: 'http://private.invalid/not-forwarded',
  fingerprint: 'ABCDEF0123456789',
};
const resolved = {
  ...firing,
  status: 'resolved',
  labels: { ...labels, severity: 'critical' },
  endsAt: after,
};

function envelope(alerts: unknown[], truncatedAlerts = 0) {
  return {
    version: '4',
    groupKey: 'internal-group-fingerprint',
    truncatedAlerts,
    status: 'firing',
    receiver: 'actual-prometheus-receiver',
    groupLabels: { service: receiver.service },
    commonLabels: labels,
    commonAnnotations: annotations,
    externalURL: 'https://private.invalid/not-forwarded',
    alerts,
  };
}

describe('Alertmanager v4 operation intake contract', () => {
  it('normalizes per-alert state, severity, time and fingerprint without retaining raw metadata', () => {
    const actual = normalizeOperationsAlertBatch(
      receiver,
      envelope([firing, resolved], 4),
      now,
    );
    expect(actual).toEqual({
      truncated: true,
      alerts: [
        {
          fingerprint: 'abcdef0123456789',
          alertName: 'CheckoutErrors',
          service: 'checkout',
          environment: 'isolated',
          severity: 'warning',
          status: 'firing',
          startsAt: '2026-11-29T00:55:00.000Z',
        },
        {
          fingerprint: 'abcdef0123456789',
          alertName: 'CheckoutErrors',
          service: 'checkout',
          environment: 'isolated',
          severity: 'critical',
          status: 'resolved',
          startsAt: '2026-11-29T00:55:00.000Z',
          endsAt: after,
        },
      ],
    });
    expect(JSON.stringify(actual)).not.toMatch(
      /private\.invalid|raw secret|arbitraryLabel|groupKey/,
    );
  });

  it('rejects any alert outside the receiver service/environment, or missing their required labels', () => {
    for (const differingLabels of [
      { ...labels, environment: 'production' },
      { ...labels, service: 'different-service' },
      { ...labels, service: 'Checkout' },
    ]) {
      expect(() =>
        normalizeOperationsAlertBatch(
          receiver,
          envelope([firing, { ...resolved, labels: differingLabels }]),
          now,
        ),
      ).toThrow('scope_mismatch');
    }
    expect(() =>
      normalizeOperationsAlertBatch(
        receiver,
        envelope([
          { ...firing, labels: { ...labels, environment: undefined } },
        ]),
        now,
      ),
    ).toThrow('invalid_payload');
  });

  it('rejects malformed envelopes, dates, names, fingerprints, and alert states without leaking the input', () => {
    const invalid = [
      { ...envelope([firing]), version: '3' },
      { ...envelope([firing]), status: 'unknown' },
      { ...envelope([firing]), truncatedAlerts: -1 },
      envelope([]),
      envelope(Array.from({ length: 101 }, () => firing)),
      envelope([
        { ...firing, labels: { ...labels, severity: 'unrecognized' } },
      ]),
      envelope([{ ...firing, labels: { ...labels, alertname: '<script>' } }]),
      envelope([{ ...firing, startsAt: '0001-01-01T00:00:00Z' }]),
      envelope([{ ...firing, startsAt: '2026-11-29T01:16:00Z' }]),
      envelope([{ ...firing, startsAt: 'raw-private-date' }]),
      envelope([{ ...firing, fingerprint: 'not-hex-fingerprint' }]),
      envelope([{ ...resolved, endsAt: '2026-11-29T00:45:00Z' }]),
      envelope([{ ...resolved, endsAt: undefined }]),
      envelope([{ ...resolved, endsAt: '2026-11-29T01:16:00Z' }]),
    ];
    for (const payload of invalid) {
      expect(() =>
        normalizeOperationsAlertBatch(receiver, payload, now),
      ).toThrow(/^invalid_payload$/);
    }
  });

  it('uses an episode ID shared by firing, retries and recovery, distinct across starts and scoped registry', () => {
    const [start, end, next] = normalizeOperationsAlertBatch(
      receiver,
      envelope([
        firing,
        resolved,
        { ...firing, startsAt: '2026-11-29T00:56:00Z' },
      ]),
      now,
    ).alerts;
    expect(start && end && next).toBeTruthy();
    const id = operationsAlertEpisodeId(receiver, start);
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(id).toBe(operationsAlertEpisodeId(receiver, end));
    expect(id).not.toBe(operationsAlertEpisodeId(receiver, next));
    expect(id).not.toBe(
      operationsAlertEpisodeId(
        { ...receiver, projectId: 'other-project' },
        start,
      ),
    );
    expect(id).not.toBe(
      operationsAlertEpisodeId(
        { ...receiver, sourceId: 'other-monitor' },
        start,
      ),
    );
  });

  it('defaults receiver safety limits and accepts only the configured Bearer token', () => {
    expect(receiver).toMatchObject({
      enabled: true,
      cooldownSeconds: 300,
      maxInvestigations: 1,
    });
    for (const override of [
      { maxInvestigations: 0 },
      { cooldownSeconds: 0 },
      { credentialEnv: 'raw leaked key' },
      { arbitrary: 'allowlist-only' },
    ])
      expect(
        operationsAlertReceiverInput.safeParse({ ...receiver, ...override })
          .success,
      ).toBe(false);

    const credential = 'synthetic-fixture-token';
    expect(
      verifyOperationsAlertBearer(credential, 'Bearer ' + credential),
    ).toBe(true);
    expect(
      verifyOperationsAlertBearer(credential, 'bearer ' + credential),
    ).toBe(true);
    for (const authorization of [
      undefined,
      'Bearer different-length',
      'Bearer different-valid-token',
      'Basic ' + credential,
      'Bearer ' + credential + '\r\n',
      'Bearer ' + credential + ' extra',
    ])
      expect(verifyOperationsAlertBearer(credential, authorization)).toBe(
        false,
      );
    expect(verifyOperationsAlertBearer(undefined, 'Bearer ' + credential)).toBe(
      false,
    );
  });
});
