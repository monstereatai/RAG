import {
  classifyGroupMessageSource,
  planGuardedGroupDispatches,
} from './group-dispatch-guard';
import type { StructuredMention } from './mention-resolution';

const mentions: StructuredMention[] = [
  { kind: 'agent', id: 'a1', start: 0, end: 3, label: 'A1' },
  { kind: 'agent', id: 'a2', start: 4, end: 7, label: 'A2' },
];

describe('group-dispatch-guard (E15)', () => {
  it('classifies human/agent/system/channel sources', () => {
    expect(classifyGroupMessageSource({ userId: 'u1' }).kind).toBe('human');
    expect(
      classifyGroupMessageSource({ senderKind: 'agent', agentId: 'a1' }).kind,
    ).toBe('agent');
    expect(classifyGroupMessageSource({ senderKind: 'system' }).kind).toBe(
      'system',
    );
    expect(classifyGroupMessageSource({ channelInbound: true }).kind).toBe(
      'channel',
    );
  });

  it('allows human @-dispatch and forbids agent reply auto fan-out', () => {
    const human = planGuardedGroupDispatches({
      mentions,
      messageId: 'm1',
      source: { kind: 'human', id: 'u1' },
    });
    expect(human.allowed).toHaveLength(2);
    expect(human.reason).toBe('ok');

    const agentReply = planGuardedGroupDispatches({
      mentions,
      messageId: 'm2',
      source: { kind: 'agent', id: 'a1' },
    });
    expect(agentReply.allowed).toHaveLength(0);
    expect(agentReply.reason).toBe('agent_reply_auto_dispatch_forbidden');
  });

  it('allows agent→agent only via explicit task API with cycle/depth limits', () => {
    const ok = planGuardedGroupDispatches({
      mentions,
      messageId: 'm3',
      source: { kind: 'agent', id: 'boss' },
      explicitTaskApi: true,
      chain: { visitedAgentIds: [], depth: 0, forwardCount: 0 },
    });
    expect(ok.allowed.map((item) => item.agentId)).toEqual(['a1', 'a2']);

    const cycle = planGuardedGroupDispatches({
      mentions,
      messageId: 'm4',
      source: { kind: 'agent', id: 'boss' },
      explicitTaskApi: true,
      chain: { visitedAgentIds: ['a1'], depth: 1, forwardCount: 1 },
    });
    expect(cycle.allowed.map((item) => item.agentId)).toEqual(['a2']);
    expect(cycle.rejected).toEqual([
      { agentId: 'a1', reason: 'cycle_detected' },
    ]);

    const depth = planGuardedGroupDispatches({
      mentions,
      messageId: 'm5',
      source: { kind: 'agent', id: 'boss' },
      explicitTaskApi: true,
      chain: { depth: 4, maxDepth: 4, forwardCount: 0 },
    });
    expect(depth.reason).toBe('max_depth');
    expect(depth.terminationHint).toContain('depth=');
  });
});
