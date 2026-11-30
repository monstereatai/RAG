/**
 * I12 / I13 — unify personal/group/project/channel tasks with assign identity.
 */

export type TaskAudience = 'personal' | 'group' | 'project' | 'channel';
export type TaskAssigneeKind = 'human' | 'agent';

export interface UnifiedTaskItem {
  taskId: string;
  audience: TaskAudience;
  status: string;
  title: string;
  assigneeKind: TaskAssigneeKind;
  assigneeId: string;
  scopeId: string;
  updatedAt: string;
}

export function aggregateUnifiedTasks(
  items: UnifiedTaskItem[],
  filter?: { audience?: TaskAudience; assigneeId?: string },
): UnifiedTaskItem[] {
  return items
    .filter((item) =>
      filter?.audience ? item.audience === filter.audience : true,
    )
    .filter((item) =>
      filter?.assigneeId ? item.assigneeId === filter.assigneeId : true,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function assignUnifiedTask(input: {
  task: UnifiedTaskItem;
  assigneeKind: TaskAssigneeKind;
  assigneeId: string;
  actorId: string;
}): UnifiedTaskItem {
  if (!input.assigneeId.trim()) throw new Error('assignee_required');
  return {
    ...input.task,
    assigneeKind: input.assigneeKind,
    assigneeId: input.assigneeId,
    status: 'assigned',
    updatedAt: new Date().toISOString(),
  };
}
