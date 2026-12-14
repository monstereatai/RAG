import type { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import type { DirectoryEntry } from './enterprise-agent.types';

/**
 * D03 — merge authorized humans + digital employees for directory UIs.
 */
export async function buildCollaborationDirectory(input: {
  registry: EnterpriseAgentRegistry;
  tenantId: string;
  userId: string;
  humans: Array<{ id: string; username: string }>;
  favoriteIds?: ReadonlySet<string>;
  q?: string;
}): Promise<{ items: DirectoryEntry[]; nextCursor: null }> {
  const q = input.q?.trim().toLowerCase();
  const humans: DirectoryEntry[] = input.humans.map((human) => ({
    kind: 'human' as const,
    id: human.id,
    label: human.username,
  }));
  const [authorized, definitions] = await Promise.all([
    input.registry.listAuthorizedAgentIds(input.tenantId, input.userId),
    input.registry.listDefinitions(input.tenantId, {
      enabledOnly: true,
      q: input.q,
    }),
  ]);
  const authorizedAgentIds = new Set(authorized);
  const agents: DirectoryEntry[] = definitions
    .filter((agent) => authorizedAgentIds.has(agent.agentId))
    .map((agent) => ({
      kind: 'agent' as const,
      id: agent.agentId,
      label: agent.displayName,
      roleFamily: agent.roleFamily,
      jobTitle: agent.jobTitle,
      aliases: agent.aliases,
      orgUnitId: agent.orgUnitId,
      capabilitySummary: `${agent.roleFamily} · ${agent.jobTitle}`,
      favorite: input.favoriteIds?.has(agent.agentId) ?? false,
    }));

  const items = [...humans, ...agents].filter((item) => {
    if (!q) return true;
    if (item.kind === 'human') {
      return (
        item.id.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q)
      );
    }
    return true;
  });

  items.sort((a, b) => {
    const af = a.kind === 'agent' && a.favorite ? 0 : 1;
    const bf = b.kind === 'agent' && b.favorite ? 0 : 1;
    if (af !== bf) return af - bf;
    return a.label.localeCompare(b.label, 'zh-CN');
  });

  return { items, nextCursor: null };
}
