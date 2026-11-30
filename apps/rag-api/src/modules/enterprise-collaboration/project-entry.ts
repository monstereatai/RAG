/**
 * G04 — decide whether to create a project, reuse one, or run a simple query.
 */
export type ProjectTemplateId =
  | 'production'
  | 'ecommerce'
  | 'analytics'
  | 'operations';

export interface ProjectEntryDecision {
  mode: 'create_project' | 'reuse_project' | 'direct_run';
  templateId?: ProjectTemplateId;
  projectId?: string;
  reason: string;
  confirmationRequired: boolean;
}

export function decideProjectEntry(input: {
  text: string;
  existingProjectId?: string;
  /** Explicit user choice after confirmation card. */
  confirmedTemplateId?: ProjectTemplateId;
  cancelled?: boolean;
}): ProjectEntryDecision {
  if (input.cancelled) {
    return {
      mode: 'direct_run',
      reason: 'user_cancelled_project_create',
      confirmationRequired: false,
    };
  }
  if (input.existingProjectId?.trim()) {
    const simple =
      /^(查|查询|看下|看看|状态|多少)/u.test(input.text.trim()) &&
      input.text.trim().length < 40;
    if (simple) {
      return {
        mode: 'direct_run',
        projectId: input.existingProjectId,
        reason: 'simple_query_on_existing_project',
        confirmationRequired: false,
      };
    }
    return {
      mode: 'reuse_project',
      projectId: input.existingProjectId,
      reason: 'append_task_to_existing_project',
      confirmationRequired: false,
    };
  }
  if (input.confirmedTemplateId) {
    return {
      mode: 'create_project',
      templateId: input.confirmedTemplateId,
      reason: 'user_confirmed_template',
      confirmationRequired: false,
    };
  }
  const template = suggestTemplate(input.text);
  return {
    mode: 'create_project',
    templateId: template,
    reason: 'complex_task_needs_project',
    confirmationRequired: true,
  };
}

export function suggestTemplate(text: string): ProjectTemplateId {
  if (/(电商|店铺|销售|库存)/u.test(text)) return 'ecommerce';
  if (/(分析|报表|指标|看板)/u.test(text)) return 'analytics';
  if (/(告警|故障|运维|runbook)/iu.test(text)) return 'operations';
  return 'production';
}

/** G01.05 / G03.04 — archived or revoked projects must not load context. */
export function assertProjectContextAllowed(input: {
  status: 'active' | 'archived';
  memberActive: boolean;
}): void {
  if (input.status !== 'active') {
    throw new Error('archived project cannot load context or start tasks');
  }
  if (!input.memberActive) {
    throw new Error('revoked member cannot load project context');
  }
}
