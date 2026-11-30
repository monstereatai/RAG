/**
 * O16 — retention matrix + purge planning (archive vs delete vs audit-keep).
 */

export type RetentionResource =
  | 'group_message'
  | 'attachment'
  | 'business_record'
  | 'log'
  | 'memory'
  | 'search_index'
  | 'share_link'
  | 'sandbox_workspace';

export type RetentionAction = 'archive' | 'delete' | 'audit_keep';

export interface RetentionRule {
  resource: RetentionResource;
  retainDays: number;
  onExpire: RetentionAction;
  legalHoldExempt?: boolean;
}

export const DEFAULT_RETENTION_RULES: RetentionRule[] = [
  { resource: 'group_message', retainDays: 365, onExpire: 'archive' },
  { resource: 'attachment', retainDays: 180, onExpire: 'delete' },
  { resource: 'business_record', retainDays: 1095, onExpire: 'audit_keep' },
  { resource: 'log', retainDays: 90, onExpire: 'delete' },
  { resource: 'memory', retainDays: 180, onExpire: 'delete' },
  { resource: 'search_index', retainDays: 30, onExpire: 'delete' },
  { resource: 'share_link', retainDays: 14, onExpire: 'delete' },
  { resource: 'sandbox_workspace', retainDays: 7, onExpire: 'delete' },
];

export interface RetentionCandidate {
  resource: RetentionResource;
  resourceId: string;
  createdAt: string;
  legalHold?: boolean;
}

export interface PurgePlanItem {
  resourceId: string;
  resource: RetentionResource;
  action: RetentionAction;
  reason: string;
}

export function planPurge(input: {
  candidates: RetentionCandidate[];
  rules?: RetentionRule[];
  now?: Date;
}): PurgePlanItem[] {
  const rules = input.rules ?? DEFAULT_RETENTION_RULES;
  const now = input.now ?? new Date();
  const plan: PurgePlanItem[] = [];
  for (const candidate of input.candidates) {
    const rule = rules.find((r) => r.resource === candidate.resource);
    if (!rule) continue;
    if (candidate.legalHold && rule.legalHoldExempt !== false) {
      plan.push({
        resourceId: candidate.resourceId,
        resource: candidate.resource,
        action: 'audit_keep',
        reason: 'legal_hold',
      });
      continue;
    }
    const ageMs = now.getTime() - new Date(candidate.createdAt).getTime();
    if (ageMs < rule.retainDays * 24 * 60 * 60_000) continue;
    plan.push({
      resourceId: candidate.resourceId,
      resource: candidate.resource,
      action: rule.onExpire,
      reason: `expired_${rule.retainDays}d`,
    });
  }
  return plan;
}

export function assertPurgeAuthorized(roles: string[]): void {
  if (!roles.includes('tenant_admin') && !roles.includes('data_steward')) {
    throw new Error('purge_denied');
  }
}
