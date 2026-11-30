import type { ProjectResourceType } from './collaboration.dto';

/**
 * Workflow project links store the production workflow threadId as resourceId.
 * Ordinary chat threads must not be accepted as workflow resources without the
 * production_workflow route check performed by BusinessProjectsService.
 */
export const WORKFLOW_LINK_ID_COLUMN = 'threadId' as const;
export const WORKFLOW_ROUTE = 'production_workflow' as const;

export function resourceIdColumnFor(
  type: ProjectResourceType,
): 'id' | typeof WORKFLOW_LINK_ID_COLUMN {
  return type === 'workflow' ? WORKFLOW_LINK_ID_COLUMN : 'id';
}

export function assertResourceIdShape(
  type: ProjectResourceType,
  resourceId: string,
): string {
  const normalized = resourceId.trim();
  if (!normalized || normalized.length > 64) {
    throw new Error(`${type} resourceId must be 1..64 characters`);
  }
  return normalized;
}

export function isWorkflowLinkType(type: string): type is 'workflow' {
  return type === 'workflow';
}
