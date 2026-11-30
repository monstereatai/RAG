/**
 * H12 — commerce ops skill I/O contracts (execution gated on H11 credentials).
 */

export type CommerceOpsSkillId =
  | 'selection_advice'
  | 'campaign_advice'
  | 'budget_advice'
  | 'inventory_alert';

export interface CommerceOpsSkillRequest {
  skillId: CommerceOpsSkillId;
  shopId: string;
  payload: Record<string, unknown>;
}

export interface CommerceOpsSkillResult {
  skillId: CommerceOpsSkillId;
  status: 'preview' | 'blocked_credentials' | 'ok';
  output: Record<string, unknown>;
  blocker?: string;
}

export function runCommerceOpsSkill(
  request: CommerceOpsSkillRequest,
  opts?: { hasLiveCredentials?: boolean },
): CommerceOpsSkillResult {
  if (!request.shopId.trim()) {
    throw new Error('shopId_required');
  }
  if (!opts?.hasLiveCredentials) {
    return {
      skillId: request.skillId,
      status: 'blocked_credentials',
      output: { previewOnly: true, echo: request.payload },
      blocker: 'H11_live_shop_credentials_missing',
    };
  }
  return {
    skillId: request.skillId,
    status: 'ok',
    output: {
      recommendation: `${request.skillId}:reviewed`,
      shopId: request.shopId,
      ...request.payload,
    },
  };
}
