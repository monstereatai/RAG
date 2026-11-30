/**
 * G07 — project assistant thread binding + scoped tool surface.
 */

export interface ProjectAssistantThread {
  projectId: string;
  tenantId: string;
  threadId: string;
  createdAt: string;
}

export interface ProjectAssistantToolRequest {
  tool: 'progress' | 'files' | 'decisions' | 'business_query' | 'create_task';
  projectId: string;
  actorTenantId: string;
  actorPermissions: string[];
}

export function bindProjectAssistantThread(input: {
  projectId: string;
  tenantId: string;
  existing?: ProjectAssistantThread | null;
  now?: string;
}): ProjectAssistantThread {
  if (input.existing) {
    if (input.existing.projectId !== input.projectId) {
      throw new Error('cross_project_thread_forbidden');
    }
    if (input.existing.tenantId !== input.tenantId) {
      throw new Error('tenant_mismatch');
    }
    return input.existing;
  }
  return {
    projectId: input.projectId,
    tenantId: input.tenantId,
    threadId: `project-assistant:${input.tenantId}:${input.projectId}`,
    createdAt: input.now ?? new Date().toISOString(),
  };
}

export function authorizeProjectAssistantTool(
  request: ProjectAssistantToolRequest,
): { allowed: boolean; requiresConfirm: boolean; reason?: string } {
  if (request.projectId.trim() === '') {
    return { allowed: false, requiresConfirm: false, reason: 'project_required' };
  }
  if (!request.actorPermissions.includes('admin:qa-ops:read')) {
    return { allowed: false, requiresConfirm: false, reason: 'forbidden' };
  }
  if (request.tool === 'create_task') {
    if (!request.actorPermissions.includes('admin:qa-ops:write')) {
      return { allowed: false, requiresConfirm: false, reason: 'write_forbidden' };
    }
    return { allowed: true, requiresConfirm: true };
  }
  return { allowed: true, requiresConfirm: false };
}

export function projectAssistantBackLink(projectId: string): string {
  return `/agent-ops?projectId=${encodeURIComponent(projectId)}`;
}
