/**
 * L03 — proactive investigation → suggestion (notify / read-only / controlled write).
 */

export type SuggestionMode = 'notify_only' | 'auto_readonly' | 'controlled_write';

export type SuggestionSeverity = 'info' | 'warn' | 'critical';

export interface EvidenceRef {
  sourceId: string;
  excerpt?: string;
  authorized: boolean;
}

export interface ProactiveSuggestion {
  suggestionId: string;
  tenantId: string;
  projectId?: string;
  trigger: string;
  mode: SuggestionMode;
  severity: SuggestionSeverity;
  title: string;
  body: string;
  evidence: EvidenceRef[];
  requiresApproval: boolean;
  status: 'open' | 'acked' | 'dismissed' | 'escalated' | 'rejected';
}

export function mapTriggerToMode(trigger: string): SuggestionMode {
  if (trigger.includes('write') || trigger.includes('补货执行')) {
    return 'controlled_write';
  }
  if (trigger.includes('investigate') || trigger.includes('调查')) {
    return 'auto_readonly';
  }
  return 'notify_only';
}

export function buildSuggestion(input: {
  suggestionId: string;
  tenantId: string;
  projectId?: string;
  trigger: string;
  title: string;
  body: string;
  evidence: EvidenceRef[];
  severity?: SuggestionSeverity;
}): ProactiveSuggestion {
  const mode = mapTriggerToMode(input.trigger);
  const authorizedEvidence = input.evidence.filter((e) => e.authorized);
  if (authorizedEvidence.length === 0) {
    return {
      suggestionId: input.suggestionId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      trigger: input.trigger,
      mode: 'notify_only',
      severity: 'info',
      title: input.title,
      body: '证据不足或无权访问，仅发出提示，不执行动作。',
      evidence: input.evidence,
      requiresApproval: false,
      status: 'rejected',
    };
  }
  return {
    suggestionId: input.suggestionId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    trigger: input.trigger,
    mode,
    severity: input.severity ?? (mode === 'controlled_write' ? 'critical' : 'warn'),
    title: input.title,
    body: input.body,
    evidence: authorizedEvidence,
    requiresApproval: mode === 'controlled_write',
    status: 'open',
  };
}

export function assertSuggestionWriteAllowed(input: {
  suggestion: ProactiveSuggestion;
  approved: boolean;
}): void {
  if (input.suggestion.mode !== 'controlled_write') {
    throw new Error('not_a_write_suggestion');
  }
  if (input.suggestion.requiresApproval && !input.approved) {
    throw new Error('write_requires_approval');
  }
  if (input.suggestion.status === 'rejected') {
    throw new Error('suggestion_rejected');
  }
}
