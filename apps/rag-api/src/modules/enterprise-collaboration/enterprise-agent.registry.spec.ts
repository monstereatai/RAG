import { ForbiddenException } from '@nestjs/common';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';

describe('EnterpriseAgentRegistry (D01–D05)', () => {
  const registry = new EnterpriseAgentRegistry();
  const tenantId = 't-demo';
  const userId = 'u-1';

  beforeAll(() => {
    registry.ensureTenant(tenantId);
  });

  it('D01: seeds unique agentIds with job/org metadata and enable gate', () => {
    const list = registry.listDefinitions(tenantId, { enabledOnly: true });
    expect(list.map((item) => item.agentId)).toEqual(
      expect.arrayContaining([
        'digital.generic.assistant',
        'ecommerce-operator',
        'project-data-analyst',
        'digital.ops.sre',
        'digital.prod_dev.coordinator',
      ]),
    );
    registry.setEnabled(tenantId, 'ecommerce-operator', false);
    expect(() =>
      registry.assertAgentCallable({
        tenantId,
        userId,
        agentId: 'ecommerce-operator',
      }),
    ).toThrow(ForbiddenException);
    registry.setEnabled(tenantId, 'ecommerce-operator', true);
  });

  it('D02: publishes frozen version refs without mutating prior pin', () => {
    const v1 = registry.getPublishedVersion(tenantId, 'project-data-analyst');
    expect(v1.version).toBe(1);
    const v2 = registry.publishVersion({
      tenantId,
      agentId: 'project-data-analyst',
      version: 2,
      promptRef: 'analytics-agent-v2',
      modelRef: 'qwen-plus',
      runtimeRef: 'agent-core',
      skillRefs: ['text2sql'],
      knowledgeBaseRefs: ['project.analytics'],
      toolRefs: ['analytics.query'],
      approvalPolicyRef: 'strict',
      budgetPolicyRef: 'tenant-quota',
      evalSuiteRef: 'analytics-eval',
    });
    expect(v2.published).toBe(true);
    expect(registry.getDefinition(tenantId, 'project-data-analyst').currentVersion).toBe(
      2,
    );
    expect(v1.promptRef).toBe('analytics-agent');
  });

  it('D03: search by job/alias and favorites', () => {
    const hits = registry.listDefinitions(tenantId, { q: '电商' });
    expect(hits.some((item) => item.agentId === 'ecommerce-operator')).toBe(
      true,
    );
    const fav = registry.toggleFavorite(
      tenantId,
      userId,
      'ecommerce-operator',
      true,
    );
    expect(fav.favoriteOf).toContain(userId);
  });

  it('D04: independent role scopes do not share tool grants', () => {
    const commerce = registry.scopeForRole('ecommerce-operator', tenantId);
    const ops = registry.scopeForRole('digital.ops.sre', tenantId);
    expect(commerce.roleFamily).toBe('ecommerce');
    expect(ops.roleFamily).toBe('ops');
    expect(commerce.toolRefs).not.toEqual(ops.toolRefs);
    expect(commerce.toolRefs).not.toContain('ops.runbook');
  });

  it('D05: binds agentId to private DM thread and re-checks auth', () => {
    const thread = registry.bindOrGetThread({
      tenantId,
      employeeUserId: userId,
      agentId: 'digital.generic.assistant',
      conversationId: 'conv-1',
    });
    expect(thread.conversationId).toBe('conv-1');
    expect(
      registry.getThread({
        tenantId,
        employeeUserId: userId,
        agentId: 'digital.generic.assistant',
      })?.conversationId,
    ).toBe('conv-1');
    expect(() =>
      registry.bindOrGetThread({
        tenantId,
        employeeUserId: userId,
        agentId: 'digital.generic.assistant',
        conversationId: 'conv-other',
      }),
    ).toThrow(/already bound/);
  });
});
