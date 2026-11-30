import { toolRegistry, type ToolRegistryEntry } from '../../tools/tool-registry';

/**
 * F02 — business-facing view over the shared tool registry.
 */
export interface BusinessToolDescriptor {
  toolId: string;
  version: string;
  entity: string;
  risk: ToolRegistryEntry['risk'];
  permission: ToolRegistryEntry['permission'];
  timeoutMs: number;
  requiresApproval: boolean;
  idempotent: boolean;
  inputSchemaRef: string;
  outputSchemaRef: string;
}

const BUSINESS_TOOLS: BusinessToolDescriptor[] = [
  {
    toolId: 'ecommerce.write',
    version: '1',
    entity: 'commerce_sale',
    risk: 'high',
    permission: 'write',
    timeoutMs: 15_000,
    requiresApproval: true,
    idempotent: true,
    inputSchemaRef: 'commerceSaleDraft',
    outputSchemaRef: 'commerceSaleReceipt',
  },
  {
    toolId: 'ecommerce.query',
    version: '1',
    entity: 'commerce_sale',
    risk: 'low',
    permission: 'read',
    timeoutMs: 10_000,
    requiresApproval: false,
    idempotent: true,
    inputSchemaRef: 'commerceQuery',
    outputSchemaRef: 'commerceQueryResult',
  },
  {
    toolId: 'analytics.query',
    version: '1',
    entity: 'analytics_metric',
    risk: 'medium',
    permission: 'read',
    timeoutMs: 20_000,
    requiresApproval: false,
    idempotent: true,
    inputSchemaRef: 'analyticsQuery',
    outputSchemaRef: 'analyticsQueryResult',
  },
  {
    toolId: 'ops.runbook',
    version: '1',
    entity: 'ops_runbook',
    risk: 'high',
    permission: 'write',
    timeoutMs: 30_000,
    requiresApproval: true,
    idempotent: true,
    inputSchemaRef: 'opsRunbookInvoke',
    outputSchemaRef: 'sideEffectReceipt',
  },
];

export function listBusinessTools(): BusinessToolDescriptor[] {
  return BUSINESS_TOOLS.map((item) => ({ ...item }));
}

export function getBusinessTool(toolId: string): BusinessToolDescriptor | undefined {
  return BUSINESS_TOOLS.find((item) => item.toolId === toolId);
}

export function assertRegisteredBusinessTool(toolId: string): BusinessToolDescriptor {
  const found = getBusinessTool(toolId);
  if (!found) {
    throw new Error(`unknown business tool: ${toolId}`);
  }
  return found;
}

/** Reject tools that are neither business-declared nor in core toolRegistry. */
export function assertToolKnown(toolId: string): void {
  if (getBusinessTool(toolId)) return;
  if (toolRegistry.some((item) => item.name === toolId)) return;
  throw new Error(`unregistered tool: ${toolId}`);
}
