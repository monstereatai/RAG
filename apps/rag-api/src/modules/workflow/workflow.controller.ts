import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import {
  buildAgenticWorkflowMermaid,
  parseSseEventTypes,
} from './agentic-workflow.mermaid';
import { ProductionWorkflowService } from './production-workflow.service';
import { ProductionWorkflowQueueService } from './production-workflow-queue.service';
import { GraphService } from '../graph/graph.service';
import {
  CancelProductionWorkflowDto,
  ResumeProductionWorkflowDto,
  ReviseProductionWorkflowDto,
  StartProductionWorkflowDto,
} from './production-workflow.dto';
import {
  buildPlaywayActivityGraph,
  searchPlaywayActivityTemplates,
  searchPlaywayComponents,
} from './playway-component-registry';
import { ApiScopes } from '../../common/decorators/api-scopes.decorator';
import {
  parseCollaborationInput,
  resourcePage,
} from '../enterprise-collaboration/collaboration.dto';

const productionApprovalPage = resourcePage.omit({ q: true });

@Controller('workflows')
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:workflow')
export class WorkflowController {
  constructor(
    private readonly productionWorkflow: ProductionWorkflowService,
    private readonly graphService: GraphService,
    private readonly productionQueue: ProductionWorkflowQueueService,
  ) {}

  @Get('production/queue/status')
  productionQueueStatus() {
    return this.productionQueue.getStatus();
  }

  @Get('production/queue/failed')
  productionQueueFailed(
    @CurrentUser() user: JwtPayload,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = Number.parseInt(limit ?? '50', 10);
    return this.productionQueue.listFailed(
      user.userId,
      Number.isFinite(parsedLimit)
        ? Math.min(Math.max(parsedLimit, 1), 200)
        : 50,
    );
  }

  @Post('production/queue/failed/:jobId/retry')
  productionQueueRetry(
    @Param('jobId') jobId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionQueue.retryFailed(jobId, user.userId);
  }

  @Get('agentic/mermaid')
  getAgenticMermaid(@Query('events') events?: string) {
    return buildAgenticWorkflowMermaid(parseSseEventTypes(events));
  }

  @Post('production')
  startProduction(
    @Body() body: StartProductionWorkflowDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.startAsync(body, user.userId, user.tenantId);
  }

  @Get('production')
  listProduction(@CurrentUser() user: JwtPayload) {
    return this.productionWorkflow.list(user.userId, user.tenantId);
  }

  @Get('production/approvals')
  listProductionApprovals(
    @CurrentUser() user: JwtPayload,
    @Query() query: unknown,
  ) {
    return this.productionWorkflow.listProjectPendingApprovals(
      user.userId,
      user.tenantId,
      parseCollaborationInput(productionApprovalPage, query),
    );
  }

  @Get('production/component-rules')
  getProductionComponentRules(
    @Query('q') query = '',
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = Number.parseInt(limit ?? '18', 10);
    return {
      items: searchPlaywayComponents(
        query,
        Number.isFinite(parsedLimit)
          ? Math.min(Math.max(parsedLimit, 1), 50)
          : 18,
      ),
      total: searchPlaywayComponents(query, 96).length,
    };
  }

  @Get('production/activity-templates')
  getProductionActivityTemplates(
    @Query('q') query = '',
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = Number.parseInt(limit ?? '4', 10);
    return {
      items: searchPlaywayActivityTemplates(
        query,
        Number.isFinite(parsedLimit)
          ? Math.min(Math.max(parsedLimit, 1), 8)
          : 4,
      ),
      total: searchPlaywayActivityTemplates(query, 8).length,
    };
  }

  @Get('production/activity-graph')
  getProductionActivityGraph(@Query('q') query = '') {
    return buildPlaywayActivityGraph(query);
  }

  @Post('production/playway-graph/import')
  importProductionPlaywayGraph(
    @Body() body: { query?: string; sourceId?: string },
    @CurrentUser() user: JwtPayload,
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
      user.userId,
      body.sourceId?.trim() || `playway:${body.query?.trim() || 'all'}`,
    );
  }

  @Post('production/:threadId/resume')
  resumeProduction(
    @Param('threadId') threadId: string,
    @Body() body: ResumeProductionWorkflowDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.resumeAsync(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Get('production/:threadId/approval')
  pendingApproval(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.pendingApproval(
      threadId,
      user.userId,
      user.tenantId,
    );
  }

  @Post('production/:threadId/cancel')
  cancelProduction(
    @Param('threadId') threadId: string,
    @Body() body: CancelProductionWorkflowDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.cancel(
      threadId,
      user.userId,
      user.tenantId,
      body?.reason,
      body?.expectedRunId,
    );
  }

  @Post('production/:threadId/revise')
  reviseProduction(
    @Param('threadId') threadId: string,
    @Body() body: ReviseProductionWorkflowDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.reviseAsync(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Get('production/:threadId/coding-context')
  productionCodingContext(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.codingContext(
      threadId,
      user.userId,
      user.tenantId,
    );
  }

  @Get('production/:threadId/handoff')
  productionHandoff(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.handoffManifest(
      threadId,
      user.userId,
      user.tenantId,
    );
  }

  @Get('production/:threadId/playway-preview')
  productionPlaywayPreview(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.playwayPreview(
      threadId,
      user.userId,
      user.tenantId,
    );
  }

  @Get('production/:threadId')
  productionStatus(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.productionWorkflow.status(threadId, user.userId, user.tenantId);
  }
}
