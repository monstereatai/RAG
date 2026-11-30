import { createStructuredAuditEvent } from './structured-audit-event';

/**
 * O05.02 — credential host / rotation access audit helpers.
 * Secrets stay in Vault/env; this only records who touched which secret name.
 */
export type CredentialAccessAction =
  | 'read'
  | 'rotate'
  | 'revoke'
  | 'inject_env';

export function recordCredentialAccess(input: {
  actorId: string;
  tenantId?: string;
  secretName: string;
  action: CredentialAccessAction;
  source: 'vault' | 'env' | 'kms';
  success: boolean;
}) {
  return createStructuredAuditEvent({
    eventType: `credential.${input.action}`,
    outcome: input.success ? 'allowed' : 'denied',
    actor: {
      kind: 'service',
      id: input.actorId,
      tenantId: input.tenantId,
    },
    resourceType: 'secret',
    resourceId: input.secretName,
    detail: {
      source: input.source,
      // never log secret material
      secretName: input.secretName,
    },
  });
}

export function assertSecretNameSafe(secretName: string): void {
  if (!/^[A-Z][A-Z0-9_]{1,127}$/.test(secretName)) {
    throw new Error('invalid secret name');
  }
}
