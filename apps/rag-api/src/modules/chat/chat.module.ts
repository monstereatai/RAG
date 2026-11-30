import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ChatContextBuilder } from './chat-context-builder';
import { ChatLifecycleService } from './chat-lifecycle.service';
import { ConversationService } from './conversation.service';
import { ConversationEmbeddingService } from './conversation-embedding.service';
import { RagModule } from '../../rag/rag.module';
import { AgenticRagModule } from '../../rag/agentic/agentic-rag.module';
import { MemoryModule } from '../memory/memory.module';
import { EmbeddingModule } from '../../providers/embedding/embedding.module';
import { ConversationEntity } from '../../providers/db/entities/conversation.entity';
import { MessageEntity } from '../../providers/db/entities/message.entity';
import { QueryLogEntity } from '../../providers/db/entities/query-log.entity';
import { RagFeedbackEntity } from '../../providers/db/entities/rag-feedback.entity';
import { EvaluationCaseEntity } from '../../providers/db/entities/evaluation-case.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentRuntimeEventEntity } from '../../providers/db/entities/agent-runtime-event.entity';
import { KnowledgeBaseProfileEntity } from '../../providers/db/entities/knowledge-base-profile.entity';
import { AgentRunsModule } from '../agent-runs/agent-runs.module';
import { RagFeedbackService } from './rag-feedback.service';
import { PromptModule } from '../../rag/prompts/prompt.module';
import { PluginRuntimeModule } from '../plugin-runtime/plugin-runtime.module';
import { AgentRuntimeModule } from '../agent-runtime/agent-runtime.module';
import { DocumentModule } from '../document/document.module';
import { MetricsModule } from '../metrics/metrics.module';
import { TenantQuotaModule } from '../../common/tenant/tenant-quota.module';
import { QueryPlanningModule } from '../../rag/planning/query-planning.module';
import { ChatRunObservabilityService } from './chat-run-observability.service';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { ChatQueryLogService } from './chat-query-log.service';
import { ConversationAttachmentService } from '../agui/conversation-attachment.service';
import { ConversationPrefsService } from './conversation-prefs.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ConversationEntity,
      MessageEntity,
      QueryLogEntity,
      RagFeedbackEntity,
      EvaluationCaseEntity,
      KnowledgeBaseProfileEntity,
      AgentRunEntity,
      AgentRuntimeEventEntity,
    ]),
    ConfigModule,
    RagModule,
    AgenticRagModule,
    MemoryModule,
    EmbeddingModule,
    PromptModule,
    AgentRunsModule,
    PluginRuntimeModule,
    AgentRuntimeModule,
    DocumentModule,
    MetricsModule,
    TenantQuotaModule,
    QueryPlanningModule,
    DomainEventsModule,
  ],
  controllers: [ChatController],
  providers: [
    ChatService,
    ChatContextBuilder,
    ChatLifecycleService,
    ChatRunObservabilityService,
    ChatQueryLogService,
    ConversationAttachmentService,
    ConversationService,
    ConversationPrefsService,
    ConversationEmbeddingService,
    RagFeedbackService,
  ],
  exports: [
    ChatService,
    ConversationService,
    ConversationPrefsService,
    ConversationEmbeddingService,
    RagFeedbackService,
    ConversationAttachmentService,
  ],
})
export class ChatModule {}
