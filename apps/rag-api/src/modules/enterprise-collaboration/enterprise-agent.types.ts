/**
 * D01–D05 domain contracts for tenant digital employees.
 * Persistence may later map to enterprise_agent_* tables (migration gated).
 */
export type EnterpriseAgentRoleFamily =
  | 'generic'
  | 'prod_dev'
  | 'ecommerce'
  | 'data'
  | 'ops';

export type EnterpriseAgentVisibility = 'tenant' | 'org_unit' | 'private';

export interface EnterpriseAgentDefinition {
  tenantId: string;
  agentId: string;
  roleFamily: EnterpriseAgentRoleFamily;
  jobTitle: string;
  displayName: string;
  aliases: string[];
  orgUnitId?: string;
  visibility: EnterpriseAgentVisibility;
  enabled: boolean;
  currentVersion: number;
  avatarUrl?: string;
  favoriteOf?: string[];
}

export interface EnterpriseAgentVersionConfig {
  tenantId: string;
  agentId: string;
  version: number;
  published: boolean;
  promptRef?: string;
  modelRef?: string;
  runtimeRef?: string;
  skillRefs: string[];
  knowledgeBaseRefs: string[];
  toolRefs: string[];
  approvalPolicyRef?: string;
  budgetPolicyRef?: string;
  evalSuiteRef?: string;
  frozenAt: string;
}

export interface EnterpriseAgentThread {
  tenantId: string;
  employeeUserId: string;
  agentId: string;
  conversationId: string;
  projectId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DirectoryEntry {
  kind: 'human' | 'agent';
  id: string;
  label: string;
  jobTitle?: string;
  aliases?: string[];
  orgUnitId?: string;
  capabilitySummary?: string;
  favorite?: boolean;
}
