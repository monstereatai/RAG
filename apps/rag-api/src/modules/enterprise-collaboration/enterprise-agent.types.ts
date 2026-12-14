/**
 * D01–D05 domain contracts for tenant digital employees.
 * Enterprise Agent definitions are owned by the durable enterprise_agent_* registry.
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

export interface EnterpriseAgentVersionHistoryEntry extends EnterpriseAgentVersionConfig {
  createdBy: string;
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
  roleFamily?: EnterpriseAgentRoleFamily;
  jobTitle?: string;
  aliases?: string[];
  orgUnitId?: string;
  capabilitySummary?: string;
  favorite?: boolean;
}
