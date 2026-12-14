import { Module, Global } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { UserEntity } from './entities/user.entity';
import { ConversationEntity } from './entities/conversation.entity';
import { MessageEntity } from './entities/message.entity';
import { DocumentMetaEntity } from './entities/document-meta.entity';
import { DocumentChunkEntity } from './entities/document-chunk.entity';
import { FactConflictEntity } from './entities/fact-conflict.entity';
import { ScheduledJobEntity } from './entities/job.entity';
import { QueryLogEntity } from './entities/query-log.entity';
import { WeeklySummaryEntity } from './entities/weekly-summary.entity';
import { JobExecutionEntity } from './entities/job-execution.entity';
import { DocumentTaskEntity } from './entities/document-task.entity';
import { DocumentReviewEntity } from './entities/document-review.entity';
import { DocumentResourceEntity } from './entities/document-resource.entity';
import { DocumentPermissionEntity } from './entities/document-permission.entity';
import { RagFeedbackEntity } from './entities/rag-feedback.entity';
import { GeneratedArtifactEntity } from './entities/generated-artifact.entity';
import { ArtifactShareEntity } from './entities/artifact-share.entity';
import { ArtifactAccessLogEntity } from './entities/artifact-access-log.entity';
import { AgenticStructuredArtifactEntity } from './entities/agentic-structured-artifact.entity';
import { WorkflowTemplateEntity } from './entities/workflow-template.entity';
import { WorkflowTemplateVersionEntity } from './entities/workflow-template-version.entity';
import { PlatformPluginEntity } from './entities/platform-plugin.entity';
import { ModelRegistryEntity } from './entities/model-registry.entity';
import { EvaluationCaseEntity } from './entities/evaluation-case.entity';
import { KnowledgeBaseProfileEntity } from './entities/knowledge-base-profile.entity';
import { AgentRunEntity } from './entities/agent-run.entity';
import { AgentActionEntity } from './entities/agent-action.entity';
import { AgentSopEntity } from './entities/agent-sop.entity';
import { AgentCollaborationMessageEntity } from './entities/agent-collaboration-message.entity';
import { enterpriseWorkspaceEntities } from './entities/enterprise-workspace.entity';
import { enterpriseCollaborationEntities } from './entities/enterprise-collaboration.entity';
import { enterpriseAgentRegistryEntities } from './entities/enterprise-agent-registry.entity';
import { ArtifactDependencyEntity } from './entities/artifact-dependency.entity';
import { DecisionRecordEntity } from './entities/decision-record.entity';
import { AgentTaskEntity } from './entities/agent-task.entity';
import { AgentRuntimeEventEntity } from './entities/agent-runtime-event.entity';
import { DomainEventOutboxEntity } from './entities/domain-event-outbox.entity';
import { DomainEventSubscriptionEntity } from './entities/domain-event-subscription.entity';
import { TraceSpanEntity } from './entities/trace-span.entity';
import { IamTenantEntity } from './entities/iam-tenant.entity';
import { IamMembershipEntity } from './entities/iam-membership.entity';
import { IamRoleEntity } from './entities/iam-role.entity';
import { IamPermissionEntity } from './entities/iam-permission.entity';
import { IamRolePermissionEntity } from './entities/iam-role-permission.entity';
import { IamMembershipRoleEntity } from './entities/iam-membership-role.entity';
import { AgentRuntimeEventSequenceEntity } from './entities/agent-runtime-event-sequence.entity';
import { DomainEventDeliveryEntity } from './entities/domain-event-delivery.entity';
import { DocumentRetrievalDescriptionEntity } from './entities/document-retrieval-description.entity';
import { DocumentRetrievalDescriptionChunkEntity } from './entities/document-retrieval-description-chunk.entity';
import { TeamWikiPageEntity } from './entities/team-wiki-page.entity';
import { TeamWikiRevisionEntity } from './entities/team-wiki-revision.entity';
import {
  FeishuWikiConnectorEntity,
  FeishuWikiItemEntity,
} from './entities/feishu-wiki-connector.entity';

