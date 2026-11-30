import {
  buildProductionExecutionBatches,
  normalizeProductionRoles,
} from './production-workflow.plan';
import {
  PRODUCTION_ROLES,
  type ProductionProcessType,
  type ProductionRole,
} from './production-workflow.state';

/**
 * H01 — presentable six-role workflow model for project/group UIs.
 */
export interface SixRoleStageView {
  role: ProductionRole;
  dependsOn: ProductionRole[];
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'rework' | 'approval';
  artifactIds: string[];
}

export function buildSixRoleDisplay(input: {
  selectedRoles?: ProductionRole[];
  processType?: ProductionProcessType;
  roleStatus?: Partial<Record<ProductionRole, SixRoleStageView['status']>>;
  artifactsByRole?: Partial<Record<ProductionRole, string[]>>;
}): { roles: ProductionRole[]; batches: ProductionRole[][]; stages: SixRoleStageView[] } {
  const roles = normalizeProductionRoles(input.selectedRoles);
  const batches = buildProductionExecutionBatches(
    roles,
    input.processType ?? 'sequential',
  );
  const stages = PRODUCTION_ROLES.filter((role) => roles.includes(role)).map(
    (role) => ({
      role,
      dependsOn: batches
        .flat()
        .includes(role)
        ? (batches.find((batch) => batch.includes(role))
            ? []
            : [])
        : [],
      status: input.roleStatus?.[role] ?? 'pending',
      artifactIds: input.artifactsByRole?.[role] ?? [],
    }),
  );
  // Fill dependsOn from plan helper semantics via previous batches.
  const completed: ProductionRole[] = [];
  const withDeps: SixRoleStageView[] = [];
  for (const batch of batches) {
    for (const role of batch) {
      withDeps.push({
        role,
        dependsOn: [...completed],
        status: input.roleStatus?.[role] ?? 'pending',
        artifactIds: input.artifactsByRole?.[role] ?? [],
      });
    }
    completed.push(...batch);
  }
  void stages;
  return { roles, batches, stages: withDeps };
}
