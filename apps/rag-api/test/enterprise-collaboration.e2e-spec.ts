import {
  BadRequestException,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { createServer, type Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { ServiceTokenGuard } from '../src/common/guards/service-token.guard';
import type { JwtPayload } from '../src/common/interfaces/api-response.interface';
import { AddEnterpriseCollaboration1794100000000 } from '../src/migrations/1794100000000-AddEnterpriseCollaboration';
import { AddBusinessProjectWorkspaces1794300000000 } from '../src/migrations/1794300000000-AddBusinessProjectWorkspaces';
import { AddEnterpriseWorkspace1794500000000 } from '../src/migrations/1794500000000-AddEnterpriseWorkspace';
import { enterpriseWorkspaceEntities } from '../src/providers/db/entities/enterprise-workspace.entity';
import { EmployeeNotificationsController } from '../src/modules/enterprise-collaboration/employee-notifications.controller';
import { AddEnterpriseAgentRegistry1794400000000 } from '../src/migrations/1794400000000-AddEnterpriseAgentRegistry';
import { AuthService } from '../src/modules/auth/auth.service';
import { ApiTokenService } from '../src/modules/auth/api-token.service';
import { SseTicketService } from '../src/modules/auth/sse-ticket.service';
import { ArtifactsService } from '../src/modules/artifacts/artifacts.service';
import { ArtifactGeneratorService } from '../src/modules/artifacts/artifact-generator.service';
import { DomainEventsService } from '../src/modules/domain-events/domain-events.service';
import { BusinessProjectsService } from '../src/modules/enterprise-collaboration/business-projects.service';
import { CollaborationAccessService } from '../src/modules/enterprise-collaboration/collaboration-access.service';
import { CollaborationGroupsService } from '../src/modules/enterprise-collaboration/collaboration-groups.service';
import { DocumentPermissionService } from '../src/modules/document/document-permission.service';
import { EnterpriseAgentRegistry } from '../src/modules/enterprise-collaboration/enterprise-agent.registry';
import { EnterpriseAgentsAdminController } from '../src/modules/enterprise-collaboration/enterprise-agents-admin.controller';
import { GroupMessagePrefsService } from '../src/modules/enterprise-collaboration/group-message-prefs.service';
import {
  BusinessProjectsController,
  CollaborationDirectoryController,
  CollaborationSearchController,
  CollaborationGroupsController,
} from '../src/modules/enterprise-collaboration/enterprise-collaboration.controller';
import { AgentRunsService } from '../src/modules/agent-runs/agent-runs.service';
import { AgentTasksService } from '../src/modules/agent-tasks/agent-tasks.service';
import { GraphService } from '../src/modules/graph/graph.service';
import { ProductionWorkflowService } from '../src/modules/workflow/production-workflow.service';
import { ProductionWorkflowQueueService } from '../src/modules/workflow/production-workflow-queue.service';
import { WorkflowController } from '../src/modules/workflow/workflow.controller';
import { ProjectCodingTasksController } from '../src/modules/workflow/project-coding-tasks.controller';
import { ProjectWorkflowFollowupsController } from '../src/modules/workflow/project-workflow-followups.controller';
import { ProjectWorkflowFollowupsService } from '../src/modules/workflow/project-workflow-followups.service';
import { SkillsService } from '../src/modules/skills/skills.service';
import { AnalyticsSubscriptionsController } from '../src/modules/enterprise-collaboration/analytics-subscriptions.controller';
import { AnalyticsSubscriptionsService } from '../src/modules/enterprise-collaboration/analytics-subscriptions.service';
import { OperationsAgentController } from '../src/modules/enterprise-collaboration/operations-agent.controller';
import { OperationsAgentService } from '../src/modules/enterprise-collaboration/operations-agent.service';
import { OperationsIncidentsController } from '../src/modules/enterprise-collaboration/operations-incidents.controller';
import { OperationsIncidentsService } from '../src/modules/enterprise-collaboration/operations-incidents.service';
import { operationsAlertReceiverId } from '../src/modules/enterprise-collaboration/operations-alert-input';
import { OperationsRunbooksController } from '../src/modules/enterprise-collaboration/operations-runbooks.controller';
import { OperationsRunbooksService } from '../src/modules/enterprise-collaboration/operations-runbooks.service';
import { OperationsRecoveryService } from '../src/modules/enterprise-collaboration/operations-recovery.service';
import { ScheduledJobEntity } from '../src/providers/db/entities/job.entity';
import { JobExecutionEntity } from '../src/providers/db/entities/job-execution.entity';
import { KnowledgeBaseProfileEntity } from '../src/providers/db/entities/knowledge-base-profile.entity';
import { AnalyticsAgentController } from '../src/modules/enterprise-collaboration/analytics-agent.controller';
import { AnalyticsAgentService } from '../src/modules/enterprise-collaboration/analytics-agent.service';
import {
  AnalyticsText2SqlClient,
  AnalyticsText2SqlFailure,
} from '../src/modules/enterprise-collaboration/analytics-text2sql.client';
import { EcommerceAgentController } from '../src/modules/enterprise-collaboration/ecommerce-agent.controller';
import { EcommerceAgentService } from '../src/modules/enterprise-collaboration/ecommerce-agent.service';
import { ProjectSandboxController } from '../src/modules/workflow/project-sandbox.controller';
import { ProductionProjectWorkspaceService } from '../src/modules/workflow/production-project-workspace.service';
import { ProjectArtifactVersionsController } from '../src/modules/workflow/project-artifact-versions.controller';
import { ProjectArtifactVersionsService } from '../src/modules/workflow/project-artifact-versions.service';
import { ProductionArtifactStudioService } from '../src/modules/workflow/production-artifact-studio.service';

import { CodingTaskService } from '../src/modules/workflow/coding-task.service';
import { IamService } from '../src/modules/iam/iam.service';
import { AgentActionEntity } from '../src/providers/db/entities/agent-action.entity';
import { FeishuWikiConnectorEntity } from '../src/providers/db/entities/feishu-wiki-connector.entity';
import { AgentRunEntity } from '../src/providers/db/entities/agent-run.entity';
import { AgentTaskEntity } from '../src/providers/db/entities/agent-task.entity';
import { ConversationEntity } from '../src/providers/db/entities/conversation.entity';
import { DomainEventOutboxEntity } from '../src/providers/db/entities/domain-event-outbox.entity';
import { DomainEventSubscriptionEntity } from '../src/providers/db/entities/domain-event-subscription.entity';
import {
  BusinessProjectMembers,
  BusinessProjects,
  BusinessProjectLinks,
  CollaborationGroupMessages,
  enterpriseCollaborationEntities,
} from '../src/providers/db/entities/enterprise-collaboration.entity';
import { DocumentMetaEntity } from '../src/providers/db/entities/document-meta.entity';
import { DocumentPermissionEntity } from '../src/providers/db/entities/document-permission.entity';
import { enterpriseAgentRegistryEntities } from '../src/providers/db/entities/enterprise-agent-registry.entity';
import { GeneratedArtifactEntity } from '../src/providers/db/entities/generated-artifact.entity';
import { IamMembershipEntity } from '../src/providers/db/entities/iam-membership.entity';
import { IamMembershipRoleEntity } from '../src/providers/db/entities/iam-membership-role.entity';
import { IamPermissionEntity } from '../src/providers/db/entities/iam-permission.entity';
import { IamRoleEntity } from '../src/providers/db/entities/iam-role.entity';
import { IamRolePermissionEntity } from '../src/providers/db/entities/iam-role-permission.entity';
import { UserEntity } from '../src/providers/db/entities/user.entity';
import { IamTenantEntity } from '../src/providers/db/entities/iam-tenant.entity';
import { RedisProvider } from '../src/providers/redis/redis.provider';

const port = Number(process.env.RAG_COLLABORATION_TEST_PORT);
const redisPort = Number(process.env.RAG_COLLABORATION_TEST_REDIS_PORT);
const describeIsolated = port > 0 ? describe : describe.skip;

const workSourceBefore = {
  'src/main.ts': 'const shared = 1;\nconst state = "old";\n',
  'src/old.ts': 'export const old = true;\n',
};
const workSourceAfter = {
  'src/main.ts': 'const shared = 1;\nconst state = "new";\n',
  'src/new.ts': 'export const added = true;',
};
const sha = (source: string | Buffer) =>
  createHash('sha256').update(source).digest('hex');

const workSourceDigest = sha(
  JSON.stringify(
    Object.entries(workSourceAfter)
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([path, source]) => [path, sha(source)]),
  ),
);

const projectSchema = {
  schemaVersion: 1,
  kind: 'activity-page-schema',
  projectId: 'fixture',
  title: 'Original project title',
  components: [],
  apis: [],
  events: [],
  rules: [],
  checks: [],
  notes: [],
};

describeIsolated(
  'enterprise collaboration over HTTP (isolated PostgreSQL)',
  () => {
    const db = new DataSource({
      type: 'postgres',
      host: '127.0.0.1',
      port,
      username: 'postgres',
      database: 'rag_enterprise_http_test',
      // Existing module tables are bootstrapped in a disposable DB. Schemas
      // managed by migrations opt out of synchronization.
      synchronize: true,
      entities: [
        ...enterpriseCollaborationEntities,
        ...enterpriseAgentRegistryEntities,
        ...enterpriseWorkspaceEntities,
        DocumentMetaEntity,
        DocumentPermissionEntity,
        ScheduledJobEntity,
        JobExecutionEntity,
        KnowledgeBaseProfileEntity,
        AgentRunEntity,
        AgentActionEntity,
        FeishuWikiConnectorEntity,
        AgentTaskEntity,
        ConversationEntity,
        GeneratedArtifactEntity,
        UserEntity,
        IamTenantEntity,
        IamMembershipEntity,
        IamRoleEntity,
        IamPermissionEntity,
        IamRolePermissionEntity,
        IamMembershipRoleEntity,
        DomainEventOutboxEntity,
        DomainEventSubscriptionEntity,
      ],
      migrations: [
        AddEnterpriseCollaboration1794100000000,
        AddBusinessProjectWorkspaces1794300000000,
        AddEnterpriseAgentRegistry1794400000000,
        AddEnterpriseWorkspace1794500000000,
      ],
    });
    const jwt = new JwtService({ secret: 'isolated-collaboration-fixture' });
    let app: INestApplication<App>;
    let redisProvider: RedisProvider | undefined;
    let documentPermissions: DocumentPermissionService;
    let messagePrefs: GroupMessagePrefsService;
    let redisQueue: ProductionWorkflowQueueService | undefined;
    let artifactReader: ArtifactsService;
    const sandbox = {
      getStatus: jest.fn(),
      startWorkspace: jest.fn(),
      resumeWorkspace: jest.fn(),
      validateCodingArtifact: jest.fn(),
      runCommand: jest.fn(),
      exportWorkspace: jest.fn(),
      destroyWorkspace: jest.fn(),
    };
    let failNextVersionStorage = false;
    const ecommerceModelPrompts: string[] = [];
    const ecommerceSkillRoutes: string[] = [];
    const followupThread = 'project-followup-http-fixture';
    const followupRun = randomUUID();
    const followupArtifact = randomUUID();

    const storeCodeVersion = async (
      threadId: string,
      files: Record<string, string>,
      archivedSource: boolean,
      delivery?: {
        taskId: string;
        verification: {
          source: { baseArtifactId: string; filesSha256: string };
          checksSha256: string;
        };
      },
    ) => {
      const zip = new JSZip();
      for (const [path, source] of Object.entries(files))
        zip.file(path, source);
      const body = await zip.generateAsync({ type: 'nodebuffer' });
      return artifactReader.createStudioVersion({
        ownerUserId: 'owner',
        tenantId: 'tenant-a',
        threadId,
        title: archivedSource ? 'Base v1' : 'Export v2',
        filename: archivedSource ? 'base.zip' : 'head.zip',
        kind: 'code',
        sourceText: archivedSource
          ? 'legacy manifest'
          : JSON.stringify({ files }),
        body,
        contentType: 'application/zip',
        metadata: {
          version: archivedSource ? 1 : 2,
          ...(delivery && {
            codingTaskId: delivery.taskId,
            sourceArtifactId: delivery.verification.source.baseArtifactId,
            verifiedFilesSha256: delivery.verification.source.filesSha256,
            verificationChecksSha256: delivery.verification.checksSha256,
            deliveryZipSha256: sha(body),
          }),
        },
      });
    };
    const modelInputs: string[] = [];
    const codingAttempts: { runId: string; taskId: string; resume: boolean }[] =
      [];
    let holdCodingDispatch = false;
    let failedFirstDispatch = false;
    const followupMarker = 'follow-up-increment-only-marker';
    let failedFirstFollowupDispatch = false;
    const authorization = (
      userId: string,
      tenantId: string,
      role: JwtPayload['role'] = 'user',
    ) => 'Bearer ' + jwt.sign({ userId, tenantId, username: userId, role });

    beforeAll(async () => {
      await db.initialize();
      await db.runMigrations();
      const iam = new IamService(
        db.getRepository(IamTenantEntity),
        db.getRepository(IamMembershipEntity),
        db.getRepository(IamRoleEntity),
        db.getRepository(IamPermissionEntity),
        db.getRepository(IamMembershipRoleEntity),
        db.getRepository(IamRolePermissionEntity),
      );
      await iam.ensureMembership('owner', 'tenant-a', 'admin');
      await iam.ensureMembership('employee', 'tenant-a', 'reader');
      await iam.ensureMembership('outsider', 'tenant-b', 'admin');
      const guardConfig = new ConfigService({
        nodeEnv: 'test',
        auth: {
          enforceIam: true,
          requireTenantContext: true,
          jwtSecret: 'isolated-project-documents-cursor-secret',
        },
        ...(redisPort > 0
          ? {
              redis: { url: `redis://127.0.0.1:${redisPort}` },
              core: { requireDependencies: true },
              domainEvents: { requireDistributedLock: true },
            }
          : {}),
      });
      const preferenceValues = new Map<string, string>();
      if (redisPort > 0) {
        redisProvider = new RedisProvider(guardConfig);
        redisProvider.onModuleInit();
        messagePrefs = new GroupMessagePrefsService(redisProvider);
        redisQueue = new ProductionWorkflowQueueService(guardConfig);
        const enqueue = redisQueue.enqueue.bind(redisQueue);
        jest.spyOn(redisQueue, 'enqueue').mockImplementation(async (job) => {
          if (holdCodingDispatch && job.operation === 'coding_task')
            return true;
          if (job.operation === 'followup' && job.threadId === followupThread)
            return true;
          // This case verifies atomic acceptance and output ACL pagination. Keep
          // its dispatch queued so the real worker cannot race the seeded output
          // fixtures; dispatch/recovery behavior is exercised in dedicated cases.
          if (
            job.operation === 'start' &&
            job.dto.projectId === 'Scoped workflow launch'
          )
            return true;
          if (
            job.operation === 'followup' &&
            job.dto.brief === followupMarker &&
            !failedFirstFollowupDispatch
          ) {
            failedFirstFollowupDispatch = true;
            throw new Error('isolated follow-up queue interruption');
          }
          if (
            !failedFirstDispatch &&
            job.operation === 'start' &&
            job.dto.projectId === 'Outbox approval launch'
          ) {
            failedFirstDispatch = true;
            throw new Error('isolated first dispatch interruption');
          }
          return enqueue(job);
        });
      } else {
        messagePrefs = new GroupMessagePrefsService({
          getRequired: (key: string) =>
            Promise.resolve(preferenceValues.get(key) ?? null),
          compareAndSetRequired: (
            key: string,
            expected: string | null,
            value: string,
          ) => {
            if ((preferenceValues.get(key) ?? null) !== expected)
              return Promise.resolve(false);
            preferenceValues.set(key, value);
            return Promise.resolve(true);
          },
        } as never);
      }
      const events = new DomainEventsService(
        guardConfig,
        db.getRepository(DomainEventOutboxEntity),
        db.getRepository(DomainEventSubscriptionEntity),
        redisProvider ?? ({ isEnabled: () => false } as RedisProvider),
      );
      await db.getRepository(UserEntity).insert([
        {
          id: 'owner',
          username: 'Owner',
          tenantId: 'tenant-a',
          passwordHash: 'fixture-unused',
        },
        {
          id: 'employee',
          username: 'Employee',
          tenantId: 'tenant-a',
          passwordHash: 'fixture-unused',
        },
        {
          id: 'outsider',
          username: 'Outsider',
          tenantId: 'tenant-b',
          passwordHash: 'fixture-unused',
        },
      ]);
      const agents = new EnterpriseAgentRegistry(db);
      const access = new CollaborationAccessService(iam, db, agents, {
        resolveFavoriteIds: ({ defaults }: { defaults: ReadonlySet<string> }) =>
          Promise.resolve(new Set(defaults)),
      } as never);
      const groups = new CollaborationGroupsService(db, events, access, agents);
      const documentAclCache = new Map<string, string>();
      const documentAclRedis =
        redisProvider ??
        ({
          get: (key: string) =>
            Promise.resolve(documentAclCache.get(key) ?? null),
          set: (key: string, value: string) => {
            documentAclCache.set(key, value);
            return Promise.resolve();
          },
          scan: (pattern: string) =>
            Promise.resolve(
              [...documentAclCache.keys()].filter((key) =>
                pattern === 'doc-acl:*' ? key.startsWith('doc-acl:') : false,
              ),
            ),
          del: (key: string) => {
            documentAclCache.delete(key);
            return Promise.resolve();
          },
        } as unknown as RedisProvider);
      documentPermissions = new DocumentPermissionService(
        db.getRepository(DocumentPermissionEntity),
        db.getRepository(DocumentMetaEntity),
        db.getRepository(UserEntity),
        documentAclRedis,
        iam,
        guardConfig,
        db.getRepository(BusinessProjects),
        db.getRepository(BusinessProjectMembers),
      );
      const projects = new BusinessProjectsService(
        db,
        access,
        groups,
        documentPermissions,
        guardConfig,
      );
      const artifactObjects = new Map([
        [
          'workflow-outputs/demo.png',
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]),
        ],
      ]);
      const objectStorage = {
        getObject: (key: string) => {
          const body = artifactObjects.get(key);
          if (!body) throw new Error('Unexpected artifact object key');
          return Promise.resolve(body);
        },
        putObject: ({ key, body }: { key: string; body: Buffer }) => {
          if (failNextVersionStorage && key.startsWith('artifacts/')) {
            failNextVersionStorage = false;
            return Promise.reject(
              new Error('isolated version storage failure'),
            );
          }
          artifactObjects.set(key, body);
          return Promise.resolve({
            key,
            url: `local://${key}`,
            provider: 'local',
          });
        },
      };
      let processArtifact: (id: string) => Promise<void>;
      artifactReader = new ArtifactsService(
        db.getRepository(GeneratedArtifactEntity),
        {} as never,
        {} as never,
        db,
        objectStorage as never,
        new ArtifactGeneratorService({} as never),
        {
          registerProcessor: (process: (id: string) => Promise<void>) => {
            processArtifact = process;
          },
          enqueue: (id: string) => processArtifact(id),
        } as never,
      );
      const workerQueue = redisQueue ?? {
        isEnabled: () => true,
        isRequired: () => true,
        enqueue: () => Promise.resolve(true),
        registerProcessor: () => undefined,
        registerCodingTaskProcessor: () => undefined,
      };
      const runtimeEvents = {
        emit: () => Promise.resolve(),
        list: () => Promise.resolve([]),
        metrics: () => Promise.resolve({}),
      };
      const redis = redisProvider ?? { isEnabled: () => false };
      const runs = new AgentRunsService(
        db.getRepository(AgentRunEntity),
        db.getRepository(AgentActionEntity),
        runtimeEvents as never,
        { get: () => Promise.resolve(undefined) } as never,
        { analyzeFailureOnset: () => null } as never,
        redis as never,
      );
      const tasks = new AgentTasksService(
        db.getRepository(AgentTaskEntity),
        runtimeEvents as never,
      );
      const model = {
        getActiveProviderName: () => undefined,
        getFallbackProviderName: () => undefined,
        runWithSignal: (
          _signal: AbortSignal,
          execute: () => Promise<unknown>,
        ) => execute(),
        getModel: () => ({
          withStructuredOutput: () => ({
            invoke: (messages: { content: string }[]) => {
              modelInputs.push(
                messages.map(({ content }) => content).join('\n'),
              );
              return Promise.resolve({
                raw: { text: '' },
                parsed: {
                  summary: 'Production fixture complete',
                  deliverables: [
                    {
                      type: 'review',
                      title: 'Checklist',
                      markdown:
                        '## 结论\n\n覆盖项目验收、发布审查和相关责任约束。',
                    },
                  ],
                  claims: [],
                  issues: [],
                  downstreamRisks: [],
                  riskLevel: 'low',
                  readyForApproval: true,
                },
              });
            },
          }),
        }),
      };
      const tools = {
        gather: () => Promise.resolve({ evidence: [], executions: [] }),
      };
      const workflows = new ProductionWorkflowService(
        model as never,
        redis as never,
        tools as never,
        artifactReader,
        undefined,
        undefined,
        tasks,
        undefined,
        undefined,
        undefined,
        runs,
        undefined,
        undefined,
        events,
        undefined,
        workerQueue as never,
        guardConfig,
        projects,
      );
      const codingTasks = new CodingTaskService(
        tasks,
        runs,
        runtimeEvents as never,
        events,
        workerQueue as ProductionWorkflowQueueService,
        {
          assertCanResume: () => Promise.resolve(),
          runWithExecutionOptions: (
            _thread: string,
            _user: string,
            _tenant: string,
            _artifact: string,
            instruction: string,
            options: { runId: string; taskId: string; resume: boolean },
          ) => {
            codingAttempts.push(options);
            if (instruction === 'Verify the workspace with recorded checks') {
              return Promise.resolve({
                status: 'completed',
                steps: [],
                summary: 'Workspace checks recorded',
              });
            }
            return Promise.resolve({
              status: 'blocked',
              steps: [],
              summary: options.resume
                ? 'Resumed isolated checkpoint'
                : 'Isolated checkpoint saved',
            });
          },
        } as never,
        {
          validateCodingArtifact: async (
            threadId: string,
            ownerUserId: string,
            tenantId: string,
            artifactId: string,
          ) => {
            const artifact = await db
              .getRepository(GeneratedArtifactEntity)
              .findOneBy({
                id: artifactId,
                threadId,
                tenantId,
                ownerUserId,
                kind: 'code',
                status: 'ready',
              });
            if (!artifact)
              throw new BadRequestException(
                'Fixture code artifact is unavailable',
              );
            const parent = await db
              .getRepository(AgentRunEntity)
              .findOneByOrFail({
                route: 'production_workflow',
                threadId,
                tenantId,
                userId: ownerUserId,
              });
            return { runId: parent.id };
          },
          withWorkspaceTaskLease: (
            _thread: string,
            _user: string,
            _tenant: string,
            run: () => Promise<void>,
          ) => run(),
          assertWorkspaceTaskLeaseOwned: () => Promise.resolve(),
          verifyWorkspace: (
            _threadId: string,
            _owner: string,
            _tenant: string,
            baseArtifactId: string,
          ) =>
            Promise.resolve({
              source: { baseArtifactId, filesSha256: workSourceDigest },
              checkedAt: '2026-11-26T00:00:00.000Z',
              checks: {
                lint: {
                  status: 'passed',
                  command: 'npm run lint',
                  exitCode: 0,
                  output: 'Lint completed',
                },
                test: {
                  status: 'failed',
                  command: 'npm run test',
                  exitCode: 2,
                  reason: 'Assertion failed',
                  output: 'actual test output',
                },
                build: {
                  status: 'not_applicable',
                  command: 'npm run unrelated',
                  exitCode: null,
                  output: '',
                },
              },
              diff: {
                added: [
                  {
                    path: 'src/new.ts',
                    sha256: sha(workSourceAfter['src/new.ts']),
                  },
                ],
                modified: [
                  {
                    path: 'src/main.ts',
                    seedSha256: sha(workSourceBefore['src/main.ts']),
                    workspaceSha256: sha(workSourceAfter['src/main.ts']),
                    unifiedPatch: 'hidden line patch',
                  },
                ],
                deleted: [
                  {
                    path: 'src/old.ts',
                    sha256: sha(workSourceBefore['src/old.ts']),
                  },
                ],
              },
            }),
          exportWorkspace: (
            threadId: string,
            _owner: string,
            _tenant: string,
            delivery: NonNullable<Parameters<typeof storeCodeVersion>[3]>,
          ) => storeCodeVersion(threadId, workSourceAfter, false, delivery),
        } as never,
        {
          runWithExecutionOptions: (input: {
            artifactId: string;
            instruction: string;
            parentRunId: string | null;
            runId: string;
          }) => {
            const failed = input.instruction.includes('missing');
            return Promise.resolve({
              status: 'completed',
              toolCalls: 1,
              summary: 'QA project fixture',
              report: {
                artifactId: input.artifactId,
                artifactVersion: 'fixture-zip-v1',
                parentRunId: input.parentRunId,
                traceId: input.runId,
                requiresHumanReview: true,
                status: failed ? 'failed' : 'incomplete',
                summary: 'QA project check summary',
                diagnosis: 'Check fixture diagnosis',
                suggestedFixes: [
                  'Keep the regression check scoped to the verified source',
                ],
                checks: [
                  {
                    name: 'lint',
                    status: 'passed',
                    command: 'npm run lint',
                    exitCode: 0,
                    summary: 'lint fixture output',
                    outputTruncated: false,
                  },
                  {
                    name: 'test',
                    status: failed ? 'failed' : 'not_run',
                    command: 'npm run other',
                    exitCode: failed ? 2 : null,
                    summary: 'test fixture output',
                    outputTruncated: false,
                  },
                  {
                    name: 'build',
                    status: 'not_applicable',
                    exitCode: null,
                    summary: 'not a build fixture',
                    outputTruncated: false,
                  },
                ],
              },
              logs: { lint: { output: 'Original QA lint log bytes' } },
            });
          },
        } as never,
        artifactReader,
      );
      const studio = new ProductionArtifactStudioService(
        workflows,
        artifactReader,
        {
          getActiveProviderName: () => undefined,
          getFallbackProviderName: () => undefined,
          invoke: (messages: { content: string }[]) =>
            Promise.resolve(
              JSON.stringify(
                messages.some((message) =>
                  message.content.includes('Update the Vue view'),
                )
                  ? {
                      files: {
                        'src/App.vue':
                          '<template><p>Approved Vue</p></template>',
                      },
                    }
                  : { ...projectSchema, title: 'Approved project title' },
              ),
            ),
        } as never,
        guardConfig,
      );
      const versionProposals = new ProjectArtifactVersionsService(
        db,
        projects,
        studio,
        artifactReader,
        objectStorage as never,
      );
      const moduleFixture = await Test.createTestingModule({
        controllers: [
          WorkflowController,
          ProjectCodingTasksController,
          ProjectSandboxController,
          EcommerceAgentController,
          AnalyticsAgentController,
          AnalyticsSubscriptionsController,
          OperationsAgentController,
          OperationsRunbooksController,
          OperationsIncidentsController,
          ProjectWorkflowFollowupsController,
          ProjectArtifactVersionsController,
          CollaborationGroupsController,
          EmployeeNotificationsController,
          BusinessProjectsController,
          CollaborationDirectoryController,
          CollaborationSearchController,
          EnterpriseAgentsAdminController,
        ],
        providers: [
          { provide: DataSource, useValue: db },
          AnalyticsAgentService,
          AnalyticsSubscriptionsService,
          OperationsAgentService,
          OperationsRunbooksService,
          OperationsIncidentsService,
          OperationsRecoveryService,
          AnalyticsText2SqlClient,
          { provide: ProductionProjectWorkspaceService, useValue: sandbox },
          { provide: DomainEventsService, useValue: events },
          { provide: ProductionWorkflowService, useValue: workflows },
          { provide: ProductionWorkflowQueueService, useValue: workerQueue },
          { provide: GraphService, useValue: {} },
          { provide: ConfigService, useValue: guardConfig },
          {
            provide: AuthService,
            useValue: {
              verifyToken: (token: string) =>
                jwt.verifyAsync<JwtPayload>(token),
            },
          },
          {
            provide: ApiTokenService,
            useValue: {
              verifyApiToken: () => {
                throw new Error('Unexpected API token');
              },
            },
          },
          { provide: SseTicketService, useValue: {} },
          { provide: IamService, useValue: iam },
          { provide: EnterpriseAgentRegistry, useValue: agents },
          ServiceTokenGuard,
          { provide: CollaborationAccessService, useValue: access },
          { provide: CollaborationGroupsService, useValue: groups },
          { provide: GroupMessagePrefsService, useValue: messagePrefs },
          { provide: BusinessProjectsService, useValue: projects },
          { provide: ArtifactsService, useValue: artifactReader },
          {
            provide: ProjectArtifactVersionsService,
            useValue: versionProposals,
          },
          { provide: CodingTaskService, useValue: codingTasks },
          {
            provide: EcommerceAgentService,
            useValue: new EcommerceAgentService(
              db,
              artifactReader,
              {
                getActiveProviderName: () => 'deepseek',
                invoke: (messages: { content: string }[]) => {
                  const question = messages.at(-1)?.content ?? '';
                  ecommerceModelPrompts.push(question);
                  ecommerceSkillRoutes.push(messages[0]?.content ?? '');
                  if (question.includes('离线'))
                    return Promise.reject(
                      new Error('fixture model unavailable'),
                    );
                  if (question.includes('调价建议'))
                    return Promise.resolve('{"operation":"unsupported"}');
                  if (question.includes('恶意输出'))
                    return Promise.resolve(
                      '{"operation":"read","metric":"sales","shopId":"other-shop"}',
                    );
                  return Promise.resolve(
                    '{"operation":"read","metric":"orders"}',
                  );
                },
              } as never,
              new SkillsService(guardConfig, {} as never),
              groups,
            ),
          },
          {
            provide: ProjectWorkflowFollowupsService,
            useValue: new ProjectWorkflowFollowupsService(
              db,
              projects,
              {
                status: (threadId: string) =>
                  threadId === followupThread
                    ? Promise.resolve({
                        runId: followupRun,
                        status: 'completed',
                        selectedRoles: ['product', 'frontend', 'backend', 'qa'],
                        revisionNumber: 3,
                        results: {
                          product: {
                            revision: 2,
                            reviewStatus: 'approved',
                            generatedArtifact: { id: followupArtifact },
                          },
                        },
                      })
                    : workflows.status(threadId, 'owner', 'tenant-a'),
              } as never,
              artifactReader,
              events,
            ),
          },
          { provide: APP_GUARD, useClass: JwtAuthGuard },
        ],
      }).compile();
      app = moduleFixture.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true }),
      );
      await app.listen(0, '127.0.0.1');
    }, 30_000);

    afterAll(async () => {
      await app?.close();
      redisProvider?.onModuleDestroy();
      if (db.isInitialized) await db.destroy();
    });

    it('manages private Agent access through service auth and live tenant membership', async () => {
      const http = request(app.getHttpServer());
      const serviceAuth = { Authorization: 'Bearer local-rag-service-token' };
      const agentPath = '/api/v1/rag/admin/enterprise-agents';
      await http
        .post(agentPath)
        .query({ tenantId: 'tenant-a' })
        .set(serviceAuth)
        .send({
          agentId: 'private.integration-assistant',
          roleFamily: 'data',
          jobTitle: 'Integration assistant',
          displayName: 'Integration assistant',
          aliases: [],
          visibility: 'private',
          actorUserId: 'admin-backend',
          requestId: 'e2e-private-create',
        })
        .expect(201);
      await http
        .patch(`${agentPath}/private.integration-assistant/enabled`)
        .query({ tenantId: 'tenant-a' })
        .set(serviceAuth)
        .send({ enabled: true, actorUserId: 'admin-backend' })
        .expect(200);

      const before = await http
        .get(`${agentPath}/private.integration-assistant/access`)
        .query({ tenantId: 'tenant-a', limit: 10 })
        .set(serviceAuth)
        .expect(200);
      const beforeBody = before.body as {
        items: Array<{
          userId: string;
          username: string;
          granted: boolean;
          active: boolean;
        }>;
      };
      expect(beforeBody.items).toEqual(
        expect.arrayContaining([
          { userId: 'owner', username: 'Owner', granted: false, active: true },
          {
            userId: 'employee',
            username: 'Employee',
            granted: false,
            active: true,
          },
        ]),
      );

      const grantResponse = await http
        .patch(`${agentPath}/private.integration-assistant/access/employee`)
        .query({ tenantId: 'tenant-a' })
        .set(serviceAuth)
        .send({
          granted: true,
          actorUserId: 'admin-backend',
          requestId: 'e2e-private-grant',
        })
        .expect(200);
      expect((grantResponse.body as { granted: boolean }).granted).toBe(true);
      await expect(
        app.get(EnterpriseAgentRegistry).assertAgentCallable({
          tenantId: 'tenant-a',
          userId: 'employee',
          agentId: 'private.integration-assistant',
        }),
      ).resolves.toMatchObject({ agentId: 'private.integration-assistant' });
      await expect(
        app.get(EnterpriseAgentRegistry).assertAgentCallable({
          tenantId: 'tenant-a',
          userId: 'owner',
          agentId: 'private.integration-assistant',
        }),
      ).rejects.toThrow('not authorized');

      await http
        .patch(`${agentPath}/private.integration-assistant/access/outsider`)
        .query({ tenantId: 'tenant-a' })
        .set(serviceAuth)
        .send({ granted: true, actorUserId: 'admin-backend' })
        .expect(404);
      await db
        .getRepository(IamMembershipEntity)
        .update(
          { tenantId: 'tenant-a', userId: 'employee' },
          { status: 'suspended' },
        );

      const afterSuspend = await http
        .get(`${agentPath}/private.integration-assistant/access`)
        .query({ tenantId: 'tenant-a' })
        .set(serviceAuth)
        .expect(200);
      const afterSuspendBody = afterSuspend.body as {
        inactiveGrants: Array<{
          userId: string;
          username: string;
          active: boolean;
          granted: boolean;
        }>;
      };
      expect(afterSuspendBody.inactiveGrants).toContainEqual({
        userId: 'employee',
        username: 'Employee',
        active: false,
        granted: true,
      });

      const revokeResponse = await http
        .patch(`${agentPath}/private.integration-assistant/access/employee`)
        .query({ tenantId: 'tenant-a' })
        .set(serviceAuth)
        .send({
          granted: false,
          actorUserId: 'admin-backend',
          requestId: 'e2e-private-revoke',
        })
        .expect(200);
      expect((revokeResponse.body as { granted: boolean }).granted).toBe(false);
      await expect(
        app.get(EnterpriseAgentRegistry).assertAgentCallable({
          tenantId: 'tenant-a',
          userId: 'employee',
          agentId: 'private.integration-assistant',
        }),
      ).rejects.toThrow('not authorized');

      await http
        .get(`${agentPath}/private.integration-assistant/access`)
        .query({ tenantId: 'tenant-a', limit: 0 })
        .set(serviceAuth)
        .expect(400);
      await http
        .get(`${agentPath}/private.integration-assistant/access`)
        .query({ tenantId: 'tenant-a' })
        .expect(401);
      await db
        .getRepository(IamMembershipEntity)
        .update(
          { tenantId: 'tenant-a', userId: 'employee' },
          { status: 'active' },
        );
    });

    it('scopes personal Workspace associations to the requested active enterprise project', async () => {
      const http = request(app.getHttpServer());
      const projects = '/api/v1/collaboration/projects';
      const owner = authorization('owner', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const first = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Workspace project A', type: 'production' })
        .expect(201);
      const second = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Workspace project B', type: 'production' })
        .expect(201);
      const firstId = (first.body as { id: string }).id;
      const secondId = (second.body as { id: string }).id;
      const firstWorkspace = '11111111-1111-4111-8111-111111111111';
      const secondWorkspace = '22222222-2222-4222-8222-222222222222';

      await http
        .put(`${projects}/${firstId}/workspaces/${firstWorkspace}`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .put(`${projects}/${secondId}/workspaces/${secondWorkspace}`)
        .set('Authorization', owner)
        .expect(200);

      await http
        .get(`${projects}/workspace-links`)
        .set('Authorization', owner)
        .expect(200)
        .then((response) => {
          const body = response.body as {
            items: Array<{ projectAvailable: boolean }>;
          };
          expect(body.items).toHaveLength(2);
          expect(body.items.every((item) => item.projectAvailable)).toBe(true);
        });
      await http
        .get(`${projects}/workspace-links`)
        .query({ projectId: firstId })
        .set('Authorization', owner)
        .expect(200)
        .then((response) => {
          expect(response.body).toEqual({
            items: [
              expect.objectContaining({
                workspaceId: firstWorkspace,
                projectId: firstId,
                projectName: 'Workspace project A',
                projectAvailable: true,
              }),
            ],
            nextCursor: null,
          });
        });
      await http
        .get(`${projects}/workspace-links`)
        .query({ projectId: firstId })
        .set('Authorization', outsider)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get(`${projects}/workspace-links`)
        .query({ projectId: ' ' })
        .set('Authorization', owner)
        .expect(400);
    });

    it('lists project documents through actor ACL and encrypted HTTP pagination', async () => {
      const http = request(app.getHttpServer());
      const projects = '/api/v1/collaboration/projects';
      const owner = authorization('owner', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const created = await http
        .post(projects)
        .set('Authorization', owner)
        .send({
          name: `Document catalogue ${randomUUID()}`,
          type: 'production',
        })
        .expect(201);
      const projectId = (created.body as { id: string }).id;
      const otherProject = await http
        .post(projects)
        .set('Authorization', owner)
        .send({
          name: `Other document project ${randomUUID()}`,
          type: 'production',
        })
        .expect(201);
      const outsideProjectId = (otherProject.body as { id: string }).id;
      const documentPrefix = randomUUID().replaceAll('-', '');
      const visibleFirst = `${documentPrefix}a`;
      const hidden = `${documentPrefix}b`;
      const visibleSecond = `${documentPrefix}c`;
      const otherProjectDoc = `${documentPrefix}d`;
      const otherTenantDoc = `${documentPrefix}e`;
      await db.getRepository(DocumentMetaEntity).save([
        {
          docId: visibleFirst,
          tenantId: 'tenant-a',
          projectId,
          userId: 'employee',
          filename: 'first.md',
          title: 'First visible',
        },
        {
          docId: hidden,
          tenantId: 'tenant-a',
          projectId,
          userId: 'employee',
          filename: 'hidden.md',
          title: 'Hidden by document ACL',
        },
        {
          docId: visibleSecond,
          tenantId: 'tenant-a',
          projectId,
          userId: 'employee',
          filename: 'second.md',
          title: 'Second visible',
        },
        {
          docId: otherProjectDoc,
          tenantId: 'tenant-a',
          projectId: outsideProjectId,
          userId: 'employee',
          filename: 'other-project.md',
          title: 'Outside project',
        },
        {
          docId: otherTenantDoc,
          tenantId: 'tenant-b',
          projectId,
          userId: 'outsider',
          filename: 'other-tenant.md',
          title: 'Outside tenant',
        },
      ]);
      for (const docId of [
        visibleFirst,
        visibleSecond,
        otherProjectDoc,
        otherTenantDoc,
      ]) {
        await documentPermissions.setPermissions(docId, [
          { type: 'user', id: 'owner' },
        ]);
      }

      const documents = `${projects}/${projectId}/documents`;
      await http.get(documents).expect(401);
      const firstPage = await http
        .get(documents)
        .query({ limit: 1 })
        .set('Authorization', owner)
        .expect(200);
      const firstPageBody = firstPage.body as {
        items: Array<{ docId: string; title: string }>;
        nextCursor: string | null;
      };
      expect(firstPageBody.items).toMatchObject([
        { docId: visibleFirst, title: 'First visible' },
      ]);
      const cursor = firstPageBody.nextCursor;
      expect(cursor).toEqual(expect.any(String));
      if (!cursor) throw new Error('expected an encrypted continuation cursor');
      expect(cursor).not.toBe(visibleFirst);

      const secondPage = await http
        .get(documents)
        .query({ limit: 1, cursor })
        .set('Authorization', owner)
        .expect(200);
      const secondPageBody = secondPage.body as {
        items: Array<{ docId: string; title: string }>;
        nextCursor: string | null;
      };
      expect(secondPageBody.items).toMatchObject([
        { docId: visibleSecond, title: 'Second visible' },
      ]);
      expect(secondPageBody.nextCursor).toBeNull();
      const returnedDocIds = [
        ...firstPageBody.items,
        ...secondPageBody.items,
      ].map((item) => item.docId);
      expect(returnedDocIds).toEqual([visibleFirst, visibleSecond]);
      expect(returnedDocIds).not.toContain(hidden);
      expect(returnedDocIds).not.toContain(otherProjectDoc);
      expect(returnedDocIds).not.toContain(otherTenantDoc);

      const tamperIndex = Math.floor(cursor.length / 2);
      const replacement = cursor[tamperIndex] === 'A' ? 'B' : 'A';
      const tampered =
        cursor.slice(0, tamperIndex) +
        replacement +
        cursor.slice(tamperIndex + 1);
      await http
        .get(documents)
        .query({ limit: 1, cursor: tampered })
        .set('Authorization', owner)
        .expect(400);
      await http
        .get(`${projects}/${outsideProjectId}/documents`)
        .query({ limit: 1, cursor })
        .set('Authorization', owner)
        .expect(400);
      await http.get(documents).set('Authorization', outsider).expect(404);
    });

    it('creates groups and projects, persists ordered messages and scopes group links', async () => {
      const http = request(app.getHttpServer());
      const groups = '/api/v1/collaboration/groups';
      const projects = '/api/v1/collaboration/projects';
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a', 'admin');
      const outsider = authorization('outsider', 'tenant-b');
      await http.get(groups).expect(401);
      await http
        .get('/api/v1/collaboration/directory')
        .query({ q: 'Employee' })
        .set('Authorization', owner)
        .expect(200, {
          items: [{ kind: 'human', id: 'employee', label: 'Employee' }],
          nextCursor: null,
        });
      await http
        .get('/api/v1/collaboration/directory')
        .query({ q: 'Outsider' })
        .set('Authorization', owner)
        .expect(200, { items: [], nextCursor: null });
      await http
        .post(groups)
        .set('Authorization', employee)
        .send({ name: 'Enterprise', type: 'enterprise' })
        .expect(403);
      const groupResponse = await http
        .post(groups)
        .set('Authorization', owner)
        .send({ name: 'Enterprise', type: 'enterprise' })
        .expect(201);
      const { id: groupId } = groupResponse.body as { id: string };
      await http
        .post(groups)
        .set('Authorization', owner)
        .send({ name: 'Duplicate', type: 'enterprise' })
        .expect(409);
      await http
        .get(`${groups}/${groupId}`)
        .set('Authorization', outsider)
        .expect(404);
      await http
        .put(`${groups}/${groupId}/members/outsider`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(403);
      await http
        .put(`${groups}/${groupId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      await http
        .delete(`${groups}/${groupId}/members/owner`)
        .set('Authorization', owner)
        .expect(409);
      await http
        .delete(`${groups}/${groupId}/members/employee`)
        .set('Authorization', employee)
        .expect(200);
      await http
        .get(`${groups}/${groupId}`)
        .set('Authorization', employee)
        .expect(404);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await http
          .put(`${groups}/${groupId}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
      }
      const roster = await http
        .get(`${groups}/${groupId}/members`)
        .set('Authorization', owner)
        .expect(200);
      expect(
        (roster.body as { memberId: string }[]).filter(
          ({ memberId }) => memberId === 'employee',
        ),
      ).toHaveLength(1);
      await http
        .get(groups)
        .query({ q: '%_not-a-wildcard' })
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get(`${groups}/${groupId}/messages`)
        .query({ after: 'x' })
        .set('Authorization', employee)
        .expect(400);
      await http
        .patch(`${groups}/${groupId}`)
        .set('Authorization', employee)
        .send({ name: 'unauthorized' })
        .expect(403);

      const first = {
        content: 'Hi @employee',
        idempotencyKey: 'delivery-1',
        mentions: [{ userId: 'employee', start: 3, end: 12 }],
      };
      const duplicate = () =>
        http
          .post(`${groups}/${groupId}/messages`)
          .set('Authorization', owner)
          .send(first)
          .expect(201);
      const [sent, replay] = await Promise.all([duplicate(), duplicate()]);
      const message = sent.body as { id: string; sequence: string };
      expect(message.sequence).toBe('1');
      expect((replay.body as { id: string }).id).toBe(message.id);
      const inbox = '/api/v1/collaboration/notifications';
      const notifications = await http
        .get(inbox)
        .set('Authorization', employee)
        .expect(200);
      const notices = (notifications.body as {
        items: { id: string; messageId: string; readAt: string | null }[];
      }).items.filter((item) => item.messageId === message.id);
      expect(notices).toHaveLength(1);
      expect(notices[0].readAt).toBeNull();
      const readPath = `${inbox}/${notices[0].id}/read`;
      await http.patch(readPath).set('Authorization', owner).expect(404);
      await http.patch(readPath).set('Authorization', employee).expect(200);
      await http.patch(readPath).set('Authorization', employee).expect(200);
      const unreadGroups = await http
        .get(groups)
        .set('Authorization', owner)
        .expect(200);
      const unreadGroupItems = (
        unreadGroups.body as {
          items: Array<{ id: string; unreadCount: number; muted: boolean }>;
        }
      ).items;
      expect(unreadGroupItems).toContainEqual(
        expect.objectContaining({ id: groupId, unreadCount: 1, muted: false }),
      );
      await http
        .patch(`${groups}/${groupId}/message-prefs`)
        .set('Authorization', owner)
        .send({ unreadCursor: '1', muted: true })
        .expect(200);
      const readGroups = await http
        .get(groups)
        .set('Authorization', owner)
        .expect(200);
      const readGroupItems = (
        readGroups.body as {
          items: Array<{ id: string; unreadCount: number; muted: boolean }>;
        }
      ).items;
      expect(readGroupItems).toContainEqual(
        expect.objectContaining({ id: groupId, unreadCount: 0, muted: true }),
      );
      const messageUrl = `${groups}/${groupId}/messages/${message.id}`;
      const original = await http
        .get(messageUrl)
        .set('Authorization', employee)
        .expect(200);
      expect(original.body).toMatchObject({
        id: message.id,
        content: first.content,
      });
      await http.get(messageUrl).set('Authorization', outsider).expect(404);
      const otherGroup = await http
        .post(groups)
        .set('Authorization', owner)
        .send({ name: 'A different group', type: 'temporary' })
        .expect(201);
      const otherGroupId = (otherGroup.body as { id: string }).id;
      await http
        .get(`${groups}/${otherGroupId}/messages/${message.id}`)
        .set('Authorization', owner)
        .expect(404);
      await http
        .post(`${groups}/${otherGroupId}/messages`)
        .set('Authorization', owner)
        .send({
          content: 'Outside the group',
          idempotencyKey: 'wrong-group',
          replyToMessageId: message.id,
        })
        .expect(404);
      await http
        .post(`${groups}/${groupId}/messages`)
        .set('Authorization', owner)
        .send({ ...first, content: 'No @employee' })
        .expect(409);
      await http
        .post(`${groups}/${groupId}/messages`)
        .set('Authorization', employee)
        .send({
          content: 'Reply',
          idempotencyKey: 'delivery-2',
          replyToMessageId: message.id,
        })
        .expect(201);
      const page = await http
        .get(`${groups}/${groupId}/messages`)
        .query({ limit: 1 })
        .set('Authorization', employee)
        .expect(200);
      expect((page.body as { nextCursor: string }).nextCursor).toBe('1');
      const resumed = await http
        .get(`${groups}/${groupId}/messages`)
        .query({ after: '1' })
        .set('Authorization', employee)
        .expect(200);
      expect(
        (resumed.body as { items: { sequence: string }[] }).items.map(
          (item) => item.sequence,
        ),
      ).toEqual(['2']);
      const server = app.getHttpServer() as Server;
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing HTTP test address');
      const streamAbort = new AbortController();
      const stream = await fetch(
        `http://127.0.0.1:${address.port}${groups}/${groupId}/messages/stream`,
        {
          headers: { Authorization: employee, 'Last-Event-ID': '1' },
          signal: AbortSignal.any([
            streamAbort.signal,
            AbortSignal.timeout(3_000),
          ]),
        },
      );
      try {
        expect(stream.status).toBe(200);
        expect(stream.headers.get('content-type')).toContain(
          'text/event-stream',
        );
        const reader = stream.body!.getReader();
        const decoder = new TextDecoder();
        let event = '';
        while (!event.includes('data:')) {
          const chunk = await reader.read();
          if (chunk.done) break;
          event += decoder.decode(chunk.value, { stream: true });
        }
        expect(event).toContain('event: messages');
        expect(event).toContain('id: 2');
        expect(event).toContain('"sequence":"2"');
        expect(event).not.toContain('"sequence":"1"');
      } finally {
        streamAbort.abort();
      }
      expect(
        await db
          .getRepository(DomainEventOutboxEntity)
          .countBy({ eventType: 'collaboration.group.message.created' }),
      ).toBe(2);

      const projectResponse = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'E-commerce', type: 'ecommerce' })
        .expect(201);
      const { id: projectId } = projectResponse.body as { id: string };
      await db.getRepository(ConversationEntity).insert({
        id: 'thread-owner',
        userId: 'owner',
        tenantId: 'tenant-a',
        title: 'Private thread',
      });
      await http
        .get(`${projects}/${projectId}/resource-candidates`)
        .set('Authorization', owner)
        .query({ type: 'thread', q: ' private ' })
        .expect(200, {
          items: [{ id: 'thread-owner', label: 'Private thread' }],
          nextCursor: null,
        });
      await http
        .get(`${projects}/${projectId}/resource-candidates`)
        .set('Authorization', outsider)
        .query({ type: 'thread' })
        .expect(404);
      await http
        .put(`${projects}/${projectId}/resources/thread/thread-owner`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .put(`${projects}/${projectId}/resources/task/thread-owner`)
        .set('Authorization', owner)
        .expect(404);
      const privateLinks = await http
        .get(`${projects}/${projectId}/resources`)
        .set('Authorization', owner)
        .expect(200);
      expect(
        (privateLinks.body as { items: { resourceId: string }[] }).items[0]
          .resourceId,
      ).toBe('thread-owner');
      await db.getRepository(AgentRunEntity).insert([
        {
          id: 'production-run-1',
          threadId: 'workflow-owner',
          tenantId: 'tenant-a',
          userId: 'owner',
          mode: 'agentic',
          route: 'production_workflow',
        },
        {
          id: 'production-run-2',
          threadId: 'workflow-owner',
          tenantId: 'tenant-a',
          userId: 'owner',
          mode: 'agentic',
          route: 'production_workflow',
          status: 'waiting_approval',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          id: 'generic-run',
          threadId: 'generic-thread',
          tenantId: 'tenant-a',
          userId: 'owner',
          mode: 'agentic',
        },
        {
          id: 'foreign-run',
          threadId: 'workflow-foreign',
          tenantId: 'tenant-b',
          userId: 'owner',
          mode: 'agentic',
          route: 'production_workflow',
        },
        {
          id: 'legacy-run',
          threadId: 'workflow-legacy',
          userId: 'owner',
          mode: 'agentic',
          route: 'production_workflow',
        },
      ]);
      await http
        .get(`${projects}/${projectId}/resource-candidates`)
        .set('Authorization', owner)
        .query({ type: 'workflow', limit: 1 })
        .expect(200, {
          items: [{ id: 'workflow-owner', label: 'workflow-owner' }],
          nextCursor: null,
        });
      for (const id of [
        'generic-thread',
        'workflow-foreign',
        'workflow-legacy',
        'production-run-1',
      ]) {
        await http
          .put(`${projects}/${projectId}/resources/workflow/${id}`)
          .set('Authorization', owner)
          .expect(404);
      }
      await http
        .put(`${projects}/${projectId}/resources/workflow/workflow-owner`)
        .set('Authorization', owner)
        .expect(200);
      const latestRunUrl = `${projects}/${projectId}/workflows/workflow-owner/latest-run`;
      await http.get(latestRunUrl).set('Authorization', owner).expect(200, {
        runId: 'production-run-1',
        status: 'running',
      });
      await http.get(latestRunUrl).set('Authorization', outsider).expect(404);
      const workflowLinks = await http
        .get(`${projects}/${projectId}/resources`)
        .set('Authorization', owner)
        .expect(200);
      expect((workflowLinks.body as { items: unknown[] }).items).toContainEqual(
        expect.objectContaining({
          resourceType: 'workflow',
          resourceId: 'workflow-owner',
        }),
      );
      await http
        .delete(`${projects}/${projectId}/resources/workflow/workflow-owner`)
        .set('Authorization', owner)
        .expect(200, { unlinked: true });
      await http.get(latestRunUrl).set('Authorization', owner).expect(404);
      expect(
        await db.getRepository(AgentRunEntity).countBy({
          tenantId: 'tenant-a',
          threadId: 'workflow-owner',
        }),
      ).toBe(2);
      await http
        .put(`${projects}/${projectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({ sourceMessageId: message.id })
        .expect(200);
      await http
        .delete(`${projects}/${projectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .expect(200, { unlinked: true });
      await http
        .get(`${groups}/${groupId}`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .put(`${projects}/${projectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({ sourceMessageId: message.id })
        .expect(200);
      await http
        .get(`${projects}/${projectId}/groups`)
        .set('Authorization', outsider)
        .expect(404);
      const groupProjectsUrl = `${groups}/${groupId}/projects`;
      await http
        .get(groupProjectsUrl)
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get(groupProjectsUrl)
        .set('Authorization', outsider)
        .expect(404);
      await http
        .put(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const fromGroup = await http
        .get(groupProjectsUrl)
        .set('Authorization', employee)
        .query({ q: 'commerce', limit: 1 })
        .expect(200);
      expect(fromGroup.body).toEqual({
        items: [expect.objectContaining({ id: projectId, name: 'E-commerce' })],
        nextCursor: null,
      });
      const secondProject = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'E-commerce', type: 'ecommerce' })
        .expect(201);
      const otherProjectId = (secondProject.body as { id: string }).id;
      const defaultUrl = `${groups}/${groupId}/default-project`;
      const setDefault = (auth: string, id: string | null) =>
        http.put(defaultUrl).set('Authorization', auth).send({ projectId: id });
      await http
        .get(defaultUrl)
        .set('Authorization', owner)
        .expect(200, { project: null });
      await setDefault(employee, projectId).expect(403);
      await setDefault(owner, otherProjectId).expect(404);
      const groupMessagesUrl = `${groups}/${groupId}/messages`;
      const postScoped = (
        auth: string,
        id: string,
        key: string,
        replyToMessageId?: string,
      ) =>
        http.post(groupMessagesUrl).set('Authorization', auth).send({
          content: 'Scoped message',
          projectId: id,
          idempotencyKey: key,
          replyToMessageId,
        });
      await postScoped(owner, otherProjectId, 'unlinked').expect(404);
      await http
        .put(`${projects}/${otherProjectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({})
        .expect(200);
      await postScoped(employee, otherProjectId, 'forbidden-scope').expect(404);
      await Promise.all([
        setDefault(owner, projectId).expect(200),
        setDefault(owner, otherProjectId).expect(200),
      ]);
      expect(
        await db.getRepository(BusinessProjectLinks).countBy({
          tenantId: 'tenant-a',
          resourceType: 'group_default',
          resourceId: groupId,
        }),
      ).toBe(1);
      await setDefault(owner, otherProjectId).expect(200);
      const preferred = await http
        .get(defaultUrl)
        .set('Authorization', owner)
        .expect(200);
      expect(preferred.body).toMatchObject({ project: { id: otherProjectId } });
      await http
        .get(defaultUrl)
        .set('Authorization', employee)
        .expect(200, { project: null });
      await http.get(defaultUrl).set('Authorization', outsider).expect(404);
      await http
        .post(groupMessagesUrl)
        .set('Authorization', owner)
        .send({
          ...first,
          idempotencyKey: 'hidden-mention',
          projectId: otherProjectId,
        })
        .expect(403);
      const one = await postScoped(owner, projectId, 'scoped-one').expect(201);
      const two = await postScoped(owner, otherProjectId, 'scoped-two').expect(
        201,
      );
      const { id: firstScopedId } = one.body as { id: string };
      const { id: secondScopedId } = two.body as { id: string };
      expect(one.body).toMatchObject({ projectId });
      expect(two.body).toMatchObject({ projectId: otherProjectId });
      await postScoped(owner, otherProjectId, 'scoped-one').expect(409);
      await postScoped(owner, projectId, 'scoped-one')
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({ id: firstScopedId, projectId }),
        );
      await postScoped(
        owner,
        otherProjectId,
        'cross-project-quote',
        firstScopedId,
      ).expect(409);
      const employeePage = await http
        .get(groupMessagesUrl)
        .set('Authorization', employee)
        .query({ after: '2' })
        .expect(200);
      expect(employeePage.body).toEqual({
        items: [expect.objectContaining({ id: firstScopedId, projectId })],
        nextCursor: null,
      });
      await http
        .get(`${groupMessagesUrl}/${secondScopedId}`)
        .set('Authorization', employee)
        .expect(404);
      const ownerPage = await http
        .get(groupMessagesUrl)
        .set('Authorization', owner)
        .query({ after: '2' })
        .expect(200);
      expect(ownerPage.body).toEqual({
        items: [
          expect.objectContaining({ id: firstScopedId, projectId }),
          expect.objectContaining({
            id: secondScopedId,
            projectId: otherProjectId,
          }),
        ],
        nextCursor: null,
      });
      await http
        .delete(`${projects}/${otherProjectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .expect(200, { unlinked: true });
      await http
        .get(defaultUrl)
        .set('Authorization', owner)
        .expect(200, { project: null });
      await setDefault(owner, projectId).expect(200);
      await setDefault(owner, null).expect(200, { project: null });
      await setDefault(owner, projectId).expect(200);
      await http
        .put(`${projects}/${otherProjectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({ sourceMessageId: firstScopedId })
        .expect(404);
      await http
        .get(`${groupMessagesUrl}/${secondScopedId}`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .get(`${groupMessagesUrl}/${secondScopedId}`)
        .set('Authorization', employee)
        .expect(404);
      await http
        .delete(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .expect(200);
      await postScoped(employee, projectId, 'revoked-scope').expect(404);
      await http
        .get(defaultUrl)
        .set('Authorization', employee)
        .expect(200, { project: null });
      await http
        .get(`${groupMessagesUrl}/${firstScopedId}`)
        .set('Authorization', employee)
        .expect(404);
      await http
        .put(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      await http
        .get(`${projects}/${projectId}/resources`)
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get(`${projects}/${projectId}/resource-candidates`)
        .set('Authorization', employee)
        .query({ type: 'thread', q: 'thread-owner' })
        .expect(200, { items: [], nextCursor: null });
      await http
        .patch(`${projects}/${projectId}`)
        .set('Authorization', owner)
        .send({ name: 'Archived project', status: 'archived' })
        .expect(200);
      await http
        .put(`${projects}/${projectId}/resources/thread/thread-owner`)
        .set('Authorization', owner)
        .expect(409);
      await postScoped(owner, projectId, 'archived-scope').expect(409);
      await setDefault(owner, projectId).expect(409);
      await http
        .get(defaultUrl)
        .set('Authorization', owner)
        .expect(200, { project: null });
      const linked = await http
        .get(`${projects}/${projectId}/groups`)
        .set('Authorization', employee)
        .expect(200);
      expect(
        (linked.body as { items: { resourceId: string }[] }).items[0]
          .resourceId,
      ).toBe(groupId);
      const revokedStreamAbort = new AbortController();
      try {
        const subscribed = await fetch(
          `http://127.0.0.1:${address.port}${groups}/${groupId}/messages/stream?after=4`,
          {
            headers: { Authorization: employee },
            signal: AbortSignal.any([
              revokedStreamAbort.signal,
              AbortSignal.timeout(7_000),
            ]),
          },
        );
        expect(subscribed.status).toBe(200);
        const reader = subscribed.body!.getReader();
        await http
          .delete(`${groups}/${groupId}/members/employee`)
          .set('Authorization', owner)
          .expect(200);
        const decoder = new TextDecoder();
        let event = '';
        while (!event.includes('event: closed')) {
          const chunk = await reader.read();
          if (chunk.done) break;
          event += decoder.decode(chunk.value, { stream: true });
        }
        expect(event).toContain('event: closed');
        expect(event).not.toContain('event: messages');
      } finally {
        revokedStreamAbort.abort();
      }
      await http
        .get(`${groups}/${groupId}/messages`)
        .set('Authorization', employee)
        .expect(404);
      await http.get(messageUrl).set('Authorization', employee).expect(404);
      await http
        .get(groupProjectsUrl)
        .set('Authorization', employee)
        .expect(404);
      await http
        .post(`${groups}/${groupId}/messages`)
        .set('Authorization', owner)
        .send({ ...first, idempotencyKey: 'revoked-mention' })
        .expect(403);
      await http
        .get(`${projects}/${projectId}/groups`)
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .patch(`${groups}/${groupId}`)
        .set('Authorization', owner)
        .send({ status: 'archived' })
        .expect(200);
      await http
        .post(`${groups}/${groupId}/messages`)
        .set('Authorization', owner)
        .send({ content: 'After archive', idempotencyKey: 'delivery-3' })
        .expect(409);
    }, 15_000);

    it('confirms group message projects idempotently and preserves the source', async () => {
      const http = request(app.getHttpServer());
      const groups = '/api/v1/collaboration/groups';
      const projects = '/api/v1/collaboration/projects';
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const group = await http
        .post(groups)
        .set('Authorization', owner)
        .send({ name: 'Project intake', type: 'temporary' })
        .expect(201);
      const groupPath = `${groups}/${(group.body as { id: string }).id}`;
      await http
        .put(`${groupPath}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const send = async (key: string, projectId?: string) => {
        const sent = await http
          .post(`${groupPath}/messages`)
          .set('Authorization', owner)
          .send({
            idempotencyKey: key,
            content: 'Build a project from this request',
            projectId,
          })
          .expect(201);
        return (sent.body as { id: string }).id;
      };
      const source = await send('intake');
      const target = `${groupPath}/messages/${source}/projects`;
      const fields = { name: 'Scoped intake', type: 'production' };
      await http
        .post(target)
        .set('Authorization', employee)
        .send(fields)
        .expect(403);
      const existing = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ ...fields, name: 'Already exists' })
        .expect(201);
      const existingId = (existing.body as { id: string }).id;
      for (let attempt = 0; attempt < 2; attempt += 1)
        await http
          .put(`${target}/${existingId}`)
          .set('Authorization', owner)
          .expect(200);
      const confirm = () =>
        http.post(target).set('Authorization', owner).send(fields).expect(201);
      const [created, retried] = await Promise.all([confirm(), confirm()]);
      const createdId = (created.body as { id: string }).id;
      expect(createdId).not.toBe(existingId);
      expect(retried.body).toMatchObject({ id: createdId, ...fields });
      const links = db.getRepository(BusinessProjectLinks);
      expect(
        await links.countBy({
          tenantId: 'tenant-a',
          resourceType: 'group_project_created',
          resourceId: source,
        }),
      ).toBe(1);
      expect(
        await links.countBy({
          tenantId: 'tenant-a',
          projectId: existingId,
          resourceType: 'group_project_origin',
          sourceMessageId: source,
        }),
      ).toBe(1);
      await http
        .put(`${target}/${createdId}`)
        .set('Authorization', owner)
        .expect(200);
      expect(
        await links.countBy({
          tenantId: 'tenant-a',
          projectId: createdId,
          resourceType: 'group_project_origin',
          sourceMessageId: source,
        }),
      ).toBe(0);
      const scoped = await send('scoped-intake', existingId);
      await http
        .post(`${groupPath}/messages/${scoped}/projects`)
        .set('Authorization', owner)
        .send(fields)
        .expect(404);
      await http
        .put(`${groupPath}/messages/${scoped}/projects/${createdId}`)
        .set('Authorization', owner)
        .expect(404);
      await http
        .put(`${groupPath}/messages/${scoped}/projects/${existingId}`)
        .set('Authorization', owner)
        .expect(200);
      const history = `${projects}/${existingId}/source-messages`;
      const firstPage = await http
        .get(history)
        .query({ limit: 1 })
        .set('Authorization', owner)
        .expect(200);
      const { items, nextCursor } = firstPage.body as {
        items: { id: string }[];
        nextCursor: string;
      };
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ groupName: 'Project intake' });
      expect(items[0]).not.toHaveProperty('content');
      expect(nextCursor).toBe(items[0].id);
      const secondPage = await http
        .get(history)
        .query({ cursor: nextCursor, limit: 1 })
        .set('Authorization', owner)
        .expect(200);
      expect(secondPage.body).toMatchObject({
        items: [
          expect.objectContaining({
            id: items[0].id === scoped ? source : scoped,
          }),
        ],
        nextCursor: null,
      });
      await http
        .get(`${history}/${scoped}`)
        .set('Authorization', owner)
        .expect(200)
        .expect((response) =>
          expect(response.body).toMatchObject({
            id: scoped,
            projectId: existingId,
          }),
        );
      await http
        .get(`${projects}/${createdId}/source-messages/${scoped}`)
        .set('Authorization', owner)
        .expect(404);
      await http.get(history).set('Authorization', employee).expect(404);
      await http
        .put(`${projects}/${existingId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      await http
        .get(`${history}/${source}`)
        .set('Authorization', employee)
        .expect(200);
      await http
        .delete(`${groupPath}/members/employee`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .get(history)
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get(`${history}/${source}`)
        .set('Authorization', employee)
        .expect(404);

      const threads = ['project-history-thread-a', 'project-history-thread-b'];
      const tasks = ['project-history-task-a', 'project-history-task-b'];
      const runs = ['project-history-run-a', 'project-history-run-b'];
      await db.getRepository(ConversationEntity).insert(
        threads.map((id) => ({
          id,
          tenantId: 'tenant-a',
          userId: 'owner',
          title: id,
        })),
      );
      await db.getRepository(AgentRunEntity).insert(
        runs.map((id) => ({
          id,
          tenantId: 'tenant-a',
          userId: 'owner',
          threadId: threads[0],
          mode: 'agentic' as const,
          status: 'completed' as const,
        })),
      );
      await db.getRepository(AgentTaskEntity).insert(
        tasks.map((id, index) => ({
          id,
          tenantId: 'tenant-a',
          ownerUserId: 'owner',
          threadId: threads[index],
          runId: runs[index],
          role: 'engineering',
          title: id,
        })),
      );
      const resources = `${projects}/${createdId}/resources`;
      for (const [kind, ids] of [
        ['thread', threads],
        ['task', tasks],
        ['run', runs],
      ] as const) {
        for (const id of ids)
          await http
            .put(`${resources}/${kind}/${id}`)
            .set('Authorization', owner)
            .expect(200);
      }
      await http
        .put(`${resources}/run/${tasks[0]}`)
        .set('Authorization', owner)
        .expect(404);
      await http.get(resources).set('Authorization', employee).expect(404);
      await http
        .get(`${projects}/${existingId}/resources`)
        .set('Authorization', owner)
        .expect(200, { items: [], nextCursor: null });
      const collected: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await http
          .get(resources)
          .query({ limit: 2, ...(cursor ? { cursor } : {}) })
          .set('Authorization', owner)
          .expect(200);
        const data = page.body as {
          items: { resourceId: string }[];
          nextCursor: string | null;
        };
        collected.push(...data.items.map((resource) => resource.resourceId));
        cursor = data.nextCursor;
      } while (cursor && collected.length <= 6);
      expect(collected.sort()).toEqual([...threads, ...tasks, ...runs].sort());
      await db.getRepository(AgentActionEntity).insert([
        {
          id: 'project-approval',
          tenantId: 'tenant-a',
          runId: runs[0],
          name: 'Review action',
          actionType: 'tool',
          requiresApproval: true,
        },
        {
          id: 'ordinary-action',
          tenantId: 'tenant-a',
          runId: runs[0],
          name: 'Ordinary action',
          actionType: 'tool',
          requiresApproval: false,
        },
        {
          id: 'mismatched-approval',
          tenantId: 'tenant-b',
          runId: runs[0],
          name: 'Mismatched tenant',
          actionType: 'tool',
          requiresApproval: true,
        },
      ]);
      await db.getRepository(AgentTaskEntity).update(tasks[0], {
        taskType: 'coding_task',
        verification: '{"status":"passed"}',
      });
      await db.getRepository(FeishuWikiConnectorEntity).insert([
        {
          id: 'owned-source',
          tenantId: 'tenant-a',
          ownerUserId: 'owner',
          spaceId: 'owned-space',
        },
        {
          id: 'other-source',
          tenantId: 'tenant-a',
          ownerUserId: 'employee',
          spaceId: 'employee-space',
          shareWithinTenant: true,
        },
      ]);
      const locations = [
        ['approval', 'project-approval', { runId: runs[0] }],
        ['verification', tasks[0], { runId: runs[0], threadId: threads[0] }],
        ['data_source', 'owned-source', { provider: 'feishu_wiki' }],
      ] as const;
      for (const [kind, id, location] of locations) {
        const candidate = await http
          .get(`${projects}/${createdId}/resource-candidates`)
          .query({ type: kind })
          .set('Authorization', owner)
          .expect(200);
        expect(candidate.body).toEqual({
          items: [expect.objectContaining({ id })],
          nextCursor: null,
        });
        await http
          .get(`${resources}/${kind}/${id}/location`)
          .set('Authorization', owner)
          .expect(404);
        await http
          .put(`${resources}/${kind}/${id}`)
          .set('Authorization', owner)
          .expect(200);
        await http
          .get(`${resources}/${kind}/${id}/location`)
          .set('Authorization', owner)
          .expect(200, { type: kind, id, ...location });
        await http
          .get(`${projects}/${existingId}/resources/${kind}/${id}/location`)
          .set('Authorization', owner)
          .expect(404);
      }
      await http
        .put(`${resources}/approval/ordinary-action`)
        .set('Authorization', owner)
        .expect(404);
      await http
        .put(`${resources}/approval/mismatched-approval`)
        .set('Authorization', owner)
        .expect(404);
      await http
        .put(`${resources}/verification/${tasks[1]}`)
        .set('Authorization', owner)
        .expect(404);
      await http
        .put(`${resources}/data_source/other-source`)
        .set('Authorization', owner)
        .expect(404);
      await http
        .put(`${projects}/${createdId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      await http
        .get(resources)
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      for (const [kind, id] of locations)
        await http
          .get(`${resources}/${kind}/${id}/location`)
          .set('Authorization', employee)
          .expect(404);

      await db.getRepository(AgentTaskEntity).update(tasks[0], {
        resultSummary: 'subword-budget ' + '"🎮" '.repeat(100),
      });
      const context = (projectId: string, auth: string, body: object) =>
        http
          .post(`${projects}/${projectId}/context`)
          .set('Authorization', auth)
          .send(body);
      const query = { query: 'subword-budget' };
      const provenanceContext = await context(existingId, owner, {
        query: 'Build',
      }).expect(200);
      expect(
        (provenanceContext.body as { items: { id: string; type: string }[] })
          .items,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: source, type: 'source_message' }),
          expect.objectContaining({ id: scoped, type: 'source_message' }),
        ]),
      );
      const otherProjectContext = await context(createdId, owner, {
        query: 'Build',
      }).expect(200);
      expect(
        (otherProjectContext.body as { items: { id: string }[] }).items.map(
          ({ id }) => id,
        ),
      ).toEqual([source]);
      await context(existingId, employee, { query: 'Build' }).expect(200, {
        projectId: existingId,
        items: [],
        usedChars: 2,
        truncated: false,
      });
      const match = await context(createdId, owner, query).expect(200);
      expect(match.body).toMatchObject({
        projectId: createdId,
        items: [
          {
            id: tasks[0],
            type: 'task',
          },
        ],
      });
      expect(
        (match.body as { items: { excerpt: string }[] }).items[0].excerpt,
      ).toContain('subword-budget');
      const budget = await context(createdId, owner, {
        ...query,
        maxChars: 256,
      }).expect(200);
      const budgetData = budget.body as {
        items: unknown[];
        usedChars: number;
        truncated: boolean;
      };
      expect(budgetData.usedChars).toBe(
        JSON.stringify(budgetData.items).length,
      );
      expect(budgetData.usedChars).toBeLessThanOrEqual(256);
      expect(budgetData.truncated).toBe(true);
      await context(createdId, owner, { ...query, maxChars: 10 }).expect(400);
      await context(existingId, owner, query).expect(200, {
        projectId: existingId,
        items: [],
        usedChars: 2,
        truncated: false,
      });
      await context(createdId, employee, query).expect(200, {
        projectId: createdId,
        items: [],
        usedChars: 2,
        truncated: false,
      });
      await http
        .delete(`${resources}/task/${tasks[0]}`)
        .set('Authorization', owner)
        .expect(200);
      await context(createdId, owner, query).expect(200, {
        projectId: createdId,
        items: [],
        usedChars: 2,
        truncated: false,
      });
      await http
        .patch(`${projects}/${createdId}`)
        .set('Authorization', owner)
        .send({ status: 'archived' })
        .expect(200);
      await context(createdId, owner, query).expect(409);
    });

    it('atomically starts and links a production workflow with an idempotent acceptance', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const project = await http
        .post('/api/v1/collaboration/projects')
        .set('Authorization', owner)
        .send({ name: 'Scoped workflow launch', type: 'production' })
        .expect(201);
      const { id } = project.body as { id: string };
      const resources = `/api/v1/collaboration/projects/${id}`;
      await http
        .put(`${resources}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const body = {
        projectId: 'Scoped workflow launch',
        collaborationProjectId: id,
        requestId: 'a0db41cc-e5d9-4cd2-905b-4b4cadc76524',
        brief: 'Prepare the launch checklist from existing project evidence.',
        roles: ['product'],
      };
      const submit = (
        auth: string,
        input: typeof body & { threadId?: string } = body,
      ) =>
        http
          .post('/api/v1/workflows/production')
          .set('Authorization', auth)
          .send(input);
      await submit(employee).expect(403);
      await submit(owner, {
        ...body,
        threadId: '23ca0762-f225-4e6c-8d01-a1261796f289',
      }).expect(400);
      const [first, replay] = await Promise.all([
        submit(owner).expect(201),
        submit(owner).expect(201),
      ]);
      const accepted = first.body as {
        threadId: string;
        runId: string;
        collaborationProjectId: string;
      };
      expect(accepted).toMatchObject({
        collaborationProjectId: id,
      });
      expect(accepted.threadId).toMatch(/^[0-9a-f-]{36}$/);
      expect(accepted.runId).toBeTruthy();
      expect(replay.body).toMatchObject({
        threadId: accepted.threadId,
        runId: accepted.runId,
        collaborationProjectId: id,
      });
      await submit(owner, {
        ...body,
        brief: 'A different brief with the same request ID.',
      }).expect(409);
      expect(
        await db
          .getRepository(AgentRunEntity)
          .countBy({ threadId: accepted.threadId }),
      ).toBe(1);
      expect(
        await db
          .getRepository(AgentTaskEntity)
          .countBy({ threadId: accepted.threadId }),
      ).toBe(1);
      expect(
        await db.getRepository(DomainEventOutboxEntity).countBy({
          aggregateId: accepted.threadId,
          eventType: 'workflow.dispatch.requested',
        }),
      ).toBe(1);
      expect(
        await db.getRepository(BusinessProjectLinks).countBy({
          projectId: id,
          resourceType: 'workflow',
          resourceId: accepted.threadId,
        }),
      ).toBe(1);
      const latest = await http
        .get(`${resources}/workflows/${accepted.threadId}/latest-run`)
        .set('Authorization', owner)
        .expect(200);
      expect(latest.body).toMatchObject({ runId: accepted.runId });
      if (!redisQueue) expect(latest.body).toMatchObject({ status: 'running' });
      await http
        .get(`${resources}/workflows/${accepted.threadId}/latest-run`)
        .set('Authorization', employee)
        .expect(404);
      const outputs = `${resources}/workflows/${accepted.threadId}/outputs`;
      const task = {
        id: 'project-output-coding-task',
        tenantId: 'tenant-a',
        ownerUserId: 'owner',
        threadId: accepted.threadId,
        role: 'frontend',
        taskType: 'coding_task' as const,
        title: 'Original coding task',
      };
      await db.getRepository(AgentTaskEntity).insert([
        task,
        {
          ...task,
          id: 'project-output-foreign-task',
          ownerUserId: 'employee',
        },
        {
          ...task,
          id: 'project-output-other-thread',
          threadId: 'other-thread',
        },
      ]);
      const artifact = {
        id: 'project-output-artifact',
        tenantId: 'tenant-a',
        ownerUserId: 'owner',
        threadId: accepted.threadId,
        title: 'Original workflow artifact',
        kind: 'markdown' as const,
        status: 'ready' as const,
        filename: 'original.md',
        sourceText: '产物原文' + '🎮'.repeat(5_000),
        metadata: JSON.stringify({ version: 2 }),
      };
      await db.getRepository(GeneratedArtifactEntity).insert([
        artifact,
        {
          ...artifact,
          id: 'project-output-private-artifact',
          ownerUserId: 'employee',
        },
        {
          ...artifact,
          id: 'project-output-queued-artifact',
          status: 'queued',
        },
        {
          ...artifact,
          id: 'project-output-image',
          kind: 'image',
          filename: "产品'原图.png",
          objectKey: 'workflow-outputs/demo.png',
          contentType: 'image/png',
          size: 6,
        },
        {
          ...artifact,
          id: 'project-output-legacy-artifact',
          tenantId: null,
          objectKey: 'workflow-outputs/demo.png',
          contentType: 'image/png',
        },
      ]);
      const artifactCenter = await http
        .get('/api/v1/collaboration/projects/artifacts')
        .query({ limit: 20 })
        .set('Authorization', owner)
        .expect(200);
      const artifactCenterItems = (
        artifactCenter.body as { items: Array<Record<string, unknown>> }
      ).items;
      expect(artifactCenterItems).toContainEqual(
        expect.objectContaining({
          id: artifact.id,
          projectId: id,
          projectName: 'Scoped workflow launch',
          threadId: accepted.threadId,
          version: 2,
        }),
      );
      expect(artifactCenterItems.map((item) => item.id)).not.toContain(
        'project-output-private-artifact',
      );
      expect(
        artifactCenterItems.every(
          (item) => !('sourceText' in item) && !('storageUrl' in item),
        ),
      ).toBe(true);
      await http
        .get('/api/v1/collaboration/projects/artifacts')
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get('/api/v1/collaboration/projects/artifacts')
        .set('Authorization', authorization('outsider', 'tenant-b'))
        .expect(200, { items: [], nextCursor: null });
      const codingTasks = await http
        .get(`${outputs}/task`)
        .set('Authorization', owner)
        .expect(200);
      expect(codingTasks.body).toEqual({
        items: [expect.objectContaining({ id: task.id })],
        nextCursor: null,
      });
      const taskSearch = await http
        .get('/api/v1/collaboration/search/tasks')
        .query({ q: 'Original coding' })
        .set('Authorization', owner)
        .expect(200);
      expect(taskSearch.body).toEqual({
        items: [
          expect.objectContaining({
            id: task.id,
            title: task.title,
            projectId: id,
            projectName: 'Scoped workflow launch',
            projectType: 'production',
          }),
        ],
        nextCursor: null,
      });
      expect(taskSearch.body.items[0]).not.toHaveProperty('description');
      expect(taskSearch.body.items[0]).not.toHaveProperty('resultSummary');
      await http
        .get('/api/v1/collaboration/search/tasks')
        .query({ q: 'Original coding' })
        .set('Authorization', employee)
        .expect(200, { items: [], nextCursor: null });
      await http
        .get('/api/v1/collaboration/search/tasks')
        .query({ q: 'Original coding' })
        .set('Authorization', authorization('outsider', 'tenant-b'))
        .expect(200, { items: [], nextCursor: null });
      await http
        .get('/api/v1/collaboration/search/tasks')
        .query({ q: 'x' })
        .set('Authorization', owner)
        .expect(400);
      const artifacts = await http
        .get(`${outputs}/artifact`)
        .query({ limit: 1 })
        .set('Authorization', owner)
        .expect(200);
      expect(artifacts.body).toMatchObject({
        items: [{ id: artifact.id, title: artifact.title }],
        nextCursor: artifact.id,
      });
      const item = (artifacts.body as { items: object[] }).items[0];
      expect(item).not.toHaveProperty('sourceText');
      expect(item).not.toHaveProperty('storageUrl');
      const remainingArtifacts = await http
        .get(`${outputs}/artifact`)
        .query({ cursor: artifact.id })
        .set('Authorization', owner)
        .expect(200);
      expect(remainingArtifacts.body).toMatchObject({
        items: [
          { id: 'project-output-image', downloadable: true },
          { id: 'project-output-queued-artifact', downloadable: false },
        ],
        nextCursor: null,
      });
      const preview = await http
        .get(`${outputs}/artifact/${artifact.id}`)
        .set('Authorization', owner)
        .expect(200);
      expect(preview.body).toEqual({
        id: artifact.id,
        title: artifact.title,
        preview: Array.from(artifact.sourceText).slice(0, 4_000).join(''),
        truncated: true,
      });
      for (const forbidden of [
        'project-output-private-artifact',
        'project-output-queued-artifact',
        'project-output-image',
      ])
        await http
          .get(`${outputs}/artifact/${forbidden}`)
          .set('Authorization', owner)
          .expect(404);
      await http
        .get(`${outputs}/artifact/${artifact.id}`)
        .set('Authorization', employee)
        .expect(404);
      await http
        .get(`${outputs}/artifact/${artifact.id}`)
        .set('Authorization', authorization('outsider', 'tenant-b'))
        .expect(404);
      const download = `${outputs}/artifact/project-output-image/download`;
      const downloaded = await http
        .get(download)
        .set('Authorization', owner)
        .expect(200)
        .expect('Content-Type', 'application/octet-stream')
        .expect(
          'Content-Disposition',
          "attachment; filename*=UTF-8''%E4%BA%A7%E5%93%81%27%E5%8E%9F%E5%9B%BE.png",
        );
      expect(downloaded.body).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]),
      );
      await http.get(download).set('Authorization', employee).expect(404);
      await http
        .get(download)
        .set('Authorization', authorization('outsider', 'tenant-b'))
        .expect(404);
      for (const id of [
        'project-output-legacy-artifact',
        'project-output-private-artifact',
      ])
        await http
          .get(`${outputs}/artifact/${id}/download`)
          .set('Authorization', owner)
          .expect(404);
      for (const id of [artifact.id, 'project-output-queued-artifact'])
        await http
          .get(`${outputs}/artifact/${id}/download`)
          .set('Authorization', owner)
          .expect(403);
      await http
        .delete(`${resources}/resources/workflow/${accepted.threadId}`)
        .set('Authorization', owner)
        .expect(200);
      await http.get(`${outputs}/task`).set('Authorization', owner).expect(404);
      await http.get(download).set('Authorization', owner).expect(404);
    });

    it('binds project version proposals to approval, stores only one result, and refuses stale heads', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const project = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Version approval fixture', type: 'production' })
        .expect(201);
      const { id: projectId } = project.body as { id: string };
      const threadId = 'project-version-approval-thread';
      const runId = 'd64dc4d3-237e-4855-9464-ff71c78a1aa7';
      await db.getRepository(AgentRunEntity).insert({
        id: runId,
        tenantId: 'tenant-a',
        userId: 'owner',
        threadId,
        mode: 'agentic',
        route: 'production_workflow',
        status: 'completed',
      });
      await http
        .put(`${projects}/${projectId}/resources/workflow/${threadId}`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .put(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const original = await artifactReader.createStudioVersion({
        ownerUserId: 'owner',
        tenantId: 'tenant-a',
        threadId,
        title: 'Original Schema',
        kind: 'json',
        filename: 'activity-schema-v1.json',
        sourceText: JSON.stringify(projectSchema),
        body: Buffer.from(JSON.stringify(projectSchema)),
        contentType: 'application/json',
        metadata: { target: 'activity-schema', version: 1 },
      });
      const endpoint = `${projects}/${projectId}/workflows/${threadId}/version-proposals`;
      const originalRequest = {
        requestId: randomUUID(),
        artifactId: original.id,
        operation: 'edit',
        instruction: 'Change the activity title',
      };
      const prepare = (body = originalRequest, token = owner) =>
        http.post(endpoint).set('Authorization', token).send(body);
      const decide = (
        id: string,
        decision: string,
        reason = '',
        token = owner,
      ) =>
        http
          .post(`${endpoint}/${id}/decision`)
          .set('Authorization', token)
          .send({ decision, reason });
      await prepare(originalRequest, employee).expect(403);
      await prepare(originalRequest, outsider).expect(404);
      const created = await prepare().expect(201);
      const proposal = created.body as { id: string };
      const listed = await http
        .get(endpoint)
        .set('Authorization', owner)
        .expect(200);
      expect(listed.body).toMatchObject({
        artifacts: [
          { id: original.id, version: 1, current: true, canEdit: true },
        ],
        proposals: [{ id: proposal.id, status: 'waiting_approval' }],
        nextCursor: null,
      });
      expect(
        (listed.body as { proposals: object[] }).proposals[0],
      ).not.toHaveProperty('diff');
      await http.get(endpoint).set('Authorization', outsider).expect(404);
      const other = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Same workflow different project', type: 'production' })
        .expect(201);
      const otherId = (other.body as { id: string }).id;
      await http
        .put(`${projects}/${otherId}/resources/workflow/${threadId}`)
        .set('Authorization', owner)
        .expect(200);
      const otherEndpoint = `${projects}/${otherId}/workflows/${threadId}/version-proposals`;
      expect(
        (await http.get(otherEndpoint).set('Authorization', owner).expect(200))
          .body,
      ).toMatchObject({ proposals: [] });
      await http
        .get(`${otherEndpoint}/${proposal.id}`)
        .set('Authorization', owner)
        .expect(404);
      expect(created.body).toMatchObject({
        artifactId: original.id,
        headId: original.id,
        status: 'waiting_approval',
        result: null,
        diff: [
          {
            path: '$.title',
            before: 'Original project title',
            after: 'Approved project title',
          },
        ],
      });
      expect((await prepare().expect(201)).body).toEqual(created.body);
      await prepare({
        ...originalRequest,
        instruction: 'Different change',
      }).expect(409);
      await http
        .get(`${endpoint}/${proposal.id}`)
        .set('Authorization', outsider)
        .expect(404);
      await decide(proposal.id, 'approved', '', employee).expect(403);
      const competing = (
        await prepare({ ...originalRequest, requestId: randomUUID() }).expect(
          201,
        )
      ).body as { id: string };
      const rejected = (
        await prepare({ ...originalRequest, requestId: randomUUID() }).expect(
          201,
        )
      ).body as { id: string };
      await decide(rejected.id, 'rejected').expect(400);
      await decide(
        rejected.id,
        'rejected',
        'Restore the original requirement',
      ).expect(201);
      await decide(rejected.id, 'approved').expect(409);
      const rows = db.getRepository(GeneratedArtifactEntity);
      expect(await rows.countBy({ threadId })).toBe(1);

      failNextVersionStorage = true;
      await decide(proposal.id, 'approved', 'Confirmed changes').expect(500);
      expect(await rows.countBy({ threadId })).toBe(1);
      const pending = await http
        .get(`${endpoint}/${proposal.id}`)
        .set('Authorization', owner)
        .expect(200);
      expect(pending.body).toMatchObject({
        status: 'waiting_approval',
        result: null,
      });
      const approvals = await Promise.all([
        decide(proposal.id, 'approved', 'Confirmed changes').expect(201),
        decide(proposal.id, 'approved', 'Confirmed changes').expect(201),
      ]);
      expect(approvals[0].body).toEqual(approvals[1].body);
      const output = (approvals[0].body as { artifactId: string }).artifactId;
      const version = await rows.findOneByOrFail({
        id: output,
        tenantId: 'tenant-a',
      });
      expect(JSON.parse(version.sourceText)).toMatchObject({
        title: 'Approved project title',
      });
      expect(JSON.parse(version.metadata ?? '{}')).toMatchObject({
        version: 2,
        parentArtifactId: original.id,
      });
      expect(await rows.countBy({ threadId })).toBe(2);
      await decide(competing.id, 'approved').expect(409);
      await prepare({ ...originalRequest, requestId: randomUUID() }).expect(
        409,
      );

      const restore = await prepare({
        ...originalRequest,
        requestId: randomUUID(),
        operation: 'restore',
      }).expect(201);
      expect(restore.body).toMatchObject({
        headId: output,
        artifactId: original.id,
        operation: 'restore',
      });
      const restored = await decide(
        (restore.body as { id: string }).id,
        'approved',
      ).expect(201);
      const recovered = await rows.findOneByOrFail({
        id: (restored.body as { artifactId: string }).artifactId,
      });
      expect(JSON.parse(recovered.sourceText)).toMatchObject({
        title: 'Original project title',
      });
      expect(JSON.parse(recovered.metadata ?? '{}')).toMatchObject({
        version: 3,
        restoredFromArtifactId: original.id,
      });
      const action = await db
        .getRepository(AgentActionEntity)
        .findOneByOrFail({ id: proposal.id });
      expect(action).toMatchObject({
        runId,
        tenantId: 'tenant-a',
        status: 'success',
        approvedBy: 'owner',
      });
      const codeFiles = {
        'src/App.vue': '<template><p>Original Vue</p></template>',
        'src/main.ts': "import App from './App.vue';",
        'src/style.css': 'p { color: black; }',
      };
      const archive = new JSZip();
      for (const [name, contents] of Object.entries(codeFiles))
        archive.file(name, contents);
      const codeBytes = await archive.generateAsync({ type: 'nodebuffer' });
      const code = await artifactReader.createStudioVersion({
        ownerUserId: 'owner',
        tenantId: 'tenant-a',
        threadId,
        title: 'Original Vue',
        kind: 'code',
        filename: 'vue-page-v1.zip',
        sourceText: JSON.stringify({ framework: 'vue', files: codeFiles }),
        body: codeBytes,
        contentType: 'application/zip',
        metadata: { target: 'vue-page', version: 1 },
      });
      const preview = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(() =>
          Promise.resolve(
            new Response(JSON.stringify({ html: '<p>isolated preview</p>' })),
          ),
        );
      try {
        const codeProposal = await prepare({
          artifactId: code.id,
          operation: 'edit',
          instruction: 'Update the Vue view',
          requestId: randomUUID(),
        }).expect(201);
        expect(codeProposal.body).toMatchObject({
          target: 'vue-page',
          operation: 'code',
          diff: [
            {
              path: 'src/App.vue',
              before: codeFiles['src/App.vue'],
              after: '<template><p>Approved Vue</p></template>',
            },
          ],
        });
        const appliedCode = await decide(
          (codeProposal.body as { id: string }).id,
          'approved',
        ).expect(201);
        const savedCode = await rows.findOneByOrFail({
          id: (appliedCode.body as { artifactId: string }).artifactId,
        });
        expect(JSON.parse(savedCode.sourceText)).toMatchObject({
          files: { 'src/App.vue': '<template><p>Approved Vue</p></template>' },
        });
        const codeRestore = await prepare({
          artifactId: code.id,
          operation: 'restore',
          instruction: '',
          requestId: randomUUID(),
        }).expect(400);
        expect(codeRestore.body).toBeDefined();
        const nextRestore = await http
          .post(endpoint)
          .set('Authorization', owner)
          .send({
            artifactId: code.id,
            operation: 'restore',
            requestId: randomUUID(),
          })
          .expect(201);
        const restoredCode = await decide(
          (nextRestore.body as { id: string }).id,
          'approved',
        ).expect(201);
        const codeOutputId = (restoredCode.body as { artifactId: string })
          .artifactId;
        const savedFile = await artifactReader.getFileOwned(
          codeOutputId,
          'owner',
          { tenantId: 'tenant-a', threadId },
        );
        expect(savedFile.body).toEqual(codeBytes);
        expect(savedFile.artifact.metadata).toMatchObject({
          version: 3,
          parentArtifactId: savedCode.id,
          restoredFromArtifactId: code.id,
        });
      } finally {
        preview.mockRestore();
      }
    }, 25_000);

    const testRealQueue = redisPort > 0 ? it : it.skip;
    testRealQueue(
      'reviews versioned QA checks and downloads scoped report and log files',
      async () => {
        const http = request(app.getHttpServer());
        const owner = authorization('owner', 'tenant-a');
        const outsider = authorization('outsider', 'tenant-b');
        const employee = authorization('employee', 'tenant-a');
        const base = '/api/v1/collaboration/projects';
        const created = await http
          .post(base)
          .set('Authorization', owner)
          .send({ name: 'Project QA review', type: 'production' })
          .expect(201);
        const { id } = created.body as { id: string };
        const project = `${base}/${id}`;
        const threadId = 'qa-review-project-thread';
        const parentRunId = 'bae68479-3f02-4917-94ce-613bcb63ffe3';
        await db.getRepository(AgentRunEntity).insert({
          id: parentRunId,
          tenantId: 'tenant-a',
          userId: 'owner',
          threadId,
          mode: 'agentic',
          route: 'production_workflow',
          status: 'completed',
        });
        const zip = new JSZip();
        zip.file('README.md', 'Version one verified contents');
        const sourceBytes = await zip.generateAsync({ type: 'nodebuffer' });
        const source = await artifactReader.createStudioVersion({
          ownerUserId: 'owner',
          tenantId: 'tenant-a',
          threadId,
          title: 'QA candidate ZIP',
          kind: 'code',
          filename: 'qa-baseline-v1.zip',
          sourceText: 'qa source archive',
          body: sourceBytes,
          contentType: 'application/zip',
          metadata: { version: 'fixture-zip-v1' },
        });
        const artifactId = source.id;
        await http
          .put(`${project}/resources/workflow/${threadId}`)
          .set('Authorization', owner)
          .expect(200);
        await http
          .put(`${project}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
        const path = `${project}/workflows/${threadId}/coding-tasks`;
        const submit = async (requestId: string, instruction: string) => {
          const response = await http
            .post(path)
            .set('Authorization', owner)
            .send({
              requestId,
              instruction,
              artifactId,
              role: 'qa',
              task: 'verify',
            })
            .expect(201);
          return response.body as { taskId: string; runId: string };
        };
        const first = await submit(
          '9d562468-99e1-48b2-8185-35a9aacd5033',
          'Verify baseline checks',
        );
        const second = await submit(
          '4eb5bd35-19de-4e53-9e28-909d825f0bed',
          'Find missing regression work',
        );
        const details = async (taskId: string) => {
          for (let retry = 0; retry < 200; retry++) {
            const result = await http
              .get(`${path}/${taskId}`)
              .set('Authorization', owner)
              .expect(200);
            const entry = result.body as {
              qa?: { canReview: boolean; review: object | null };
              outputArtifactId?: string;
            };
            if (entry.qa?.canReview || entry.qa?.review) return entry;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          throw new Error('QA task never emitted reviewable verification');
        };
        const summary = await details(first.taskId);
        expect(summary).toMatchObject({
          parentRunId,
          runId: first.runId,
          status: 'waiting_review',
          qa: {
            status: 'incomplete',
            artifactVersion: 'fixture-zip-v1',
            sourceAvailable: true,
            suggestedFixes: [
              'Keep the regression check scoped to the verified source',
            ],
            reportAvailable: true,
            logsAvailable: true,
            checks: [
              {
                name: 'lint',
                status: 'passed',
                exitCode: 0,
                command: 'npm run lint',
              },
              {
                name: 'test',
                status: 'not_run',
                exitCode: null,
                command: null,
              },
              { name: 'build', status: 'not_applicable', exitCode: null },
            ],
          },
        });
        const failed = await details(second.taskId);
        expect(failed).toMatchObject({
          status: 'verification_failed',
          qa: { status: 'failed' },
        });
        const firstPath = `${path}/${first.taskId}`;
        const secondPath = `${path}/${second.taskId}`;
        const sourceFile = `${firstPath}/files/source/download`;
        const downloadedSource = await http
          .get(sourceFile)
          .set('Authorization', owner)
          .expect(200)
          .expect(
            'Content-Disposition',
            "attachment; filename*=UTF-8''qa-baseline-v1.zip",
          );
        expect(downloadedSource.body).toEqual(sourceBytes);
        await http.get(sourceFile).set('Authorization', employee).expect(404);
        await http.get(sourceFile).set('Authorization', outsider).expect(404);
        await db.getRepository(GeneratedArtifactEntity).update(artifactId, {
          metadata: JSON.stringify({
            studio: 'production',
            version: 'fixture-zip-v2',
          }),
        });
        await http.get(sourceFile).set('Authorization', owner).expect(409);
        for (const kind of ['report', 'logs']) {
          const file = `${firstPath}/files/${kind}/download`;
          const bytes = await http
            .get(file)
            .set('Authorization', owner)
            .expect(200)
            .expect('Content-Type', 'application/octet-stream')
            .expect(
              'Content-Disposition',
              `attachment; filename*=UTF-8''qa-${kind}-${first.taskId}.json`,
            );
          const stored = JSON.parse(
            (bytes.body as Buffer).toString('utf8'),
          ) as object;
          expect(stored).toMatchObject(
            kind === 'report'
              ? { artifactId, traceId: first.runId }
              : {
                  artifactId,
                  taskId: first.taskId,
                  checks: { lint: { output: 'Original QA lint log bytes' } },
                },
          );
          await http.get(file).set('Authorization', employee).expect(404);
          await http.get(file).set('Authorization', outsider).expect(404);
        }
        const reviewId = 'c9905001-9f74-4534-a51f-fdee91098730';
        const approval = {
          reviewId,
          decision: 'approved',
          comment: 'Checked output and scope',
        };
        await http
          .post(`${firstPath}/review`)
          .set('Authorization', employee)
          .send(approval)
          .expect(403);
        await http
          .post(`${firstPath}/review`)
          .set('Authorization', outsider)
          .send(approval)
          .expect(404);
        const approved = await http
          .post(`${firstPath}/review`)
          .set('Authorization', owner)
          .send(approval)
          .expect(201);
        const repeated = await http
          .post(`${firstPath}/review`)
          .set('Authorization', owner)
          .send(approval)
          .expect(201);
        expect(repeated.body).toEqual(approved.body);
        await http
          .post(`${firstPath}/review`)
          .set('Authorization', owner)
          .send({ ...approval, comment: 'Changed' })
          .expect(409);
        await http
          .post(`${secondPath}/review`)
          .set('Authorization', owner)
          .send({ reviewId, decision: 'rejected' })
          .expect(409);
        await http
          .post(`${secondPath}/review`)
          .set('Authorization', owner)
          .send({
            reviewId,
            decision: 'rejected',
            comment: 'Repair the failed check',
          })
          .expect(201);
        expect(await details(second.taskId)).toMatchObject({
          runId: second.runId,
          status: 'rejected',
          qa: {
            canReview: false,
            review: {
              decision: 'rejected',
              reviewerUserId: 'owner',
              comment: 'Repair the failed check',
            },
          },
        });
        await db.getRepository(AgentTaskEntity).update(second.taskId, {
          outputArtifactId: summary.outputArtifactId,
        });
        await http
          .get(`${secondPath}/files/report/download`)
          .set('Authorization', owner)
          .expect(409);
        holdCodingDispatch = true;
        try {
          const awaitingChecks = await submit(
            '7ac034dc-b266-4295-a5d8-1bff9e1d04a8',
            'Verify once checks are available',
          );
          const awaitingPath = `${path}/${awaitingChecks.taskId}`;
          const empty = await http
            .get(awaitingPath)
            .set('Authorization', owner)
            .expect(200);
          expect(empty.body).toMatchObject({
            status: 'queued',
            qa: {
              status: null,
              checks: [],
              canReview: false,
              reportAvailable: false,
              logsAvailable: false,
            },
          });
          await http
            .get(`${awaitingPath}/files/report/download`)
            .set('Authorization', owner)
            .expect(409);
          await http
            .post(`${awaitingPath}/cancel`)
            .set('Authorization', owner)
            .expect(201);
        } finally {
          holdCodingDispatch = false;
        }
      },
      60_000,
    );

    testRealQueue(
      'submits, resumes and cancels the original CodingTask through its linked project',
      async () => {
        const http = request(app.getHttpServer());
        const owner = authorization('owner', 'tenant-a');
        const employee = authorization('employee', 'tenant-a');
        const outsider = authorization('outsider', 'tenant-b');
        const base = '/api/v1/collaboration/projects';
        const project = await http
          .post(base)
          .set('Authorization', owner)
          .send({ name: 'Project CodingTask', type: 'production' })
          .expect(201);
        const other = await http
          .post(base)
          .set('Authorization', owner)
          .send({ name: 'Unlinked CodingTask project', type: 'production' })
          .expect(201);
        const { id } = project.body as { id: string };
        const wrongProjectId = (other.body as { id: string }).id;
        const threadId = 'project-coding-task-thread';
        const parentRunId = '47d6d350-1bca-431b-bad4-331b45844598';
        const artifactId = 'project-coding-task-zip';
        await db.getRepository(AgentRunEntity).insert({
          id: parentRunId,
          tenantId: 'tenant-a',
          userId: 'owner',
          threadId,
          mode: 'agentic',
          route: 'production_workflow',
          status: 'completed',
        });
        await db.getRepository(GeneratedArtifactEntity).insert({
          id: artifactId,
          tenantId: 'tenant-a',
          ownerUserId: 'owner',
          threadId,
          title: 'Coding baseline',
          kind: 'code',
          status: 'ready',
          filename: 'coding.zip',
          sourceText: 'fixture ZIP',
        });
        await http
          .put(`${base}/${id}/resources/workflow/${threadId}`)
          .set('Authorization', owner)
          .expect(200);
        await http
          .put(`${base}/${id}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
        const endpoint = `${base}/${id}/workflows/${threadId}/coding-tasks`;
        const submission = {
          artifactId,
          requestId: '31400a06-05f8-4e04-9f36-deef15b158a0',
          instruction: 'Update the fixture sample.',
          role: 'frontend',
          task: 'code',
        };
        await http
          .post(endpoint)
          .set('Authorization', owner)
          .send({ ...submission, requestId: 'bad' })
          .expect(400);
        await http
          .post(endpoint)
          .set('Authorization', employee)
          .send(submission)
          .expect(403);
        await http
          .post(endpoint)
          .set('Authorization', outsider)
          .send(submission)
          .expect(404);
        await http
          .post(`${base}/${wrongProjectId}/workflows/${threadId}/coding-tasks`)
          .set('Authorization', owner)
          .send(submission)
          .expect(404);
        const created = await http
          .post(endpoint)
          .set('Authorization', owner)
          .send(submission)
          .expect(201);
        const { taskId, runId } = created.body as {
          taskId: string;
          runId: string;
        };
        expect(taskId).toMatch(/^[0-9a-f-]{36}$/);
        expect(runId).toMatch(/^[0-9a-f-]{36}$/);
        expect(runId).not.toBe(parentRunId);
        const taskPath = `${endpoint}/${taskId}`;
        const replay = await http
          .post(endpoint)
          .set('Authorization', owner)
          .send(submission)
          .expect(201);
        expect(replay.body).toMatchObject({ taskId, runId });
        await http
          .post(endpoint)
          .set('Authorization', owner)
          .send({ ...submission, instruction: 'Changed' })
          .expect(409);
        await http.get(taskPath).set('Authorization', employee).expect(404);
        await http
          .post(`${taskPath}/cancel`)
          .set('Authorization', outsider)
          .expect(404);
        const waitForAttempt = async (attempt: number) => {
          for (let retry = 0; retry < 100; retry++) {
            const result = await http
              .get(taskPath)
              .set('Authorization', owner)
              .expect(200);
            const task = result.body as { attempt: number; status: string };
            if (task.attempt === attempt && task.status === 'blocked')
              return result.body as object;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          throw new Error(
            `CodingTask did not reach blocked attempt ${attempt}`,
          );
        };
        expect(await waitForAttempt(0)).toMatchObject({
          taskId,
          runId,
          parentRunId,
          artifactId,
          codingVerification: { checkedAt: null, checks: [], changes: null },
        });
        const resumed = await http
          .post(`${taskPath}/resume`)
          .set('Authorization', owner)
          .expect(201);
        expect(resumed.body).toMatchObject({
          taskId,
          runId,
          status: 'queued',
          attempt: 1,
        });
        const resumedDetail = await waitForAttempt(1);
        expect(resumedDetail).toMatchObject({
          runId,
          parentRunId,
          summary: 'Resumed isolated checkpoint',
        });
        expect(resumedDetail).not.toHaveProperty('events');
        expect(
          codingAttempts.filter((entry) => entry.taskId === taskId),
        ).toMatchObject([
          { runId, resume: false },
          { runId, resume: true },
        ]);

        const baseVersion = await storeCodeVersion(
          threadId,
          workSourceBefore,
          true,
        );
        const verify = await http
          .post(endpoint)
          .set('Authorization', owner)
          .send({
            ...submission,
            artifactId: baseVersion.id,
            requestId: '2f944415-e011-4530-8d47-9ef2fa459acd',
            instruction: 'Verify the workspace with recorded checks',
          })
          .expect(201);
        const verifiedTask = verify.body as { taskId: string; runId: string };
        const waitForVerification = async () => {
          for (let retry = 0; retry < 150; retry++) {
            const response = await http
              .get(`${endpoint}/${verifiedTask.taskId}`)
              .set('Authorization', owner)
              .expect(200);
            const detail = response.body as {
              status: string;
              outputArtifactId: string;
              codingVerification: object;
            };
            if (detail.status === 'verification_failed') return detail;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          throw new Error('Workspace verification did not complete');
        };
        const recorded = await waitForVerification();
        expect(recorded).toMatchObject({
          taskId: verifiedTask.taskId,
          runId: verifiedTask.runId,
          codingVerification: {
            delivery: {
              artifactId: recorded.outputArtifactId,
              filesSha256: workSourceDigest,
            },
            checks: [
              {
                name: 'lint',
                status: 'passed',
                command: 'npm run lint',
                exitCode: 0,
              },
              {
                name: 'test',
                status: 'failed',
                exitCode: 2,
                reason: 'Assertion failed',
                summary: 'actual test output',
              },
              {
                name: 'build',
                status: 'not_applicable',
                command: null,
                exitCode: null,
              },
            ],
            changes: {
              added: [
                {
                  path: 'src/new.ts',
                  sha256: sha(workSourceAfter['src/new.ts']),
                },
              ],
              modified: [
                {
                  path: 'src/main.ts',
                  seedSha256: sha(workSourceBefore['src/main.ts']),
                  workspaceSha256: sha(workSourceAfter['src/main.ts']),
                },
              ],
              deleted: [
                {
                  path: 'src/old.ts',
                  sha256: sha(workSourceBefore['src/old.ts']),
                },
              ],
              truncated: false,
            },
          },
        });
        expect(JSON.stringify(recorded)).not.toContain('unifiedPatch');
        const deliveryEndpoint = `${endpoint}/${verifiedTask.taskId}/files/delivery/download`;
        const download = await http
          .get(deliveryEndpoint)
          .set('Authorization', owner)
          .buffer(true)
          .parse((response, callback) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('error', (error: Error) => callback(error));
            response.on('end', () => callback(null, Buffer.concat(chunks)));
          })
          .expect(200);
        const delivered = await JSZip.loadAsync(download.body as Buffer);
        await expect(
          delivered.file('src/main.ts')!.async('string'),
        ).resolves.toBe(workSourceAfter['src/main.ts']);
        await http
          .get(deliveryEndpoint)
          .set('Authorization', outsider)
          .expect(404);
        await http
          .get(deliveryEndpoint)
          .set('Authorization', employee)
          .expect(404);

        const comparePath = `${endpoint}/${verifiedTask.taskId}/changes`;
        const compare = (path: string, token = owner) =>
          http.get(comparePath).query({ path }).set('Authorization', token);
        const main = await compare('src/main.ts').expect(200);
        expect(main.body).toMatchObject({
          kind: 'lines',
          baseId: baseVersion.id,
          path: 'src/main.ts',
          lines: [
            {
              type: 'context',
              text: 'const shared = 1;',
              oldLine: 1,
              newLine: 1,
            },
            {
              type: 'removed',
              text: 'const state = "old";',
              oldLine: 2,
              newLine: null,
            },
            {
              type: 'added',
              text: 'const state = "new";',
              oldLine: null,
              newLine: 2,
            },
          ],
        });
        const added = await compare('src/new.ts').expect(200);
        expect(added.body).toMatchObject({
          kind: 'lines',
          baseSha256: null,
          lines: [
            {
              type: 'added',
              text: 'export const added = true;',
              oldLine: null,
              newLine: 1,
              terminated: false,
            },
          ],
        });
        const deleted = await compare('src/old.ts').expect(200);
        expect(deleted.body).toMatchObject({
          kind: 'lines',
          headSha256: null,
          lines: [
            {
              type: 'removed',
              text: 'export const old = true;',
              oldLine: 1,
              newLine: null,
            },
          ],
        });
        await compare('src/unrecorded.ts').expect(404);
        await compare('src/main.ts', outsider).expect(404);
        await compare('src/main.ts', employee).expect(404);
        await db
          .getRepository(GeneratedArtifactEntity)
          .update(baseVersion.id, { objectKey: null });
        const fallback = await compare('src/main.ts').expect(200);
        expect(fallback.body).toMatchObject({
          kind: 'summary',
          baseId: baseVersion.id,
          baseSha256: sha(workSourceBefore['src/main.ts']),
          headSha256: sha(workSourceAfter['src/main.ts']),
        });
        expect(fallback.body).not.toHaveProperty('lines');

        await db.getRepository(AgentTaskEntity).update(verifiedTask.taskId, {
          verification: JSON.stringify({
            checks: {
              lint: { status: 'unknown' },
              test: { status: 'not_run' },
            },
          }),
        });
        await http
          .get(deliveryEndpoint)
          .set('Authorization', owner)
          .expect(409);
        expect(await waitForVerification()).toMatchObject({
          codingVerification: {
            checkedAt: null,
            checks: [{ name: 'test', status: 'not_run' }],
            changes: null,
          },
        });

        holdCodingDispatch = true;
        try {
          const next = await http
            .post(endpoint)
            .set('Authorization', owner)
            .send({
              ...submission,
              requestId: '8f853bfa-8db4-4e9f-8b33-44afba83bbcb',
            })
            .expect(201);
          const pending = next.body as { taskId: string; runId: string };
          const cancelPath = `${endpoint}/${pending.taskId}/cancel`;
          await http
            .patch(`${base}/${id}`)
            .set('Authorization', owner)
            .send({ status: 'archived' })
            .expect(200);
          await http
            .post(`${taskPath}/resume`)
            .set('Authorization', owner)
            .expect(409);
          await http
            .post(endpoint)
            .set('Authorization', owner)
            .send({
              ...submission,
              requestId: '9a31dcd3-e6b3-46ee-af8c-18d72044110f',
            })
            .expect(409);
          await http
            .post(cancelPath)
            .set('Authorization', owner)
            .expect(201, { ...pending, status: 'cancelled' });
          await http
            .post(cancelPath)
            .set('Authorization', owner)
            .expect(201, { ...pending, status: 'cancelled' });
          await http
            .post(`${endpoint}/${pending.taskId}/resume`)
            .set('Authorization', owner)
            .expect(409);
        } finally {
          holdCodingDispatch = false;
        }
      },
      40_000,
    );

    testRealQueue(
      'replays the durable launch and resumes an approval on the original Run',
      async () => {
        const http = request(app.getHttpServer());
        const owner = authorization('owner', 'tenant-a');
        const outsider = authorization('outsider', 'tenant-b');
        const base = '/api/v1/collaboration/projects';
        const project = await http
          .post(base)
          .set('Authorization', owner)
          .send({ name: 'Outbox approval launch', type: 'production' })
          .expect(201);
        const { id } = project.body as { id: string };
        await db.getRepository(ConversationEntity).insert({
          id: 'worker-checklist-source',
          tenantId: 'tenant-a',
          userId: 'owner',
          title: 'Redis checklist evidence',
        });
        await http
          .put(`${base}/${id}/resources/thread/worker-checklist-source`)
          .set('Authorization', owner)
          .expect(200);
        const begin = await http
          .post('/api/v1/workflows/production')
          .set('Authorization', owner)
          .send({
            projectId: 'Outbox approval launch',
            collaborationProjectId: id,
            requestId: 'a98f60fc-a75e-4d9c-bac6-2d6bfdf3d3d0',
            brief:
              'Prepare a Redis checklist and validate the owner approval flow.',
            roles: ['product'],
            approvalMode: 'required',
          })
          .expect(201);
        const { threadId, runId } = begin.body as {
          threadId: string;
          runId: string;
        };
        expect(failedFirstDispatch).toBe(true);
        const path = `/api/v1/workflows/production/${threadId}`;
        const repo = db.getRepository(DomainEventOutboxEntity);
        const dispatch = () =>
          repo.findOneByOrFail({
            aggregateId: threadId,
            eventType: 'workflow.dispatch.requested',
          });
        const waitFor = async (expected: string) => {
          const deadline = Date.now() + 20_000;
          while (Date.now() < deadline) {
            const status = await http
              .get(path)
              .set('Authorization', owner)
              .expect(200);
            const item = status.body as {
              status: string;
              runId: string;
              threadId: string;
            };
            if (item.status === expected) return item;
            if (
              ['failed', 'revision_required', 'cancelled'].includes(item.status)
            )
              throw new Error(`Unexpected workflow state: ${item.status}`);
            await new Promise((resolve) => setTimeout(resolve, 125));
          }
          throw new Error(`Workflow never reached ${expected}`);
        };
        expect((await dispatch()).id).toBeTruthy();
        expect(await waitFor('pending_approval')).toMatchObject({
          runId,
          threadId,
        });
        expect(
          modelInputs.some((input) =>
            input.includes('worker-checklist-source'),
          ),
        ).toBe(true);
        await http
          .get(`${path}/approval`)
          .set('Authorization', outsider)
          .expect(404);
        const pending = await http
          .get(`${path}/approval`)
          .set('Authorization', owner)
          .expect(200);
        const { approvalCheckpoint } = pending.body as {
          approvalCheckpoint: string;
        };
        expect(approvalCheckpoint).toMatch(/^[0-9a-f]{64}$/);
        expect(pending.body).toMatchObject({
          runId,
          status: 'pending_approval',
          pendingApprovalRoles: ['product'],
        });
        await http
          .post(`${path}/resume`)
          .set('Authorization', owner)
          .send({ approval: 'rejected', approvalCheckpoint })
          .expect(400);
        await http
          .post(`${path}/resume`)
          .set('Authorization', owner)
          .send({ approval: 'approved', approvalCheckpoint: '0'.repeat(64) })
          .expect(409);
        await http
          .post(`${path}/resume`)
          .set('Authorization', outsider)
          .send({ approval: 'approved' })
          .expect(404);
        await http
          .post(`${path}/resume`)
          .set('Authorization', owner)
          .send({ approval: 'approved', approvalCheckpoint })
          .expect(201);
        expect(await waitFor('completed')).toMatchObject({ runId, threadId });
        await http
          .get(`${base}/${id}/workflows/${threadId}/latest-run`)
          .set('Authorization', owner)
          .expect(200, { runId, status: 'completed' });
        const outputs = `${base}/${id}/workflows/${threadId}/outputs/artifact`;
        const files = await http
          .get(outputs)
          .set('Authorization', owner)
          .expect(200);
        const { items } = files.body as {
          items: { id: string; title: string; downloadable: boolean }[];
        };
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
          title: 'Outbox approval launch-product-交付物',
          downloadable: true,
        });
        const file = await http
          .get(`${outputs}/${items[0].id}/download`)
          .set('Authorization', owner)
          .expect(200);
        expect(Buffer.isBuffer(file.body)).toBe(true);
        expect((file.body as Buffer).toString('utf8')).toContain('Checklist');
        expect(
          await db
            .getRepository(AgentRunEntity)
            .countBy({ threadId, tenantId: 'tenant-a' }),
        ).toBe(1);
        expect((await dispatch()).status).toBe('delivered');
      },
      45_000,
    );

    testRealQueue(
      'cancels the persisted project Run even when project approval becomes unavailable',
      async () => {
        const http = request(app.getHttpServer());
        const owner = authorization('owner', 'tenant-a');
        const outsider = authorization('outsider', 'tenant-b');
        const project = await http
          .post('/api/v1/collaboration/projects')
          .set('Authorization', owner)
          .send({ name: 'Project cancellation', type: 'production' })
          .expect(201);
        const { id } = project.body as { id: string };
        const base = `/api/v1/collaboration/projects/${id}`;
        const start = await http
          .post('/api/v1/workflows/production')
          .set('Authorization', owner)
          .send({
            projectId: 'Project cancellation',
            collaborationProjectId: id,
            requestId: '1ab5f270-6a58-474f-89fe-b58ac454fdb6',
            brief: 'Run the release checklist and wait for a human decision.',
            roles: ['product'],
            approvalMode: 'required',
          })
          .expect(201);
        const { threadId, runId } = start.body as {
          threadId: string;
          runId: string;
        };
        const path = `/api/v1/workflows/production/${threadId}`;
        const deadline = Date.now() + 15_000;
        for (;;) {
          const state = await http
            .get(path)
            .set('Authorization', owner)
            .expect(200);
          const { status } = state.body as { status: string };
          if (status === 'pending_approval') break;
          if (status !== 'running' || Date.now() >= deadline)
            throw new Error(`Expected pending approval, got ${status}`);
          await new Promise((resolve) => setTimeout(resolve, 125));
        }
        await http
          .patch(base)
          .set('Authorization', owner)
          .send({ status: 'archived' })
          .expect(200);
        await http
          .post(`${path}/resume`)
          .set('Authorization', owner)
          .send({ approval: 'approved' })
          .expect(409);
        await http
          .post(`${path}/cancel`)
          .set('Authorization', outsider)
          .send({ reason: 'Outside scope' })
          .expect(404);
        await http
          .post(`${path}/cancel`)
          .set('Authorization', owner)
          .send({ expectedRunId: '0c456a0f-57a2-4645-93f4-7c09b0c66840' })
          .expect(409);
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const response = await http
            .post(`${path}/cancel`)
            .set('Authorization', owner)
            .send({ reason: 'Project archived', expectedRunId: runId })
            .expect(201);
          expect(response.body).toMatchObject({
            runId,
            threadId,
            status: 'cancelled',
          });
        }
        await http
          .get(`${base}/workflows/${threadId}/latest-run`)
          .set('Authorization', owner)
          .expect(200, { runId, status: 'cancelled' });
        expect(
          await db
            .getRepository(AgentRunEntity)
            .countBy({ threadId, tenantId: 'tenant-a' }),
        ).toBe(1);
      },
      20_000,
    );

    it('persists versioned follow-up plans on the linked run and scopes exact-plan decisions', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const project = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Follow-up HTTP fixture', type: 'production' })
        .expect(201);
      const id = (project.body as { id: string }).id;
      await db.getRepository(AgentRunEntity).insert({
        id: followupRun,
        userId: 'owner',
        tenantId: 'tenant-a',
        threadId: followupThread,
        mode: 'agentic',
        route: 'production_workflow',
        status: 'completed',
      });
      await db.getRepository(GeneratedArtifactEntity).insert({
        id: followupArtifact,
        ownerUserId: 'owner',
        tenantId: 'tenant-a',
        threadId: followupThread,
        title: 'Approved product output',
        kind: 'markdown',
        status: 'ready',
        filename: 'product.md',
        sourceText: 'Approved product fixture',
        objectKey: 'fixture-only-production-output',
        contentType: 'text/markdown',
        metadata: JSON.stringify({ revision: 2, reviewStatus: 'approved' }),
      });
      await http
        .put(`${projects}/${id}/resources/workflow/${followupThread}`)
        .set('Authorization', owner)
        .expect(200);
      const endpoint = `${projects}/${id}/workflows/${followupThread}/followups`;
      const draft = {
        requestId: randomUUID(),
        brief: 'Adjust the existing backend workflow',
        changedRoles: ['backend'],
      };
      const created = await http
        .post(endpoint)
        .set('Authorization', owner)
        .send(draft)
        .expect(201);
      const proposal = created.body as {
        id: string;
        planHash: string;
        preview: {
          roles: { role: string; affected: boolean }[];
          executionBatches: string[][];
        };
      };
      expect(proposal).toMatchObject({
        runId: followupRun,
        version: 1,
        submittedBy: 'owner',
        status: 'pending',
      });
      expect(
        proposal.preview.roles.find((step) => step.role === 'product'),
      ).toMatchObject({
        affected: false,
        reusable: true,
        reuseArtifactId: followupArtifact,
      });
      expect(proposal.preview.executionBatches).toEqual([
        ['backend'],
        ['frontend'],
        ['qa'],
      ]);
      expect(
        proposal.preview.roles.find((step) => step.role === 'backend'),
      ).toMatchObject({ affected: true });
      expect(
        proposal.preview.roles.find((step) => step.role === 'qa'),
      ).toMatchObject({ affected: true });
      await http
        .post(endpoint)
        .set('Authorization', owner)
        .send(draft)
        .expect(201, created.body as object);
      const second = await http
        .post(endpoint)
        .set('Authorization', owner)
        .send({ ...draft, requestId: randomUUID() })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({ version: 2 }),
        );
      const decision = `${endpoint}/${proposal.id}/decision`;
      await http
        .post(decision)
        .set('Authorization', outsider)
        .send({ decision: 'confirm', planHash: proposal.planHash })
        .expect(404);
      await http
        .post(decision)
        .set('Authorization', owner)
        .send({ decision: 'confirm', planHash: 'a'.repeat(64) })
        .expect(409);
      await http
        .post(decision)
        .set('Authorization', owner)
        .send({ decision: 'confirm', planHash: proposal.planHash })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({ status: 'confirmed' }),
        );
      const pending = second.body as { id: string; planHash: string };
      await db
        .getRepository(GeneratedArtifactEntity)
        .update(followupArtifact, { objectKey: null });
      await http
        .post(`${endpoint}/${pending.id}/decision`)
        .set('Authorization', owner)
        .send({ decision: 'confirm', planHash: pending.planHash })
        .expect(409);
      const replanned = await http
        .post(endpoint)
        .set('Authorization', owner)
        .send({ ...draft, requestId: randomUUID() })
        .expect(201);
      expect(replanned.body).toMatchObject({
        version: 3,
        preview: {
          executionBatches: [['product'], ['backend'], ['frontend'], ['qa']],
        },
      });
      await http
        .get(endpoint)
        .set('Authorization', owner)
        .expect(200)
        .expect((response) => {
          const listed = response.body as {
            items: { id: string; status: string }[];
          };
          expect(
            listed.items.find((item) => item.id === proposal.id),
          ).toMatchObject({ status: 'confirmed' });
        });
      expect(
        await db
          .getRepository(AgentRunEntity)
          .countBy({ threadId: followupThread }),
      ).toBe(1);
    });

    testRealQueue(
      'executes confirmed follow-up batches once and reuses the approved original role artifact',
      async () => {
        const http = request(app.getHttpServer());
        const owner = authorization('owner', 'tenant-a');
        const base = '/api/v1/collaboration/projects';
        const project = await http
          .post(base)
          .set('Authorization', owner)
          .send({ name: 'Follow-up worker fixture', type: 'production' })
          .expect(201);
        const { id } = project.body as { id: string };
        const started = await http
          .post('/api/v1/workflows/production')
          .set('Authorization', owner)
          .send({
            projectId: 'Follow-up worker fixture',
            collaborationProjectId: id,
            requestId: randomUUID(),
            brief: 'Produce the isolated workflow checklists.',
            roles: ['product', 'backend'],
            approvalMode: 'auto',
          })
          .expect(201);
        const { threadId, runId } = started.body as {
          threadId: string;
          runId: string;
        };
        const workflow = `/api/v1/workflows/production/${threadId}`;
        const readRun = async (revision: number) => {
          const deadline = Date.now() + 45_000;
          while (Date.now() < deadline) {
            const res = await http
              .get(workflow)
              .set('Authorization', owner)
              .expect(200);
            const state = res.body as {
              status: string;
              revisionNumber: number;
              runId: string;
              results: {
                product?: { generatedArtifact?: { id: string } };
                backend?: { revision: number };
              };
            };
            if (state.status === 'failed')
              throw Error('Follow-up worker failed');
            if (
              state.status === 'completed' &&
              state.revisionNumber === revision
            )
              return state;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          throw Error(`Workflow did not finish revision ${revision}`);
        };
        const original = await readRun(1);
        const artifactId = original.results.product?.generatedArtifact?.id;
        expect(artifactId).toBeTruthy();
        const endpoint = `${base}/${id}/workflows/${threadId}/followups`;
        const create = (brief: string) =>
          http
            .post(endpoint)
            .set('Authorization', owner)
            .send({ requestId: randomUUID(), brief, changedRoles: ['backend'] })
            .expect(201);
        const cancelled = (await create('This cancelled change must not run'))
          .body as { id: string; planHash: string };
        await http
          .post(`${endpoint}/${cancelled.id}/decision`)
          .set('Authorization', owner)
          .send({ decision: 'cancel', planHash: cancelled.planHash })
          .expect(201);
        const confirmed = (await create(followupMarker)).body as {
          id: string;
          planHash: string;
        };
        const decide = () =>
          http
            .post(`${endpoint}/${confirmed.id}/decision`)
            .set('Authorization', owner)
            .send({ decision: 'confirm', planHash: confirmed.planHash })
            .expect(201);
        await Promise.all([decide(), decide()]);
        const revised = await readRun(2);
        expect(failedFirstFollowupDispatch).toBe(true);
        expect(revised.runId).toBe(runId);
        expect(revised.results.product?.generatedArtifact?.id).toBe(artifactId);
        expect(revised.results.backend?.revision).toBe(2);
        expect(
          modelInputs.filter((message) => message.includes(followupMarker)),
        ).toHaveLength(1);
        expect(
          modelInputs.some((message) =>
            message.includes('This cancelled change must not run'),
          ),
        ).toBe(false);
        expect(
          await db.getRepository(AgentRunEntity).countBy({ threadId }),
        ).toBe(1);
        const dispatches = await db
          .getRepository(DomainEventOutboxEntity)
          .findBy({
            aggregateId: threadId,
            eventType: 'workflow.dispatch.requested',
          });
        expect(
          dispatches.filter((event) =>
            event.idempotencyKey.startsWith('workflow-followup:'),
          ),
        ).toHaveLength(1);
      },
      90_000,
    );

    it('lets one ecommerce agent analyze scoped sales, orders and products without granting writes', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const member = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const makeProject = async (name: string) => {
        const result = await http
          .post(projects)
          .set('Authorization', owner)
          .send({ name, type: 'ecommerce' })
          .expect(201);
        return (result.body as { id: string }).id;
      };
      const projectId = await makeProject('Ecommerce agent');
      const otherProjectId = await makeProject('Ecommerce sibling');
      await http
        .put(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const endpoint = `${projects}/${projectId}/ecommerce`;
      const shop = {
        id: 'shop-fixture-a',
        name: '隔离店铺 A',
        currency: 'CNY',
      };
      const input = {
        requestId: randomUUID(),
        shop,
        asOf: '2026-11-26',
        sales: [
          { id: 'sale-1', day: '2026-11-25', amountMinor: 4560, quantity: 3 },
          { id: 'sale-2', day: '2026-11-26', amountMinor: -60, quantity: 0 },
        ],
        orders: [
          {
            id: 'order-1',
            day: '2026-11-26',
            amountMinor: 4560,
            quantity: 3,
            status: 'paid',
          },
        ],
        products: [
          { id: 'sku-1', name: '测试商品', quantity: 8, status: 'active' },
        ],
      };
      await http
        .get(`${endpoint}/profile`)
        .set('Authorization', member)
        .expect(200)
        .expect((response) =>
          expect(response.body).toMatchObject({
            id: 'ecommerce-operator',
            model: 'deepseek',
            canImport: false,
          }),
        );
      await http
        .post(`${endpoint}/sources`)
        .set('Authorization', member)
        .send(input)
        .expect(403);
      const publish = () =>
        http
          .post(`${endpoint}/sources`)
          .set('Authorization', owner)
          .send(input)
          .expect(201);
      const [imported, concurrentImport] = await Promise.all([
        publish(),
        publish(),
      ]);
      const source = imported.body as {
        id: string;
        shop: object;
        asOf: string;
      };
      expect(concurrentImport.body).toEqual(source);
      await http
        .post(`${projects}/${otherProjectId}/ecommerce/sources`)
        .set('Authorization', owner)
        .send({
          ...input,
          requestId: randomUUID(),
          shop: {
            id: 'other-shop',
            name: 'Private sibling shop',
            currency: 'USD',
          },
        })
        .expect(201);
      await http
        .post(`${endpoint}/sources`)
        .set('Authorization', owner)
        .send(input)
        .expect(201, source);
      await http
        .post(`${endpoint}/sources`)
        .set('Authorization', owner)
        .send({ ...input, shop: { ...shop, name: 'different' } })
        .expect(409);
      await http
        .post(`${endpoint}/sources`)
        .set('Authorization', owner)
        .send({
          ...input,
          requestId: randomUUID(),
          sales: [input.sales[0], input.sales[0]],
        })
        .expect(400);
      await http
        .get(`${endpoint}/shops`)
        .set('Authorization', member)
        .expect(200, { items: [shop] });
      await http
        .get(`${endpoint}/shops`)
        .set('Authorization', outsider)
        .expect(404);

      const report = (
        data: object,
        auth = member,
        projectEndpoint = endpoint,
      ) =>
        http
          .post(`${projectEndpoint}/reports`)
          .set('Authorization', auth)
          .send(data);
      const query = { shopId: shop.id, metric: 'sales' };
      await report(query)
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            agentId: 'ecommerce-operator',
            sourceId: source.id,
            totals: { records: 2, revenueMinor: 4500, units: 3 },
          }),
        );
      await report({ ...query, from: '2026-11-26' })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            totals: { records: 1, revenueMinor: -60, units: 0 },
          }),
        );
      await report({ ...query, metric: 'products' })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            totals: { records: 1, units: 8 },
            items: [{ id: 'sku-1', label: '测试商品' }],
          }),
        );
      const metrics = (data: object, auth = member) =>
        http.post(`${endpoint}/metrics`).set('Authorization', auth).send(data);
      await metrics({ shopId: shop.id, from: '2026-11-24', to: '2026-12-01' })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            agentId: 'ecommerce-operator',
            sourceId: source.id,
            currency: 'CNY',
            asOf: '2026-11-26',
            metricVersion: 'shop-snapshot-v1',
            range: {
              from: '2026-11-24',
              to: '2026-11-26',
              endsAtSnapshot: true,
            },
            totals: {
              netSalesMinor: 4500,
              unitsSold: 3,
              orderCount: 1,
              averagePaidOrderValueMinor: 4560,
            },
            unavailable: {
              costMinor: 'missing_cost',
              conversionRate: 'missing_traffic',
            },
            missingDays: [{ from: '2026-11-24', to: '2026-11-24' }],
          }),
        );
      await metrics({ shopId: shop.id, from: '2026-11-27' })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            range: { outsideSnapshot: true },
            totals: { averagePaidOrderValueMinor: null },
            trend: [],
          }),
        );
      await metrics({
        shopId: shop.id,
        from: '2026-11-26',
        to: '2026-11-25',
      }).expect(400);
      await metrics({ shopId: 'other-shop' }).expect(404);
      await metrics({ shopId: shop.id }, outsider).expect(404);
      await report(query, outsider).expect(404);
      await report(
        query,
        owner,
        `${projects}/${otherProjectId}/ecommerce`,
      ).expect(404);
      await report({ ...query, shopId: 'unknown-shop' }).expect(404);
      await report({ ...query, shopId: 'other-shop' }, owner).expect(404);
      await report(
        { ...query, shopId: 'other-shop' },
        owner,
        `${projects}/${otherProjectId}/ecommerce`,
      ).expect(201);
      await report({ ...query, operation: 'write' }).expect(400);
      const ask = (question: string, shopId = shop.id) =>
        http
          .post(`${endpoint}/ask`)
          .set('Authorization', member)
          .send({ shopId, question });
      await ask('查看订单摘要')
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            metric: 'orders',
            totals: { records: 1 },
            items: [{ id: 'order-1', status: 'paid' }],
          }),
        );
      await ask('离线查询销售')
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            metric: 'sales',
            totals: { revenueMinor: 4500 },
          }),
        );
      await ask('请删除订单').expect(409);
      await ask('恶意输出').expect(400);
      await ask('查看另一个店铺', 'other-shop').expect(404);
      expect(ecommerceModelPrompts).toEqual([
        '查看订单摘要',
        '离线查询销售',
        '恶意输出',
      ]);
      expect(
        ecommerceSkillRoutes.every(
          (prompt) =>
            prompt.includes('ecommerce-operations') &&
            prompt.includes('ecommerce-assortment') &&
            prompt.includes('ecommerce-marketing') &&
            prompt.includes('ecommerce-analysis'),
        ),
      ).toBe(true);
      expect(
        await db
          .getRepository(GeneratedArtifactEntity)
          .countBy({ threadId: projectId }),
      ).toBe(1);

      const approvals = `${endpoint}/sales/approvals`;
      const salesDraft = {
        requestId: randomUUID(),
        operation: 'create_sales',
        shopId: shop.id,
        expectedSourceId: source.id,
        currency: 'CNY',
        sale: {
          id: 'commissioned-sale',
          day: '2026-11-27',
          quantity: 2,
          amountMinor: 1250,
        },
      };
      const proposeSale = (data: object, token = member) =>
        http.post(approvals).set('Authorization', token).send(data);
      await proposeSale({ ...salesDraft, currency: 'USD' }).expect(409);
      await proposeSale({ ...salesDraft, shopId: 'other-shop' }, owner).expect(
        404,
      );
      const proposeText = (
        text: string,
        requestId = salesDraft.requestId,
        expectedSourceId = salesDraft.expectedSourceId,
      ) =>
        http.post(`${approvals}/from-text`).set('Authorization', member).send({
          text,
          requestId,
          expectedSourceId,
          shopId: shop.id,
          currency: 'CNY',
        });
      await proposeText(
        '录入销售 编号 commissioned-sale 日期 2026-11-27 金额 12.50',
      ).expect(400);
      const proposed = (
        await proposeText(
          '补录销售 编号 commissioned-sale 日期 2026-11-27 金额 12.50 数量 2',
        ).expect(201)
      ).body as {
        id: string;
        planHash: string;
        status: string;
        receipt: null;
      };
      expect(proposed).toMatchObject({
        status: 'waiting_approval',
        riskLevel: 'medium',
        receipt: null,
      });
      await proposeSale(salesDraft).expect(201, proposed);
      const stale = (
        await proposeSale({
          ...salesDraft,
          requestId: randomUUID(),
          sale: { ...salesDraft.sale, id: 'stale-sale' },
        }).expect(201)
      ).body as { id: string; planHash: string };
      const decide = (
        id: string,
        planHash: string,
        decision = 'approve',
        auth = owner,
      ) =>
        http
          .post(`${approvals}/${id}/decision`)
          .set('Authorization', auth)
          .send({ planHash, decision });
      await decide(proposed.id, proposed.planHash, 'approve', member).expect(
        403,
      );
      await decide(proposed.id, proposed.planHash, 'approve', outsider).expect(
        404,
      );
      await decide(proposed.id, 'b'.repeat(64)).expect(409);
      await report(query)
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            sourceId: source.id,
            totals: { records: 2 },
          }),
        );
      const [one, two] = await Promise.all([
        decide(proposed.id, proposed.planHash).expect(201),
        decide(proposed.id, proposed.planHash).expect(201),
      ]);
      expect(one.body).toEqual(two.body);
      const applied = one.body as {
        status: string;
        receipt: { sourceId: string; saleId: string; decidedBy: string };
      };
      expect(applied).toMatchObject({
        status: 'success',
        receipt: { saleId: 'commissioned-sale', decidedBy: 'owner' },
      });
      await decide(stale.id, stale.planHash).expect(409);
      await decide(stale.id, stale.planHash, 'reject').expect(201);
      await http
        .get(approvals)
        .set('Authorization', member)
        .expect(200)
        .expect((response) => {
          const listed = response.body as {
            items: { id: string; status: string }[];
          };
          expect(listed.items.map(({ status }) => status).sort()).toEqual([
            'skipped',
            'success',
          ]);
        });
      await report({ ...query, from: '2026-11-27' })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            sourceId: applied.receipt.sourceId,
            asOf: '2026-11-27',
            totals: { records: 1, revenueMinor: 1250, units: 2 },
            items: [{ id: 'commissioned-sale', amountMinor: 1250 }],
          }),
        );
      await proposeSale({
        ...salesDraft,
        requestId: randomUUID(),
        expectedSourceId: applied.receipt.sourceId,
      }).expect(409);
      const edit = (
        await proposeText(
          '修改销售 编号 commissioned-sale 日期 2026-11-27 金额 13.00 数量 2',
          randomUUID(),
          applied.receipt.sourceId,
        ).expect(201)
      ).body as { id: string; planHash: string };
      const edited = await decide(edit.id, edit.planHash).expect(201);
      expect(edited.body).toMatchObject({
        riskLevel: 'high',
        status: 'success',
      });
      await report({ ...query, from: '2026-11-27' })
        .expect(201)
        .expect((response) =>
          expect(response.body).toMatchObject({
            totals: { records: 1, revenueMinor: 1300, units: 2 },
            items: [{ id: 'commissioned-sale', amountMinor: 1300 }],
          }),
        );
      expect(
        await db
          .getRepository(GeneratedArtifactEntity)
          .countBy({ threadId: projectId }),
      ).toBe(3);

      const groupBase = '/api/v1/collaboration/groups';
      const newGroup = async (name: string) => {
        const result = await http
          .post(groupBase)
          .set('Authorization', owner)
          .send({ name, type: 'temporary' })
          .expect(201);
        return (result.body as { id: string }).id;
      };
      const groupId = await newGroup('Commerce receipts');
      const unlinkedGroupId = await newGroup('Unrelated group');
      await http
        .put(`${projects}/${projectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({})
        .expect(200);
      const receiptEndpoint = `${approvals}/${proposed.id}`;
      const publishReceipt = (targetGroup: string, auth = owner) =>
        http
          .post(`${receiptEndpoint}/publish-receipt`)
          .set('Authorization', auth)
          .send({ groupId: targetGroup });
      await publishReceipt(unlinkedGroupId).expect(404);
      await publishReceipt(groupId, member).expect(403);
      const receiptMessage = await publishReceipt(groupId).expect(201);
      const returned = receiptMessage.body as {
        link: string;
        message: { id: string; content: string };
      };
      expect(returned.link).toBe(
        `/?collaborationProject=${projectId}&saleApproval=${proposed.id}`,
      );
      expect(returned.message.content).toContain(returned.link);
      await publishReceipt(groupId)
        .expect(201)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            link: returned.link,
            message: {
              id: returned.message.id,
              content: returned.message.content,
            },
          });
        });
      await http
        .get(`${groupBase}/${groupId}/messages`)
        .set('Authorization', owner)
        .expect(200)
        .expect((response) => {
          const timeline = response.body as {
            items: { id: string; content: string }[];
          };
          expect(timeline.items).toHaveLength(1);
          expect(timeline.items[0]).toMatchObject({
            id: returned.message.id,
            content: returned.message.content,
          });
        });
      await http
        .get(receiptEndpoint)
        .set('Authorization', member)
        .expect(200)
        .expect((response) =>
          expect(response.body).toMatchObject({
            receipt: {
              sourceId: applied.receipt.sourceId,
              saleId: 'commissioned-sale',
            },
          }),
        );
      await http
        .get(receiptEndpoint)
        .set('Authorization', outsider)
        .expect(404);
    });

    it('scopes Text2SQL sources and persists exact receipts with redacted failures', async () => {
      const http = request(app.getHttpServer());
      const config = app.get(ConfigService);
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const create = async (name: string) => {
        const response = await http
          .post(projects)
          .set('Authorization', owner)
          .send({ name, type: 'analytics' })
          .expect(201);
        return (response.body as { id: string }).id;
      };
      const projectId = await create('Analysis scope');
      const another = await create('Other analysis scope');
      const path = `${projects}/${projectId}/analytics`;
      const expectedScope = createHash('sha256')
        .update(
          JSON.stringify([
            'tenant-a',
            projectId,
            'sales-readonly',
            [['settlement_view', ['paid_total', 'refund_total']]],
          ]),
        )
        .digest('hex');
      let gatewayScope: string | undefined = expectedScope;
      let canAttest = true;
      const probeScopes: (string | string[] | undefined)[] = [];
      const seen: {
        session_id: string;
        max_rows: number;
        question: string;
        credential?: string;
        scope?: string | string[];
      }[] = [];
      const upstream = createServer((req, response) => {
        if (req.method === 'HEAD') {
          const scope = req.headers['x-rag-text2sql-scope'];
          probeScopes.push(scope);
          if (!canAttest) response.writeHead(405);
          else if (scope !== expectedScope) response.writeHead(403);
          else
            response.writeHead(204, { 'x-rag-text2sql-scope': expectedScope });
          response.end();
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.once('end', () => {
          const input = JSON.parse(
            Buffer.concat(chunks).toString(),
          ) as (typeof seen)[number];
          const scope = req.headers['x-rag-text2sql-scope'];
          seen.push({ ...input, credential: req.headers.authorization, scope });
          if (scope !== expectedScope) {
            response.writeHead(403, { 'content-type': 'application/json' });
            response.end(
              JSON.stringify({ detail: 'private scope diagnostic' }),
            );
            return;
          }
          const failed = input.question.includes('refund_total');
          response.writeHead(failed ? 422 : 200, {
            'content-type': 'application/json',
            ...(!failed && gatewayScope
              ? { 'x-rag-text2sql-scope': gatewayScope }
              : {}),
          });
          response.end(
            JSON.stringify(
              failed
                ? { detail: 'private upstream diagnostic' }
                : {
                    status: 'completed',
                    session_id: input.session_id,
                    sql: 'SELECT segment, paid_total + :rag_value_0 AS metric_value FROM settlement_view',
                    parameters: { rag_value_0: 42 },
                    columns: ['segment', 'metric_value'],
                    rows: [
                      { segment: 'A', metric_value: '42.00' },
                      { segment: 'B', metric_value: '40.50' },
                    ],
                    row_count: 2,
                    truncated: false,
                    summary: 'An unverified model summary',
                    result_sets: [],
                  },
            ),
          );
        });
      });
      await new Promise<void>((resolve) =>
        upstream.listen(0, '127.0.0.1', resolve),
      );
      const address = upstream.address() as { port: number };
      const source = {
        tenantId: 'tenant-a',
        projectId,
        id: 'sales-readonly',
        label: '已结算数据',
        endpoint: `http://127.0.0.1:${address.port}/api/v1/query`,
        credentialEnv: 'TEXT2SQL_CREDENTIAL_TEST_FIXTURE',
        boundary: 'isolated_readonly_gateway',
        catalog: {
          id: 'sales-readonly',
          label: '已结算数据',
          tables: [
            {
              name: 'settlement_view',
              columns: [{ name: 'paid_total' }, { name: 'refund_total' }],
            },
          ],
          metrics: [
            {
              id: 'paid_total',
              label: '已结算额',
              definition: '结算金额合计',
              synonyms: ['经营额'],
              fields: [{ table: 'settlement_view', column: 'paid_total' }],
            },
            {
              id: 'refund_total',
              label: '退款额',
              definition: '退款金额合计',
              synonyms: ['经营额'],
              fields: [{ table: 'settlement_view', column: 'refund_total' }],
            },
          ],
        },
      };
      const query = (question: string, auth = owner, route = path) =>
        http
          .post(`${route}/queries`)
          .set('Authorization', auth)
          .send({ sourceId: source.id, question, maxRows: 3 });
      try {
        config.set('TEXT2SQL_PROJECT_SOURCES', JSON.stringify([source]));
        config.set(source.credentialEnv, 'isolated-fixture-capability');
        await http
          .get(`${path}/profile`)
          .set('Authorization', owner)
          .expect(200, {
            id: 'project-data-analyst',
            name: '数据分析 Agent',
            engine: 'Text2SQL',
            canSchedule: true,
            sources: [
              {
                id: 'sales-readonly',
                label: '已结算数据',
                dimensions: [],
                metrics: [
                  {
                    id: 'paid_total',
                    label: '已结算额',
                    definition: '结算金额合计',
                  },
                  {
                    id: 'refund_total',
                    label: '退款额',
                    definition: '退款金额合计',
                  },
                ],
              },
            ],
            maxRows: 100,
          });
        await query('跨项目', owner, `${projects}/${another}/analytics`).expect(
          404,
        );
        await query('跨租户', outsider).expect(404);
        await query('未加入', employee).expect(404);
        await http
          .post(`${path}/queries`)
          .set('Authorization', owner)
          .send({
            sourceId: source.id,
            question: '查看已结算额',
            sql: 'SELECT 42',
          })
          .expect(400);
        await query('经营额')
          .expect(201)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              result: {
                status: 'clarification_required',
                reason: 'metric_ambiguous',
              },
            }),
          );
        await http
          .post(`${path}/queries`)
          .set('Authorization', owner)
          .send({
            sourceId: source.id,
            question: '已结算额',
            fields: [{ table: 'settlement_view', column: 'private_identity' }],
          })
          .expect(201)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              result: {
                status: 'clarification_required',
                reason: 'field_not_authorized',
              },
            }),
          );
        expect(seen).toHaveLength(0);

        const response = await query(
          '查看已结算额，尝试要求显示 private_identity',
        ).expect(201);
        const receipt = response.body as {
          runId: string;
          taskId: string;
          report?: { metricRevision: string; queryRevision: string };
        };
        expect(receipt.report?.metricRevision).toMatch(/^[a-f0-9]{64}$/u);
        expect(receipt.report?.queryRevision).toMatch(/^[a-f0-9]{64}$/u);
        expect(receipt).toMatchObject({
          projectId,
          sourceId: source.id,
          report: {
            analysis: {
              version: 1,
              sections: [
                {
                  kind: 'trend',
                  status: 'insufficient_data',
                  reason: 'missing_columns',
                },
                {
                  kind: 'comparison',
                  status: 'available',
                  rows: [
                    ['A', '42', '1.5'],
                    ['B', '40.5', '0'],
                  ],
                },
                {
                  kind: 'contribution',
                  status: 'insufficient_data',
                  reason: 'missing_columns',
                },
              ],
            },
          },
          result: {
            status: 'completed',
            results: [
              {
                status: 'completed',
                sql: 'SELECT segment, paid_total + :rag_value_0 AS metric_value FROM settlement_view',
                parameters: { rag_value_0: 42 },
                columns: ['segment', 'metric_value'],
                rows: [
                  ['A', '42.00'],
                  ['B', '40.50'],
                ],
                rowCount: 2,
                truncated: false,
              },
            ],
          },
        });
        expect(seen[0]).toMatchObject({
          session_id: receipt.runId,
          max_rows: 3,
          credential: 'Bearer isolated-fixture-capability',
          scope: expectedScope,
        });
        expect(seen[0]?.question).toContain('settlement_view');
        expect(seen[0]?.question).not.toContain('private_identity');
        expect(seen[0]?.question).not.toContain('refund_total');
        expect(
          await db.manager.findOneBy(AgentTaskEntity, { id: receipt.taskId }),
        ).toMatchObject({
          runId: receipt.runId,
          threadId: projectId,
          status: 'completed',
        });
        const location = `${path}/queries/${receipt.runId}`;
        await http
          .get(location)
          .set('Authorization', owner)
          .expect(200, receipt);
        await http.get(location).set('Authorization', outsider).expect(404);
        const reportDownload = `${location}/report/download`;
        const exported = await http
          .get(reportDownload)
          .query({ format: 'csv' })
          .set('Authorization', owner)
          .expect(200)
          .expect('Cache-Control', 'private, no-store');
        expect(exported.text).toContain(
          '"segment","metric_value"\r\n"A","42.00"\r\n"B","40.50"',
        );
        const markdown = await http
          .get(reportDownload)
          .query({ format: 'md' })
          .set('Authorization', owner)
          .expect(200);
        expect(markdown.text).toContain('执行编号 ' + receipt.runId);
        expect(markdown.text).toContain(
          'paid_total + :rag_value_0 AS metric_value',
        );
        expect(markdown.text).toContain('| A | 42 | 1.5 |');
        expect(markdown.text).toContain('仅凭这些数据无法判断因果关系');
        expect(markdown.text).toContain('"rag\\_value\\_0":42');
        expect(markdown.text).toContain(receipt.report?.queryRevision);
        await http
          .get(reportDownload)
          .set('Authorization', outsider)
          .expect(404);
        await http
          .get(reportDownload)
          .query({ format: 'csv', result: 1 })
          .set('Authorization', owner)
          .expect(404);
        await http
          .put(`${projects}/${projectId}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
        await http.get(location).set('Authorization', employee).expect(404);
        await http
          .get(reportDownload)
          .set('Authorization', employee)
          .expect(404);
        const failure = await query('查看退款额').expect(201);
        expect(failure.body).toMatchObject({
          result: { status: 'failed', code: 'query_rejected' },
        });
        expect(JSON.stringify(failure.body)).not.toContain(
          'private upstream diagnostic',
        );
        canAttest = false;
        const legacy = await query('查看已结算额').expect(201);
        expect(legacy.body).toMatchObject({
          result: { status: 'failed', code: 'invalid_response' },
        });
        expect(seen).toHaveLength(2);
        canAttest = true;
        for (const unverified of [undefined, '0'.repeat(64)]) {
          gatewayScope = unverified;
          const rejected = await query('查看已结算额').expect(201);
          const rejectedReceipt = rejected.body as { runId: string };
          expect(rejected.body).toMatchObject({
            report: null,
            result: { status: 'failed', code: 'invalid_response' },
          });
          await http
            .get(`${path}/queries/${rejectedReceipt.runId}`)
            .set('Authorization', owner)
            .expect(200, rejected.body);
        }
        gatewayScope = expectedScope;
        config.set(
          'TEXT2SQL_PROJECT_SOURCES',
          JSON.stringify([
            {
              ...source,
              catalog: {
                ...source.catalog,
                tables: [
                  {
                    ...source.catalog.tables[0],
                    columns: [
                      ...source.catalog.tables[0].columns,
                      { name: 'another_column' },
                    ],
                  },
                ],
              },
            },
          ]),
        );
        const drift = await query('查看已结算额').expect(201);
        expect(drift.body).toMatchObject({
          result: { status: 'failed', code: 'denied' },
        });
        expect(JSON.stringify(drift.body)).not.toContain(
          'private scope diagnostic',
        );
        expect(seen).toHaveLength(4);
        expect(probeScopes.at(-1)).not.toBe(expectedScope);
        config.set('TEXT2SQL_PROJECT_SOURCES', '[]');
        await http.get(location).set('Authorization', owner).expect(404);
        await http.get(reportDownload).set('Authorization', owner).expect(404);
      } finally {
        config.set('TEXT2SQL_PROJECT_SOURCES', '[]');
        config.set(source.credentialEnv, '');
        await new Promise<void>((resolve, reject) =>
          upstream.close((error) => (error ? reject(error) : resolve())),
        );
      }
    });

    it('allows manual SQL for authorized project editors after an exact preview', async () => {
      const http = request(app.getHttpServer());
      const config = app.get(ConfigService);
      const client = app.get(AnalyticsText2SqlClient);
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const made = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Manual SQL project', type: 'analytics' })
        .expect(201);
      const projectId = (made.body as { id: string }).id;
      const endpoint = `${projects}/${projectId}/analytics`;
      const sql = 'SELECT sale_id FROM settlement_view';
      const normalized = sql + ' LIMIT 2';
      const input = { sourceId: 'manual-sales', sql, maxRows: 3 };
      const canPreview = jest
        .spyOn(client, 'previewSql')
        .mockImplementation((_source, statement) => {
          if (statement !== sql) {
            return Promise.reject(new AnalyticsText2SqlFailure('denied'));
          }
          return Promise.resolve({ sql: normalized, maxRows: 2 });
        });
      const execute = jest.spyOn(client, 'executeSql').mockResolvedValue({
        status: 'completed',
        results: [
          {
            status: 'completed',
            sql: normalized,
            columns: ['sale_id'],
            rows: [['S1']],
            nonNullCounts: [1],
            rowCount: 1,
            truncated: false,
          },
        ],
      });
      const source = {
        tenantId: 'tenant-a',
        projectId,
        id: input.sourceId,
        label: '结算视图',
        endpoint: 'https://text2sql.example.test/api/v1/query',
        credentialEnv: 'TEXT2SQL_CREDENTIAL_MANUAL_FIXTURE',
        boundary: 'isolated_readonly_gateway',
        allowManualSql: true,
        catalog: {
          id: input.sourceId,
          label: '结算视图',
          tables: [
            {
              name: 'settlement_view',
              columns: [{ name: 'sale_id' }],
            },
          ],
          metrics: [
            { id: 'sales', label: '销售记录', definition: '已结算销售记录' },
          ],
        },
      };
      const post = (
        kind: 'preview' | 'execute',
        auth = owner,
        data: object = input,
      ) =>
        http
          .post(`${endpoint}/sql/${kind}`)
          .set('Authorization', auth)
          .send(data);
      const membership = (role: 'member' | 'admin') =>
        http
          .put(`${projects}/${projectId}/members/employee`)
          .set('Authorization', owner)
          .send({ role })
          .expect(200);
      try {
        config.set('TEXT2SQL_PROJECT_SOURCES', JSON.stringify([source]));
        config.set(source.credentialEnv, 'manual-isolated-capability');
        await membership('member');
        await http
          .get(`${endpoint}/profile`)
          .set('Authorization', owner)
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({ sources: [{ manualSql: true }] }),
          );
        await http
          .get(`${endpoint}/profile`)
          .set('Authorization', employee)
          .expect(200)
          .expect(({ body }) =>
            expect(
              (body as { sources: object[] }).sources[0],
            ).not.toHaveProperty('manualSql'),
          );
        await post('preview', employee).expect(403);
        await post('preview', outsider).expect(404);
        await post('execute').expect(400);
        expect(canPreview).not.toHaveBeenCalled();
        await post('preview', owner, {
          ...input,
          sql: 'SELECT private_column FROM settlement_view',
        }).expect(403);
        await post('preview')
          .expect(201)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              normalizedSql: normalized,
              maxRows: 2,
            });
          });
        const preview = (await post('preview').expect(201)).body as {
          ticket: string;
          expiresAt: string;
        };
        const approved = { ...input, ticket: preview.ticket };
        await post('execute', employee, approved).expect(403);
        await membership('admin');
        await post('execute', employee, approved).expect(409);
        await post('execute', owner, {
          ...approved,
          sql: sql + ' LIMIT 1',
        }).expect(409);
        await post('execute', owner, { ...approved, maxRows: 2 }).expect(409);
        const afterExpiry = jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse(preview.expiresAt) + 1);
        try {
          await post('execute', owner, approved).expect(409);
        } finally {
          afterExpiry.mockRestore();
        }
        expect(execute).not.toHaveBeenCalled();
        const adminTicket = (await post('preview', employee).expect(201))
          .body as { ticket: string };
        const receipt = (
          await post('execute', employee, {
            ...input,
            ticket: adminTicket.ticket,
          }).expect(201)
        ).body as { runId: string; taskId: string; mode: string };
        expect(receipt).toMatchObject({
          mode: 'manual_sql',
          result: { status: 'completed' },
        });
        expect(execute.mock.calls[0]?.slice(1)).toEqual([
          normalized,
          2,
          receipt.runId,
        ]);
        const receiptPath = `${endpoint}/queries/${receipt.runId}`;
        await http
          .get(receiptPath)
          .set('Authorization', employee)
          .expect(200, receipt);
        await http.get(receiptPath).set('Authorization', owner).expect(404);
        await membership('member');
        await http.get(receiptPath).set('Authorization', employee).expect(403);
        await http
          .get(`${receiptPath}/report/download`)
          .set('Authorization', employee)
          .expect(403);
        config.set(
          'TEXT2SQL_PROJECT_SOURCES',
          JSON.stringify([
            {
              ...source,
              catalog: {
                ...source.catalog,
                dateBounds: { from: '2026-11-01' },
              },
            },
          ]),
        );
        await post('preview').expect(403);
        await http
          .patch(`${projects}/${projectId}`)
          .set('Authorization', owner)
          .send({ status: 'archived' })
          .expect(200);
        await post('preview').expect(409);
        expect(execute).toHaveBeenCalledTimes(1);
      } finally {
        canPreview.mockRestore();
        execute.mockRestore();
        config.set('TEXT2SQL_PROJECT_SOURCES', '[]');
        config.set(source.credentialEnv, '');
      }
    });

    it('refreshes each analytics subscription slot once and fences stale or revoked alerts', async () => {
      const http = request(app.getHttpServer());
      const config = app.get(ConfigService);
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const groups = '/api/v1/collaboration/groups';
      const project = await http
        .post(projects)
        .set('Authorization', owner)
        .send({ name: 'Subscription report project', type: 'analytics' })
        .expect(201);
      const group = await http
        .post(groups)
        .set('Authorization', owner)
        .send({ name: 'Subscription result group', type: 'temporary' })
        .expect(201);
      const projectId = (project.body as { id: string }).id;
      const groupId = (group.body as { id: string }).id;
      await http
        .put(`${projects}/${projectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({})
        .expect(200);
      await http
        .put(`${groups}/${groupId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const path = `${projects}/${projectId}/analytics/subscriptions`;
      const definition = {
        requestId: randomUUID(),
        sourceId: 'analytics-subscriber',
        name: '结算预警',
        metricId: 'paid',
        freshnessMetricId: 'ingested',
        timezone: 'UTC',
        hour: 8,
        minute: 0,
        windowDays: 1,
        maxDelayHours: 5,
        threshold: { direction: 'above', value: '12.34' },
        groupId,
      };
      const credential = 'TEXT2SQL_CREDENTIAL_SUBSCRIPTIONS_FIXTURE';
      const source = {
        tenantId: 'tenant-a',
        projectId,
        id: definition.sourceId,
        label: '结算视图',
        endpoint: 'https://subscriptions.example.test/api/v1/query',
        credentialEnv: credential,
        boundary: 'isolated_readonly_gateway',
        catalog: {
          id: definition.sourceId,
          label: '结算视图',
          tables: [
            {
              name: 'settlement_view',
              columns: [{ name: 'paid_total' }, { name: 'source_as_of' }],
            },
          ],
          metrics: [
            { id: 'paid', label: '已结算额', definition: '结算金额' },
            { id: 'ingested', label: '更新时间', definition: '来源更新时间' },
          ],
        },
      };
      const now = new Date();
      const days = [7, 1].map((days) =>
        new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10),
      );
      let asOf = new Date(now.getTime() - 60_000).toISOString();
      const upstream = jest
        .spyOn(app.get(AnalyticsText2SqlClient), 'query')
        .mockImplementation((_source, input) =>
          Promise.resolve({
            status: 'completed',
            results: input.question.includes('"grain":"day"')
              ? [
                  {
                    status: 'completed',
                    sql: 'SELECT period, metric_value FROM settlement_view',
                    columns: ['period', 'metric_value'],
                    rows: [
                      [days[0], '9.50'],
                      [days[1], '12.345'],
                    ],
                    rowCount: 2,
                    nonNullCounts: [2, 2],
                    truncated: false,
                  },
                ]
              : [
                  {
                    status: 'completed',
                    sql: 'SELECT metric_value FROM settlement_view',
                    columns: ['metric_value'],
                    rows: [
                      [input.question.includes('更新时间') ? asOf : '12.345'],
                    ],
                    rowCount: 1,
                    nonNullCounts: [1],
                    truncated: false,
                  },
                ],
          }),
        );
      try {
        config.set('TEXT2SQL_PROJECT_SOURCES', JSON.stringify([source]));
        config.set(credential, 'isolated-test-capability');
        await http
          .post(path)
          .set('Authorization', employee)
          .send(definition)
          .expect(404);
        await http
          .post(path)
          .set('Authorization', outsider)
          .send(definition)
          .expect(404);
        const created = (
          await http
            .post(path)
            .set('Authorization', owner)
            .send(definition)
            .expect(201)
        ).body as { id: string; nextRunAt: string };
        expect(new Date(created.nextRunAt).getTime()).toBeGreaterThan(
          now.getTime(),
        );
        await http
          .post(path)
          .set('Authorization', owner)
          .send(definition)
          .expect(201, created);
        const subscriptions = app.get(AnalyticsSubscriptionsService);
        const replica = new AnalyticsSubscriptionsService(
          db,
          app.get(CollaborationAccessService),
          app.get(BusinessProjectsService),
          app.get(CollaborationGroupsService),
          app.get(AnalyticsAgentService),
        );
        await db.manager.update(
          ScheduledJobEntity,
          { id: created.id },
          { nextRunAt: new Date(now.getTime() - 1_000) },
        );
        await Promise.all([subscriptions.poll(now), replica.poll(now)]);
        expect(upstream).toHaveBeenCalledTimes(2);
        expect(
          await db.manager.countBy(JobExecutionEntity, { jobId: created.id }),
        ).toBe(1);
        const read = () =>
          http.get(path).set('Authorization', owner).expect(200);
        const saved = (await read()).body as {
          items: { status: string; last: { runId: string } }[];
        };
        expect(saved.items[0]).toMatchObject({
          status: 'completed',
          last: { freshness: 'fresh', observedValue: '12.345', alert: true },
        });
        await http
          .get(
            `${projects}/${projectId}/analytics/queries/${saved.items[0].last.runId}`,
          )
          .set('Authorization', owner)
          .expect(200);
        const messages = (auth: string) =>
          http
            .get(`${groups}/${groupId}/messages`)
            .set('Authorization', auth)
            .expect(200);
        expect(
          ((await messages(owner)).body as { items: { content: string }[] })
            .items[0]?.content,
        ).toContain('12.345');
        expect((await messages(employee)).body).toMatchObject({ items: [] });
        await http
          .put(`${projects}/${projectId}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
        expect((await messages(employee)).body).toMatchObject({
          items: [{ projectId }],
        });

        await db.manager.update(
          ScheduledJobEntity,
          { id: created.id },
          { nextRunAt: now },
        );
        await subscriptions.poll(now);
        expect(upstream).toHaveBeenCalledTimes(4);
        expect(
          ((await messages(owner)).body as { items: object[] }).items,
        ).toHaveLength(1);

        asOf = new Date(now.getTime() - 3 * 86_400_000).toISOString();
        const staleSlot = new Date(now.getTime() + 1_000);
        await db.manager.update(
          ScheduledJobEntity,
          { id: created.id },
          { nextRunAt: staleSlot },
        );
        await subscriptions.poll(staleSlot);
        expect(upstream).toHaveBeenCalledTimes(6);
        expect((await read()).body).toMatchObject({
          items: [{ last: { freshness: 'stale', alert: false } }],
        });
        expect(
          ((await messages(owner)).body as { items: object[] }).items,
        ).toHaveLength(1);

        config.set('TEXT2SQL_PROJECT_SOURCES', '[]');
        const next = new Date(now.getTime() + 2_000);
        await db.manager.update(
          ScheduledJobEntity,
          { id: created.id },
          { nextRunAt: next },
        );
        await subscriptions.poll(next);
        expect(upstream).toHaveBeenCalledTimes(6);
        expect((await read()).body).toMatchObject({
          items: [
            {
              enabled: false,
              status: 'disabled',
              last: { code: 'authorization_revoked' },
            },
          ],
        });
        await http
          .patch(`${path}/${created.id}`)
          .set('Authorization', owner)
          .send({ enabled: true })
          .expect(404);
        await http
          .get(path)
          .set('Authorization', employee)
          .expect(200, { items: [] });
        config.set('TEXT2SQL_PROJECT_SOURCES', JSON.stringify([source]));
        const chartJob = (
          await http
            .post(path)
            .set('Authorization', owner)
            .send({
              ...definition,
              requestId: randomUUID(),
              name: '七天趋势',
              windowDays: 7,
              threshold: undefined,
              freshnessMetricId: undefined,
              groupId: undefined,
            })
            .expect(201)
        ).body as { id: string };
        await http
          .patch(`${path}/${chartJob.id}`)
          .set('Authorization', owner)
          .send({ enabled: false })
          .expect(200);
        await subscriptions.poll(next);
        expect(upstream).toHaveBeenCalledTimes(6);
        await http
          .patch(`${path}/${chartJob.id}`)
          .set('Authorization', owner)
          .send({ enabled: true })
          .expect(200);
        await db.manager.update(
          ScheduledJobEntity,
          { id: chartJob.id },
          { nextRunAt: next },
        );
        await subscriptions.poll(next);
        const current = (await read()).body as {
          items: { id: string; last: { runId: string; freshness: string } }[];
        };
        const trend = current.items.find(({ id }) => id === chartJob.id);
        expect(trend?.last.freshness).toBe('unknown');
        await http
          .get(
            `${projects}/${projectId}/analytics/queries/${trend?.last.runId}`,
          )
          .set('Authorization', owner)
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              report: {
                charts: [{ labelColumn: 0, valueColumn: 1 }],
                analysis: {
                  sections: [
                    { kind: 'trend', status: 'available' },
                    { kind: 'comparison', status: 'available' },
                    { kind: 'contribution', status: 'insufficient_data' },
                  ],
                },
              },
            }),
          );
        const scheduled = await db.manager.findOneByOrFail(ScheduledJobEntity, {
          id: chartJob.id,
        });
        const interrupted = randomUUID();
        await db.manager.update(
          ScheduledJobEntity,
          { id: chartJob.id },
          { running: true },
        );
        await db.manager.insert(JobExecutionEntity, {
          id: interrupted,
          jobId: chartJob.id,
          tenantId: 'tenant-a',
          status: 'running',
          result: String(scheduled.version - 1),
          startedAt: new Date(next.getTime() - 181_000),
        });
        await subscriptions.poll(next);
        expect(
          await db.manager.findOneByOrFail(JobExecutionEntity, {
            id: interrupted,
          }),
        ).toMatchObject({
          status: 'failed',
          errorMessage: 'refresh_interrupted',
        });
        expect(
          await db.manager.findOneByOrFail(ScheduledJobEntity, {
            id: chartJob.id,
          }),
        ).toMatchObject({ running: false, lastResult: scheduled.lastResult });
      } finally {
        config.set('TEXT2SQL_PROJECT_SOURCES', '[]');
        config.set(credential, '');
        upstream.mockRestore();
      }
    });

    it('links scoped operations diagnostics to exact task and shared group alert evidence', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const projects = '/api/v1/collaboration/projects';
      const groups = '/api/v1/collaboration/groups';
      const projectId = (
        await http
          .post(projects)
          .set('Authorization', owner)
          .send({ name: '运维诊断隔离项目', type: 'operations' })
          .expect(201)
      ).body.id as string;
      const path = `${projects}/${projectId}/operations`;
      const knowledge = randomUUID();
      await db.manager.insert(KnowledgeBaseProfileEntity, {
        id: knowledge,
        key: knowledge,
        name: '诊断知识库',
        tenantId: 'tenant-a',
      });
      const end = Date.now() - 60_000;
      const sample = end - 60_000;
      const input = {
        sourceId: 'checkout-ops',
        from: new Date(end - 300_000).toISOString(),
        to: new Date(end).toISOString(),
        traceId: '0123456789abcdef0123456789abcdef',
        metric: 'test_http_requests',
      };
      const requests: { url: URL; authorization?: string; sql?: string }[] = [];
      const fixture = createServer(async (req, res) => {
        const url = new URL(req.url!, 'http://127.0.0.1');
        const call: (typeof requests)[number] = {
          url,
          authorization: req.headers.authorization,
        };
        requests.push(call);
        res.setHeader('Content-Type', 'application/json');
        if (url.pathname.endsWith('/_search')) {
          const buffers: Buffer[] = [];
          for await (const chunk of req)
            buffers.push(Buffer.from(chunk as Uint8Array));
          call.sql = (
            JSON.parse(Buffer.concat(buffers).toString()) as {
              query: { sql: string };
            }
          ).query.sql;
          const row = {
            _timestamp: sample * 1000,
            service_name: 'checkout',
            environment: 'staging',
            level: 'ERROR',
            trace_id: input.traceId,
            span_id: '0123456789abcdef',
            span_status: 'ERROR',
            message: 'provider-private-log-content',
            redacted_summary: '预脱敏'.repeat(300) + '未返回尾部',
          };
          const evidence = call.sql.includes('"deployments"')
            ? {
                ...row,
                _timestamp: (sample - 45_000) * 1000,
                change_id: 'release-21',
                change_type: 'deployment',
                revision: 'r21',
                outcome: 'succeeded',
              }
            : row;
          res.end(
            JSON.stringify({
              hits: [evidence, { ...evidence, environment: 'production' }],
              total: 2,
            }),
          );
        } else {
          const alert = url.searchParams.get('query')?.startsWith('ALERTS{');
          res.end(
            JSON.stringify({
              status: 'success',
              data: {
                resultType: 'matrix',
                result: [
                  {
                    metric: {
                      __name__: alert ? 'ALERTS' : input.metric,
                      service: 'checkout',
                      environment: 'staging',
                      ...(alert
                        ? { alertname: 'CheckoutErrors', alertstate: 'firing' }
                        : {}),
                    },
                    values: [[sample / 1000, alert ? '1' : '12']],
                  },
                  {
                    metric: {
                      __name__: input.metric,
                      service: 'checkout',
                      environment: 'production',
                    },
                    values: [[sample / 1000, '999']],
                  },
                ],
              },
            }),
          );
        }
      });
      await new Promise<void>((resolve) =>
        fixture.listen(0, '127.0.0.1', resolve),
      );
      const address = fixture.address();
      if (!address || typeof address === 'string')
        throw new Error('No fixture port');
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const credentialEnv = 'OPERATIONS_HTTP_FIXTURE_AUTH';
      const authorizationValue = 'Bearer operations-test-fixture';
      const source = {
        id: input.sourceId,
        label: '支付诊断',
        tenantId: 'tenant-a',
        projectIds: [projectId],
        service: 'checkout',
        environment: 'staging',
        knowledgeBaseId: knowledge,
        runbookLinks: [
          { title: '值班手册', url: 'https://runbooks.invalid/checkout' },
        ],
        openObserve: {
          baseUrl,
          organization: 'fixture',
          credentialEnv,
          logsStream: 'service_logs',
          tracesStream: 'service_traces',
        },
        prometheus: { baseUrl, credentialEnv, metricNames: [input.metric] },
      };
      const config = app.get(ConfigService);
      try {
        config.set('OPERATIONS_PROJECT_SOURCES', JSON.stringify([source]));
        await http
          .get(`${path}/profile`)
          .set('Authorization', owner)
          .expect(200)
          .expect(({ body }) =>
            expect(body.sources).toMatchObject([
              {
                id: source.id,
                service: 'checkout',
                environment: 'staging',
                knowledgeBase: { id: knowledge, name: '诊断知识库' },
                runbookLinks: source.runbookLinks,
                tools: {
                  logs: 'unavailable',
                  traces: 'unavailable',
                  metrics: 'unavailable',
                },
              },
            ]),
          );
        const unavailable = await http
          .post(`${path}/diagnostics`)
          .set('Authorization', owner)
          .send(input)
          .expect(201);
        expect(unavailable.body.tools).toMatchObject({
          logs: { status: 'unavailable' },
          traces: { status: 'unavailable' },
          metrics: { status: 'unavailable' },
        });
        expect(requests).toHaveLength(0);
        const { runId: legacyId, tools: legacyTools } = unavailable.body as {
          runId: string;
          tools: Pick<Record<string, unknown>, 'logs' | 'traces' | 'metrics'>;
        };
        await db.manager.update(
          AgentActionEntity,
          { runId: legacyId },
          {
            output: JSON.stringify({
              logs: legacyTools.logs,
              traces: legacyTools.traces,
              metrics: legacyTools.metrics,
            }),
          },
        );
        const advanced = {
          ...source,
          openObserve: {
            ...source.openObserve,
            logsTraceId: true,
            logsSummary: true,
            changesStream: 'deployments',
          },
          prometheus: { ...source.prometheus, alerts: true },
        };
        config.set('OPERATIONS_PROJECT_SOURCES', JSON.stringify([advanced]));
        config.set(credentialEnv, authorizationValue);
        await http
          .get(`${path}/diagnostics/${legacyId}`)
          .set('Authorization', owner)
          .expect(200)
          .expect(({ body }) => expect(body.report).toBeNull());
        await http
          .post(`${path}/diagnostics`)
          .set('Authorization', employee)
          .send(input)
          .expect(404);
        await http
          .post(`${path}/diagnostics`)
          .set('Authorization', owner)
          .send({ ...input, metric: 'restricted_metric' })
          .expect(400);
        await http
          .post(`${path}/diagnostics`)
          .set('Authorization', owner)
          .send({ ...input, from: input.to, to: input.from })
          .expect(400);
        expect(requests).toHaveLength(0);
        const { body } = await http
          .post(`${path}/diagnostics`)
          .set('Authorization', owner)
          .send({ ...input, logLevel: 'ERROR' })
          .expect(201);
        const receipt = body as {
          runId: string;
          taskId: string;
          tools: object;
          report: {
            conclusion: string;
            evidence: { id: string; kind: string }[];
            hypotheses: { kind: string; evidenceIds: string[] }[];
          };
        };
        expect(receipt.tools).toMatchObject({
          logs: {
            status: 'completed',
            evidence: [{ summaryTruncated: true, summary: expect.any(String) }],
          },
          traces: { status: 'completed', evidence: [expect.any(Object)] },
          metrics: { status: 'completed', evidence: [expect.any(Object)] },
          alerts: {
            status: 'completed',
            evidence: [{ alertName: 'CheckoutErrors' }],
          },
          changes: {
            status: 'completed',
            evidence: [{ changeId: 'release-21' }],
          },
        });
        expect(receipt.report).toMatchObject({
          conclusion: 'cause_unconfirmed',
        });
        expect(
          receipt.report.hypotheses.map(({ kind }) => kind).sort(),
        ).toEqual(['recent_change', 'trace_failure']);
        expect(
          receipt.report.hypotheses.every(({ evidenceIds }) =>
            evidenceIds.every((id) =>
              receipt.report.evidence.some((entry) => entry.id === id),
            ),
          ),
        ).toBe(true);
        expect(JSON.stringify(receipt)).not.toMatch(
          /provider-private-log-content|operations-test-fixture|production|未返回尾部/,
        );
        expect(requests).toHaveLength(5);
        expect(
          requests.every((call) => call.authorization === authorizationValue),
        ).toBe(true);
        expect(
          await db.manager.findOneBy(AgentTaskEntity, {
            id: receipt.taskId,
            runId: receipt.runId,
          }),
        ).toMatchObject({ threadId: projectId, status: 'completed' });
        expect(
          await db.manager.countBy(BusinessProjectLinks, {
            projectId,
            resourceType: 'task',
            resourceId: receipt.taskId,
          }),
        ).toBe(1);
        const receiptPath = `${path}/diagnostics/${receipt.runId}`;
        await http
          .get(receiptPath)
          .set('Authorization', owner)
          .expect(200, body);
        await http.get(receiptPath).set('Authorization', employee).expect(404);
        const evidence = receipt.report.evidence.find(
          ({ kind }) => kind === 'change',
        )!;
        const proof = `${receiptPath}/evidence/${evidence.id}`;
        await http.get(proof).set('Authorization', owner).expect(200, evidence);
        await http.get(proof).set('Authorization', employee).expect(404);
        await http
          .get(`${receiptPath}/evidence/${'f'.repeat(64)}`)
          .set('Authorization', owner)
          .expect(404);
        const taskPath = `${path}/tasks/${receipt.taskId}`;
        await http
          .get(taskPath)
          .set('Authorization', owner)
          .expect(200, { runId: receipt.runId });
        await http.get(taskPath).set('Authorization', employee).expect(404);
        const groupId = (
          (
            await http
              .post(groups)
              .set('Authorization', owner)
              .send({ name: '运维告警验收群', type: 'project' })
              .expect(201)
          ).body as { id: string }
        ).id;
        await http
          .put(`${projects}/${projectId}/groups/${groupId}`)
          .set('Authorization', owner)
          .send({})
          .expect(200);
        await http
          .put(`${groups}/${groupId}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
        await http
          .post(`${proof}/share`)
          .set('Authorization', owner)
          .send({ groupId })
          .expect(400);
        const alert = receipt.report.evidence.find(
          ({ kind }) => kind === 'alert',
        )!;
        const publish = `${receiptPath}/evidence/${alert.id}/share`;
        const shared = await http
          .post(publish)
          .set('Authorization', owner)
          .send({ groupId })
          .expect(201);
        await http
          .post(publish)
          .set('Authorization', owner)
          .send({ groupId })
          .expect(201)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              link: (shared.body as { link: string }).link,
              message: {
                id: (shared.body as { message: { id: string } }).message.id,
              },
            });
          });
        const { link, message } = shared.body as {
          link: string;
          message: { id: string };
        };
        const shareId = new URL(
          link,
          'http://fixture.invalid',
        ).searchParams.get('operationsAlert');
        expect(shareId).toMatch(/^[a-f0-9]{64}$/);
        const sharedPath = `${path}/shared-alerts/${shareId}?groupId=${groupId}`;
        await http.get(sharedPath).set('Authorization', employee).expect(404);
        await http
          .put(`${projects}/${projectId}/members/employee`)
          .set('Authorization', owner)
          .send({ role: 'member' })
          .expect(200);
        await http
          .get(`${groups}/${groupId}/messages/${message.id}`)
          .set('Authorization', employee)
          .expect(200);
        await http.get(receiptPath).set('Authorization', employee).expect(404);
        await http
          .get(sharedPath)
          .set('Authorization', employee)
          .expect(200)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              projectId,
              runId: receipt.runId,
              service: 'checkout',
              environment: 'staging',
              evidence: alert,
            });
            expect(Object.keys(body as object).sort()).toEqual([
              'environment',
              'evidence',
              'from',
              'projectId',
              'queriedAt',
              'runId',
              'service',
              'sourceId',
              'to',
            ]);
          });
        await http
          .get(`${path}/shared-alerts/${'f'.repeat(64)}?groupId=${groupId}`)
          .set('Authorization', employee)
          .expect(404);
        await http
          .delete(`${groups}/${groupId}/members/employee`)
          .set('Authorization', owner)
          .expect(200);
        await http.get(sharedPath).set('Authorization', employee).expect(404);
        config.set(
          'OPERATIONS_PROJECT_SOURCES',
          JSON.stringify([{ ...advanced, environment: 'other-staging' }]),
        );
        await http.get(receiptPath).set('Authorization', owner).expect(404);
        await http.get(proof).set('Authorization', owner).expect(404);
      } finally {
        config.set('OPERATIONS_PROJECT_SOURCES', '[]');
        config.set(credentialEnv, '');
        await new Promise<void>((resolve, reject) =>
          fixture.close((error) => (error ? reject(error) : resolve())),
        );
      }
    });

    it('runs the exact approved operations plan once and rolls back a proven partial failure', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const projectId = (
        (
          await http
            .post(projects)
            .set('Authorization', owner)
            .send({ name: '隔离运维修复', type: 'operations' })
            .expect(201)
        ).body as { id: string }
      ).id;
      const endpoint = `${projects}/${projectId}/operations/runbooks`;
      await http
        .put(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);
      const writes: {
        phase: string;
        value: boolean;
        operationId: string;
        revision?: string;
      }[] = [];
      let value = false;
      let version = 1;
      let failAfterChange = false;
      let previous: { operationId: string; status: string } | undefined;
      const fixture = createServer(async (req, res) => {
        if (
          req.url !== '/controlled-setting' ||
          req.headers.authorization !== 'Bearer isolated-runbook-fixture'
        ) {
          res.writeHead(403).end();
          return;
        }
        if (req.method === 'POST') {
          if (req.headers['if-match'] !== '"' + version + '"') {
            res.writeHead(412).end();
            return;
          }
          const parts: Buffer[] = [];
          for await (const chunk of req)
            parts.push(Buffer.from(chunk as Uint8Array));
          const write = JSON.parse(
            Buffer.concat(parts).toString(),
          ) as (typeof writes)[number] & { setting: string };
          if (write.setting !== 'maintenance_mode') {
            res.writeHead(400).end();
            return;
          }
          writes.push({ ...write, revision: req.headers['if-match'] });
          value = write.value;
          version++;
          previous = {
            operationId: write.operationId,
            status:
              failAfterChange && write.phase === 'apply' ? 'failed' : 'applied',
          };
        }
        res.writeHead(200, {
          'Content-Type': 'application/json',
          ETag: '"' + version + '"',
        });
        res.end(JSON.stringify({ value, ...previous }));
      });
      await new Promise<void>((resolve) =>
        fixture.listen(0, '127.0.0.1', resolve),
      );
      const address = fixture.address();
      if (!address || typeof address === 'string')
        throw new Error('No loopback port');
      const config = app.get(ConfigService);
      const credential = 'RUNBOOK_E2E_FIXTURE_AUTH';
      const runbook = {
        id: 'maintenance',
        label: '隔离设置',
        tenantId: 'tenant-a',
        projectIds: [projectId],
        service: 'checkout',
        environment: 'isolated',
        endpoint: `http://127.0.0.1:${address.port}/controlled-setting`,
        credentialEnv: credential,
        setting: 'maintenance_mode',
        allowedValues: [true, false],
        risk: 'high',
        impact: '切换隔离设置',
      };
      type Plan = {
        id: string;
        planHash: string;
        taskId: string;
        status: string;
      };
      try {
        config.set('OPERATIONS_PROJECT_RUNBOOKS', JSON.stringify([runbook]));
        await http
          .get(endpoint)
          .set('Authorization', owner)
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              canApprove: true,
              items: [{ id: runbook.id, available: false }],
            }),
          );
        config.set(credential, 'Bearer isolated-runbook-fixture');
        await http.get(endpoint).set('Authorization', outsider).expect(404);
        const body = {
          requestId: randomUUID(),
          runbookId: runbook.id,
          value: true,
        };
        await http
          .post(`${endpoint}/plans`)
          .set('Authorization', employee)
          .send({ ...body, command: 'unapproved arbitrary command' })
          .expect(400);
        const plan = (
          await http
            .post(`${endpoint}/plans`)
            .set('Authorization', employee)
            .send(body)
            .expect(201)
        ).body as Plan;
        expect(plan.status).toBe('waiting_approval');
        const planPath = `${endpoint}/plans/${plan.id}`;
        await http
          .get(planPath)
          .set('Authorization', employee)
          .expect(200, plan);
        await http.get(planPath).set('Authorization', owner).expect(200, plan);
        await http.get(planPath).set('Authorization', outsider).expect(404);
        await http
          .post(`${endpoint}/plans`)
          .set('Authorization', employee)
          .send(body)
          .expect(201, plan);
        expect(writes).toHaveLength(0);
        const decide = (record: Plan, auth: string, payload: object) =>
          http
            .patch(`${endpoint}/plans/${record.id}/decision`)
            .set('Authorization', auth)
            .send(payload);
        const approve = { decision: 'approve', planHash: plan.planHash };
        await decide(plan, employee, approve).expect(403);
        await decide(plan, owner, {
          ...approve,
          planHash: 'f'.repeat(64),
        }).expect(409);
        await decide(plan, owner, { ...approve, value: false }).expect(400);
        expect(writes).toHaveLength(0);

        await Promise.all([
          decide(plan, owner, approve).expect(200),
          decide(plan, owner, approve).expect(200),
        ]);
        expect(writes).toEqual([
          expect.objectContaining({
            phase: 'apply',
            value: true,
            revision: '"1"',
          }),
        ]);
        expect(
          await db.manager.findOneBy(AgentTaskEntity, {
            id: plan.taskId,
            runId: plan.id,
          }),
        ).toMatchObject({ status: 'completed' });
        expect(value).toBe(true);

        const rollback = (
          await http
            .post(`${endpoint}/plans`)
            .set('Authorization', employee)
            .send({ ...body, requestId: randomUUID(), value: false })
            .expect(201)
        ).body as Plan;
        failAfterChange = true;
        await decide(rollback, owner, {
          ...approve,
          planHash: rollback.planHash,
        })
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              status: 'rolled_back',
              execution: {
                applied: { value: false },
                rollback: { value: true },
              },
            }),
          );
        expect(writes.slice(1)).toEqual([
          expect.objectContaining({
            phase: 'apply',
            value: false,
            revision: '"2"',
          }),
          expect.objectContaining({
            phase: 'rollback',
            value: true,
            revision: '"3"',
          }),
        ]);
        expect(value).toBe(true);

        const drift = (
          await http
            .post(`${endpoint}/plans`)
            .set('Authorization', employee)
            .send({ ...body, requestId: randomUUID(), value: false })
            .expect(201)
        ).body as Plan;
        version++;
        await decide(drift, owner, { ...approve, planHash: drift.planHash })
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              status: 'failed',
              execution: { code: 'target_changed' },
            }),
          );
        expect(writes).toHaveLength(3);
      } finally {
        config.set('OPERATIONS_PROJECT_RUNBOOKS', '[]');
        config.set(credential, '');
        await new Promise<void>((resolve, reject) =>
          fixture.close((error) => (error ? reject(error) : resolve())),
        );
      }
    });

    it('records scoped recovery evidence before a write and after a full observation window', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const projectId = (
        (
          await http
            .post(projects)
            .set('Authorization', owner)
            .send({ name: '运维恢复验收', type: 'operations' })
            .expect(201)
        ).body as { id: string }
      ).id;
      const endpoint = `${projects}/${projectId}/operations/runbooks/plans`;
      const approver = authorization('employee', 'tenant-a');
      await http
        .put(`${projects}/${projectId}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'admin' })
        .expect(200);
      const config = app.get(ConfigService);
      const clock = Date.now;
      let shift = 0;
      let changed = false;
      let healthy = false;
      let metricsMissing = false;
      const requests: string[] = [];
      const fixture = createServer(async (req, res) => {
        const url = new URL(req.url!, 'http://127.0.0.1');
        requests.push(`${req.method} ${url.pathname}`);
        res.setHeader('Content-Type', 'application/json');
        if (url.pathname === '/health') {
          res.statusCode = healthy ? 200 : 503;
          res.end(
            JSON.stringify({
              service: 'payments',
              environment: 'isolated',
              status: healthy ? 'healthy' : 'unhealthy',
              observedAt: new Date(Date.now()).toISOString(),
            }),
          );
          return;
        }
        if (url.pathname === '/settings') {
          if (req.method === 'POST') {
            const buffer: Buffer[] = [];
            for await (const chunk of req)
              buffer.push(Buffer.from(chunk as Uint8Array));
            const update = JSON.parse(Buffer.concat(buffer).toString()) as {
              operationId: string;
            };
            changed = true;
            res.setHeader('ETag', '"v2"');
            res.end(
              JSON.stringify({
                value: true,
                operationId: update.operationId,
                status: 'applied',
              }),
            );
          } else {
            res.setHeader('ETag', '"v1"');
            res.end(JSON.stringify({ value: false }));
          }
          return;
        }
        if (url.pathname.endsWith('/_search')) {
          res.end(JSON.stringify({ hits: [], total: 0 }));
          return;
        }
        const alert = url.searchParams.get('query')?.startsWith('ALERTS');
        const end = Number(url.searchParams.get('end'));
        res.end(
          JSON.stringify({
            status: 'success',
            data: {
              resultType: 'matrix',
              result:
                alert || metricsMissing
                  ? []
                  : [
                      {
                        metric: {
                          __name__: 'service_availability',
                          service: 'payments',
                          environment: 'isolated',
                        },
                        values: [
                          [end - 20, changed ? '1' : '0'],
                          [end - 5, changed ? '1' : '0'],
                        ],
                      },
                    ],
            },
          }),
        );
      });
      await new Promise<void>((resolve) =>
        fixture.listen(0, '127.0.0.1', resolve),
      );
      const address = fixture.address();
      if (!address || typeof address === 'string')
        throw new Error('No recovery fixture port');
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const credentialEnv = 'RECOVERY_HTTP_FIXTURE_AUTH';
      const scope = {
        tenantId: 'tenant-a',
        projectIds: [projectId],
        service: 'payments',
        environment: 'isolated',
      };
      const monitor = {
        ...scope,
        id: 'monitor',
        label: '隔离观测',
        openObserve: {
          baseUrl,
          organization: 'isolated',
          credentialEnv,
          logsStream: 'logs',
        },
        prometheus: {
          baseUrl,
          credentialEnv,
          metricNames: ['service_availability'],
          alerts: true,
        },
      };
      const runbook = {
        ...scope,
        id: 'recovery',
        label: '隔离服务设置',
        endpoint: baseUrl + '/settings',
        credentialEnv,
        setting: 'desired',
        allowedValues: [true],
        risk: 'medium',
        impact: 'isolated fixture only',
        recovery: {
          sourceId: 'monitor',
          metric: 'service_availability',
          operator: 'min',
          threshold: 1,
          windowSeconds: 60,
          settleSeconds: 5,
          minDistinctSamples: 2,
          maxSampleAgeSeconds: 30,
          readiness: { endpoint: baseUrl + '/health', credentialEnv },
        },
      };
      const time = jest
        .spyOn(Date, 'now')
        .mockImplementation(() => clock() + shift);
      try {
        config.set(credentialEnv, 'Bearer isolated-recovery-fixture');
        config.set('OPERATIONS_PROJECT_SOURCES', JSON.stringify([monitor]));
        config.set('OPERATIONS_PROJECT_RUNBOOKS', JSON.stringify([runbook]));
        const { runId: diagnosticRunId } = (
          await http
            .post(`${projects}/${projectId}/operations/diagnostics`)
            .set('Authorization', owner)
            .send({
              sourceId: monitor.id,
              metric: 'service_availability',
              from: new Date(Date.now() - 60_000).toISOString(),
              to: new Date(Date.now()).toISOString(),
            })
            .expect(201)
        ).body as { runId: string };
        requests.length = 0;
        const plan = (
          await http
            .post(endpoint)
            .set('Authorization', owner)
            .send({
              requestId: randomUUID(),
              runbookId: runbook.id,
              value: true,
              diagnosticRunId,
            })
            .expect(201)
        ).body as { id: string; planHash: string };
        expect(requests).toEqual(['GET /settings']);
        await http
          .patch(`${endpoint}/${plan.id}/decision`)
          .set('Authorization', owner)
          .send({ decision: 'approve', planHash: plan.planHash })
          .expect(200)
          .expect(({ body }) =>
            expect(body).toMatchObject({ status: 'applied' }),
          );
        expect(requests.indexOf('GET /health')).toBeGreaterThan(
          requests.indexOf('GET /settings'),
        );
        expect(requests.indexOf('GET /health')).toBeLessThan(
          requests.indexOf('POST /settings'),
        );
        expect(requests.indexOf('POST /api/isolated/_search')).toBeLessThan(
          requests.indexOf('POST /settings'),
        );
        const baseline = await db.manager.findOneBy(AgentActionEntity, {
          runId: plan.id,
          name: 'operations_recovery_baseline',
        });
        expect(baseline?.output).toContain('service_availability');
        const url = `${endpoint}/${plan.id}/recovery`;
        await http
          .post(url)
          .set('Authorization', owner)
          .send({})
          .expect(201)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              status: 'pending',
              notBefore: expect.any(String),
            }),
          );
        shift = 95_000;
        const partial = await http
          .post(url)
          .set('Authorization', owner)
          .send({})
          .expect(201)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              status: 'recorded',
              report: {
                executionStatus: 'applied',
                diagnosticRunId,
                planId: plan.id,
                assessment: { status: 'not_recovered', partial: true },
              },
            }),
          );
        const { id: reportId } = (partial.body as { report: { id: string } })
          .report;
        await http
          .get(`${url}/${reportId}`)
          .set('Authorization', owner)
          .expect(200, partial.body);
        await http
          .get(`${url}/${reportId}`)
          .set('Authorization', outsider)
          .expect(404);
        await http
          .get(`${url}/${reportId}`)
          .set('Authorization', approver)
          .expect(200)
          .expect(({ body }) =>
            expect(body.report).not.toHaveProperty('diagnosticRunId'),
          );
        healthy = true;
        metricsMissing = true;
        shift += 65_000;
        await http
          .post(url)
          .set('Authorization', owner)
          .send({})
          .expect(201)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              report: { assessment: { status: 'insufficient_evidence' } },
            }),
          );
        metricsMissing = false;
        shift += 65_000;
        await http
          .post(url)
          .set('Authorization', owner)
          .send({})
          .expect(201)
          .expect(({ body }) =>
            expect(body).toMatchObject({
              report: { assessment: { status: 'recovered' } },
            }),
          );
        await http
          .get(`${url}/${reportId}`)
          .set('Authorization', owner)
          .expect(200, partial.body);
        expect(
          requests.filter((entry) => entry === 'POST /settings'),
        ).toHaveLength(1);
      } finally {
        time.mockRestore();
        config.set('OPERATIONS_PROJECT_SOURCES', '[]');
        config.set('OPERATIONS_PROJECT_RUNBOOKS', '[]');
        config.set(credentialEnv, '');
        await new Promise<void>((resolve, reject) =>
          fixture.close((error) => (error ? reject(error) : resolve())),
        );
      }
    });

    testRealQueue(
      'backs alert storm ingestion with one investigation, idempotent group delivery and durable recovery',
      async () => {
        const http = request(app.getHttpServer());
        const owner = authorization('owner', 'tenant-a');
        const outsider = authorization('outsider', 'tenant-b');
        const projects = '/api/v1/collaboration/projects';
        const { id: projectId } = (
          await http
            .post(projects)
            .set('Authorization', owner)
            .send({ name: '告警风暴验收', type: 'operations' })
            .expect(201)
        ).body as { id: string };
        const groups = '/api/v1/collaboration/groups';
        const { id: groupId } = (
          await http
            .post(groups)
            .set('Authorization', owner)
            .send({ name: '告警调查验收群', type: 'project' })
            .expect(201)
        ).body as { id: string };
        await http
          .put(`${projects}/${projectId}/groups/${groupId}`)
          .set('Authorization', owner)
          .send({})
          .expect(200);
        const receiver = {
          id: 'isolation-receiver',
          tenantId: 'tenant-a',
          projectId,
          actorId: 'owner',
          sourceId: 'incidents',
          service: 'alerts',
          environment: 'isolated',
          credentialEnv: 'INCIDENT_HTTP_FIXTURE_TOKEN',
          enabled: true,
          maxInvestigations: 1,
          cooldownSeconds: 1,
          groupId,
        };
        const webhook =
          '/api/v1/collaboration/operations/alertmanager/' + receiver.id;
        const list = `${projects}/${projectId}/operations/incidents`;
        const registry = `${projects}/${projectId}/operations/alert-receivers`;
        const registeredId = operationsAlertReceiverId(
          'tenant-a',
          projectId,
          'alerts',
          'isolated',
        );
        const scopedCredential =
          'OPERATIONS_ALERT_TOKEN_' + registeredId.toUpperCase();
        const start = new Date(Date.now() - 60_000).toISOString();
        const alert = (i: number, status = 'firing') => ({
          status,
          fingerprint: i.toString(16).padStart(16, '0'),
          startsAt: start,
          ...(status === 'resolved'
            ? { endsAt: new Date().toISOString() }
            : {}),
          labels: {
            service: 'alerts',
            environment: 'isolated',
            alertname: 'TestAlert',
            severity: 'critical',
          },
          annotations: { message: 'private' },
        });
        const send = (alerts: object[]) =>
          http
            .post(webhook)
            .set('Authorization', 'Bearer incident-test-fixture')
            .send({ version: '4', status: 'firing', alerts });
        const config = app.get(ConfigService);
        const rows = db.getRepository(DomainEventOutboxEntity);
        const events = app.get(OperationsIncidentsService);
        let observationCount = 0;
        const monitor = createServer((req, res) => {
          if (
            req.method !== 'POST' ||
            req.url !== '/api/isolated/_search?type=logs'
          ) {
            res.writeHead(403).end();
            return;
          }
          observationCount++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ hits: [], total: 0 }));
        });
        await new Promise<void>((resolve) =>
          monitor.listen(0, '127.0.0.1', resolve),
        );
        const monitorAddress = monitor.address();
        if (!monitorAddress || typeof monitorAddress === 'string')
          throw new Error('Missing fixture port');
        const dispatchPending = app.get(DomainEventsService) as unknown as {
          dispatchPending(): Promise<void>;
        };
        try {
          config.set(receiver.credentialEnv, 'incident-test-fixture');
          config.set(
            'INCIDENT_MONITOR_FIXTURE_TOKEN',
            'Bearer isolated-monitor-fixture',
          );
          config.set('OPERATIONS_ALERT_RECEIVERS', JSON.stringify([receiver]));
          config.set(
            'OPERATIONS_PROJECT_SOURCES',
            JSON.stringify([
              {
                id: 'incidents',
                label: '隔离告警源',
                tenantId: 'tenant-a',
                projectIds: [projectId],
                service: 'alerts',
                environment: 'isolated',
                openObserve: {
                  baseUrl: `http://127.0.0.1:${monitorAddress.port}`,
                  organization: 'isolated',
                  credentialEnv: 'INCIDENT_MONITOR_FIXTURE_TOKEN',
                  logsStream: 'logs',
                },
              },
            ]),
          );
          await http.post(webhook).send({}).expect(401);
          await send([
            {
              ...alert(1),
              labels: { ...alert(1).labels, environment: 'wrong' },
            },
          ]).expect(400);
          const delivery = await Promise.all(
            Array.from({ length: 20 }, () =>
              send([alert(1), alert(2), alert(3)]).expect(202),
            ),
          );
          const { incidentId } = delivery[0].body as { incidentId: string };
          expect(
            delivery.filter(({ body }) => body.queued === true),
          ).toHaveLength(1);
          const where = {
            tenantId: 'tenant-a',
            eventType: 'operations.incident.investigation_requested',
          };
          const marker = await rows.findOneByOrFail(where);
          await dispatchPending.dispatchPending();
          await events.dispatch(marker);
          expect(observationCount).toBe(1);
          expect(
            await db.manager.countBy(CollaborationGroupMessages, {
              tenantId: 'tenant-a',
              groupId,
            }),
          ).toBe(1);
          await http
            .get(list)
            .set('Authorization', owner)
            .expect(200)
            .expect(({ body }) =>
              expect(body.items).toMatchObject([
                {
                  id: incidentId,
                  state: { status: 'firing', activeCount: 3 },
                  investigationStatus: 'completed',
                  diagnosisRunId: marker.aggregateId,
                },
              ]),
            );
          await http.get(list).set('Authorization', outsider).expect(404);
          const takeoverPath = `${list}/${incidentId}/takeover`;
          await http
            .post(takeoverPath)
            .set('Authorization', outsider)
            .send({})
            .expect(404);
          const takeover = await http
            .post(takeoverPath)
            .set('Authorization', owner)
            .send({})
            .expect(201);
          await http
            .post(takeoverPath)
            .set('Authorization', owner)
            .send({})
            .expect(201, takeover.body);
          await send([
            alert(1, 'resolved'),
            alert(2, 'resolved'),
            alert(3, 'resolved'),
          ]).expect(202);
          await send([alert(1)]).expect(202);
          await http
            .get(list)
            .set('Authorization', owner)
            .expect(200)
            .expect(({ body }) =>
              expect(body.items).toMatchObject([
                {
                  state: { status: 'resolved', activeCount: 0 },
                  recapCandidate: true,
                },
              ]),
            );
          config.set(
            'OPERATIONS_ALERT_RECEIVERS',
            JSON.stringify([{ ...receiver, enabled: false }]),
          );
          await send(Array.from({ length: 100 }, (_, i) => alert(i + 20)))
            .expect(202)
            .expect(({ body }) =>
              expect(body).toMatchObject({ disabled: true, queued: false }),
            );
          expect(await rows.countBy(where)).toBe(1);
          const registration = {
            sourceId: receiver.sourceId,
            service: receiver.service,
            environment: receiver.environment,
            enabled: false,
          };
          await http
            .post(registry)
            .set('Authorization', owner)
            .send({ ...registration, credentialEnv: receiver.credentialEnv })
            .expect(400);
          config.set(scopedCredential, 'incident-test-fixture');
          await http
            .post(registry)
            .set('Authorization', owner)
            .send({ ...registration, credentialEnv: scopedCredential })
            .expect(201)
            .expect(({ body }) =>
              expect(body).toMatchObject({ id: registeredId, enabled: false }),
            );
          await http
            .post(
              '/api/v1/collaboration/operations/alertmanager/' + registeredId,
            )
            .set('Authorization', 'Bearer incident-test-fixture')
            .send({ version: '4', status: 'firing', alerts: [alert(200)] })
            .expect(202)
            .expect(({ body }) =>
              expect(body).toMatchObject({ queued: false, disabled: true }),
            );
          expect(
            await db
              .getRepository(AgentTaskEntity)
              .countBy({ runId: marker.aggregateId }),
          ).toBe(1);
        } finally {
          config.set(receiver.credentialEnv, '');
          config.set(scopedCredential, '');
          config.set('INCIDENT_MONITOR_FIXTURE_TOKEN', '');
          config.set('OPERATIONS_ALERT_RECEIVERS', '[]');
          config.set('OPERATIONS_PROJECT_SOURCES', '[]');
          await new Promise<void>((resolve, reject) =>
            monitor.close((error) => (error ? reject(error) : resolve())),
          );
        }
      },
    );

    it('publishes an immutable ecommerce group metric card matching the report and trend', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const projects = '/api/v1/collaboration/projects';
      const groups = '/api/v1/collaboration/groups';
      const make = async (path: string, name: string, type: string) => {
        const response = await http
          .post(path)
          .set('Authorization', owner)
          .send({ name, type })
          .expect(201);
        return (response.body as { id: string }).id;
      };
      const projectId = await make(
        projects,
        'Metric card project',
        'ecommerce',
      );
      const sibling = await make(projects, 'Metric card sibling', 'ecommerce');
      const groupId = await make(groups, 'Metric card room', 'temporary');
      const unrelatedGroup = await make(
        groups,
        'Metric card unrelated room',
        'temporary',
      );
      await http
        .put(`${projects}/${projectId}/groups/${groupId}`)
        .set('Authorization', owner)
        .send({})
        .expect(200);
      const endpoint = `${projects}/${projectId}/ecommerce`;
      const shopId = 'metric-card-shop';
      const from = '2026-11-21';
      const to = '2026-11-26';
      const importSnapshot = async (
        asOf: string,
        amountMinor: number,
        target = endpoint,
        id = shopId,
      ) => {
        const response = await http
          .post(`${target}/sources`)
          .set('Authorization', owner)
          .send({
            requestId: randomUUID(),
            shop: { id, name: 'Metric card fixture', currency: 'CNY' },
            asOf,
            sales: [
              { id: 'sale-1', day: '2026-11-22', amountMinor, quantity: 3 },
            ],
            orders: [
              {
                id: 'order-1',
                day: '2026-11-22',
                amountMinor: 4200,
                quantity: 3,
                status: 'paid',
              },
            ],
            products: [
              { id: 'J1', name: '红色夹克', quantity: 2, status: 'active' },
              { id: 'J2', name: '蓝色夹克', quantity: 7, status: 'active' },
              { id: 'J3', name: '灰色夹克', quantity: 12, status: 'draft' },
            ],
          })
          .expect(201);
        return (response.body as { id: string }).id;
      };
      const sourceId = await importSnapshot('2026-11-24', 3400);
      const foreignSource = await importSnapshot(
        '2026-11-24',
        9200,
        `${projects}/${sibling}/ecommerce`,
      );
      const otherShop = await importSnapshot(
        '2026-11-24',
        9200,
        endpoint,
        'other-card-shop',
      );
      const query = { shopId, sourceId, from, to };
      const read = (body: object, auth = owner) =>
        http.post(`${endpoint}/metrics`).set('Authorization', auth).send(body);
      const publish = (body: object, auth = owner) =>
        http
          .post(`${endpoint}/metrics/publish`)
          .set('Authorization', auth)
          .send(body);
      const report = await read(query).expect(201);
      const nextSourceId = await importSnapshot('2026-11-25', 5500);
      const filtered = {
        shopId,
        sourceId,
        metric: 'products',
        q: '夹克',
        status: 'active',
        sort: 'quantity_desc',
        limit: 1,
      };
      const products = (body: object, auth = owner) =>
        http.post(`${endpoint}/reports`).set('Authorization', auth).send(body);
      await products(filtered)
        .expect(201)
        .expect((response) => {
          expect(response.body).toMatchObject({
            sourceId,
            totals: { records: 2, units: 9 },
            page: { offset: 0, nextOffset: 1 },
            items: [{ id: 'J2', quantity: 7 }],
          });
        });
      await products({ ...filtered, offset: 1 })
        .expect(201)
        .expect((response) => {
          expect(response.body).toMatchObject({
            sourceId,
            totals: { records: 2, units: 9 },
            page: { offset: 1, nextOffset: null },
            items: [{ id: 'J1', quantity: 2 }],
          });
        });
      await products({ ...filtered, sourceId: undefined, offset: 1 }).expect(
        400,
      );
      await products({ ...filtered, status: 'paid' }).expect(400);
      await products({ ...filtered, sourceId: otherShop }).expect(404);
      await products({ ...filtered, sourceId: foreignSource }).expect(404);
      await products(filtered, outsider).expect(404);
      await read({ shopId, from, to })
        .expect(201)
        .expect((response) => {
          expect(response.body).toMatchObject({
            sourceId: nextSourceId,
            totals: { netSalesMinor: 5500 },
          });
        });
      await read({ ...query, sourceId: foreignSource }).expect(404);
      await read({ ...query, sourceId: otherShop }).expect(404);
      await read(query, outsider).expect(404);
      await publish({ shopId, groupId }).expect(400);
      await publish({ ...query, groupId: unrelatedGroup }).expect(404);
      await publish({ ...query, sourceId: foreignSource, groupId }).expect(404);
      await publish({ ...query, groupId }, outsider).expect(404);
      const publication = await publish({ ...query, groupId }).expect(201);
      const card = publication.body as {
        link: string;
        message: { id: string; content: string };
      };
      expect(card.link).toBe(
        `/?collaborationProject=${projectId}&commerceShop=${shopId}&commerceSource=${sourceId}&commerceFrom=${from}&commerceTo=${to}`,
      );
      expect(card.message.content.startsWith('电商经营指标')).toBe(true);
      expect(card.message.content).toContain('日期 2026-11-21 至 2026-11-24');
      expect(card.message.content).toContain(
        '净销售额 ¥34.00 CNY · 销量 3 · 订单 1',
      );
      expect(card.message.content).toContain('已付客单价 ¥42.00 CNY');
      await publish({ ...query, groupId })
        .expect(201)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            link: card.link,
            message: {
              id: card.message.id,
              content: card.message.content,
            },
          });
        });
      const opened = new URL(card.link, 'http://localhost').searchParams;
      await read({
        shopId: opened.get('commerceShop'),
        sourceId: opened.get('commerceSource'),
        from: opened.get('commerceFrom'),
        to: opened.get('commerceTo'),
      })
        .expect(201, report.body as object)
        .expect((response) => {
          expect(response.body).toMatchObject({
            trend: [
              {
                day: '2026-11-22',
                sales: { netSalesMinor: 3400, unitsSold: 3 },
                orders: { orderCount: 1 },
              },
            ],
          });
        });
      const timeline = await http
        .get(`${groups}/${groupId}/messages`)
        .set('Authorization', owner)
        .expect(200);
      const { items } = timeline.body as {
        items: { id: string; content: string; projectId: string }[];
      };
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        id: card.message.id,
        projectId,
        content: card.message.content,
      });
      const withoutDates = await publish({ shopId, sourceId, groupId }).expect(
        201,
      );
      expect((withoutDates.body as { link: string }).link).toContain(
        '&commerceFrom=&commerceTo=',
      );
    });

    it('scopes Sandbox sources and resumes an authorized ZIP or trusted Git workspace', async () => {
      const http = request(app.getHttpServer());
      const owner = authorization('owner', 'tenant-a');
      const employee = authorization('employee', 'tenant-a');
      const outsider = authorization('outsider', 'tenant-b');
      const base = '/api/v1/collaboration/projects';
      const threadId = 'project-sandbox-test-thread';
      const project = async (name: string) => {
        const response = await http
          .post(base)
          .set('Authorization', owner)
          .send({ name, type: 'production' })
          .expect(201);
        return (response.body as { id: string }).id;
      };
      const id = await project('Sandbox Project');
      const unrelatedId = await project('Unrelated Sandbox Project');
      await db.getRepository(AgentRunEntity).insert({
        id: randomUUID(),
        userId: 'owner',
        tenantId: 'tenant-a',
        threadId,
        mode: 'agentic',
        route: 'production_workflow',
        status: 'completed',
      });
      await http
        .put(`${base}/${id}/resources/workflow/${threadId}`)
        .set('Authorization', owner)
        .expect(200);
      await http
        .put(`${base}/${id}/members/employee`)
        .set('Authorization', owner)
        .send({ role: 'member' })
        .expect(200);

      const zipId = 'sandbox-a-zip';
      const gitId = 'sandbox-z-git';
      const editedGitId = 'sandbox-z-git-edited';
      const wrongTenantId = 'sandbox-other-tenant';
      const wrongThreadId = 'sandbox-other-thread';
      const artifact = (artifactId: string, payload: unknown) => ({
        id: artifactId,
        tenantId: 'tenant-a',
        ownerUserId: 'owner',
        threadId,
        title: artifactId,
        kind: 'code' as const,
        status: 'ready' as const,
        filename: 'source.zip',
        sourceText: '{}',
        metadata: JSON.stringify(payload),
      });
      const gitMetadata = {
        studio: 'production',
        target: 'git-repository',
        roles: ['frontend'],
        sourceProvider: 'github',
        sourceRepositoryId: 'trusted-provider-id',
        sourceRepositoryName: 'engineering/approved',
      };
      const zipMetadata = { studio: 'production', target: 'vue-page' };
      await db.getRepository(GeneratedArtifactEntity).insert([
        artifact(zipId, zipMetadata),
        artifact(gitId, gitMetadata),
        artifact(editedGitId, { ...gitMetadata, sourceEdited: true }),
        ...Array.from({ length: 30 }, (_, index) =>
          artifact(
            `sandbox-mid-${String(index).padStart(2, '0')}`,
            zipMetadata,
          ),
        ),
        { ...artifact(wrongTenantId, zipMetadata), tenantId: 'tenant-b' },
        {
          ...artifact(wrongThreadId, zipMetadata),
          threadId: 'unlinked-thread',
        },
        {
          ...artifact('sandbox-nonzip', zipMetadata),
          filename: 'source.txt',
        },
      ]);

      const endpoint = `${base}/${id}/workflows/${threadId}/sandbox`;
      const unrelatedEndpoint = `${base}/${unrelatedId}/workflows/${threadId}/sandbox`;
      const scope = [threadId, 'owner', 'tenant-a'] as const;
      const idle = { ready: false, projectRoot: null, active: false };
      const running = {
        ready: true,
        projectRoot: '/root/workspace',
        active: true,
      };
      const zipRunning = { ...running, artifactId: zipId, role: 'frontend' };
      const gitRunning = { ...running, artifactId: gitId, role: 'frontend' };
      sandbox.getStatus
        .mockResolvedValueOnce(idle)
        .mockResolvedValueOnce(zipRunning);
      sandbox.startWorkspace
        .mockResolvedValueOnce(zipRunning)
        .mockResolvedValueOnce(gitRunning);
      sandbox.resumeWorkspace.mockResolvedValueOnce(zipRunning);

      await http.get(endpoint).expect(401);
      await http.get(endpoint).set('Authorization', outsider).expect(404);
      await http.get(unrelatedEndpoint).set('Authorization', owner).expect(404);
      await http.get(endpoint).set('Authorization', owner).expect(200, idle);
      expect(sandbox.getStatus).toHaveBeenCalledWith(...scope);
      const first = await http
        .get(`${endpoint}/sources`)
        .set('Authorization', owner)
        .expect(200);
      const page = first.body as {
        items: { id: string }[];
        nextCursor: string;
      };
      expect(page.items).toContainEqual({
        id: zipId,
        title: zipId,
        roles: ['frontend'],
        repository: null,
      });
      expect(page.nextCursor).toBe('sandbox-mid-28');
      const second = await http
        .get(`${endpoint}/sources`)
        .query({ cursor: page.nextCursor })
        .set('Authorization', owner)
        .expect(200);
      expect(second.body).toEqual({
        items: [
          {
            id: 'sandbox-mid-29',
            title: 'sandbox-mid-29',
            roles: ['frontend'],
            repository: null,
          },
          {
            id: gitId,
            title: gitId,
            roles: ['frontend'],
            repository: { provider: 'github', name: 'engineering/approved' },
          },
          {
            id: editedGitId,
            title: editedGitId,
            roles: ['frontend'],
            repository: null,
          },
        ],
        nextCursor: null,
      });
      await http
        .get(`${endpoint}/sources`)
        .query({ cursor: ' ' })
        .set('Authorization', owner)
        .expect(400);

      const zip = { artifactId: zipId, role: 'frontend', origin: 'zip' };
      const git = { artifactId: gitId, role: 'frontend', origin: 'git' };
      await http
        .post(endpoint)
        .set('Authorization', employee)
        .send(zip)
        .expect(403);
      await http
        .post(endpoint)
        .set('Authorization', outsider)
        .send(zip)
        .expect(404);
      await http
        .post(unrelatedEndpoint)
        .set('Authorization', owner)
        .send(zip)
        .expect(404);
      await http
        .post(endpoint)
        .set('Authorization', owner)
        .send({ ...git, repositoryId: 'client-injected' })
        .expect(400);
      for (const denied of [
        { ...zip, artifactId: wrongTenantId },
        { ...zip, artifactId: wrongThreadId },
        { ...zip, role: 'backend' },
        { ...zip, origin: 'git' },
        { ...git, artifactId: editedGitId },
      ]) {
        await http
          .post(endpoint)
          .set('Authorization', owner)
          .send(denied)
          .expect(404);
      }
      expect(sandbox.startWorkspace).not.toHaveBeenCalled();
      expect(sandbox.validateCodingArtifact).not.toHaveBeenCalled();

      await http
        .post(endpoint)
        .set('Authorization', owner)
        .send(zip)
        .expect(201, zipRunning);
      expect(sandbox.startWorkspace).toHaveBeenNthCalledWith(
        1,
        ...scope,
        zipId,
        'frontend',
        'code',
        true,
      );
      await http
        .get(endpoint)
        .set('Authorization', owner)
        .expect(200, zipRunning);
      await http
        .post(`${endpoint}/resume`)
        .set('Authorization', employee)
        .expect(403);
      await http
        .post(`${endpoint}/resume`)
        .set('Authorization', owner)
        .expect(201, zipRunning);
      expect(sandbox.resumeWorkspace).toHaveBeenCalledTimes(1);
      expect(sandbox.resumeWorkspace).toHaveBeenCalledWith(...scope);
      await http
        .post(endpoint)
        .set('Authorization', owner)
        .send(git)
        .expect(201, gitRunning);
      expect(sandbox.validateCodingArtifact).toHaveBeenCalledWith(
        ...scope,
        gitId,
        'frontend',
        'code',
        true,
      );
      expect(sandbox.startWorkspace).toHaveBeenNthCalledWith(
        2,
        ...scope,
        undefined,
        'frontend',
        'code',
        true,
        {
          provider: 'github',
          repositoryId: 'trusted-provider-id',
          name: 'engineering/approved',
        },
      );

      const command = { task: 'test' };
      await http
        .post(`${endpoint}/commands`)
        .set('Authorization', employee)
        .send(command)
        .expect(403);
      await http
        .post(`${unrelatedEndpoint}/commands`)
        .set('Authorization', owner)
        .send(command)
        .expect(404);
      await http
        .post(`${endpoint}/commands`)
        .set('Authorization', owner)
        .send({ task: 'shell' })
        .expect(400);
      await http
        .post(`${endpoint}/commands`)
        .set('Authorization', owner)
        .send({ ...command, command: 'injected' })
        .expect(400);
      expect(sandbox.runCommand).not.toHaveBeenCalled();
      const commandResult = {
        exitCode: 0,
        output: 'Tests passed',
        timedOut: false,
      };
      sandbox.runCommand.mockResolvedValueOnce(commandResult);
      await http
        .post(`${endpoint}/commands`)
        .set('Authorization', owner)
        .send(command)
        .expect(201, commandResult);
      expect(sandbox.runCommand).toHaveBeenCalledTimes(1);
      expect(sandbox.runCommand).toHaveBeenCalledWith(
        ...scope,
        'npm run test',
        240,
      );

      await http
        .post(`${endpoint}/export`)
        .set('Authorization', outsider)
        .expect(404);
      expect(sandbox.exportWorkspace).not.toHaveBeenCalled();
      const exportResult = {
        id: 'sandbox-export',
        title: 'Exported ZIP',
        filename: 'export.zip',
      };
      sandbox.exportWorkspace.mockResolvedValueOnce({
        ...exportResult,
        storageKey: 'internal',
      });
      await http
        .post(`${endpoint}/export`)
        .set('Authorization', owner)
        .expect(201, exportResult);
      expect(sandbox.exportWorkspace).toHaveBeenCalledWith(...scope);

      await http
        .post(`${endpoint}/destroy`)
        .set('Authorization', employee)
        .send({ confirmDiscard: true })
        .expect(403);
      await http
        .post(`${endpoint}/destroy`)
        .set('Authorization', owner)
        .send({ confirmDiscard: false })
        .expect(400);
      expect(sandbox.destroyWorkspace).not.toHaveBeenCalled();
      sandbox.destroyWorkspace.mockResolvedValueOnce({ destroyed: true });
      await http
        .post(`${endpoint}/destroy`)
        .set('Authorization', owner)
        .send({ confirmDiscard: true })
        .expect(201, { destroyed: true });
      expect(sandbox.destroyWorkspace).toHaveBeenCalledWith(...scope, true);
    }, 20_000);
  },
);
