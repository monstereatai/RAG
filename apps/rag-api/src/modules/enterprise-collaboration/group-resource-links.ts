/**
 * E13 — real project/run/thread/message refs for group cards (no copied business payloads).
 */

export interface GroupResourceRef {
  projectId?: string;
  runId?: string;
  threadId?: string;
  taskId?: string;
  groupId?: string;
  messageId?: string;
  channel?: string;
}

export interface GroupResourceLink {
  kind: 'project' | 'run' | 'task' | 'message' | 'group';
  href: string;
  label: string;
}

export function assertResourceScope(input: {
  actorTenantId: string;
  resourceTenantId: string;
  resourceExists: boolean;
}): void {
  if (!input.resourceExists) {
    throw new Error('resource_not_found');
  }
  if (input.actorTenantId !== input.resourceTenantId) {
    throw new Error('resource_scope_denied');
  }
}

export function buildGroupResourceLinks(ref: GroupResourceRef): GroupResourceLink[] {
  const links: GroupResourceLink[] = [];
  if (ref.projectId) {
    links.push({
      kind: 'project',
      href: `/agent-ops?projectId=${encodeURIComponent(ref.projectId)}`,
      label: '打开项目',
    });
  }
  if (ref.runId) {
    links.push({
      kind: 'run',
      href: `/agent-ops/run-center/${encodeURIComponent(ref.runId)}`,
      label: '打开运行',
    });
  }
  if (ref.taskId && ref.threadId) {
    links.push({
      kind: 'task',
      href: `/agent-ops/workflows/${encodeURIComponent(ref.threadId)}?taskId=${encodeURIComponent(ref.taskId)}`,
      label: '打开任务',
    });
  }
  if (ref.groupId && ref.messageId) {
    const channel = ref.channel ? `&channel=${encodeURIComponent(ref.channel)}` : '';
    links.push({
      kind: 'message',
      href: `/agent-ops/collaboration?groupId=${encodeURIComponent(ref.groupId)}&messageId=${encodeURIComponent(ref.messageId)}${channel}`,
      label: '返回群消息',
    });
  } else if (ref.groupId) {
    links.push({
      kind: 'group',
      href: `/agent-ops/collaboration?groupId=${encodeURIComponent(ref.groupId)}`,
      label: '打开群',
    });
  }
  return links;
}

/** Attach refs onto a card action list without duplicating business fields. */
export function attachRefsToCardActions(input: {
  actions: Array<{ id: string; label: string; enabled: boolean; href?: string }>;
  ref: GroupResourceRef;
}): Array<{ id: string; label: string; enabled: boolean; href?: string }> {
  const links = buildGroupResourceLinks(input.ref);
  const extra = links.map((link) => ({
    id: `ref:${link.kind}`,
    label: link.label,
    enabled: true,
    href: link.href,
  }));
  return [...input.actions, ...extra];
}
