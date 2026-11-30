import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ToolsModule } from '../../tools/tools.module';
import { InputGovernanceRouterService } from './input-governance-router.service';
import { ContextEngineeringService } from './context-engineering.service';
import { DataGovernanceService } from './data-governance.service';
import { ToolSchedulingService } from './tool-scheduling.service';
import { TaskRunCoordinatorService } from './task-run-coordinator.service';
import { UnifiedStateMachineService } from './unified-state-machine.service';
import { QueueIdempotencyService } from './queue-idempotency.service';

@Module({
  imports: [ConfigModule, ToolsModule],
  providers: [
    InputGovernanceRouterService,
    ContextEngineeringService,
    DataGovernanceService,
    ToolSchedulingService,
    TaskRunCoordinatorService,
    UnifiedStateMachineService,
    QueueIdempotencyService,
  ],
  exports: [
    InputGovernanceRouterService,
    ContextEngineeringService,
    DataGovernanceService,
    ToolSchedulingService,
    TaskRunCoordinatorService,
    UnifiedStateMachineService,
    QueueIdempotencyService,
  ],
})
export class AgentCoreModule {}
