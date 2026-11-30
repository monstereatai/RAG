/**
 * O02.02 — unified resource ownership / tenant gate helpers.
 * Services call these before list/detail/download/delete instead of UI-only hiding.
 */
export type ResourceAccessAction =
  | 'list'
  | 'read'
  | 'download'
  | 'search'
  | 'approve'
  | 'delete'
  | 'write';

export interface ResourceAccessActor {
  userId: string;
  tenantId: string;
}

export interface ResourceAccessTarget {
  type:
    | 'thread'
    | 'document'
    | 'artifact'
    | 'attachment'
    | 'project'
    | 'group'
    | 'run'
    | 'task';
  id: string;
  ownerUserId?: string | null;
  tenantId?: string | null;
}

export class ResourceAccessDeniedError extends Error {
  constructor(
    readonly action: ResourceAccessAction,
    readonly target: ResourceAccessTarget,
    message: string,
  ) {
    super(message);
    this.name = 'ResourceAccessDeniedError';
  }
}

export function assertSameTenant(
  actor: ResourceAccessActor,
  target: ResourceAccessTarget,
  action: ResourceAccessAction,
): void {
  const actorTenant = actor.tenantId.trim() || 'legacy';
  const resourceTenant = (target.tenantId ?? 'legacy').trim() || 'legacy';
  if (actorTenant !== resourceTenant) {
    throw new ResourceAccessDeniedError(
      action,
      target,
      `跨租户禁止 ${action} ${target.type}:${target.id}`,
    );
  }
}

export function assertOwnerOrSameTenantOwner(
  actor: ResourceAccessActor,
  target: ResourceAccessTarget,
  action: ResourceAccessAction,
): void {
  assertSameTenant(actor, target, action);
  if (target.ownerUserId && target.ownerUserId !== actor.userId) {
    throw new ResourceAccessDeniedError(
      action,
      target,
      `无权 ${action} 他人资源 ${target.type}:${target.id}`,
    );
  }
}

/** O02.02 entry: unified resource gate used by services before mutating reads. */
export function assertResourceAccess(
  actor: ResourceAccessActor,
  target: ResourceAccessTarget,
  action: ResourceAccessAction,
): void {
  if (action === 'list' || action === 'search') {
    assertSameTenant(actor, target, action);
    return;
  }
  assertOwnerOrSameTenantOwner(actor, target, action);
}

/** Soft-deleted / missing resources must not leak existence across tenants. */
export function assertResourcePresent(
  found: boolean,
  actor: ResourceAccessActor,
  target: ResourceAccessTarget,
  action: ResourceAccessAction,
): void {
  if (!found) {
    throw new ResourceAccessDeniedError(
      action,
      target,
      `${target.type} ${target.id} not found`,
    );
  }
  assertSameTenant(actor, target, action);
}
