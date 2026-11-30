/**
 * Batch 7 P2 extensibility contracts: registries, templates, panels, delegation, feedback.
 */

export interface VersionedRegistration {
  id: string;
  version: string;
  kind: 'template' | 'agent' | 'tool' | 'panel' | 'connector' | 'channel_adapter';
  capabilities: string[];
  disabled?: boolean;
}

export class ModuleRegistry {
  private readonly items = new Map<string, VersionedRegistration>();

  register(item: VersionedRegistration): void {
    const key = `${item.kind}:${item.id}`;
    const existing = this.items.get(key);
    if (existing && existing.version === item.version) {
      throw new Error('duplicate_registration');
    }
    this.items.set(key, item);
  }

  resolve(
    kind: VersionedRegistration['kind'],
    id: string,
    requiredCapability?: string,
  ): VersionedRegistration {
    const item = this.items.get(`${kind}:${id}`);
    if (!item || item.disabled) throw new Error('registration_missing');
    if (
      requiredCapability &&
      !item.capabilities.includes(requiredCapability)
    ) {
      throw new Error('capability_unmet');
    }
    return item;
  }

  list(kind?: VersionedRegistration['kind']): VersionedRegistration[] {
    return [...this.items.values()].filter((i) => !kind || i.kind === kind);
  }
}

export type TemplateLifecycle = 'draft' | 'testing' | 'published' | 'retired';

export interface BusinessTemplate {
  templateId: string;
  version: string;
  lifecycle: TemplateLifecycle;
  agentIds: string[];
  skillIds: string[];
  toolIds: string[];
  panelIds: string[];
  evalDatasetRef?: string;
}

export function publishTemplate(template: BusinessTemplate): BusinessTemplate {
  if (template.lifecycle !== 'testing' && template.lifecycle !== 'draft') {
    throw new Error('invalid_publish_state');
  }
  if (!template.agentIds.length) throw new Error('template_needs_agent');
  return { ...template, lifecycle: 'published' };
}

export interface SupervisorDelegation {
  supervisorAgentId: string;
  childRoleId: string;
  goal: string;
  allowedTools: string[];
  allowedDataScopes: string[];
  contextKeys: string[];
}

export function buildDelegation(input: {
  supervisorAgentId: string;
  childRoleId: string;
  goal: string;
  supervisorTools: string[];
  requestedTools: string[];
  supervisorScopes: string[];
  requestedScopes: string[];
  context: Record<string, unknown>;
  allowedContextKeys: string[];
}): SupervisorDelegation {
  const extras = input.requestedTools.filter(
    (t) => !input.supervisorTools.includes(t),
  );
  if (extras.length) throw new Error('delegation_tool_escalation');
  const scopeExtras = input.requestedScopes.filter(
    (s) => !input.supervisorScopes.includes(s),
  );
  if (scopeExtras.length) throw new Error('delegation_scope_escalation');
  const contextKeys = input.allowedContextKeys.filter((k) => k in input.context);
  return {
    supervisorAgentId: input.supervisorAgentId,
    childRoleId: input.childRoleId,
    goal: input.goal,
    allowedTools: input.requestedTools,
    allowedDataScopes: input.requestedScopes,
    contextKeys,
  };
}

export interface CrossDeptRule {
  hqGroupId: string;
  visibleRoleIds: string[];
  projectId: string;
  departmentIds: string[];
}

export function assertCrossDeptDispatch(input: {
  rule: CrossDeptRule;
  targetRoleId: string;
  targetDepartmentId: string;
  payloadKeys: string[];
  allowedPayloadKeys: string[];
}): void {
  if (!input.rule.visibleRoleIds.includes(input.targetRoleId)) {
    throw new Error('role_not_visible_in_hq');
  }
  if (!input.rule.departmentIds.includes(input.targetDepartmentId)) {
    throw new Error('department_not_bound');
  }
  const leaked = input.payloadKeys.filter(
    (k) => !input.allowedPayloadKeys.includes(k),
  );
  if (leaked.length) throw new Error('min_data_violation');
}

export interface ProjectTemplateSpec {
  templateId: string;
  version: string;
  businessEntity: string;
  defaultAgentIds: string[];
  skillIds: string[];
  toolIds: string[];
  runtime: 'local' | 'sandbox' | 'remote';
  panelIds: string[];
  approvalRequired: boolean;
  evalRef?: string;
}

