import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ToolsModule } from '../../tools/tools.module';
import { MetricsModule } from '../metrics/metrics.module';
import { IamModule } from '../iam/iam.module';
import { InputGovernanceRouterService } from './input-governance-router.service';
import { ContextEngineeringService } from './context-engineering.service';
import { DataGovernanceService } from './data-governance.service';
import { EffectiveAuthorizationService } from './effective-authorization.service';
import { ToolSchedulingService } from './tool-scheduling.service';
import { TaskRunCoordinatorService } from './task-run-coordinator.service';
import { UnifiedStateMachineService } from './unified-state-machine.service';
import { QueueIdempotencyService } from './queue-idempotency.service';

@Module({
  imports: [ConfigModule, ToolsModule, MetricsModule, IamModule],
  providers: [
    InputGovernanceRouterService,
    ContextEngineeringService,
    DataGovernanceService,
    EffectiveAuthorizationService,
    ToolSchedulingService,
    TaskRunCoordinatorService,
    UnifiedStateMachineService,
    QueueIdempotencyService,
  ],
  exports: [
    InputGovernanceRouterService,
    ContextEngineeringService,
    DataGovernanceService,
    EffectiveAuthorizationService,
    ToolSchedulingService,
    TaskRunCoordinatorService,
    UnifiedStateMachineService,
    QueueIdempotencyService,
  ],
})
export class AgentCoreModule {}
