/**
 * J02 — unique external org/user/group bindings to internal tenant resources.
 */
export interface ExternalOrgBinding {
  channel: string;
  externalOrgId: string;
  tenantId: string;
  revoked?: boolean;
}

export interface ExternalPrincipalBinding {
  channel: string;
  externalOrgId: string;
  externalUserId: string;
  userId: string;
  revoked?: boolean;
}

export interface ExternalGroupBinding {
  channel: string;
  externalOrgId: string;
  externalGroupId: string;
  groupId?: string;
  projectId?: string;
  revoked?: boolean;
}

export class ExternalBindingStore {
  private readonly orgs = new Map<string, ExternalOrgBinding>();
  private readonly users = new Map<string, ExternalPrincipalBinding>();
  private readonly groups = new Map<string, ExternalGroupBinding>();

  private orgKey(channel: string, externalOrgId: string) {
    return `${channel}::${externalOrgId}`;
  }

  bindOrg(binding: ExternalOrgBinding): void {
    const key = this.orgKey(binding.channel, binding.externalOrgId);
    const existing = this.orgs.get(key);
    if (existing && existing.tenantId !== binding.tenantId && !existing.revoked) {
      throw new Error('external org already bound to another tenant');
    }
    this.orgs.set(key, { ...binding, revoked: false });
  }

  bindUser(binding: ExternalPrincipalBinding): void {
    this.requireActiveOrg(binding.channel, binding.externalOrgId);
    const key = `${binding.channel}::${binding.externalOrgId}::user::${binding.externalUserId}`;
    const existing = this.users.get(key);
    if (existing && existing.userId !== binding.userId && !existing.revoked) {
      throw new Error('external user already bound');
    }
    this.users.set(key, { ...binding, revoked: false });
  }

  bindGroup(binding: ExternalGroupBinding): void {
    this.requireActiveOrg(binding.channel, binding.externalOrgId);
    const key = `${binding.channel}::${binding.externalOrgId}::group::${binding.externalGroupId}`;
    this.groups.set(key, { ...binding, revoked: false });
  }

  revokeOrg(channel: string, externalOrgId: string): void {
    const key = this.orgKey(channel, externalOrgId);
    const existing = this.orgs.get(key);
    if (existing) this.orgs.set(key, { ...existing, revoked: true });
  }

  resolveTenant(channel: string, externalOrgId: string): string {
    const binding = this.orgs.get(this.orgKey(channel, externalOrgId));
    if (!binding || binding.revoked) {
      throw new Error('external org not bound; safe onboarding required');
    }
    return binding.tenantId;
  }

  private requireActiveOrg(channel: string, externalOrgId: string): void {
    this.resolveTenant(channel, externalOrgId);
  }
}