/**
 * 关系型数据库模块（TypeORM，可插拔 postgres/mysql）
 *
 * 当前配置为"不阻断启动"：
 * - retryAttempts: 5（默认 10，缩短等待时间）
 * - 连接失败时警告日志但不 crash
 *
 * 实体列表：UserEntity / ConversationEntity / MessageEntity / DocumentMetaEntity / DocumentChunkEntity / FactConflictEntity / ScheduledJobEntity
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const provider =
          config.get<string>('relationalDb.provider') ?? 'postgres';
        const isPostgres = provider !== 'mysql';

        const url = isPostgres
          ? (config.get<string>('relationalDb.postgres.url') ??
            'postgresql://postgres:postgres@localhost:5433/rag')
          : (config.get<string>('relationalDb.mysql.url') ??
            'mysql://root:root@localhost:3306/rag');

        const nodeEnv = config.get<string>('nodeEnv') ?? 'development';
        const synchronize =
          process.env.TYPEORM_SYNCHRONIZE === 'true' ||
          (process.env.TYPEORM_SYNCHRONIZE !== 'false' &&
            nodeEnv === 'development');

        return {
          type: isPostgres ? 'postgres' : 'mysql',
          url,
          entities: [
            ...enterpriseCollaborationEntities,
            ...enterpriseWorkspaceEntities,
            ...enterpriseAgentRegistryEntities,
            UserEntity,
            ConversationEntity,
            MessageEntity,
            DocumentMetaEntity,
            DocumentChunkEntity,
            FactConflictEntity,
            ScheduledJobEntity,
            QueryLogEntity,
            WeeklySummaryEntity,
            JobExecutionEntity,
            DocumentTaskEntity,
            DocumentReviewEntity,
            DocumentResourceEntity,
            DocumentPermissionEntity,
            RagFeedbackEntity,
            GeneratedArtifactEntity,
            ArtifactShareEntity,
            ArtifactAccessLogEntity,
            AgenticStructuredArtifactEntity,
            WorkflowTemplateEntity,
            WorkflowTemplateVersionEntity,
            PlatformPluginEntity,
            ModelRegistryEntity,
            EvaluationCaseEntity,
            KnowledgeBaseProfileEntity,
            AgentRunEntity,
            AgentActionEntity,
            AgentSopEntity,
            AgentCollaborationMessageEntity,
            ArtifactDependencyEntity,
            DecisionRecordEntity,
            AgentTaskEntity,
            AgentRuntimeEventEntity,
            DomainEventOutboxEntity,
            DomainEventSubscriptionEntity,
            TraceSpanEntity,
            IamTenantEntity,
            IamMembershipEntity,
            IamRoleEntity,
            IamPermissionEntity,
            IamRolePermissionEntity,
            IamMembershipRoleEntity,
            AgentRuntimeEventSequenceEntity,
            DomainEventDeliveryEntity,
            DocumentRetrievalDescriptionEntity,
            DocumentRetrievalDescriptionChunkEntity,
            TeamWikiPageEntity,
            TeamWikiRevisionEntity,
            FeishuWikiConnectorEntity,
            FeishuWikiItemEntity,
          ],
          synchronize,
          logging: nodeEnv === 'development',
          retryAttempts: 3,
          retryDelay: 3000,
          // 连接失败不阻断服务启动（对齐 Milvus 连接策略）
          autoLoadEntities: false,
        };
      },
    }),
    TypeOrmModule.forFeature([
      UserEntity,
      ConversationEntity,
      MessageEntity,
      DocumentMetaEntity,
      DocumentChunkEntity,
      FactConflictEntity,
      ScheduledJobEntity,
      QueryLogEntity,
      WeeklySummaryEntity,
      JobExecutionEntity,
      DocumentTaskEntity,
      DocumentReviewEntity,
      DocumentResourceEntity,
      DocumentPermissionEntity,
      RagFeedbackEntity,
      GeneratedArtifactEntity,
      ArtifactShareEntity,
      ArtifactAccessLogEntity,
      AgenticStructuredArtifactEntity,
      WorkflowTemplateEntity,
      WorkflowTemplateVersionEntity,
      PlatformPluginEntity,
      ModelRegistryEntity,
      EvaluationCaseEntity,
      KnowledgeBaseProfileEntity,
      AgentRunEntity,
      AgentActionEntity,
      AgentSopEntity,
      AgentCollaborationMessageEntity,
      ArtifactDependencyEntity,
      DecisionRecordEntity,
      AgentTaskEntity,
      AgentRuntimeEventEntity,
      DomainEventOutboxEntity,
      DomainEventSubscriptionEntity,
      TraceSpanEntity,
      IamTenantEntity,
      IamMembershipEntity,
      IamRoleEntity,
      IamPermissionEntity,
      IamRolePermissionEntity,
      IamMembershipRoleEntity,
      AgentRuntimeEventSequenceEntity,
      DomainEventDeliveryEntity,
      DocumentRetrievalDescriptionEntity,
      DocumentRetrievalDescriptionChunkEntity,
      TeamWikiPageEntity,
      TeamWikiRevisionEntity,
      FeishuWikiConnectorEntity,
      FeishuWikiItemEntity,
    ]),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
