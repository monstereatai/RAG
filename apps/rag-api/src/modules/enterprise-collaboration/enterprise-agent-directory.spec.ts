import { buildCollaborationDirectory } from './enterprise-agent-directory';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import { createEnterpriseAgentRegistryDataSource } from './enterprise-agent-registry.test-support';

describe('enterprise-agent-directory (D03)', () => {
  it('merges humans and digital employees with supplied favorites first', async () => {
    const registry = new EnterpriseAgentRegistry(
      createEnterpriseAgentRegistryDataSource(),
    );
    const result = await buildCollaborationDirectory({
      registry,
      tenantId: 't-a',
      userId: 'u-1',
      humans: [{ id: 'u-2', username: 'bob' }],
      favoriteIds: new Set(['ecommerce-operator']),
      q: undefined,
    });
    expect(result.items.some((item) => item.kind === 'human')).toBe(true);
    expect(result.items.some((item) => item.kind === 'agent')).toBe(true);
    expect(result.items[0]?.kind).toBe('agent');
    expect(result.items[0]?.id).toBe('ecommerce-operator');
    expect(result.items[0]?.roleFamily).toBe('ecommerce');
  });

  it('does not expose org-unit or private agents through the default tenant directory', async () => {
    const registry = new EnterpriseAgentRegistry(
      createEnterpriseAgentRegistryDataSource(),
    );
    await registry.upsertDefinition({
      tenantId: 't-a',
      agentId: 'private.finance',
      roleFamily: 'data',
      jobTitle: 'Finance analyst',
      displayName: 'Finance agent',
      aliases: [],
      visibility: 'private',
      enabled: true,
    });
    await registry.upsertDefinition({
      tenantId: 't-a',
      agentId: 'department.ops',
      roleFamily: 'ops',
      jobTitle: 'Operations',
      displayName: 'Department agent',
      aliases: [],
      visibility: 'org_unit',
      enabled: true,
    });

    const result = await buildCollaborationDirectory({
      registry,
      tenantId: 't-a',
      userId: 'u-1',
      humans: [],
    });

    const agentIds = result.items
      .filter((item) => item.kind === 'agent')
      .map((item) => item.id);
    expect(agentIds).not.toContain('private.finance');
    expect(agentIds).not.toContain('department.ops');
  });
});
