/**
 * O08.01 — minimal correlation envelope shared across message/task/run/tool/approval.
 * Callers attach this once at run/stream start and propagate IDs on downstream events.
 */
export interface RunCorrelationIds {
  correlationId: string;
  traceId?: string;
  runId?: string;
  threadId?: string;
  messageId?: string;
  taskId?: string;
  artifactId?: string;
}

export function createRunCorrelation(
  input: Partial<RunCorrelationIds> & { correlationId?: string } = {},
): RunCorrelationIds {
  const correlationId =
    input.correlationId?.trim() ||
    input.traceId?.trim() ||
    input.runId?.trim() ||
    `corr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return {
    correlationId,
    ...(input.traceId?.trim() ? { traceId: input.traceId.trim() } : {}),
    ...(input.runId?.trim() ? { runId: input.runId.trim() } : {}),
    ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {}),
    ...(input.messageId?.trim() ? { messageId: input.messageId.trim() } : {}),
    ...(input.taskId?.trim() ? { taskId: input.taskId.trim() } : {}),
    ...(input.artifactId?.trim()
      ? { artifactId: input.artifactId.trim() }
      : {}),
  };
}

export function mergeRunCorrelation(
  base: RunCorrelationIds,
  patch: Partial<RunCorrelationIds>,
): RunCorrelationIds {
  return createRunCorrelation({
    ...base,
    ...patch,
    correlationId: base.correlationId,
  });
}
