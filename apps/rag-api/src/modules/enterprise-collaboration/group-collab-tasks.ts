/**
 * E11 — group collaboration task tree (parent / children / depends).
 * Assignment uses explicit multi-@ or manager plan — never silent agent fan-out.
 */

export type CollabTaskStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'blocked';

export interface CollabTaskNode {
  taskId: string;
  parentTaskId: string | null;
  assigneeAgentId: string;
  title: string;
  status: CollabTaskStatus;
  dependsOnTaskIds: string[];
  resultSummary?: string;
  failureReason?: string;
  takeoverUrl?: string;
}

export interface CollabTaskPlan {
  parent: CollabTaskNode;
  children: CollabTaskNode[];
}

export function createCollabPlanFromMentions(input: {
  messageId: string;
  agentIds: string[];
  title: string;
}): CollabTaskPlan {
  const unique = [...new Set(input.agentIds.map((id) => id.trim()).filter(Boolean))];
  if (!unique.length) {
    throw new Error('at least one agent assignee required');
  }
  const parentTaskId = `parent:${input.messageId}`;
  const children: CollabTaskNode[] = unique.map((agentId, index) => ({
    taskId: `child:${input.messageId}:${agentId}:${index}`,
    parentTaskId,
    assigneeAgentId: agentId,
    title: `${input.title} · ${agentId}`,
    status: 'pending',
    dependsOnTaskIds: [],
  }));
  return {
    parent: {
      taskId: parentTaskId,
      parentTaskId: null,
      assigneeAgentId: 'manager',
      title: input.title,
      status: 'running',
      dependsOnTaskIds: [],
      takeoverUrl: `/agent-ops/run-center?parent=${encodeURIComponent(parentTaskId)}`,
    },
    children,
  };
}

export function applyCollabDependencies(
  plan: CollabTaskPlan,
  edges: Array<{ fromAgentId: string; toAgentId: string }>,
): CollabTaskPlan {
  const byAgent = new Map(
    plan.children.map((child) => [child.assigneeAgentId, child] as const),
  );
  const children = plan.children.map((child) => {
    const deps = edges
      .filter((edge) => edge.toAgentId === child.assigneeAgentId)
      .map((edge) => byAgent.get(edge.fromAgentId)?.taskId)
      .filter((id): id is string => Boolean(id));
    return { ...child, dependsOnTaskIds: deps };
  });
  return { parent: plan.parent, children };
}

export function aggregateCollabStatus(plan: CollabTaskPlan): {
  status: CollabTaskStatus;
  succeeded: number;
  failed: number;
  pending: number;
  running: number;
  failureReasons: string[];
  takeoverUrl?: string;
} {
  const counts = { succeeded: 0, failed: 0, pending: 0, running: 0, cancelled: 0, blocked: 0 };
  const failureReasons: string[] = [];
  for (const child of plan.children) {
    counts[child.status] += 1;
    if (child.status === 'failed' && child.failureReason) {
      failureReasons.push(`${child.assigneeAgentId}: ${child.failureReason}`);
    }
  }
  let status: CollabTaskStatus = 'running';
  if (counts.failed && counts.succeeded + counts.failed === plan.children.length) {
    status = counts.succeeded ? 'blocked' : 'failed';
  } else if (counts.succeeded === plan.children.length) {
    status = 'succeeded';
  } else if (counts.cancelled === plan.children.length) {
    status = 'cancelled';
  } else if (counts.pending === plan.children.length) {
    status = 'pending';
  }
  return {
    status,
    succeeded: counts.succeeded,
    failed: counts.failed,
    pending: counts.pending,
    running: counts.running,
    failureReasons,
    takeoverUrl: plan.parent.takeoverUrl,
  };
}

/** Retry only failed children; keep succeeded results. */
export function selectFailedChildrenForRetry(
  plan: CollabTaskPlan,
): CollabTaskNode[] {
  return plan.children.filter((child) => child.status === 'failed');
}

export function markChildStatus(
  plan: CollabTaskPlan,
  taskId: string,
  patch: Partial<Pick<CollabTaskNode, 'status' | 'resultSummary' | 'failureReason'>>,
): CollabTaskPlan {
  return {
    parent: plan.parent,
    children: plan.children.map((child) =>
      child.taskId === taskId ? { ...child, ...patch } : child,
    ),
  };
}
