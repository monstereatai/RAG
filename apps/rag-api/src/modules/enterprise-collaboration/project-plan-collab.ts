/**
 * G08 — project plan stages/milestones from real task dependencies (not hardcoded roles).
 */

export interface ProjectPlanTask {
  taskId: string;
  title: string;
  assignee?: string;
  dueAt?: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'blocked';
  dependsOnTaskIds: string[];
}

export interface ProjectPlanVersion {
  version: number;
  reason: string;
  affectedTaskIds: string[];
  tasks: ProjectPlanTask[];
  savedAt: string;
}

export function derivePlanBatches(tasks: ProjectPlanTask[]): string[][] {
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  const remaining = new Set(tasks.map((task) => task.taskId));
  const batches: string[][] = [];
  while (remaining.size) {
    const ready = [...remaining].filter((id) => {
      const task = byId.get(id)!;
      return task.dependsOnTaskIds.every((dep) => !remaining.has(dep));
    });
    if (!ready.length) {
      // Cycle / unresolved — expose remaining as blocked batch.
      batches.push([...remaining]);
      break;
    }
    batches.push(ready);
    for (const id of ready) remaining.delete(id);
  }
  return batches;
}

export function savePlanChange(input: {
  previous: ProjectPlanVersion;
  nextTasks: ProjectPlanTask[];
  reason: string;
  now?: string;
}): ProjectPlanVersion {
  if (!input.reason.trim()) throw new Error('plan_change_reason_required');
  const prevIds = new Map(
    input.previous.tasks.map((task) => [task.taskId, JSON.stringify(task)]),
  );
  const affected = input.nextTasks
    .filter((task) => prevIds.get(task.taskId) !== JSON.stringify(task))
    .map((task) => task.taskId);
  return {
    version: input.previous.version + 1,
    reason: input.reason.trim(),
    affectedTaskIds: affected,
    tasks: input.nextTasks.map((task) => ({
      ...task,
      dependsOnTaskIds: [...task.dependsOnTaskIds],
    })),
    savedAt: input.now ?? new Date().toISOString(),
  };
}

export function selectiveExecuteAfterPlanChange(input: {
  tasks: ProjectPlanTask[];
  affectedTaskIds: string[];
}): ProjectPlanTask[] {
  const affected = new Set(input.affectedTaskIds);
  return input.tasks.map((task) => {
    if (!affected.has(task.taskId)) return task;
    if (task.status === 'succeeded') return task;
    return { ...task, status: 'pending' };
  });
}
