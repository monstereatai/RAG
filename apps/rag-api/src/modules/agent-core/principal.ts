/**
 * O01.04 / O01.05 — distinguish human, agent, and service principals.
 * Authorization must use kind+id; display names never authorize.
 */
export type PrincipalKind = 'user' | 'agent' | 'service';

export interface Principal {
  kind: PrincipalKind;
  id: string;
  tenantId: string;
  /** Optional human-readable label; never used for ACL decisions. */
  displayName?: string;
  disabled?: boolean;
}

export class PrincipalDisabledError extends Error {
  constructor(readonly principal: Principal) {
    super(`${principal.kind}:${principal.id} is disabled`);
    this.name = 'PrincipalDisabledError';
  }
}

export function assertPrincipalActive(principal: Principal): void {
  if (principal.disabled) {
    throw new PrincipalDisabledError(principal);
  }
  if (!principal.id?.trim()) {
    throw new Error('principal.id is required');
  }
  if (!principal.tenantId?.trim()) {
    throw new Error('principal.tenantId is required');
  }
}

/** Service accounts stay least-privilege: never inherit human admin display roles. */
export function isServicePrincipal(principal: Principal): boolean {
  return principal.kind === 'service';
}

export function isAgentPrincipal(principal: Principal): boolean {
  return principal.kind === 'agent';
}
