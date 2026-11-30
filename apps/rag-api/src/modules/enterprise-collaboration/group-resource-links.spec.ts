import {
  assertResourceScope,
  attachRefsToCardActions,
  buildGroupResourceLinks,
} from './group-resource-links';

describe('group-resource-links (E13)', () => {
  it('builds project/run/task/message links and enforces scope', () => {
    const links = buildGroupResourceLinks({
      projectId: 'p1',
      runId: 'r1',
      threadId: 'th1',
      taskId: 't1',
      groupId: 'g1',
      messageId: 'm1',
      channel: 'web',
    });
    expect(links.map((item) => item.kind)).toEqual([
      'project',
      'run',
      'task',
      'message',
    ]);
    expect(links.find((item) => item.kind === 'message')?.href).toContain(
      'channel=web',
    );

    expect(() =>
      assertResourceScope({
        actorTenantId: 't1',
        resourceTenantId: 't2',
        resourceExists: true,
      }),
    ).toThrow(/scope/);
    expect(() =>
      assertResourceScope({
        actorTenantId: 't1',
        resourceTenantId: 't1',
        resourceExists: false,
      }),
    ).toThrow(/not_found/);

    const actions = attachRefsToCardActions({
      actions: [{ id: 'open', label: '查看', enabled: true }],
      ref: { projectId: 'p1', groupId: 'g1', messageId: 'm1' },
    });
    expect(actions.some((item) => item.id === 'ref:project')).toBe(true);
    expect(actions.some((item) => item.id === 'ref:message')).toBe(true);
  });
});
