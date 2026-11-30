import { buildCollaborationDirectory } from './enterprise-agent-directory';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';

describe('enterprise-agent-directory (D03)', () => {
  it('merges humans and digital employees with favorites first', () => {
    const registry = new EnterpriseAgentRegistry();
    registry.ensureTenant('t-a');
    registry.toggleFavorite('t-a', 'u-1', 'ecommerce-operator', true);
    const result = buildCollaborationDirectory({
      registry,
      tenantId: 't-a',
      userId: 'u-1',
      humans: [{ id: 'u-2', username: 'bob' }],
      q: undefined,
    });
    expect(result.items.some((item) => item.kind === 'human')).toBe(true);
    expect(result.items.some((item) => item.kind === 'agent')).toBe(true);
    expect(result.items[0]?.kind).toBe('agent');
    expect(result.items[0]?.id).toBe('ecommerce-operator');
  });
});
