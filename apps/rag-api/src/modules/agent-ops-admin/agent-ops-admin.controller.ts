import {
  All,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ServiceTokenGuard } from '../../common/guards/service-token.guard';
import { retryAgentRunRecord } from './retry-agent-run-record';
import { Public } from '../../common/decorators/public.decorator';
import { AgentEvalDto } from '../agent-evals/agent-eval.dto';
import { AgentEvalService } from '../agent-evals/agent-eval.service';
import { RagFeedbackService } from '../chat/rag-feedback.service';
import { TracingService } from '../tracing/tracing.service';
import {
  ResumeProductionWorkflowDto,
  ReviseProductionWorkflowDto,
  StartProductionWorkflowDto,
} from '../workflow/production-workflow.dto';
import { ProductionWorkflowService } from '../workflow/production-workflow.service';
import {
  ApplyProductionCodeEditDto,
  ApplyProductionArtifactEditDto,
  GenerateProductionArtifactsDto,
  ProposeProductionCodeEditDto,
  ProposeProductionArtifactEditDto,
  RestoreProductionArtifactVersionDto,
} from '../workflow/production-artifact-studio.dto';
import { ProductionArtifactStudioService } from '../workflow/production-artifact-studio.service';
import { ProductionProjectWorkspaceService } from '../workflow/production-project-workspace.service';
import type { ProductionGitProvider } from '../workflow/production-git-provider.service';
import { ProductionProjectWorkspaceAgentService } from '../workflow/production-project-workspace-agent.service';
import { CodingTaskService } from '../workflow/coding-task.service';
import { ProductionDeliveryService } from '../workflow/delivery/delivery.service';
import {
  ApproveChangeSpecDto,
  CancelDeliveryDto,
  ProposeChangeSpecDto,
  ReviewDeliveryCandidateDto,
  ReworkDeliveryDto,
  StartDeliveryCodingDto,
  StartDeliveryDeploymentDto,
  RollbackDeliveryDeploymentDto,
  DecideBusinessAcceptanceDto,
  CreateDeliveryPullRequestDto,
} from '../workflow/delivery/production-delivery.dto';
import {
  CreateProductionProjectWorkspacePreviewTicketDto,
  DestroyProductionProjectWorkspaceDto,
  PushProductionProjectWorkspaceDto,
  RunProductionProjectWorkspaceAgentDto,
  RunProductionProjectWorkspaceCommandDto,
  StartProductionProjectWorkspaceDevServerDto,
  StartProductionProjectWorkspaceDto,
  ReviewWorkspaceCodingTaskDto,
  SubmitWorkspaceCodingTaskDto,
} from '../workflow/production-project-workspace.dto';
import { AgenticRagService } from '../../rag/agentic/agentic-rag.service';
import { ConversationService } from '../chat/conversation.service';
import { ChatService } from '../chat/chat.service';
import { AgentRunsService } from '../agent-runs/agent-runs.service';
import { AgentCollaborationService } from '../agent-collaboration/agent-collaboration.service';
import { AgentTasksService } from '../agent-tasks/agent-tasks.service';
import { AgentRuntimeEventsService } from '../agent-runtime-events/agent-runtime-events.service';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { JobsService } from '../jobs/jobs.service';
import type { CreateJobInput, ScheduledJobSourceType } from '../jobs/job.types';
import { GraphService } from '../graph/graph.service';
import {
  buildPlaywayActivityGraph,
  searchPlaywayActivityTemplates,
  searchPlaywayComponents,
} from '../workflow/playway-component-registry';

type AgentTaskDelegationBody = {
  ownerUserId?: unknown;
  threadId?: unknown;
  runId?: unknown;
  parentTaskId?: unknown;
  role?: unknown;
  title?: unknown;
  description?: unknown;
  processType?: unknown;
  dependsOnTaskIds?: unknown;
  actorAllowedTools?: unknown;
  delegatedAllowedTools?: unknown;
};

function readRequiredBodyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${field} is required`);
  }
  return value.trim();
}

function readOptionalBodyString(
  value: unknown,
  field: string,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${field} must be a non-empty string`);
  }
  return value.trim();
}

