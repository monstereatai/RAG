/**
 * I11 — build stage/role/dependency/tool summaries from real events.
 */

export interface ExecutionPlanEvent {
  sequence: number;
  type: string;
  role?: string;
  toolName?: string;
  dependsOn?: string[];
  status?: string;
  summary?: string;
}

export interface ExecutionPlanStage {
  stageId: string;
  role?: string;
  toolCalls: string[];
  dependsOn: string[];
  status: string;
  summary: string;
}

export function buildExecutionPlanFromEvents(
  events: ExecutionPlanEvent[],
): ExecutionPlanStage[] {
  const sorted = [...events].sort((a, b) => a.sequence - b.sequence);
  const stages: ExecutionPlanStage[] = [];
  for (const event of sorted) {
    if (!event.type.startsWith('stage.') && event.type !== 'tool.call') {
      continue;
    }
    const stageId = `stage:${event.sequence}`;
    stages.push({
      stageId,
      role: event.role,
      toolCalls: event.toolName ? [event.toolName] : [],
      dependsOn: [...(event.dependsOn ?? [])],
      status: event.status ?? 'unknown',
      summary: event.summary ?? event.type,
    });
  }
  return stages;
}
