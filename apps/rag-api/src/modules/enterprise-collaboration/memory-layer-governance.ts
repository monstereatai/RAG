/**
 * M02 / M03 — memory layer taxonomy + governance (correct/expire/delete/share).
 */

export type MemoryLayer =
  | 'session'
  | 'personal'
  | 'role'
  | 'project'
  | 'group'
  | 'enterprise';

export type MemoryTrust = 'observed' | 'user_confirmed' | 'reviewed';

export interface LayeredMemoryItem {
  memoryId: string;
  layer: MemoryLayer;
  tenantId: string;
  ownerUserId?: string;
  roleId?: string;
  projectId?: string;
  groupId?: string;
  content: string;
  source: string;
  version: number;
  trust: MemoryTrust;
  status: 'active' | 'corrected' | 'expired' | 'deleted' | 'conflict';
  expiresAt?: string;
  createdAt: string;
}

export function retentionDaysForLayer(layer: MemoryLayer): number {
  switch (layer) {
    case 'session':
      return 7;
    case 'personal':
      return 180;
    case 'role':
      return 365;
    case 'project':
      return 730;
    case 'group':
      return 365;
    case 'enterprise':
      return 1095;
  }
}

export function assertCanReadMemory(input: {
  item: LayeredMemoryItem;
  viewerUserId: string;
  viewerRoleIds: string[];
  viewerProjectIds: string[];
  viewerGroupIds: string[];
  isEnterpriseAdmin: boolean;
  now?: Date;
}): void {
  const { item } = input;
  if (item.status === 'deleted' || item.status === 'expired') {
    throw new Error('memory_inactive');
  }
  const now = input.now ?? new Date();
  if (item.expiresAt && new Date(item.expiresAt) <= now) {
    throw new Error('memory_expired');
  }
  switch (item.layer) {
    case 'session':
    case 'personal':
      if (item.ownerUserId !== input.viewerUserId) throw new Error('memory_denied');
      return;
    case 'role':
      if (!item.roleId || !input.viewerRoleIds.includes(item.roleId)) {
        throw new Error('memory_denied');
      }
      return;
    case 'project':
      if (!item.projectId || !input.viewerProjectIds.includes(item.projectId)) {
        throw new Error('memory_denied');
      }
      return;
    case 'group':
      if (!item.groupId || !input.viewerGroupIds.includes(item.groupId)) {
        throw new Error('memory_denied');
      }
      return;
    case 'enterprise':
      if (!input.isEnterpriseAdmin && item.ownerUserId !== input.viewerUserId) {
        // enterprise knowledge readable by tenant members once reviewed
        if (item.trust !== 'reviewed') throw new Error('memory_denied');
      }
      return;
  }
}

/** Personal → enterprise share requires explicit review gate. */
export function promotePersonalToEnterprise(input: {
  item: LayeredMemoryItem;
  approvedByAdmin: boolean;
}): LayeredMemoryItem {
  if (input.item.layer !== 'personal') throw new Error('not_personal');
  if (!input.approvedByAdmin) throw new Error('share_requires_review');
  return {
    ...input.item,
    layer: 'enterprise',
    trust: 'reviewed',
    version: input.item.version + 1,
  };
}

export function correctMemory(
  item: LayeredMemoryItem,
  content: string,
): LayeredMemoryItem {
  return {
    ...item,
    content,
    version: item.version + 1,
    status: 'corrected',
    trust: 'user_confirmed',
  };
}

export function expireMemory(item: LayeredMemoryItem, at = new Date()): LayeredMemoryItem {
  return {
    ...item,
    status: 'expired',
    expiresAt: at.toISOString(),
  };
}

export function deleteMemory(item: LayeredMemoryItem): LayeredMemoryItem {
  return { ...item, status: 'deleted', content: '' };
}

export function selectMemoriesForContext(
  items: LayeredMemoryItem[],
  opts: {
    budget: number;
    viewerUserId: string;
    viewerRoleIds: string[];
    viewerProjectIds: string[];
    viewerGroupIds: string[];
    isEnterpriseAdmin: boolean;
  },
): LayeredMemoryItem[] {
  const readable: LayeredMemoryItem[] = [];
  for (const item of items) {
    try {
      assertCanReadMemory({ item, ...opts });
      if (item.status === 'conflict') continue;
      readable.push(item);
    } catch {
      // skip unauthorized / inactive
    }
  }
  return readable
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, Math.max(0, opts.budget));
}
