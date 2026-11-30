import {
  authorizeProjectAssistantTool,
  bindProjectAssistantThread,
  projectAssistantBackLink,
} from './project-assistant-scope';

describe('project-assistant-scope (G07)', () => {
  it('binds a dedicated project thread and gates mutating tools', () => {
    const thread = bindProjectAssistantThread({
      projectId: 'p1',
      tenantId: 't1',
    });
    expect(thread.threadId).toContain('p1');
    expect(() =>
      bindProjectAssistantThread({
        projectId: 'p2',
        tenantId: 't1',
        existing: thread,
      }),
    ).toThrow(/cross_project/);

    expect(
      authorizeProjectAssistantTool({
        tool: 'progress',
        projectId: 'p1',
        actorTenantId: 't1',
        actorPermissions: ['admin:qa-ops:read'],
      }).allowed,
    ).toBe(true);
    expect(
      authorizeProjectAssistantTool({
        tool: 'create_task',
        projectId: 'p1',
        actorTenantId: 't1',
        actorPermissions: ['admin:qa-ops:read', 'admin:qa-ops:write'],
      }).requiresConfirm,
    ).toBe(true);
    expect(projectAssistantBackLink('p1')).toContain('projectId=p1');
  });
});
