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
  createdBy?: string;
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

export interface EnterpriseAgentVersionsResponse {
  storage: string;
  agentId: string;
  currentVersion: number;
  items: EnterpriseAgentVersion[];
}

export interface EnterpriseAgentRollbackResponse {
  storage: string;
  agentId: string;
  sourceVersion: number;
  version: EnterpriseAgentVersion;
  definition: EnterpriseAgentDefinition;
}

export interface EnterpriseAgentProjectBinding {
  projectId: string;
  projectName: string;
  projectType: string;
  projectStatus: 'active' | 'archived' | string;
  enabled: boolean;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface EnterpriseAgentProjectBindingsResponse {
  storage: string;
  agentId: string;
  items: EnterpriseAgentProjectBinding[];
}

export interface EnterpriseAgentAccessMember {
  userId: string;
  username: string;
  granted: boolean;
  active: boolean;
}

export interface EnterpriseAgentAccessResponse {
  storage: string;
  tenantId: string;
  agentId: string;
  items: EnterpriseAgentAccessMember[];
  inactiveGrants: EnterpriseAgentAccessMember[];
  nextCursor: string | null;
}

export interface EnterpriseAgentCreateInput {
  agentId: string;
  roleFamily: string;
  jobTitle: string;
  displayName: string;
  aliases: string[];
  visibility: 'tenant' | 'private';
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

function unwrapRagResult<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'available' in payload) {
    const response = payload as RagClientResult<unknown>;
    if (!response.available || response.data == null) {
      throw new Error(
        response.error ||
          `数字员工接口暂不可用（HTTP ${response.status ?? '未知'}）`,
      );
    }
    return unwrapData<T>(response.data);
  }
  return unwrapData<T>(payload);
}

export async function listEnterpriseAgents(params?: {
  q?: string;
  enabledOnly?: boolean;
  tenantId?: string;
}) {
  const result = await authRequest<unknown>(
    '/api/admin/agent-ops/enterprise-agents',
    {
      params: {
        q: params?.q,
        enabledOnly: params?.enabledOnly ? 'true' : undefined,
        tenantId: params?.tenantId,
      },
    },
  );
  return unwrapRagResult<EnterpriseAgentListResponse>(result);
}

export async function createEnterpriseAgent(
  body: EnterpriseAgentCreateInput,
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    '/api/admin/agent-ops/enterprise-agents',
    {
      method: 'POST',
      params: { tenantId },
      data: body,
    },
  );
  return unwrapRagResult<{ definition: EnterpriseAgentDefinition }>(result);
}

export async function setEnterpriseAgentEnabled(
  agentId: string,
  enabled: boolean,
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/enabled`,
    {
      method: 'PATCH',
      params: { tenantId },
      data: { enabled },
    },
  );
  return unwrapRagResult(result);
}

export async function listEnterpriseAgentVersions(
  agentId: string,
  params?: { tenantId?: string; limit?: number },
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/versions`,
    {
      params: {
        tenantId: params?.tenantId,
        limit: params?.limit ?? 50,
      },
    },
  );
  return unwrapRagResult<EnterpriseAgentVersionsResponse>(result);
}

export async function listEnterpriseAgentProjectBindings(
  agentId: string,
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/project-bindings`,
    { params: { tenantId } },
  );
  return unwrapRagResult<EnterpriseAgentProjectBindingsResponse>(result);
}

export async function listEnterpriseAgentAccess(
  agentId: string,
  params?: {
    tenantId?: string;
    q?: string;
    cursor?: string;
    limit?: number;
    signal?: AbortSignal;
  },
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/access`,
    {
      params: {
        tenantId: params?.tenantId,
        q: params?.q,
        cursor: params?.cursor,
        limit: params?.limit ?? 20,
      },
      signal: params?.signal,
    },
  );
  return unwrapRagResult<EnterpriseAgentAccessResponse>(result);
}

export async function setEnterpriseAgentUserAccess(
  agentId: string,
  userId: string,
  granted: boolean,
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/access/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      params: { tenantId },
      data: { granted },
    },
  );
  return unwrapRagResult(result);
}

export async function setEnterpriseAgentProjectBinding(
  agentId: string,
  projectId: string,
  enabled: boolean,
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/project-bindings/${encodeURIComponent(projectId)}`,
    {
      method: 'PATCH',
      params: { tenantId },
      data: { enabled },
    },
  );
  return unwrapRagResult(result);
}

export async function publishEnterpriseAgent(
  agentId: string,
  body: Partial<EnterpriseAgentVersion> = {},
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/publish`,
    {
      method: 'POST',
      params: { tenantId },
      data: body,
    },
  );
  return unwrapRagResult(result);
}

export async function rollbackEnterpriseAgentVersion(
  agentId: string,
  version: number,
  tenantId?: string,
) {
  const result = await authRequest<unknown>(
    `/api/admin/agent-ops/enterprise-agents/${encodeURIComponent(agentId)}/rollback`,
    {
      method: 'POST',
      params: { tenantId },
      data: { version },
    },
  );
  return unwrapRagResult<EnterpriseAgentRollbackResponse>(result);
}
