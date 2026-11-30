/**
 * F13 — unified connector contract (auth / read-write / paging / health).
 * Real ERP/CRM accounts remain blocked; fixtures cover mock/sandbox shapes.
 */

export type ConnectorKind =
  | 'erp'
  | 'crm'
  | 'oa'
  | 'shop'
  | 'warehouse'
  | 'monitoring'
  | 'mcp'
  | 'api';

export interface ConnectorAuthConfig {
  mode: 'env_secret' | 'oauth' | 'api_key';
  /** Env var name holding the secret — never the secret itself. */
  secretEnv?: string;
  scopes?: string[];
}

export interface ConnectorEndpoint {
  operation: 'read' | 'write' | 'health';
  path: string;
  timeoutMs: number;
  maxRetries: number;
  rateLimitPerMinute: number;
}

export interface ConnectorDefinition {
  connectorId: string;
  kind: ConnectorKind;
  displayName: string;
  auth: ConnectorAuthConfig;
  endpoints: ConnectorEndpoint[];
  fieldMappings: Array<{ external: string; internal: string }>;
  healthPath: string;
}

export interface ConnectorHealth {
  connectorId: string;
  ok: boolean;
  latencyMs?: number;
  errorCode?: string;
  checkedAt: string;
}

export const KNOWN_CONNECTOR_INVENTORY: ConnectorDefinition[] = [
  {
    connectorId: 'feishu.wiki',
    kind: 'oa',
    displayName: '飞书知识库',
    auth: { mode: 'env_secret', secretEnv: 'FEISHU_APP_SECRET' },
    endpoints: [
      {
        operation: 'read',
        path: '/feishu/wiki',
        timeoutMs: 15_000,
        maxRetries: 2,
        rateLimitPerMinute: 60,
      },
      {
        operation: 'health',
        path: '/feishu/wiki/status',
        timeoutMs: 5_000,
        maxRetries: 1,
        rateLimitPerMinute: 30,
      },
    ],
    fieldMappings: [{ external: 'node_token', internal: 'documentId' }],
    healthPath: '/feishu/wiki/status',
  },
  {
    connectorId: 'mcp.stdio',
    kind: 'mcp',
    displayName: '本地 MCP',
    auth: { mode: 'env_secret', secretEnv: 'MCP_SERVER_TOKEN' },
    endpoints: [
      {
        operation: 'read',
        path: 'mcp://tools',
        timeoutMs: 10_000,
        maxRetries: 1,
        rateLimitPerMinute: 120,
      },
      {
        operation: 'health',
        path: 'mcp://ping',
        timeoutMs: 3_000,
        maxRetries: 1,
        rateLimitPerMinute: 60,
      },
    ],
    fieldMappings: [{ external: 'name', internal: 'toolId' }],
    healthPath: 'mcp://ping',
  },
  {
    connectorId: 'ecommerce.shop',
    kind: 'shop',
    displayName: '电商店铺 API',
    auth: { mode: 'env_secret', secretEnv: 'ECOMMERCE_API_KEY' },
    endpoints: [
      {
        operation: 'read',
        path: '/commerce/query',
        timeoutMs: 20_000,
        maxRetries: 2,
        rateLimitPerMinute: 30,
      },
      {
        operation: 'write',
        path: '/commerce/write',
        timeoutMs: 20_000,
        maxRetries: 1,
        rateLimitPerMinute: 10,
      },
      {
        operation: 'health',
        path: '/commerce/health',
        timeoutMs: 5_000,
        maxRetries: 1,
        rateLimitPerMinute: 30,
      },
    ],
    fieldMappings: [
      { external: 'shop_id', internal: 'shopId' },
      { external: 'sale_amount', internal: 'amount' },
    ],
    healthPath: '/commerce/health',
  },
];

export function listConnectorsByKind(kind?: ConnectorKind): ConnectorDefinition[] {
  return KNOWN_CONNECTOR_INVENTORY.filter((item) =>
    kind ? item.kind === kind : true,
  );
}

export function assertConnectorSecretsHosted(
  connector: ConnectorDefinition,
): void {
  if (connector.auth.mode === 'env_secret' && !connector.auth.secretEnv) {
    throw new Error('secret_env_required');
  }
}

export function mapExternalFields(
  connector: ConnectorDefinition,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const mapping of connector.fieldMappings) {
    if (mapping.external in payload) {
      out[mapping.internal] = payload[mapping.external];
    }
  }
  return out;
}

export function probeConnectorHealthFixture(
  connector: ConnectorDefinition,
  mode: 'mock' | 'sandbox' | 'live',
): ConnectorHealth {
  if (mode === 'live' && ['erp', 'crm'].includes(connector.kind)) {
    return {
      connectorId: connector.connectorId,
      ok: false,
      errorCode: 'live_account_missing',
      checkedAt: new Date().toISOString(),
    };
  }
  return {
    connectorId: connector.connectorId,
    ok: true,
    latencyMs: mode === 'mock' ? 1 : 25,
    checkedAt: new Date().toISOString(),
  };
}