export function assertProjectTemplate(spec: ProjectTemplateSpec): void {
  if (!spec.templateId || !spec.version) throw new Error('template_id_required');
  if (!spec.defaultAgentIds.length) throw new Error('template_agent_required');
}

export interface PanelRegistration {
  panelId: string;
  componentKey: string;
  capabilities: string[];
  requiredRoles: string[];
  dataLoaderKey: string;
}

export class PanelRegistry {
  private readonly panels = new Map<string, PanelRegistration>();

  register(panel: PanelRegistration): void {
    if (this.panels.has(panel.panelId)) throw new Error('duplicate_panel');
    this.panels.set(panel.panelId, panel);
  }

  resolve(panelId: string, roles: string[]): PanelRegistration {
    const panel = this.panels.get(panelId);
    if (!panel) throw new Error('unknown_panel');
    if (!panel.requiredRoles.some((r) => roles.includes(r))) {
      throw new Error('panel_role_denied');
    }
    return panel;
  }
}

export interface ProjectListItem {
  projectId: string;
  name: string;
  favorite: boolean;
  archived: boolean;
  memberIds: string[];
}

export function filterProjects(
  items: ProjectListItem[],
  input: { query?: string; favoritesOnly?: boolean; includeArchived?: boolean },
): ProjectListItem[] {
  const q = (input.query ?? '').toLowerCase();
  return items.filter((p) => {
    if (!input.includeArchived && p.archived) return false;
    if (input.favoritesOnly && !p.favorite) return false;
    if (q && !p.name.toLowerCase().includes(q)) return false;
    return true;
  });
}

export type ExecStrategy = 'direct_tool' | 'rag' | 'loop' | 'workflow_dag';

export function selectExecStrategy(input: {
  complexity: 'low' | 'medium' | 'high';
  needsRetrieval: boolean;
  deterministic: boolean;
  hasWorkflow: boolean;
  toolAllowed: boolean;
}): ExecStrategy {
  if (input.deterministic && input.toolAllowed && input.complexity === 'low') {
    return 'direct_tool';
  }
  if (input.needsRetrieval) return 'rag';
  if (input.hasWorkflow && input.complexity === 'high') return 'workflow_dag';
  return 'loop';
}

export interface ChannelAdapterRegistration {
  adapterId: string;
  channel: 'dingtalk' | 'wecom' | 'feishu' | 'custom';
  capabilities: Array<'receive' | 'reply' | 'card' | 'approval'>;
}

export function registerChannelAdapters(
  adapters: ChannelAdapterRegistration[],
): Map<string, ChannelAdapterRegistration> {
  const map = new Map<string, ChannelAdapterRegistration>();
  for (const adapter of adapters) {
    if (map.has(adapter.channel)) throw new Error('duplicate_channel_adapter');
    map.set(adapter.channel, adapter);
  }
  return map;
}

export interface RoleBotMapping {
  platform: 'dingtalk' | 'wecom';
  botId: string;
  agentId: string;
}

export function assertUniqueBotMapping(mappings: RoleBotMapping[]): void {
  const bots = new Set<string>();
  for (const m of mappings) {
    const key = `${m.platform}:${m.botId}`;
    if (bots.has(key)) throw new Error('duplicate_bot_mapping');
    bots.add(key);
  }
}

export interface ConnectorStep {
  connectorId: string;
  system: 'erp' | 'crm' | 'oa' | 'shop' | 'database' | 'monitor';
  trigger: 'event' | 'schedule' | 'manual';
  inputSchema: string[];
  outputSchema: string[];
}

export function assertConnectorStep(step: ConnectorStep): void {
  if (!step.connectorId) throw new Error('connector_id_required');
  if (!step.inputSchema.length) throw new Error('connector_input_required');
}

export interface DeptSummaryRequest {
  supervisorId: string;
  departmentIds: string[];
  metricIds: string[];
}

