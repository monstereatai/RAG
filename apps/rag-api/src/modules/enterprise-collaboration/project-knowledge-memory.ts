/**
 * G10 — project-scoped knowledge/memory with expiry and revoke filtering.
 */

export interface ProjectMemoryItem {
  memoryId: string;
  projectId: string;
  tenantId: string;
  source: string;
  version: number;
  content: string;
  expiresAt?: string;
  revoked?: boolean;
  ownerUserId: string;
}

export function filterProjectMemoriesForContext(input: {
  items: ProjectMemoryItem[];
  projectId: string;
  tenantId: string;
  now?: Date;
}): ProjectMemoryItem[] {
  const now = input.now ?? new Date();
  return input.items.filter((item) => {
    if (item.projectId !== input.projectId) return false;
    if (item.tenantId !== input.tenantId) return false;
    if (item.revoked) return false;
    if (item.expiresAt && new Date(item.expiresAt) <= now) return false;
    return true;
  });
}

export function authorizeMemoryMutation(input: {
  actorUserId: string;
  item: ProjectMemoryItem;
  action: 'view' | 'correct' | 'delete' | 'reindex';
  isProjectAdmin: boolean;
}): boolean {
  if (input.item.ownerUserId === input.actorUserId) return true;
  if (input.isProjectAdmin && input.action !== 'view') return true;
  return input.action === 'view' && input.isProjectAdmin;
}
