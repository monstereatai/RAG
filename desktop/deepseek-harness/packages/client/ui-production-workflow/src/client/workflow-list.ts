import type { StartProductionWorkflowRequest } from '../types.ts'

type WorkflowRow = Record<string, unknown> & { threadId: string }

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/** Builds the list row that keeps a newly accepted workflow visible during refresh. */
export function optimisticWorkflowRow(
  value: unknown,
  request: StartProductionWorkflowRequest,
  updatedAt = new Date().toISOString(),
): WorkflowRow | undefined {
  const response = asRecord(value)
  const workflow = { ...asRecord(response.workflow), ...response }
  const threadId = typeof workflow.threadId === 'string' ? workflow.threadId : ''
  if (!threadId) return undefined

  return {
    threadId,
    projectId: typeof workflow.projectId === 'string' ? workflow.projectId : request.projectId,
    status: typeof workflow.status === 'string' ? workflow.status : 'accepted',
    currentRole: typeof workflow.currentRole === 'string' ? workflow.currentRole : '',
    selectedRoles: Array.isArray(workflow.selectedRoles)
      ? workflow.selectedRoles.map(String)
      : [...request.roles],
    completedRoles: Array.isArray(workflow.completedRoles)
      ? workflow.completedRoles.map(String)
      : [],
    updatedAt: typeof workflow.updatedAt === 'string' ? workflow.updatedAt : updatedAt,
  }
}

/** Places a workflow first and replaces an older row with the same thread id. */
export function upsertWorkflowRow(rows: unknown[], workflow: WorkflowRow): unknown[] {
  return [workflow, ...rows.filter(item => asRecord(item).threadId !== workflow.threadId)]
}

/** Keeps an accepted workflow visible until the list endpoint returns its row. */
export function preserveWorkflowRow(rows: unknown[], workflow: WorkflowRow): unknown[] {
  return rows.some(item => asRecord(item).threadId === workflow.threadId)
    ? rows
    : upsertWorkflowRow(rows, workflow)
}
