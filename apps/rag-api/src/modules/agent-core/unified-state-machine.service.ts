import { ConflictException, Injectable } from '@nestjs/common';
import type { RuntimeExecutorId } from '../runtime-adapters/runtime-adapter.contract';

export type UnifiedDisplayStatus =
  | 'queued'
  | 'running'
  | 'waiting_input'
  | 'waiting_approval'
  | 'blocked'
  | 'revision_required'
  | 'unknown'
  | 'failed'
  | 'completed'
  | 'cancelled';

export type UnifiedAvailableAction =
  | 'cancel'
  | 'provide_input'
  | 'approve'
  | 'reject'
  | 'revise'
  | 'resume'
  | 'retry'
  | 'reconcile';

export interface UnifiedStatusView {
  executor: RuntimeExecutorId | 'tool';
  displayStatus: UnifiedDisplayStatus;
  rawStatus: string;
  isTerminal: boolean;
  requiresHumanAction: boolean;
  displayLabel: string;
  severity: 'info' | 'warning' | 'error' | 'success';
  allowedActions: UnifiedAvailableAction[];
}

export interface StateTransitionResult {
  applied: boolean;
  ignoredReason?: string;
  previousStatus: UnifiedDisplayStatus;
  nextStatus: UnifiedDisplayStatus;
  sequence?: number;
}

const EXECUTOR_RAW_STATUS_MAPS: Record<
  RuntimeExecutorId | 'tool',
  Record<string, UnifiedDisplayStatus>
> = {
  rag: {
    queued: 'queued',
    running: 'running',
    waiting_input: 'waiting_input',
    waiting_approval: 'waiting_approval',
    blocked: 'blocked',
    unknown: 'unknown',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
  },
  loop: {
    running: 'running',
    blocked: 'blocked',
    budget_exceeded: 'failed',
    unknown: 'unknown',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
  },
  workflow: {
    queued: 'queued',
    pending: 'queued',
    running: 'running',
    pending_approval: 'waiting_approval',
    waiting_approval: 'waiting_approval',
    revision_required: 'revision_required',
    blocked: 'blocked',
    unknown: 'unknown',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
  },
  coding_task: {
    queued: 'queued',
    running: 'running',
    blocked: 'blocked',
    waiting_review: 'waiting_approval',
    waiting_approval: 'waiting_approval',
    approved: 'completed',
    rejected: 'failed',
    unknown: 'unknown',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
  },
  tool: {
    success: 'completed',
    recovered: 'completed',
    blocked: 'blocked',
    unknown: 'unknown',
    failed: 'failed',
  },
};

const TERMINAL_STATUSES = new Set<UnifiedDisplayStatus>([
  'completed',
  'failed',
  'cancelled',
]);

const ALLOWED_TRANSITIONS: Record<
  UnifiedDisplayStatus,
  ReadonlySet<UnifiedDisplayStatus>
