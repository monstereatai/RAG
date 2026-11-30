import { EffectiveAuthorizationService } from './effective-authorization.service';

describe('EffectiveAuthorizationService (O03.01)', () => {
  const iam = {
    hasPermission: jest.fn(async () => true),
  };
  const toolPolicy = {
    decide: jest.fn(() => ({
      allowed: true,
      requiresApproval: false,
      reason: 'ok',
    })),
  };
  const service = new EffectiveAuthorizationService(
    iam as never,
    toolPolicy as never,
  );

  beforeEach(() => {
    iam.hasPermission.mockReset().mockResolvedValue(true);
    toolPolicy.decide.mockReset().mockReturnValue({
      allowed: true,
      requiresApproval: false,
      reason: 'ok',
    });
  });

  it('intersects employee, agent, project, and tool gates', async () => {
    const allowed = await service.authorize({
      userId: 'u-1',
      tenantId: 't-1',
      requiredPermission: 'platform.read',
      agentId: 'ops-agent',
      authorizedAgentIds: ['ops-agent'],
      projectId: 'p-1',
      authorizedProjectIds: ['p-1'],
      toolName: 'web_search',
      toolContext: { mode: 'agentic', tenantId: 't-1' },
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.effectiveScope).toEqual(
      expect.objectContaining({
        userId: 'u-1',
        tenantId: 't-1',
        agentId: 'ops-agent',
        projectId: 'p-1',
        toolName: 'web_search',
      }),
    );

    iam.hasPermission.mockResolvedValue(false);
    const deniedEmployee = await service.authorize({
      userId: 'u-1',
      tenantId: 't-1',
      requiredPermission: 'platform.write',
    });
    expect(deniedEmployee.allowed).toBe(false);
    expect(deniedEmployee.employeeAllowed).toBe(false);

    iam.hasPermission.mockResolvedValue(true);
    toolPolicy.decide.mockReturnValue({
      allowed: false,
      requiresApproval: false,
      reason: '工具不允许',
    });
    const deniedTool = await service.authorize({
      userId: 'u-1',
      tenantId: 't-1',
      toolName: 'shell',
      toolContext: { mode: 'simple', tenantId: 't-1' },
    });
    expect(deniedTool.allowed).toBe(false);
    expect(deniedTool.tool?.allowed).toBe(false);
  });

  it('never widens scope beyond authorized lists', async () => {
    const decision = await service.authorize({
      userId: 'u-1',
      tenantId: 't-1',
      agentId: 'other-agent',
      authorizedAgentIds: ['ops-agent'],
      projectId: 'p-2',
      authorizedProjectIds: ['p-1'],
    });
    expect(decision.allowed).toBe(false);
    expect(decision.agentAllowed).toBe(false);
    expect(decision.projectAllowed).toBe(false);
  });
});
