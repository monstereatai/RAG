import { buildProductionWorkflowView } from './production-role-view';

describe('production-role-view (H01)', () => {
  it('exposes batches, dependencies, and stage statuses', () => {
    const view = buildProductionWorkflowView({
      selectedRoles: ['product', 'design', 'frontend'],
      processType: 'parallel',
      stageStatus: { product: 'succeeded', design: 'running' },
      artifactsByRole: { product: ['art-prd'] },
      templateVersion: 'v3',
    });
    expect(view.roles).toEqual(['product', 'design', 'frontend']);
    expect(view.batches[0]).toEqual(['product']);
    expect(view.stages.find((item) => item.role === 'frontend')?.dependsOn).toEqual(
      expect.arrayContaining(['product', 'design']),
    );
    expect(view.templateVersion).toBe('v3');
  });
});
