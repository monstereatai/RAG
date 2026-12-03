import { GUARDS_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ServiceTokenGuard } from '../../common/guards/service-token.guard';
import { EnterpriseAgentsAdminController } from './enterprise-agents-admin.controller';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';

describe('EnterpriseAgentsAdminController (C04)', () => {
  const registry = new EnterpriseAgentRegistry();
  const controller = new EnterpriseAgentsAdminController(registry);

  it('uses internal service authentication for the admin bridge', () => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, EnterpriseAgentsAdminController),
    ).toBe(true);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, EnterpriseAgentsAdminController),
    ).toContain(ServiceTokenGuard);
  });

  it('lists seeded agents with published versions', () => {
    const result = controller.list('legacy');
    expect(result.storage).toBe('process-memory');
    expect(result.items.length).toBeGreaterThanOrEqual(5);
    expect(result.items[0]?.version?.published).toBe(true);
  });

  it('disables an agent and refuses callable assert afterwards', () => {
    controller.setEnabled('ecommerce-operator', 'legacy', { enabled: false });
    expect(
      controller.get('ecommerce-operator', 'legacy').definition.enabled,
    ).toBe(false);
    expect(() =>
      registry.assertAgentCallable({
        tenantId: 'legacy',
        userId: 'u1',
        agentId: 'ecommerce-operator',
      }),
    ).toThrow(/disabled/);
  });

  it('publishes a new version bump', () => {
    const published = controller.publish('digital.generic.assistant', 'legacy', {
      modelRef: 'qwen-plus',
    });
    expect(published.version.version).toBeGreaterThan(1);
    expect(published.version.modelRef).toBe('qwen-plus');
    expect(published.definition.currentVersion).toBe(published.version.version);
  });
});
