/**
 * E15 — prevent agent↔agent auto-dispatch loops in group chat.
 * Ordinary agent replies must not fan out to other agents; only explicit task APIs may.
 */

import {
  planMentionDispatches,
  type MentionDispatchTarget,
  type StructuredMention,
} from './mention-resolution';

export type GroupMessageSourceKind = 'human' | 'agent' | 'system' | 'channel';

export interface GroupMessageSource {
  kind: GroupMessageSourceKind;
  id: string;
}

export interface DispatchChainState {
  /** Prior agent ids already touched in this trigger chain. */
  visitedAgentIds: string[];
  forwardCount: number;
  depth: number;
  /** Optional run-budget style ceilings. */
  maxForwards?: number;
  maxDepth?: number;
  maxConcurrentDispatches?: number;
}

export type DispatchGuardReason =
  | 'ok'
  | 'agent_reply_auto_dispatch_forbidden'
  | 'max_forwards'
  | 'max_depth'
  | 'max_concurrent'
  | 'cycle_detected'
  | 'empty_targets';

export interface GuardedDispatchPlan {
  allowed: MentionDispatchTarget[];
  rejected: Array<{ agentId: string; reason: DispatchGuardReason }>;
  reason: DispatchGuardReason;
  nextChain: DispatchChainState;
  terminationHint?: string;
}

export function classifyGroupMessageSource(input: {
  senderKind?: string | null;
  channelInbound?: boolean;
  agentId?: string | null;
  userId?: string | null;
}): GroupMessageSource {
  if (input.channelInbound) {
    return {
      kind: 'channel',
      id: input.userId?.trim() || input.agentId?.trim() || 'channel',
    };
  }
  const kind = (input.senderKind ?? '').trim().toLowerCase();
  if (kind === 'system') {
    return { kind: 'system', id: input.userId?.trim() || 'system' };
  }
  if (kind === 'agent' || input.agentId) {
    return {
      kind: 'agent',
      id: input.agentId?.trim() || input.userId?.trim() || 'agent',
    };
  }
  return {
    kind: 'human',
    id: input.userId?.trim() || 'human',
  };
}

export function defaultDispatchChainLimits(
  chain?: Partial<DispatchChainState>,
): Required<
  Pick<
    DispatchChainState,
    'maxForwards' | 'maxDepth' | 'maxConcurrentDispatches'
  >
> &
  DispatchChainState {
  return {
    visitedAgentIds: [...(chain?.visitedAgentIds ?? [])],
    forwardCount: chain?.forwardCount ?? 0,
    depth: chain?.depth ?? 0,
    maxForwards: chain?.maxForwards ?? 3,
    maxDepth: chain?.maxDepth ?? 4,
    maxConcurrentDispatches: chain?.maxConcurrentDispatches ?? 5,
  };
}

/**
 * Plan agent dispatches for a group message with loop / source guards.
 * `explicitTaskApi=true` is the only path for agent→agent fan-out.
 */
export function planGuardedGroupDispatches(input: {
  mentions: StructuredMention[];
  messageId: string;
  source: GroupMessageSource;
  chain?: Partial<DispatchChainState>;
  /** Must be true for agent/system→agent fan-out via task API. */
  explicitTaskApi?: boolean;
}): GuardedDispatchPlan {
  const chain = defaultDispatchChainLimits(input.chain);
  const planned = planMentionDispatches({
    mentions: input.mentions,
    messageId: input.messageId,
  });

  if (!planned.length) {
    return {
      allowed: [],
      rejected: [],
      reason: 'empty_targets',
      nextChain: chain,
      terminationHint: 'no_agent_mentions',
    };
  }

  const agentSource =
    input.source.kind === 'agent' || input.source.kind === 'system';
  if (agentSource && !input.explicitTaskApi) {
    return {
      allowed: [],
      rejected: planned.map((item) => ({
        agentId: item.agentId,
        reason: 'agent_reply_auto_dispatch_forbidden',
      })),
      reason: 'agent_reply_auto_dispatch_forbidden',
      nextChain: chain,
      terminationHint:
        'Agent/system replies cannot @-dispatch peers; create an explicit task.',
    };
  }

  if (chain.forwardCount >= chain.maxForwards!) {
    return {
      allowed: [],
      rejected: planned.map((item) => ({
        agentId: item.agentId,
        reason: 'max_forwards',
      })),
      reason: 'max_forwards',
      nextChain: chain,
      terminationHint: `forward_count=${chain.forwardCount}`,
    };
  }

  if (chain.depth >= chain.maxDepth!) {
    return {
      allowed: [],
      rejected: planned.map((item) => ({
        agentId: item.agentId,
        reason: 'max_depth',
      })),
      reason: 'max_depth',
      nextChain: chain,
      terminationHint: `depth=${chain.depth}`,
    };
  }

  const allowed: MentionDispatchTarget[] = [];
  const rejected: GuardedDispatchPlan['rejected'] = [];
  const visited = new Set(chain.visitedAgentIds);

  for (const target of planned) {
    if (visited.has(target.agentId)) {
      rejected.push({ agentId: target.agentId, reason: 'cycle_detected' });
      continue;
    }
    if (allowed.length >= chain.maxConcurrentDispatches!) {
      rejected.push({ agentId: target.agentId, reason: 'max_concurrent' });
      continue;
    }
    allowed.push(target);
    visited.add(target.agentId);
  }

  if (!allowed.length) {
    const reason = rejected[0]?.reason ?? 'empty_targets';
    return {
      allowed: [],
      rejected,
      reason,
      nextChain: chain,
      terminationHint: reason,
    };
  }

  return {
    allowed,
    rejected,
    reason: rejected.length ? rejected[0]!.reason : 'ok',
    nextChain: {
      ...chain,
      visitedAgentIds: [...visited],
      forwardCount: chain.forwardCount + (agentSource ? 1 : 0),
      depth: chain.depth + 1,
    },
    terminationHint: rejected.length
      ? `partial:${rejected.map((item) => item.reason).join(',')}`
      : undefined,
  };
}
