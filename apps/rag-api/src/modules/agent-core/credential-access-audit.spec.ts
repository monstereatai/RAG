import {
  assertSecretNameSafe,
  recordCredentialAccess,
} from './credential-access-audit';

describe('credential-access-audit (O05.02)', () => {
  it('records rotation without embedding secret material', () => {
    const event = recordCredentialAccess({
      actorId: 'svc-rotator',
      tenantId: 't-a',
      secretName: 'JWT_SECRET',
      action: 'rotate',
      source: 'vault',
      success: true,
    });
    expect(event.eventType).toBe('credential.rotate');
    expect(JSON.stringify(event)).not.toMatch(/sk-|password=/i);
    expect(() => assertSecretNameSafe('bad name')).toThrow(/invalid secret/);
  });
});
