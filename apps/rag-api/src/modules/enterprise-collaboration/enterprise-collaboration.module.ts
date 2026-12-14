import {
  GroupAgentDispatchService,
  GroupAgentDispatchController,
} from './group-agent-dispatch.service';
import { GroupAttachmentsController } from './group-attachments.controller';
import { EmployeeNotificationsController } from './employee-notifications.controller';
import { ProjectKnowledgeService } from './project-knowledge.service';
import { ProjectKnowledgeController } from './project-knowledge.controller';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AnalyticsSubscriptionsController } from './analytics-subscriptions.controller';
import { AnalyticsSubscriptionsService } from './analytics-subscriptions.service';
import { AnalyticsAgentController } from './analytics-agent.controller';
import { AnalyticsAgentService } from './analytics-agent.service';
import { AnalyticsText2SqlClient } from './analytics-text2sql.client';
import { OperationsAgentController } from './operations-agent.controller';
import { OperationsAgentService } from './operations-agent.service';
import { OperationsRunbooksController } from './operations-runbooks.controller';
import { OperationsRunbooksService } from './operations-runbooks.service';
import { OperationsRecoveryService } from './operations-recovery.service';
import { OperationsIncidentsController } from './operations-incidents.controller';
import { OperationsIncidentsService } from './operations-incidents.service';
import { LlmModule } from '../../providers/llm/llm.module';
import { ChatModule } from '../chat/chat.module';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { SkillsModule } from '../skills/skills.module';
import { IamModule } from '../iam/iam.module';
import { ArtifactsModule } from '../artifacts/artifacts.module';
import { DocumentPermissionModule } from '../document/document-permission.module';
import { EcommerceAgentController } from './ecommerce-agent.controller';
import { EcommerceAgentService } from './ecommerce-agent.service';
import { BusinessProjectsService } from './business-projects.service';
import { CollaborationAccessService } from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import {
  BusinessProjectsController,
  CollaborationDirectoryController,
  CollaborationGroupsController,
  CollaborationSearchController,
} from './enterprise-collaboration.controller';
import { EnterpriseAgentsAdminController } from './enterprise-agents-admin.controller';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import { EnterpriseAgentFavoritesService } from './enterprise-agent-favorites.service';
import { GroupMessagePrefsService } from './group-message-prefs.service';
import { ImInboundController } from './im-inbound.controller';
import { ImInboundService } from './im-inbound.service';
import { ShopSyncController } from './shop-sync.controller';
import { ShopSyncService } from './shop-sync.service';

@Module({
  imports: [
    ConfigModule,
    DomainEventsModule,
    IamModule,
    ArtifactsModule,
    LlmModule,
    SkillsModule,
    ChatModule,
    DocumentPermissionModule,
  ],
  controllers: [
    GroupAgentDispatchController,
    GroupAttachmentsController,
    EmployeeNotificationsController,
    ProjectKnowledgeController,
    AnalyticsSubscriptionsController,
    AnalyticsAgentController,
    OperationsAgentController,
    OperationsRunbooksController,
    OperationsIncidentsController,
    EcommerceAgentController,
    CollaborationGroupsController,
    BusinessProjectsController,
    CollaborationDirectoryController,
    CollaborationSearchController,
    EnterpriseAgentsAdminController,
    ImInboundController,
    ShopSyncController,
  ],
  exports: [
    ProjectKnowledgeService,
    BusinessProjectsService,
    CollaborationAccessService,
    EnterpriseAgentRegistry,
    EnterpriseAgentFavoritesService,
    ImInboundService,
    ShopSyncService,
  ],
  providers: [
    GroupAgentDispatchService,
    ProjectKnowledgeService,
    AnalyticsSubscriptionsService,
    AnalyticsAgentService,
    AnalyticsText2SqlClient,
    OperationsAgentService,
    OperationsRunbooksService,
    OperationsRecoveryService,
    OperationsIncidentsService,
    EcommerceAgentService,
    EnterpriseAgentRegistry,
    EnterpriseAgentFavoritesService,
    CollaborationAccessService,
    CollaborationGroupsService,
    BusinessProjectsService,
    GroupMessagePrefsService,
    ImInboundService,
    ShopSyncService,
  ],
})
export class EnterpriseCollaborationModule {}
