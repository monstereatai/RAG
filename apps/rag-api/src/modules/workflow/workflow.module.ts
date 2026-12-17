import { EnterpriseCollaborationModule } from '../enterprise-collaboration/enterprise-collaboration.module';
import { Module } from '@nestjs/common';
import { WorkflowController } from './workflow.controller';
import { ProjectArtifactVersionsController } from './project-artifact-versions.controller';
import { ProjectArtifactVersionsService } from './project-artifact-versions.service';
import { ProjectWorkflowFollowupsController } from './project-workflow-followups.controller';
import { ProjectWorkflowFollowupsService } from './project-workflow-followups.service';
import { ProjectCodingTasksController } from './project-coding-tasks.controller';
import { ProjectSandboxController } from './project-sandbox.controller';
import { LlmModule } from '../../providers/llm/llm.module';
import { ProductionWorkflowService } from './production-workflow.service';
import { RagModule } from '../../rag/rag.module';
import { ArtifactsModule } from '../artifacts/artifacts.module';
import { ProductionWorkflowTools } from './production-workflow.tools';
import { ObservabilityModule } from '../../providers/observability/observability.module';
import { AgentCollaborationModule } from '../agent-collaboration/agent-collaboration.module';
import { AgentTasksModule } from '../agent-tasks/agent-tasks.module';
import { AgentRuntimeEventsModule } from '../agent-runtime-events/agent-runtime-events.module';
import { ToolsModule } from '../../tools/tools.module';
import { AgentRunsModule } from '../agent-runs/agent-runs.module';
import { PluginRuntimeModule } from '../plugin-runtime/plugin-runtime.module';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { AgentLoopModule } from '../agent-loop/agent-loop.module';
import { GraphModule } from '../graph/graph.module';
import { ProductionWorkflowQueueService } from './production-workflow-queue.service';
import { ProductionArtifactStudioService } from './production-artifact-studio.service';
import { ProductionProjectWorkspaceService } from './production-project-workspace.service';
import { ProductionProjectWorkspaceAgentService } from './production-project-workspace-agent.service';
import { CodingTaskService } from './coding-task.service';
import { ProductionTestAgentService } from './production-test-agent.service';
import { ProductionGitProviderService } from './production-git-provider.service';
import { ProductionDeliveryController } from './delivery/production-delivery.controller';
import { DeliveryCiController } from './delivery/delivery-ci.controller';
import { DeliveryCiService } from './delivery/ci.service';
import { HttpDeliveryDeploymentProvider } from './delivery/deployment.service';
import { ProductionDeliveryService } from './delivery/delivery.service';
import { DeliveryStateStore } from './delivery/delivery-store';
import { WorkspaceCodingHarness } from './delivery/workspace-coding-harness';

@Module({
  imports: [
    EnterpriseCollaborationModule,
    LlmModule,
    RagModule,
    ArtifactsModule,
    ObservabilityModule,
    AgentCollaborationModule,
    AgentTasksModule,
    AgentRuntimeEventsModule,
    ToolsModule,
    AgentRunsModule,
    PluginRuntimeModule,
    DomainEventsModule,
    AgentLoopModule,
    GraphModule,
  ],
  controllers: [
    WorkflowController,
    ProjectCodingTasksController,
    ProjectWorkflowFollowupsController,
    ProjectSandboxController,
    ProjectArtifactVersionsController,
    ProductionDeliveryController,
    DeliveryCiController,
  ],
  providers: [
    ProductionWorkflowService,
    ProductionWorkflowTools,
    ProductionWorkflowQueueService,
    ProductionArtifactStudioService,
    ProductionProjectWorkspaceService,
    ProductionGitProviderService,
    ProductionProjectWorkspaceAgentService,
    ProductionTestAgentService,
    CodingTaskService,
    ProjectArtifactVersionsService,
    ProjectWorkflowFollowupsService,
    DeliveryStateStore,
    DeliveryCiService,
    HttpDeliveryDeploymentProvider,
    WorkspaceCodingHarness,
    ProductionDeliveryService,
  ],
  exports: [
    ProductionWorkflowService,
    ProductionArtifactStudioService,
    ProductionProjectWorkspaceService,
    ProductionProjectWorkspaceAgentService,
    ProductionTestAgentService,
    CodingTaskService,
    ProductionDeliveryService,
  ],
})
export class WorkflowModule {}
