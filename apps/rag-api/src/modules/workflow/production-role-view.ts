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
export interface ProductionRoleStageView {
  role: ProductionRole;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'rework' | 'waiting_approval';
  artifactIds: string[];
  dependsOn: ProductionRole[];
}

export interface ProductionWorkflowView {
  processType: ProductionProcessType;
  roles: ProductionRole[];
  batches: ProductionRole[][];
  stages: ProductionRoleStageView[];
  templateVersion?: string;
}

export function buildProductionWorkflowView(input: {
  selectedRoles?: ProductionRole[];
  processType?: ProductionProcessType;
  stageStatus?: Partial<Record<ProductionRole, ProductionRoleStageView['status']>>;
  artifactsByRole?: Partial<Record<ProductionRole, string[]>>;
  templateVersion?: string;
}): ProductionWorkflowView {
  const processType = input.processType ?? 'sequential';
  const roles = normalizeProductionRoles(input.selectedRoles);
  const batches = buildProductionExecutionBatches(roles, processType);
  const stages: ProductionRoleStageView[] = roles.map((role) => ({
    role,
    status: input.stageStatus?.[role] ?? 'pending',
    artifactIds: [...(input.artifactsByRole?.[role] ?? [])],
    dependsOn: PRODUCTION_ROLES.includes(role)
      ? batches
          .flat()
          .filter(() => false) // filled below from plan deps via batches order
      : [],
  }));

  // Recompute dependsOn from earlier batches.
  const completed = new Set<ProductionRole>();
  for (const batch of batches) {
    for (const role of batch) {
      const stage = stages.find((item) => item.role === role);
      if (stage) {
        stage.dependsOn = [...completed];
      }
    }
    for (const role of batch) completed.add(role);
  }

  return {
    processType,
    roles,
    batches,
    stages,
    templateVersion: input.templateVersion,
  };
}
