import type {
  ProductionProcessType,
  ProductionRole,
} from '../production-workflow.state';
import {
  buildProductionExecutionBatches,
  normalizeProductionRoles,
} from '../production-workflow.plan';
import { runtimeProfile } from './runtime';

export function scheduleProduction(
  roles: ProductionRole[] | undefined,
  mode: ProductionProcessType,
) {
  const selectedRoles = normalizeProductionRoles(roles);
  return {
    selectedRoles,
    // 保留已有岗位产物的依赖与检查点，不能据此并行写代码。
    executionBatches: buildProductionExecutionBatches(selectedRoles, mode),
  };
}

export function planChanges(
  threadId: string,
  revision: number,
  roles: ProductionRole[],
) {
  const { skills, coding } = runtimeProfile(roles);
  return {
    skills,
    changes: coding.length
      ? [
          {
            changeId: threadId,
            revision,
            workerCount: 1,
            responsibilities: coding,
          },
        ]
      : [],
  };
}

// 第二阶段扩展（本轮保持单 change / 单 worker）：按可独立验收的变更拆任务，
// 校验依赖环、路径交叉和共享契约版本；契约冻结且工作区隔离后再并行派发；
// 复用队列租约，按任务版本去重，取消或过期时停止派发。
