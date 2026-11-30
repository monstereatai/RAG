import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { AgentRunsModule } from '../agent-runs/agent-runs.module';
import { AgentLoopModule } from '../agent-loop/agent-loop.module';
import { AgentRuntimeEventsModule } from '../agent-runtime-events/agent-runtime-events.module';
import { RedisModule } from '../../providers/redis/redis.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { RagRuntimeAdapter } from './rag-runtime.adapter';
import { LoopRuntimeAdapter } from './loop-runtime.adapter';
import { WorkflowRuntimeAdapter } from './workflow-runtime.adapter';
import { CodingTaskRuntimeAdapter } from './coding-task-runtime.adapter';
import { RuntimeAdapterRegistryService } from './runtime-adapter.registry';

@Module({
  imports: [
    ChatModule,
    AgentRunsModule,
    AgentLoopModule,
    AgentRuntimeEventsModule,
    RedisModule,
    WorkflowModule,
  ],
  providers: [
    RagRuntimeAdapter,
    LoopRuntimeAdapter,
    WorkflowRuntimeAdapter,
    CodingTaskRuntimeAdapter,
    RuntimeAdapterRegistryService,
  ],
  exports: [
    RagRuntimeAdapter,
    LoopRuntimeAdapter,
    WorkflowRuntimeAdapter,
    CodingTaskRuntimeAdapter,
    RuntimeAdapterRegistryService,
  ],
})
export class RuntimeAdaptersModule {}