/** C06.02–C06.05 — credential vault with secret refs (never store raw secrets). */
export interface ConnectorCredentialBinding {
  connectorId: string;
  tenantId: string;
  secretRef: string;
  version: number;
  enabled: boolean;
  fieldMappings: Array<{ external: string; internal: string }>;
  rotatedAt: string;
  lastHealth?: ConnectorHealth;
}

export function redactConnectorSecretRef(ref: string): string {
  if (!ref.startsWith('secret://')) return '[redacted]';
  const id = ref.slice('secret://'.length);
  if (id.length <= 4) return 'secret://****';
  return `secret://${id.slice(0, 2)}…${id.slice(-2)}`;
}

export class ConnectorCredentialVault {
  private readonly bindings = new Map<string, ConnectorCredentialBinding>();
  private readonly audit: Array<{
    at: string;
    actorUserId: string;
    action: string;
    detail: string;
  }> = [];

  private key(tenantId: string, connectorId: string) {
    return `${tenantId}::${connectorId}`;
  }

  upsert(
    binding: Omit<ConnectorCredentialBinding, 'version' | 'rotatedAt' | 'lastHealth'> & {
      version?: number;
    },
    actorUserId: string,
  ): ConnectorCredentialBinding {
    if (!binding.secretRef.startsWith('secret://')) {
      throw new Error('credential_must_be_ref');
    }
    if (binding.secretRef.includes(' ') || /api[_-]?key|password|token=/i.test(binding.secretRef)) {
      throw new Error('credential_looks_like_raw_secret');
    }
    const existing = this.bindings.get(
      this.key(binding.tenantId, binding.connectorId),
    );
    const next: ConnectorCredentialBinding = {
      ...binding,
      version: (existing?.version ?? 0) + 1,
      rotatedAt: new Date().toISOString(),
      lastHealth: existing?.lastHealth,
    };
    this.bindings.set(this.key(binding.tenantId, binding.connectorId), next);
    this.audit.push({
      at: next.rotatedAt,
      actorUserId,
      action: existing ? 'rotate' : 'bind',
      detail: `${binding.connectorId}:v${next.version}`,
    });
    return next;
  }

  setEnabled(
    tenantId: string,
    connectorId: string,
    enabled: boolean,
    actorUserId: string,
  ): ConnectorCredentialBinding {
    const binding = this.require(tenantId, connectorId);
    binding.enabled = enabled;
    this.audit.push({
      at: new Date().toISOString(),
      actorUserId,
      action: enabled ? 'enable' : 'disable',
      detail: connectorId,
    });
    return binding;
  }

  healthCheck(
    tenantId: string,
    connectorId: string,
    mode: 'mock' | 'sandbox' | 'live',
    catalog: ConnectorDefinition[] = KNOWN_CONNECTOR_INVENTORY,
  ): ConnectorHealth {
    const binding = this.require(tenantId, connectorId);
    if (!binding.enabled) {
      const health: ConnectorHealth = {
        connectorId,
        ok: false,
        errorCode: 'connector_disabled',
        checkedAt: new Date().toISOString(),
      };
      binding.lastHealth = health;
      return health;
    }
    const def = catalog.find((c) => c.connectorId === connectorId);
    if (!def) {
      const health: ConnectorHealth = {
        connectorId,
        ok: false,
        errorCode: 'connector_unknown',
        checkedAt: new Date().toISOString(),
      };
      binding.lastHealth = health;
      return health;
    }
    const health = probeConnectorHealthFixture(def, mode);
    if (mode === 'live' && !process.env[def.auth.secretEnv ?? '']) {
      // live without env still fails closed for ERP/CRM; others may use secretRef mock
      if (['erp', 'crm'].includes(def.kind)) {
        health.ok = false;
        health.errorCode = 'live_account_missing';
      }
    }
    binding.lastHealth = health;
    return health;
  }

  diagnose(tenantId: string, connectorId: string): {
    enabled: boolean;
    secretRefRedacted: string;
    version: number;
    lastHealth?: ConnectorHealth;
    fieldMappings: Array<{ external: string; internal: string }>;
  } {
    const binding = this.require(tenantId, connectorId);
    return {
      enabled: binding.enabled,
      secretRefRedacted: redactConnectorSecretRef(binding.secretRef),
      version: binding.version,
      lastHealth: binding.lastHealth,
      fieldMappings: binding.fieldMappings,
    };
  }

  listAudit() {
    return [...this.audit];
  }

  private require(
    tenantId: string,
    connectorId: string,
  ): ConnectorCredentialBinding {
    const binding = this.bindings.get(this.key(tenantId, connectorId));
    if (!binding) throw new Error('connector_binding_missing');
    return binding;
  }
}