> = {
  queued: new Set(['running', 'blocked', 'unknown', 'failed', 'cancelled']),
  running: new Set([
    'waiting_input',
    'waiting_approval',
    'blocked',
    'revision_required',
    'unknown',
    'completed',
    'failed',
    'cancelled',
  ]),
  waiting_input: new Set([
    'running',
    'blocked',
    'unknown',
    'failed',
    'cancelled',
  ]),
  waiting_approval: new Set([
    'running',
    'revision_required',
    'blocked',
    'unknown',
    'completed',
    'failed',
    'cancelled',
  ]),
  blocked: new Set([
    'running',
    'waiting_input',
    'waiting_approval',
    'unknown',
    'failed',
    'cancelled',
  ]),
  revision_required: new Set([
    'queued',
    'running',
    'waiting_approval',
    'failed',
    'cancelled',
  ]),
  // unknown 只能通过人工或自动对账进入明确结果，禁止静默跳回 running 或盲目覆盖
  unknown: new Set(['blocked', 'failed', 'cancelled', 'completed']),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

const PRESENTATION_METADATA: Record<
  UnifiedDisplayStatus,
  {
    displayLabel: string;
    severity: UnifiedStatusView['severity'];
    requiresHumanAction: boolean;
    allowedActions: UnifiedAvailableAction[];
  }
> = {
  queued: {
    displayLabel: '排队中',
    severity: 'info',
    requiresHumanAction: false,
    allowedActions: ['cancel'],
  },
  running: {
    displayLabel: '执行中',
    severity: 'info',
    requiresHumanAction: false,
    allowedActions: ['cancel'],
  },
  waiting_input: {
    displayLabel: '等待补充输入',
    severity: 'warning',
    requiresHumanAction: true,
    allowedActions: ['provide_input', 'cancel'],
  },
  waiting_approval: {
    displayLabel: '等待人工审批',
    severity: 'warning',
    requiresHumanAction: true,
    allowedActions: ['approve', 'reject', 'cancel'],
  },
  blocked: {
    displayLabel: '已阻断',
    severity: 'warning',
    requiresHumanAction: true,
    allowedActions: ['resume', 'retry', 'cancel'],
  },
  revision_required: {
    displayLabel: '待修订重做',
    severity: 'warning',
    requiresHumanAction: true,
    allowedActions: ['revise', 'cancel'],
  },
  unknown: {
    displayLabel: '状态未知（待对账）',
    severity: 'error',
    requiresHumanAction: true,
    allowedActions: ['reconcile', 'cancel'],
  },
  failed: {
    displayLabel: '执行失败',
    severity: 'error',
    requiresHumanAction: false,
    allowedActions: ['retry'],
  },
  completed: {
    displayLabel: '已完成',
    severity: 'success',
    requiresHumanAction: false,
    allowedActions: [],
  },
  cancelled: {
    displayLabel: '已取消',
    severity: 'info',
    requiresHumanAction: false,
    allowedActions: ['retry'],
  },
};

@Injectable()
export class UnifiedStateMachineService {
  listExecutorStateSpecs() {
    return Object.entries(EXECUTOR_RAW_STATUS_MAPS).map(([executor, map]) => ({
      executor,
      rawStatuses: Object.keys(map),
      mapping: map,
    }));
  }

  adaptStatus(
    executor: RuntimeExecutorId | 'tool',
    rawStatus: string | null | undefined,
  ): UnifiedStatusView {
    const normalizedRaw = rawStatus?.trim().toLowerCase() ?? '';
    const mapped =
      EXECUTOR_RAW_STATUS_MAPS[executor]?.[normalizedRaw] ?? 'unknown';
    const meta = PRESENTATION_METADATA[mapped];
    return {
      executor,
      displayStatus: mapped,
      rawStatus: rawStatus?.trim() || 'unknown',
      isTerminal: TERMINAL_STATUSES.has(mapped),
      requiresHumanAction: meta.requiresHumanAction,
      displayLabel: meta.displayLabel,
      severity: meta.severity,
      allowedActions: [...meta.allowedActions],
    };
  }

  transition(input: {
    currentStatus: UnifiedDisplayStatus;
    nextStatus: UnifiedDisplayStatus;
    eventSequence?: number;
    lastSequence?: number;
    reconciliationConfirmed?: boolean;
  }): StateTransitionResult {
    if (
      typeof input.eventSequence === 'number' &&
      typeof input.lastSequence === 'number' &&
      input.eventSequence <= input.lastSequence
    ) {
      return {
        applied: false,
        ignoredReason: `stale_out_of_order_event:${input.eventSequence}<=${input.lastSequence}`,
        previousStatus: input.currentStatus,
        nextStatus: input.currentStatus,
        sequence: input.lastSequence,
      };
    }

    if (input.currentStatus === input.nextStatus) {
      return {
        applied: true,
        previousStatus: input.currentStatus,
        nextStatus: input.nextStatus,
        sequence: input.eventSequence ?? input.lastSequence,
      };
    }

    if (
      input.currentStatus === 'unknown' &&
      input.nextStatus === 'completed' &&
      !input.reconciliationConfirmed
    ) {
      throw new ConflictException(
        '状态为 unknown 时必须先完成对账确认，禁止直接转为 completed',
      );
    }

    const allowed = ALLOWED_TRANSITIONS[input.currentStatus];
    if (!allowed || !allowed.has(input.nextStatus)) {
      throw new ConflictException(
        `非法状态转换：${input.currentStatus} -> ${input.nextStatus}`,
      );
    }

    return {
      applied: true,
      previousStatus: input.currentStatus,
      nextStatus: input.nextStatus,
      sequence: input.eventSequence ?? input.lastSequence,
    };
  }
}
