/**
 * J16 — channel admin binding, health, credential rotation (secrets by ref only).
 */

export type ChannelConnectionState =
  | 'connected'
  | 'disconnected'
  | 'disabled'
  | 'error';

export interface ChannelCredentialRef {
  channel: 'dingtalk' | 'wecom';
  secretRef: string;
  version: number;
  rotatedAt: string;
}

export interface ChannelBindingConfig {
  tenantId: string;
  channel: 'dingtalk' | 'wecom';
  appId: string;
  credential: ChannelCredentialRef;
  enabled: boolean;
  lastEventAt?: string;
  state: ChannelConnectionState;
  lastError?: string;
}

export class ChannelOpsStore {
  private readonly bindings = new Map<string, ChannelBindingConfig>();
  private readonly audit: Array<{
    at: string;
    actorUserId: string;
    action: string;
    detail: string;
  }> = [];

  private key(tenantId: string, channel: string) {
    return `${tenantId}::${channel}`;
  }

  upsertBinding(
    config: ChannelBindingConfig,
    actorUserId: string,
  ): ChannelBindingConfig {
    if (!config.credential.secretRef.startsWith('secret://')) {
      throw new Error('credential_must_be_ref');
    }
    this.bindings.set(this.key(config.tenantId, config.channel), {
      ...config,
    });
    this.audit.push({
      at: new Date().toISOString(),
      actorUserId,
      action: 'upsert_binding',
      detail: `${config.channel}:${config.appId}:v${config.credential.version}`,
    });
    return config;
  }

  rotateCredential(input: {
    tenantId: string;
    channel: 'dingtalk' | 'wecom';
    newSecretRef: string;
    actorUserId: string;
  }): ChannelCredentialRef {
    const binding = this.require(input.tenantId, input.channel);
    if (!input.newSecretRef.startsWith('secret://')) {
      throw new Error('credential_must_be_ref');
    }
    const next: ChannelCredentialRef = {
      channel: input.channel,
      secretRef: input.newSecretRef,
      version: binding.credential.version + 1,
      rotatedAt: new Date().toISOString(),
    };
    binding.credential = next;
    this.audit.push({
      at: next.rotatedAt,
      actorUserId: input.actorUserId,
      action: 'rotate_credential',
      detail: `${input.channel}:v${next.version}`,
    });
    return next;
  }

  setEnabled(
    tenantId: string,
    channel: 'dingtalk' | 'wecom',
    enabled: boolean,
    actorUserId: string,
  ): void {
    const binding = this.require(tenantId, channel);
    binding.enabled = enabled;
    binding.state = enabled ? 'disconnected' : 'disabled';
    this.audit.push({
      at: new Date().toISOString(),
      actorUserId,
      action: enabled ? 'enable' : 'disable',
      detail: channel,
    });
  }

  recordHealth(
    tenantId: string,
    channel: 'dingtalk' | 'wecom',
    patch: Partial<
      Pick<ChannelBindingConfig, 'state' | 'lastEventAt' | 'lastError'>
    >,
  ): ChannelBindingConfig {
    const binding = this.require(tenantId, channel);
    Object.assign(binding, patch);
    return binding;
  }

  getDiagnostics(
    tenantId: string,
    channel: 'dingtalk' | 'wecom',
  ): {
    state: ChannelConnectionState;
    lastEventAt?: string;
    credentialVersion: number;
    secretRefRedacted: string;
    enabled: boolean;
  } {
    const binding = this.require(tenantId, channel);
    return {
      state: binding.state,
      lastEventAt: binding.lastEventAt,
      credentialVersion: binding.credential.version,
      secretRefRedacted: redactSecretRef(binding.credential.secretRef),
      enabled: binding.enabled,
    };
  }

  listAudit() {
    return [...this.audit];
  }

  private require(
    tenantId: string,
    channel: 'dingtalk' | 'wecom',
  ): ChannelBindingConfig {
    const binding = this.bindings.get(this.key(tenantId, channel));
    if (!binding) throw new Error('channel_binding_missing');
    return binding;
  }
}

export function redactSecretRef(ref: string): string {
  if (!ref.startsWith('secret://')) return '[redacted]';
  const id = ref.slice('secret://'.length);
  if (id.length <= 4) return 'secret://****';
  return `secret://${id.slice(0, 2)}…${id.slice(-2)}`;
}

export function assertChannelAdmin(input: {
  roles: string[];
}): void {
  if (!input.roles.includes('tenant_admin') && !input.roles.includes('channel_admin')) {
    throw new Error('channel_admin_denied');
  }
}
