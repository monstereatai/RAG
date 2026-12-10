import { Module } from '@nestjs/common';
import { LlmModule } from '../../providers/llm/llm.module';
import { McpModule } from '../../providers/mcp/mcp.module';
import { RedisModule } from '../../providers/redis/redis.module';
import { RagModule } from '../../rag/rag.module';
import { AgentLoopModule } from '../agent-loop/agent-loop.module';
import { AgentRunsModule } from '../agent-runs/agent-runs.module';
import { AgentRuntimeEventsModule } from '../agent-runtime-events/agent-runtime-events.module';
import { AgentTasksModule } from '../agent-tasks/agent-tasks.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { AgentOrchestrationV2Controller } from './agent-orchestration-v2.controller';
import { AgentOrchestrationV2AdminController } from './agent-orchestration-v2-admin.controller';
import { AgentOrchestrationV2Service } from './application/orchestration-v2.service';
import { V2EvaluatorService } from './evaluation/evaluator.service';
import { V2TargetedReplannerService } from './evaluation/targeted-replanner.service';
import { V2CodingTaskExecutor } from './executors/v2-coding-task.executor';
import { V2ExecutorRegistryService } from './executors/v2-executor.registry';
import { V2LoopExecutor } from './executors/v2-loop.executor';
import { V2RagExecutor } from './executors/v2-rag.executor';
import { V2WorkflowExecutor } from './executors/v2-workflow.executor';
import { V2PlanValidatorService } from './planning/plan-validator.service';
import { V2TypedPlanBuilderService } from './planning/typed-plan-builder.service';
import { V2TaskRouterService } from './routing/task-router.service';
import { V2RunStoreService } from './runtime/v2-run-store.service';
import { V2DagSchedulerService } from './scheduling/v2-dag-scheduler.service';

@Module({
  imports: [
    LlmModule,
    McpModule,
    RedisModule,
    RagModule,
    AgentLoopModule,
    AgentRunsModule,
    AgentRuntimeEventsModule,
    AgentTasksModule,
    WorkflowModule,
  ],
  controllers: [AgentOrchestrationV2Controller, AgentOrchestrationV2AdminController],
  providers: [
    AgentOrchestrationV2Service,
    V2TaskRouterService,
    V2PlanValidatorService,
    V2TypedPlanBuilderService,
    V2RunStoreService,
    V2RagExecutor,
    V2LoopExecutor,
    V2WorkflowExecutor,
    V2CodingTaskExecutor,
    V2ExecutorRegistryService,
    V2EvaluatorService,
    V2TargetedReplannerService,
    V2DagSchedulerService,
  ],
})
export class AgentOrchestrationV2Module {}