@Public()
@Controller('rag/admin/agent-ops')
@UseGuards(ServiceTokenGuard)
export class AgentOpsAdminController {
  constructor(
    private readonly workflows: ProductionWorkflowService,
    private readonly evals: AgentEvalService,
    private readonly feedback: RagFeedbackService,
    private readonly tracing: TracingService,
    private readonly agenticRag: AgenticRagService,
    private readonly conversations: ConversationService,
    private readonly runs: AgentRunsService,
    private readonly collaboration: AgentCollaborationService,
    private readonly tasks: AgentTasksService,
    private readonly runtimeEvents: AgentRuntimeEventsService,
    private readonly artifacts: ArtifactsService,
    private readonly jobs: JobsService,
    private readonly graphService: GraphService,
    private readonly artifactStudio: ProductionArtifactStudioService,
    private readonly projectWorkspace: ProductionProjectWorkspaceService,
    private readonly projectWorkspaceAgent: ProductionProjectWorkspaceAgentService,
    private readonly codingTasks: CodingTaskService,
    @Optional() private readonly chat?: ChatService,
    @Optional() private readonly delivery?: ProductionDeliveryService,
  ) {}

  @Get('schedules')
  scheduledJobs() {
    return this.jobs.listAnalysis();
  }

  @Get('component-rules')
  componentRules(@Query('q') query = '', @Query('limit') limit?: string) {
    const parsedLimit = Number.parseInt(limit ?? '18', 10);
    const safeLimit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 50)
      : 18;
    return {
      items: searchPlaywayComponents(query, safeLimit),
      total: searchPlaywayComponents(query, 96).length,
    };
  }

  @Get('activity-templates')
  activityTemplates(@Query('q') query = '', @Query('limit') limit?: string) {
    const parsedLimit = Number.parseInt(limit ?? '4', 10);
    const safeLimit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 8)
      : 4;
    return {
      items: searchPlaywayActivityTemplates(query, safeLimit),
      total: searchPlaywayActivityTemplates(query, 8).length,
    };
  }

  @Get('activity-graph')
  activityGraph(@Query('q') query = '') {
    return buildPlaywayActivityGraph(query);
  }

  @Post('activity-graph/import')
  async importActivityGraph(
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: { query?: string; sourceId?: string },
  ) {
    const graph = buildPlaywayActivityGraph(body.query ?? '');
    return this.graphService.importStructuredGraph(
      {
        nodes: graph.nodes.map((node) => ({
          id: node.id,
          label: node.type,
          properties: { displayName: node.label, domain: 'playway' },
        })),
        relationships: graph.edges.map((edge) => ({
          source: edge.source,
          target: edge.target,
          type: edge.relation.toUpperCase(),
          properties: { domain: 'playway' },
        })),
      },
      ownerUserId,
      body.sourceId?.trim() || `playway:${body.query?.trim() || 'all'}`,
    );
  }

  @Post('schedules/parse')
  parseScheduledAnalysis(
    @Body() body: { sourceText: string; sourceType: ScheduledJobSourceType },
  ) {
    return this.jobs.parseAnalysisDefinition(body.sourceText, body.sourceType);
  }

  @Post('schedules')
  createScheduledJob(
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: CreateJobInput,
  ) {
    return this.jobs.create({
      ...body,
      taskKind: 'analysis',
      userId: ownerUserId,
    });
  }

  @Post('schedules/:id/run')
  runScheduledJob(@Param('id') id: string) {
    return this.jobs.runNow(id);
  }

  @Patch('schedules/:id/start')
  startScheduledJob(@Param('id') id: string) {
    return this.jobs.start(id);
  }

  @Patch('schedules/:id/stop')
  stopScheduledJob(@Param('id') id: string) {
    return this.jobs.stop(id);
  }

  @Get('schedules/:id/executions')
  scheduledJobExecutions(@Param('id') id: string) {
    return this.jobs.getExecutions(id, 50);
  }

  @Post('schedules/:id/copy')
  copyScheduledJob(@Param('id') id: string) {
    return this.jobs.copy(id);
  }

  @Get('schedules/:id/versions')
  scheduledJobVersions(@Param('id') id: string) {
    return this.jobs.listVersions(id);
  }

  @Post('workflows')
  startWorkflow(
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: StartProductionWorkflowDto,
  ) {
    return this.workflows.startAsync(body, ownerUserId);
  }

  @Get('workflows')
  listWorkflows(@Query('ownerUserId') ownerUserId: string) {
    return this.workflows.list(ownerUserId);
  }

  @Post('workflows/:threadId/resume')
  resumeWorkflow(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ResumeProductionWorkflowDto,
  ) {
    return this.workflows.resumeAsync(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/revise')
  reviseWorkflow(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ReviseProductionWorkflowDto,
  ) {
    return this.workflows.reviseAsync(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/cancel')
  cancelWorkflow(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: { reason?: string },
  ) {
    return this.workflows.cancel(threadId, ownerUserId, undefined, body.reason);
  }

  @Get('workflows/:threadId/coding-context')
  codingContext(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.workflows.codingContext(threadId, ownerUserId);
  }

  @Get('workflows/:threadId/handoff')
  handoff(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.workflows.handoffManifest(threadId, ownerUserId);
  }

  @Get('workflows/:threadId/delivery')
  deliveryView(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().get(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/spec')
  proposeDeliverySpec(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ProposeChangeSpecDto,
  ) {
    return this.deliveryService().proposeSpec(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/spec/approve')
  approveDeliverySpec(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ApproveChangeSpecDto,
  ) {
    return this.deliveryService().approveSpec(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/coding/start')
  startDeliveryCoding(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: StartDeliveryCodingDto,
  ) {
    return this.deliveryService().startCoding(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/coding/cancel')
  cancelDelivery(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: CancelDeliveryDto | undefined,
  ) {
    return this.deliveryService().cancel(threadId, body ?? {}, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/coding/pause')
  pauseDeliveryCoding(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().pause(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/coding/resume')
  resumeDeliveryCoding(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().resume(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/ci/retry')
  retryDeliveryCi(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().retryCi(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/review')
  reviewDelivery(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ReviewDeliveryCandidateDto,
  ) {
    return this.deliveryService().review(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/rework')
  reworkDelivery(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ReworkDeliveryDto | undefined,
  ) {
    return this.deliveryService().rework(threadId, body ?? {}, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/deployment')
  deployDelivery(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: StartDeliveryDeploymentDto | undefined,
  ) {
    return this.deliveryService().deploy(threadId, body ?? {}, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/deployment/reconcile')
  reconcileDeliveryDeployment(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().reconcileDeployment(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/deployment/rollback')
  rollbackDeliveryDeployment(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: RollbackDeliveryDeploymentDto,
  ) {
    return this.deliveryService().rollbackDeployment(
      threadId,
      body,
      ownerUserId,
    );
  }

  @Post('workflows/:threadId/delivery/acceptance')
  decideDeliveryAcceptance(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: DecideBusinessAcceptanceDto,
  ) {
    return this.deliveryService().decideAcceptance(threadId, body, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/archive')
  archiveDelivery(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().archive(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/pull-request')
  createDeliveryPullRequest(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: CreateDeliveryPullRequestDto,
  ) {
    return this.deliveryService().createPullRequest(
      threadId,
      body,
      ownerUserId,
    );
  }

  @Post('workflows/:threadId/delivery/pull-request/refresh')
  refreshDeliveryPullRequest(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().refreshPullRequest(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/delivery/supervisor/round')
  deliverySupervisorRound(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.deliveryService().applySupervisorRound(
      threadId,
      body,
      ownerUserId,
    );
  }

  @Get('workflows/:threadId/delivery/candidate/diff')
  deliveryCandidateDiff(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().candidateDiff(threadId, ownerUserId);
  }

  @Get('workflows/:threadId/delivery/observability')
  deliveryObservability(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().getObservability(threadId, ownerUserId);
  }

  @Get('workflows/:threadId/delivery/merge-check')
  deliveryMergeCheck(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.deliveryService().mergeCheck(threadId, ownerUserId);
  }

  @Get('workflows/:threadId/artifacts')
  productionArtifacts(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.artifactStudio.list(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/artifacts/generate')
  generateProductionArtifacts(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: GenerateProductionArtifactsDto,
  ) {
    return this.artifactStudio.generate(
      threadId,
      ownerUserId,
      undefined,
      body.targets,
    );
  }

  @Post('workflows/:threadId/artifacts/edit')
  proposeProductionArtifactEdit(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ProposeProductionArtifactEditDto,
  ) {
    return this.artifactStudio.proposeEdit(
      threadId,
      ownerUserId,
      body.target,
      body.baseArtifactId,
      body.instruction,
    );
  }

  @Post('workflows/:threadId/artifacts/code-edit')
  proposeProductionCodeEdit(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ProposeProductionCodeEditDto,
  ) {
    return this.artifactStudio.proposeCodeEdit(
      threadId,
      ownerUserId,
      body.baseArtifactId,
      body.instruction,
    );
  }

  @Post('workflows/:threadId/artifacts/code-edit/apply')
  applyProductionCodeEdit(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ApplyProductionCodeEditDto,
  ) {
    return this.artifactStudio.applyCodeEdit(
      threadId,
      ownerUserId,
      undefined,
      body,
    );
  }

  @Post('workflows/:threadId/artifacts/apply')
  applyProductionArtifactEdit(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: ApplyProductionArtifactEditDto,
  ) {
    return this.artifactStudio.applyEdit(
      threadId,
      ownerUserId,
      undefined,
      body,
    );
  }

  @Post('workflows/:threadId/artifacts/restore')
  restoreProductionArtifactVersion(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Body() body: RestoreProductionArtifactVersionDto,
  ) {
    return this.artifactStudio.restore(
      threadId,
      ownerUserId,
      undefined,
      body.artifactId,
    );
  }

  @Post('workflows/:threadId/artifacts/:artifactId/simulated-sync')
  simulateProductionArtifactSync(
    @Param('threadId') threadId: string,
    @Param('artifactId') artifactId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.artifactStudio.simulateSync(threadId, ownerUserId, artifactId);
  }

  @Get('workflows/:threadId/artifacts/:artifactId/preview')
  previewProductionArtifact(
    @Param('threadId') threadId: string,
    @Param('artifactId') artifactId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.artifactStudio.preview(threadId, ownerUserId, artifactId);
  }

  @Get('workflows/:threadId/artifacts/:artifactId/source')
  sourceProductionArtifact(
    @Param('threadId') threadId: string,
    @Param('artifactId') artifactId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.artifactStudio.source(threadId, ownerUserId, artifactId);
  }

  @Get('workflows/:threadId/artifacts/:artifactId/download')
  async downloadProductionArtifact(
    @Param('threadId') threadId: string,
    @Param('artifactId') artifactId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Res() response: Response,
  ) {
    const file = await this.artifactStudio.download(
      threadId,
      ownerUserId,
      artifactId,
    );
    response
      .status(200)
      .type(file.artifact.contentType ?? 'application/octet-stream')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(file.artifact.filename)}"`,
      )
      .send(file.body);
  }

  @Get('workflows/:threadId/workspace')
  productionProjectWorkspaceStatus(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.projectWorkspace.getStatus(threadId, ownerUserId, tenantId);
  }

  @Get('git/providers')
  listProductionGitProviders() {
    return this.projectWorkspace.listGitProviders();
  }

  @Get('git/repositories')
  listProductionGitRepositories(@Query('provider') provider?: string) {
    if (!['github', 'gitee', 'gitlab'].includes(provider ?? '')) {
      throw new BadRequestException(
        'provider must be github, gitee, or gitlab.',
      );
    }
    return this.projectWorkspace.listGitRepositories(
      provider as ProductionGitProvider,
    );
  }

  @Post('workflows/:threadId/workspace/start')
  startProductionProjectWorkspace(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: StartProductionProjectWorkspaceDto,
  ) {
    return this.projectWorkspace.startWorkspace(
      threadId,
      ownerUserId,
      tenantId,
      body.artifactId,
      body.role,
      body.role === 'qa' ? 'verify' : 'code',
      body.role !== undefined,
      body.provider || body.repositoryId
        ? {
            provider: body.provider as ProductionGitProvider,
            repositoryId: body.repositoryId ?? '',
          }
        : undefined,
    );
  }

  @Post('workflows/:threadId/workspace/push')
  pushProductionProjectWorkspaceBranch(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: PushProductionProjectWorkspaceDto,
  ) {
    return this.projectWorkspace.pushWorkspaceBranch(
      threadId,
      ownerUserId,
      tenantId,
      body.confirmPush,
      body.includeWorkingChanges,
    );
  }

  @Post('workflows/:threadId/workspace/agent')
  runProductionProjectWorkspaceAgent(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: RunProductionProjectWorkspaceAgentDto,
  ) {
    return this.projectWorkspaceAgent.run(
      threadId,
      ownerUserId,
      tenantId,
      body.artifactId,
      body.instruction,
    );
  }

  @Post('workflows/:threadId/workspace/coding-tasks')
  async submitProductionProjectWorkspaceCodingTask(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: SubmitWorkspaceCodingTaskDto,
  ) {
    await this.workflows.assertOwnedThread(threadId, ownerUserId);
    return this.codingTasks.submit({ threadId, ownerUserId, tenantId, body });
  }

  @Get('workflows/:threadId/workspace/coding-tasks/:taskId')
  productionProjectWorkspaceCodingTaskStatus(
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.codingTasks.get({ taskId, threadId, ownerUserId, tenantId });
  }

  @Get('workflows/:threadId/workspace/coding-tasks/:taskId/report/download')
  async downloadWorkspaceCodingTaskReport(
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Res() response: Response,
  ) {
    const file = await this.codingTasks.getReportFile({
      taskId,
      threadId,
      ownerUserId,
      tenantId,
    });
    response
      .status(200)
      .type(file.artifact.contentType ?? 'application/octet-stream')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(file.artifact.filename)}"`,
      )
      .send(file.body);
  }

  @Get('workflows/:threadId/workspace/coding-tasks/:taskId/logs/download')
  async downloadWorkspaceCodingTaskLogs(
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Res() response: Response,
  ) {
    const file = await this.codingTasks.getLogsFile({
      taskId,
      threadId,
      ownerUserId,
      tenantId,
    });
    response
      .status(200)
      .type(file.artifact.contentType ?? 'application/octet-stream')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(file.artifact.filename)}"`,
      )
      .send(file.body);
  }

  @Post('workflows/:threadId/workspace/coding-tasks/:taskId/review')
  reviewWorkspaceCodingTask(
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: ReviewWorkspaceCodingTaskDto,
  ) {
    return this.codingTasks.review({
      taskId,
      threadId,
      ownerUserId,
      tenantId,
      body,
    });
  }

  @Post('workflows/:threadId/workspace/coding-tasks/:taskId/cancel')
  cancelProductionProjectWorkspaceCodingTask(
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: { reason?: string },
  ) {
    return this.codingTasks.cancel({
      taskId,
      threadId,
      ownerUserId,
      tenantId,
      reason: body?.reason,
    });
  }

  @Post('workflows/:threadId/workspace/coding-tasks/:taskId/resume')
  resumeProductionProjectWorkspaceCodingTask(
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
  ) {
    return this.codingTasks.resume({ taskId, threadId, ownerUserId, tenantId });
  }

  @Post('workflows/:threadId/workspace/command')
  runProductionProjectWorkspaceCommand(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: RunProductionProjectWorkspaceCommandDto,
  ) {
    return this.projectWorkspace.runCommand(
      threadId,
      ownerUserId,
      tenantId,
      body.command,
      body.timeoutSeconds,
    );
  }

  @Post('workflows/:threadId/workspace/dev-server/start')
  startProductionProjectWorkspaceDevServer(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: StartProductionProjectWorkspaceDevServerDto,
  ) {
    return this.projectWorkspace.startDevServer(
      threadId,
      ownerUserId,
      tenantId,
      {
        port: body.port,
        command: body.command,
      },
    );
  }

  @Post('workflows/:threadId/workspace/dev-server/stop')
  stopProductionProjectWorkspaceDevServer(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
  ) {
    return this.projectWorkspace.stopDevServer(threadId, ownerUserId, tenantId);
  }

  @Post('workflows/:threadId/workspace/preview-ticket')
  createProductionProjectWorkspacePreviewTicket(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: CreateProductionProjectWorkspacePreviewTicketDto,
  ) {
    return this.projectWorkspace.issuePreviewTicket(
      threadId,
      ownerUserId,
      tenantId,
      body.port,
    );
  }

  @All('workflows/:threadId/workspace/preview/:ticket/{*path}')
  async proxyProductionProjectWorkspacePreview(
    @Param('threadId') threadId: string,
    @Param('ticket') ticket: string,
    @Param('path') path: string[] | string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const normalizedPath = Array.isArray(path) ? path.join('/') : (path ?? '');
    const segments = normalizedPath.split('/').filter(Boolean);
    if (
      segments.some(
        (segment) =>
          segment === '.' ||
          segment === '..' ||
          segment.length > 255 ||
          segment.includes('\0'),
      )
    ) {
      throw new BadRequestException('invalid workspace preview path');
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      throw new BadRequestException('workspace preview supports GET and HEAD');
    }
    const query = request.originalUrl.includes('?')
      ? request.originalUrl.slice(request.originalUrl.indexOf('?') + 1)
      : '';
    if (query.length > 8_192) {
      throw new BadRequestException('workspace preview query is too long');
    }
    const abortController = new AbortController();
    const abortWhenDisconnected = () => {
      if (!response.writableEnded) abortController.abort();
    };
    request.once('aborted', abortWhenDisconnected);
    response.once('close', abortWhenDisconnected);
    const headers: Record<string, string> = {};
    for (const name of [
      'accept',
      'if-none-match',
      'if-modified-since',
      'range',
    ]) {
      const value = request.headers[name];
      if (typeof value === 'string') headers[name] = value.slice(0, 2_000);
    }
    let result: Awaited<
      ReturnType<ProductionProjectWorkspaceService['proxyPreview']>
    >;
    try {
      result = await this.projectWorkspace.proxyPreview(ticket, threadId, {
        method: request.method as 'GET' | 'HEAD',
        headers,
        query,
        path: segments.join('/'),
        signal: abortController.signal,
      });
    } finally {
      request.off('aborted', abortWhenDisconnected);
      response.off('close', abortWhenDisconnected);
    }
    if (!response.destroyed) {
      response.status(result.status).set(result.headers).send(result.body);
    }
  }

  @Post('workflows/:threadId/workspace/export')
  async exportProductionProjectWorkspace(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
  ) {
    const artifact = await this.projectWorkspace.exportWorkspace(
      threadId,
      ownerUserId,
      tenantId,
    );
    return { artifact };
  }

  @Delete('workflows/:threadId/workspace')
  destroyProductionProjectWorkspace(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: DestroyProductionProjectWorkspaceDto,
  ) {
    return this.projectWorkspace.destroyWorkspace(
      threadId,
      ownerUserId,
      tenantId,
      body.confirmDiscard,
    );
  }

  @Get('workflows/:threadId/playway-preview')
  playwayPreview(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.workflows.playwayPreview(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/generate-project')
  generateProject(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.workflows.generateProject(threadId, ownerUserId);
  }

  @Post('workflows/:threadId/generate-project-zip')
  async generateProjectZip(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
    @Res() response: Response,
  ) {
    try {
      const zip = await this.workflows.generateProjectZip(
        threadId,
        ownerUserId,
      );
      response
        .status(200)
        .type('application/zip')
        .setHeader(
          'Content-Disposition',
          `attachment; filename="${encodeURIComponent(threadId)}-project.zip"`,
        )
        .send(zip);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'project zip generation failed';
      response.status(500).json({ code: 500, data: null, message });
    }
  }

  @Get('workflows/:threadId')
  workflowStatus(
    @Param('threadId') threadId: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    return this.workflows.status(threadId, ownerUserId);
  }

  private deliveryService() {
    if (!this.delivery) {
      throw new ServiceUnavailableException('产研数字工程师交付服务未配置。');
    }
    return this.delivery;
  }

  @Post('evals')
  evaluate(@Body() body: AgentEvalDto) {
    return this.evals.evaluate(body);
  }

  @Get('bad-cases')
  badCases(
    @Query('status') status?: 'pending' | 'reviewed' | 'resolved' | 'ignored',
  ) {
    return this.feedback.list({ status, feedback: 'negative', limit: 200 });
  }

  @Patch('bad-cases/:id')
  reviewBadCase(
    @Param('id') id: string,
    @Body()
    body: {
      status?: 'pending' | 'reviewed' | 'resolved' | 'ignored';
      errorType?: string;
      correctedAnswer?: string;
      includeInRegression?: boolean;
      reviewedBy?: string;
      promotionAction?: 'correction' | 'request' | 'promote' | 'reject';
      promotionSource?: string;
      promotionVersion?: string;
    },
  ) {
    return this.feedback.review(id, body);
  }

  @Get('traces')
  traces(@Query('limit') limit?: string) {
    const parsed = Number(limit ?? 50);
    return this.tracing.recent(
      Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 100) : 50,
    );
  }

  @Get('runs/:threadId/artifacts')
  getRunArtifacts(@Param('threadId') threadId: string) {
    return this.agenticRag.getRunSnapshot(threadId);
  }

  @Get('runs')
  async recentRuns(@Query('limit') limit?: string) {
    const parsed = Number(limit ?? 30);
    const max = Number.isInteger(parsed)
      ? Math.min(Math.max(parsed, 1), 100)
      : 30;
    const conversations = await this.conversations.listConversations();
    const candidates = conversations
      .filter((item) => item.mode !== 'simple')
      .slice(0, max);
    const runs = await Promise.all(
      candidates.map(async (item) => {
        const snapshot = await this.agenticRag.getRunSnapshot(item.threadId);
        return {
          ...item,
          checkpointAvailable: snapshot.available,
          route: snapshot.route,
          retrievalSufficient: snapshot.retrievalSufficient,
        };
      }),
    );
    return runs;
  }

  @Post('runs/:threadId/retry')
  retryRun(@Param('threadId') threadId: string) {
    return this.agenticRag.retryRun(threadId);
  }

  @Get('run-center')
  runCenter(@Query('limit') limit?: string) {
    return this.runs.list(Number(limit ?? 50));
  }

  @Get('run-center/:id')
  runDetail(@Param('id') id: string) {
    return this.runs.get(id);
  }

  @Get('run-center/:id/artifacts')
  async runDetailArtifacts(@Param('id') id: string) {
    const run = await this.runs.get(id);
    const [files, snapshot] = await Promise.all([
      this.artifacts.listForRunAudit(run.threadId),
      this.agenticRag.getRunSnapshot(run.threadId),
    ]);
    return {
      threadId: run.threadId,
      files,
      structuredArtifacts: snapshot.artifacts,
      checkpointAvailable: snapshot.available,
    };
  }

  @Post('run-center/:id/retry')
  async retryRunRecord(@Param('id') id: string) {
    return retryAgentRunRecord(id, this.runs, this.agenticRag, this.chat);
  }

  @Post('run-center/:id/cancel')
  cancelRunRecord(@Param('id') id: string, @Body() body: { reason?: string }) {
    return this.runs.cancel(id, body.reason);
  }

  @Get('collaboration/sops')
  collaborationSops() {
    return this.collaboration.listSops();
  }

  @Post('collaboration/sops')
  saveCollaborationSop(
    @Body() body: Parameters<AgentCollaborationService['upsertSop']>[0],
  ) {
    return this.collaboration.upsertSop(body);
  }

  @Get('collaboration/messages')
  collaborationMessages(@Query('threadId') threadId?: string) {
    return this.collaboration.listMessages(threadId);
  }

  @Post('collaboration/messages')
  publishCollaborationMessage(
    @Body() body: Parameters<AgentCollaborationService['publishMessage']>[0],
  ) {
    return this.collaboration.publishMessage(body);
  }

  @Get('collaboration/dependencies')
  collaborationDependencies(@Query('threadId') threadId?: string) {
    return this.collaboration.listDependencies(threadId);
  }

  @Post('collaboration/decisions')
  createCollaborationDecision(
    @Body() body: Parameters<AgentCollaborationService['createDecision']>[0],
  ) {
    return this.collaboration.createDecision({
      ...body,
      createdBy: body.createdBy ?? 'admin-backend',
    });
  }

  @Get('collaboration/decisions')
  collaborationDecisions(@Query('threadId') threadId?: string) {
    return this.collaboration.listDecisions(threadId);
  }

  @Get('collaboration/conflicts/:threadId')
  collaborationConflicts(@Param('threadId') threadId: string) {
    return this.collaboration.detectConflicts(threadId);
  }

  @Get('collaboration/replay/:threadId')
  collaborationReplay(@Param('threadId') threadId: string) {
    return this.collaboration.collaborationSnapshot(threadId);
  }

  @Get('tasks')
  async listAgentTasks(
    @Query('threadId') threadId: string | undefined,
    @Query('ownerUserId') ownerUserId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('q') query?: string,
  ) {
    if (!ownerUserId?.trim()) {
      throw new BadRequestException('ownerUserId is required for task listing');
    }
    if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) {
      throw new BadRequestException(
        'limit must be an integer between 1 and 100',
      );
    }
    const pageSize = limit === undefined ? 100 : Number(limit);
    if (pageSize > 100) {
      throw new BadRequestException(
        'limit must be an integer between 1 and 100',
      );
    }
    if (query !== undefined && typeof query !== 'string') {
      throw new BadRequestException('Invalid task search query');
    }
    const normalizedQuery = query?.trim();
    if (normalizedQuery && normalizedQuery.length > 120) {
      throw new BadRequestException(
        'Task search query must be at most 120 characters',
      );
    }
    if (threadId) {
      if (cursor !== undefined || limit !== undefined) {
        throw new BadRequestException(
          'pagination is only supported for cross-workflow tasks',
        );
      }
      if (normalizedQuery) {
        throw new BadRequestException(
          'task search is only supported for cross-workflow tasks',
        );
      }
      await this.workflows.assertOwnedThread(threadId, ownerUserId);
      return this.tasks.list(threadId);
    }
    const workflows = await this.workflows.list(ownerUserId);
    const ownedThreadIds = workflows.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const threadId = item.threadId;
      return typeof threadId === 'string' ? [threadId] : [];
    });
    return this.tasks.listForThreads(
      ownedThreadIds,
      cursor,
      pageSize,
      normalizedQuery,
    );
  }

  @Post('tasks/:id/retry')
  async retryAgentTask(
    @Param('id') id: string,
    @Query('ownerUserId') ownerUserId: string,
  ) {
    const task = await this.tasks.findById(id);
    await this.workflows.assertOwnedThread(task.threadId, ownerUserId);
    return this.tasks.retry(id);
  }

  @Post('tasks/delegate')
  async delegateAgentTask(@Body() body: AgentTaskDelegationBody) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Request body must be an object.');
    }
    const ownerUserId = readRequiredBodyString(body.ownerUserId, 'ownerUserId');
    const threadId = readRequiredBodyString(body.threadId, 'threadId');
    const runId = readOptionalBodyString(body.runId, 'runId');
    const parentTaskId = readOptionalBodyString(
      body.parentTaskId,
      'parentTaskId',
    );
    const role = readRequiredBodyString(body.role, 'role');
    const title = readRequiredBodyString(body.title, 'title');
    const description = readRequiredBodyString(body.description, 'description');
    const processType = readOptionalBodyString(body.processType, 'processType');
    const rawDependencies = body.dependsOnTaskIds;
    if (
      rawDependencies !== undefined &&
      rawDependencies !== null &&
      (!Array.isArray(rawDependencies) ||
        rawDependencies.length > 50 ||
        !rawDependencies.every(
          (item) =>
            typeof item === 'string' &&
            item.trim().length > 0 &&
            item.length <= 64,
        ))
    ) {
      throw new BadRequestException(
        'dependsOnTaskIds must contain at most 50 non-empty task IDs',
      );
    }

    await this.workflows.assertOwnedThread(threadId, ownerUserId);
    if (runId) {
      const run = await this.runs.get(runId);
      if (run.threadId !== threadId || run.userId !== ownerUserId) {
        throw new NotFoundException('Agent run not found.');
      }
    }
    const referencedTaskIds = [
      ...(parentTaskId ? [parentTaskId] : []),
      ...(Array.isArray(rawDependencies) ? rawDependencies : []),
    ];
    const referencedTasks = await Promise.all(
      referencedTaskIds.map((id) => this.tasks.findById(id)),
    );
    const expectedRunId = runId ?? null;
    if (
      referencedTasks.some(
        (task) => task.threadId !== threadId || task.runId !== expectedRunId,
      )
    ) {
      throw new NotFoundException('Agent task not found.');
    }
    if (runId) await this.runs.reserveDelegation(runId);
    const actorAllowedTools = Array.isArray(body.actorAllowedTools)
      ? body.actorAllowedTools.filter(
          (item): item is string => typeof item === 'string',
        )
      : undefined;
    const delegatedAllowedTools = Array.isArray(body.delegatedAllowedTools)
      ? body.delegatedAllowedTools.filter(
          (item): item is string => typeof item === 'string',
        )
      : undefined;
    return this.tasks.delegate({
      threadId,
      runId,
      parentTaskId,
      role,
      title,
      description,
      processType,
      dependsOnTaskIds: Array.isArray(rawDependencies)
        ? rawDependencies.map((item) => (item as string).trim())
        : undefined,
      originalActor: ownerUserId,
      actorAllowedTools,
      delegatedAllowedTools,
    });
  }

  @Get('runtime-events')
  runtimeEventsList(
    @Query('threadId') threadId?: string,
    @Query('runId') runId?: string,
    @Query('beforeSequence') beforeSequence?: string,
    @Query('limit') limit?: string,
  ) {
    const cursor = Number(beforeSequence);
    const pageSize = Number(limit);
    return this.runtimeEvents.list(
      threadId,
      runId,
      'legacy',
      Number.isFinite(cursor) && cursor > 0 ? cursor : undefined,
      Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 200,
    );
  }

  @Get('runtime-events/metrics')
  runtimeEventMetrics(
    @Query('threadId') threadId?: string,
    @Query('runId') runId?: string,
  ) {
    return this.runtimeEvents.metrics(threadId, runId);
  }

  @Get('runs/summary')
  agentRunSummary(@Query('limit') limit?: string) {
    return this.runs.summary(Number(limit) || 500);
  }
}
