import { assertRegisteredBusinessTool } from './business-tool-registry';

/**
 * K02 — risk tiers bound to tools; server decides allow/confirm/approve/deny.
 */
export type OperationRiskLevel =
  | 'read'
  | 'write'
  | 'sensitive_write'
  | 'delete'
  | 'production_funds';

export type RiskDecision = 'allow' | 'confirm' | 'approve' | 'deny';

export function riskForBusinessTool(toolId: string): OperationRiskLevel {
  const tool = assertRegisteredBusinessTool(toolId);
  if (tool.permission === 'read') return 'read';
  if (tool.risk === 'high' && tool.requiresApproval) return 'sensitive_write';
  if (tool.permission === 'write') return 'write';
  return 'write';
}

export function decideRiskAction(input: {
  risk: OperationRiskLevel;
  actorCanApprove: boolean;
  promptClaimsRisk?: OperationRiskLevel;
}): RiskDecision {
  // Ignore client/prompt-claimed risk — server tier wins.
  void input.promptClaimsRisk;
  if (input.risk === 'read') return 'allow';
  if (input.risk === 'write') return 'confirm';
  if (input.risk === 'sensitive_write' || input.risk === 'delete') {
    return input.actorCanApprove ? 'approve' : 'deny';
  }
  return 'deny';
}
