/**
 * D06 — digital-employee runtime status from real signals only.
 * Never invent "online" without a heartbeat/lastSeenAt.
 */

export type EnterpriseAgentLifecycle =
  | 'enabled'
  | 'disabled'
  | 'maintenance';

export type EnterpriseAgentLoad =
  | 'idle'
  | 'busy'
  | 'unknown';

export interface EnterpriseAgentStatusInput {
  enabled: boolean;
  /** Explicit maintenance window; takes precedence over busy. */
  maintenance?: boolean;
  /** Count of in-flight tasks/runs for this agent; omit when unknown. */
  activeTaskCount?: number;
  /** Last authentic heartbeat / status write. */
  lastSeenAt?: string | null;
  /** Wall clock for freshness checks. */
  nowMs?: number;
  /** Heartbeat older than this → load unknown (default 5 min). */
  staleAfterMs?: number;
}

export interface EnterpriseAgentStatusView {
  lifecycle: EnterpriseAgentLifecycle;
  load: EnterpriseAgentLoad;
  /** Human-readable reason; never claims online without evidence. */
  summary: string;
  updatedAt: string | null;
  activeTaskCount: number | null;
}

export function resolveEnterpriseAgentStatus(
  input: EnterpriseAgentStatusInput,
): EnterpriseAgentStatusView {
  const now = input.nowMs ?? Date.now();
  const staleAfter = input.staleAfterMs ?? 5 * 60_000;
  const updatedAt =
    typeof input.lastSeenAt === 'string' && input.lastSeenAt.trim()
      ? input.lastSeenAt.trim()
      : null;

  if (!input.enabled) {
    return {
      lifecycle: 'disabled',
      load: 'unknown',
      summary: '已禁用：新调度将被拒绝',
      updatedAt,
      activeTaskCount:
        typeof input.activeTaskCount === 'number' ? input.activeTaskCount : null,
    };
  }

  if (input.maintenance) {
    return {
      lifecycle: 'maintenance',
      load: 'unknown',
      summary: '维护中：不接受新任务',
      updatedAt,
      activeTaskCount:
        typeof input.activeTaskCount === 'number' ? input.activeTaskCount : null,
    };
  }

  const lifecycle: EnterpriseAgentLifecycle = 'enabled';
  const hasTaskSignal = typeof input.activeTaskCount === 'number';
  const activeTaskCount = hasTaskSignal ? input.activeTaskCount! : null;

  if (!updatedAt && !hasTaskSignal) {
    return {
      lifecycle,
      load: 'unknown',
      summary: '状态未知：无心跳且无任务信号',
      updatedAt: null,
      activeTaskCount: null,
    };
  }

  if (updatedAt) {
    const seen = Date.parse(updatedAt);
    if (!Number.isFinite(seen) || now - seen > staleAfter) {
      return {
        lifecycle,
        load: 'unknown',
        summary: '状态过期：心跳超时',
        updatedAt,
        activeTaskCount,
      };
    }
  }

  if (hasTaskSignal && activeTaskCount! > 0) {
    return {
      lifecycle,
      load: 'busy',
      summary: `忙碌：进行中任务 ${activeTaskCount}`,
      updatedAt,
      activeTaskCount,
    };
  }

  if (hasTaskSignal) {
    return {
      lifecycle,
      load: 'idle',
      summary: '空闲：无进行中任务',
      updatedAt,
      activeTaskCount: 0,
    };
  }

  return {
    lifecycle,
    load: 'unknown',
    summary: '状态未知：仅有心跳、无任务计数',
    updatedAt,
    activeTaskCount: null,
  };
}