export function collectDeptSummary(input: {
  request: DeptSummaryRequest;
  authorizedDepartments: string[];
  metrics: Array<{ departmentId: string; metricId: string; value?: number }>;
}): {
  rows: Array<{ departmentId: string; metricId: string; value?: number; missing: boolean }>;
} {
  const depts = input.request.departmentIds.filter((d) =>
    input.authorizedDepartments.includes(d),
  );
  const rows = [];
  for (const departmentId of depts) {
    for (const metricId of input.request.metricIds) {
      const hit = input.metrics.find(
        (m) => m.departmentId === departmentId && m.metricId === metricId,
      );
      rows.push({
        departmentId,
        metricId,
        value: hit?.value,
        missing: hit?.value === undefined,
      });
    }
  }
  return { rows };
}

export interface SkillCandidate {
  candidateId: string;
  scenario: string;
  steps: string[];
  tools: string[];
  boundaries: string[];
  sourceRunIds: string[];
  status: 'proposed' | 'evaluated' | 'published' | 'rejected';
}

export function proposeSkillCandidate(input: {
  candidateId: string;
  scenario: string;
  steps: string[];
  tools: string[];
  boundaries: string[];
  sourceRunIds: string[];
}): SkillCandidate {
  if (!input.sourceRunIds.length) throw new Error('skill_needs_source');
  return { ...input, status: 'proposed' };
}

export function publishSkillCandidate(
  candidate: SkillCandidate,
  evalPassed: boolean,
  humanApproved: boolean,
): SkillCandidate {
  if (candidate.status === 'published') return candidate;
  if (!evalPassed) throw new Error('skill_eval_failed');
  if (!humanApproved) throw new Error('skill_needs_review');
  return { ...candidate, status: 'published' };
}

export interface FeedbackItem {
  kind: 'bad_case' | 'user_correction' | 'tool_error' | 'eval_fail';
  evidenceRef: string;
  improvementTarget: 'prompt' | 'skill' | 'tool';
}

export function clusterFeedback(items: FeedbackItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const key = `${item.kind}:${item.improvementTarget}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export interface LocalMcpInstall {
  packageId: string;
  version: string;
  source: string;
  trusted: boolean;
  allowedTools: string[];
}

export function assertLocalMcpLaunch(input: {
  install: LocalMcpInstall;
  userAuthorized: boolean;
  requestedTools: string[];
}): void {
  if (!input.install.trusted) throw new Error('mcp_untrusted_source');
  if (!input.userAuthorized) throw new Error('mcp_not_authorized');
  const extras = input.requestedTools.filter(
    (t) => !input.install.allowedTools.includes(t),
  );
  if (extras.length) throw new Error('mcp_tool_scope_denied');
}

export interface WindowState {
  windowId: string;
  projectId?: string;
  sessionId?: string;
  ui: Record<string, unknown>;
}

export class MultiWindowStore {
  private readonly windows = new Map<string, WindowState>();

  open(state: WindowState): void {
    this.windows.set(state.windowId, { ...state, ui: { ...state.ui } });
  }

  close(windowId: string): void {
    this.windows.delete(windowId);
  }

  restore(windowId: string): WindowState {
    const state = this.windows.get(windowId);
    if (!state) throw new Error('window_missing');
    return { ...state, ui: { ...state.ui } };
  }
}

export function assertBrowserAutomation(input: {
  userAuthorizedPages: string[];
  targetUrl: string;
  sensitiveAction: boolean;
  sensitiveApproved: boolean;
}): void {
  let host: string;
  try {
    host = new URL(input.targetUrl).host;
  } catch {
    throw new Error('browser_bad_url');
  }
  const allowed = input.userAuthorizedPages.some((p) => {
    try {
      return new URL(p).host === host;
    } catch {
      return p === host;
    }
  });
  if (!allowed) throw new Error('browser_page_denied');
  if (input.sensitiveAction && !input.sensitiveApproved) {
    throw new Error('browser_sensitive_denied');
  }
}

export interface OpsAutomationRule {
  ruleId: string;
  kind: 'daily_report' | 'sales_anomaly' | 'inventory_threshold' | 'campaign_review';
  timezone: string;
  threshold?: number;
  metricId?: string;
}

export function assertOpsAutomationRule(rule: OpsAutomationRule): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone: rule.timezone });
  } catch {
    throw new Error('invalid_timezone');
  }
  if (
    (rule.kind === 'sales_anomaly' || rule.kind === 'inventory_threshold') &&
    (rule.threshold === undefined || !rule.metricId)
  ) {
    throw new Error('threshold_required');
  }
}
