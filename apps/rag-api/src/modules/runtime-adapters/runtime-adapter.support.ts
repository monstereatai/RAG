import {
  RuntimeAdapterError,
  type RuntimeErrorCode,
  type RuntimeEvent,
  type RuntimeExecutorId,
  type RuntimeRunStatus,
} from './runtime-adapter.contract';

const STATUS_MAP: Record<string, RuntimeRunStatus> = {
  queued: 'queued',
  pending: 'queued',
  running: 'running',
  waiting_approval: 'waiting_approval',
  pending_approval: 'waiting_approval',
  waiting_review: 'waiting_approval',
  revision_required: 'revision_required',
  blocked: 'blocked',
  completed: 'completed',
  approved: 'completed',
  failed: 'failed',
  rejected: 'failed',
  budget_exceeded: 'failed',
  cancelled: 'cancelled',
};

export function normalizeRuntimeStatus(
  rawStatus: string | undefined,
  fallback: RuntimeRunStatus = 'running',
): RuntimeRunStatus {
  if (!rawStatus) return fallback;
  return STATUS_MAP[rawStatus.trim().toLowerCase()] ?? fallback;
}

export function mapRuntimeEvents(
  events: Array<{
    id?: string;
    sequence?: number;
    eventType: string;
    actor?: string;
    createdAt?: Date | string;
    payload?: unknown;
  }> = [],
): RuntimeEvent[] {
  return events.map((event) => ({
    ...(event.id ? { id: event.id } : {}),
    ...(typeof event.sequence === 'number' ? { sequence: event.sequence } : {}),
    eventType: event.eventType,
    ...(event.actor ? { actor: event.actor } : {}),
    ...(event.createdAt
      ? {
          timestamp:
            event.createdAt instanceof Date
              ? event.createdAt.toISOString()
              : String(event.createdAt),
        }
      : {}),
    ...(event.payload !== undefined ? { payload: event.payload } : {}),
  }));
}

export function requireNonEmptyString(
  value: unknown,
  fieldName: string,
  executor: RuntimeExecutorId,
): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  throw new RuntimeAdapterError(
    'INVALID_INPUT',
    `${fieldName} is required for ${executor} adapter`,
    executor,
    { fieldName },
  );
}

export function mapExecutorError(
  error: unknown,
  executor: RuntimeExecutorId,
  fallbackCode: RuntimeErrorCode = 'EXECUTION_FAILED',
): RuntimeAdapterError {
  if (error instanceof RuntimeAdapterError) return error;
  const errObj = error as { status?: number; name?: string; message?: string };
  const message =
    errObj?.message || `${executor} executor failed with an unknown error`;
  if (errObj?.name === 'ConflictException' || errObj?.status === 409) {
    return new RuntimeAdapterError('CONFLICT', message, executor);
  }
  if (errObj?.name === 'NotFoundException' || errObj?.status === 404) {
    return new RuntimeAdapterError('NOT_FOUND', message, executor);
  }
  if (errObj?.name === 'BadRequestException' || errObj?.status === 400) {
    return new RuntimeAdapterError('INVALID_INPUT', message, executor);
  }
  return new RuntimeAdapterError(fallbackCode, message, executor);
}
