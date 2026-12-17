import {
  assessCiReports,
  ciBatchId,
  signCiPayload,
  type DeliveryCiReport,
  validateCiCallbackPayload,
  verifyCiSignature,
} from './ci';

function report(
  name: string,
  status: DeliveryCiReport['status'] = 'passed',
): DeliveryCiReport {
  return {
    name,
    status,
    evidenceId: `evidence:${name}`,
    recordedAt: new Date().toISOString(),
  };
}

describe('delivery CI reports and callbacks', () => {
  it('only passes when every required check has exactly one passed report', () => {
    expect(
      assessCiReports(['lint', 'e2e'], [report('lint'), report('e2e')]),
    ).toMatchObject({ status: 'passed' });
    expect(assessCiReports(['lint', 'e2e'], [report('lint')])).toMatchObject({
      status: 'incomplete',
      missing: ['e2e'],
    });
    expect(
      assessCiReports(
        ['lint', 'e2e'],
        [report('lint'), report('e2e', 'skipped')],
      ),
    ).toMatchObject({ status: 'incomplete', skipped: ['e2e'] });
    expect(
      assessCiReports(
        ['lint', 'e2e'],
        [report('lint'), report('e2e', 'failed')],
      ),
    ).toMatchObject({ status: 'failed', failureKind: 'code' });
    expect(
      assessCiReports(
        ['lint', 'e2e'],
        [report('lint'), report('e2e', 'infra_error')],
      ),
    ).toMatchObject({ status: 'infra_error', failureKind: 'environment' });
    expect(
      assessCiReports(
        ['lint', 'e2e'],
        [report('lint'), report('e2e'), report('e2e')],
      ),
    ).toMatchObject({ status: 'conflict', duplicated: ['e2e'] });
  });

  it('validates callback payload shape and protects against unknown check names', () => {
    const payload = {
      eventId: 'event-1',
      threadId: 'thread-1',
      candidateDigest: 'a'.repeat(64),
      batchId: ciBatchId('a'.repeat(64), 1),
      environment: 'workspace:artifact:artifact-1',
      commit: 'b'.repeat(40),
      reports: [report('lint'), report('e2e')],
    };
    expect(validateCiCallbackPayload(payload)).toMatchObject({
      eventId: 'event-1',
      candidateDigest: 'a'.repeat(64),
    });
    expect(() =>
      validateCiCallbackPayload({
        ...payload,
        candidateDigest: 'not-a-digest',
      }),
    ).toThrow('candidateDigest');
    expect(() =>
      validateCiCallbackPayload({
        ...payload,
        reports: [{ ...report('lint'), evidenceId: '' }],
      }),
    ).toThrow('evidenceId');
    expect(() =>
      validateCiCallbackPayload({
        ...payload,
        reports: [...payload.reports, report('unexpected')],
      }),
    ).not.toThrow();
  });

  it('signs canonical payloads and rejects forged or modified callbacks', () => {
    const secret = 'test-webhook-secret';
    const payload = { b: 2, a: { z: 1, y: 'x' } };
    const signature = signCiPayload(secret, payload);
    expect(verifyCiSignature(secret, payload, signature)).toBe(true);
    expect(verifyCiSignature(secret, { ...payload, b: 3 }, signature)).toBe(
      false,
    );
    expect(verifyCiSignature('other-secret', payload, signature)).toBe(false);
    expect(verifyCiSignature(secret, payload, undefined)).toBe(false);
    expect(verifyCiSignature(secret, payload, 'sha256=' + '0'.repeat(64))).toBe(
      false,
    );
  });
});
