import { authRequest } from '@/services/rag-admin/api';

export interface EnterpriseAgentDefinition {
  tenantId: string;
  agentId: string;
  roleFamily: string;
  jobTitle: string;
  displayName: string;
  aliases: string[];
  visibility: string;
  enabled: boolean;
  currentVersion: number;
}

export interface EnterpriseAgentVersion {
  tenantId: string;
  agentId: string;
  version: number;
  published: boolean;
  promptRef: string;
  modelRef: string;
  runtimeRef: string;
  skillRefs: string[];
  knowledgeBaseRefs: string[];
  toolRefs: string[];
  approvalPolicyRef: string;
  budgetPolicyRef: string;
  evalSuiteRef: string;
  frozenAt: string;
}

export interface EnterpriseAgentStatusView {
  lifecycle: 'enabled' | 'disabled' | 'maintenance';
  load: 'idle' | 'busy' | 'unknown';
  summary: string;
  updatedAt: string | null;
  activeTaskCount: number | null;
}

export interface EnterpriseAgentListItem {
  definition: EnterpriseAgentDefinition;
  version: EnterpriseAgentVersion | null;
  status?: EnterpriseAgentStatusView;
}

export interface EnterpriseAgentListResponse {
  storage: string;
  persistence: string;
  tenantId: string;
  items: EnterpriseAgentListItem[];
}

interface RagClientResult<T> {
  available: boolean;
  status: number | null;
  data: T | null;
  error?: string;
}

function unwrapData<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export async function listEnterpriseAgents(params?: {
  q?: string;
  enabledOnly?: boolean;
  tenantId?: string;
}) {
  const result = await authRequest<RagClientResult<unknown> | EnterpriseAgentListResponse>(
    '/api/admin/agent-ops/enterprise-agents',
    {
      params: {
        q: params?.q,
        enabledOnly: params?.enabledOnly ? 'true' : undefined,
        tenantId: params?.tenantId,
      },
    },
  );
  if (result && typeof result === 'object' && 'available' in result) {
    const response = result as RagClientResult<unknown>;
    if (!response.available || response.data == null) {
      throw new Error(response.error || `数字员工接口暂不可用（HTTP ${response.status ?? '未知'}）`);
    }
    return unwrapData<EnterpriseAgentListResponse>(response.data);
  }
  return unwrapData<EnterpriseAgentListResponse>(result);
}

export async function setEnterpriseAgentEnabled(
  agentId: string,
  enabled: boolean,
  tenantId?: string,
) {
  return authRequest(`/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/enabled`, {
    method: 'PATCH',
    params: { tenantId },
    data: { enabled },
  });
}

export async function publishEnterpriseAgent(
  agentId: string,
  body: Partial<EnterpriseAgentVersion> = {},
  tenantId?: string,
) {
  return authRequest(`/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/publish`, {
    method: 'POST',
    params: { tenantId },
    data: body,
  });
}
