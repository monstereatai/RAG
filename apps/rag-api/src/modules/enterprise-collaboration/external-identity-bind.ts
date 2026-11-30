/**
 * J02 — external org/user/group ↔ internal tenant bindings (in-memory contract).
 */
export interface ExternalBinding {
  channel: string;
  externalOrgId: string;
  tenantId: string;
  revoked?: boolean;
}

export interface ExternalUserMap {
  channel: string;
  externalOrgId: string;
  externalUserId: string;
  userId: string;
  active: boolean;
}

export class ExternalIdentityBindError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalIdentityBindError';
  }
}

export class ExternalIdentityBinder {
  private readonly orgs = new Map<string, ExternalBinding>();
  private readonly users = new Map<string, ExternalUserMap>();

  private orgKey(channel: string, externalOrgId: string): string {
    return `${channel}::${externalOrgId}`;
  }

  private userKey(
    channel: string,
    externalOrgId: string,
    externalUserId: string,
  ): string {
    return `${channel}::${externalOrgId}::${externalUserId}`;
  }

  bindOrg(binding: ExternalBinding): void {
    const key = this.orgKey(binding.channel, binding.externalOrgId);
    const existing = this.orgs.get(key);
    if (existing && existing.tenantId !== binding.tenantId && !existing.revoked) {
      throw new ExternalIdentityBindError('external org already bound to another tenant');
    }
    this.orgs.set(key, { ...binding, revoked: false });
  }

  revokeOrg(channel: string, externalOrgId: string): void {
    const key = this.orgKey(channel, externalOrgId);
    const existing = this.orgs.get(key);
    if (!existing) return;
    this.orgs.set(key, { ...existing, revoked: true });
  }

  mapUser(map: ExternalUserMap): void {
    const org = this.orgs.get(this.orgKey(map.channel, map.externalOrgId));
    if (!org || org.revoked) {
      throw new ExternalIdentityBindError('external org not bound');
    }
    this.users.set(
      this.userKey(map.channel, map.externalOrgId, map.externalUserId),
      map,
    );
  }

  resolveUser(input: {
    channel: string;
    externalOrgId: string;
    externalUserId: string;
  }): { tenantId: string; userId: string } {
    const org = this.orgs.get(this.orgKey(input.channel, input.externalOrgId));
    if (!org || org.revoked) {
      throw new ExternalIdentityBindError('unbound_org_guide');
    }
    const user = this.users.get(
      this.userKey(input.channel, input.externalOrgId, input.externalUserId),
    );
    if (!user || !user.active) {
      throw new ExternalIdentityBindError('unknown_identity_guide');
    }
    return { tenantId: org.tenantId, userId: user.userId };
  }
}
