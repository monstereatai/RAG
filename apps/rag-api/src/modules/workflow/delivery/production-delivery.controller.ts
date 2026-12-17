import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { ApiScopes } from '../../../common/decorators/api-scopes.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../../common/interfaces/api-response.interface';
import { ProductionDeliveryService } from './delivery.service';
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
} from './production-delivery.dto';

/** V1 产研工作流完成岗位审核后的数字工程师交付入口。 */
@Controller('workflows/production')
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:workflow')
export class ProductionDeliveryController {
  constructor(private readonly delivery: ProductionDeliveryService) {}

  @Get(':threadId/delivery')
  get(@Param('threadId') threadId: string, @CurrentUser() user: JwtPayload) {
    return this.delivery.get(threadId, user.userId, user.tenantId);
  }

  @Post(':threadId/delivery/spec')
  proposeSpec(
    @Param('threadId') threadId: string,
    @Body() body: ProposeChangeSpecDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.proposeSpec(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/spec/approve')
  approveSpec(
    @Param('threadId') threadId: string,
    @Body() body: ApproveChangeSpecDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.approveSpec(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/coding/start')
  startCoding(
    @Param('threadId') threadId: string,
    @Body() body: StartDeliveryCodingDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.startCoding(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/coding/cancel')
  cancelDelivery(
    @Param('threadId') threadId: string,
    @Body() body: CancelDeliveryDto | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.cancel(
      threadId,
      body ?? {},
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/review')
  review(
    @Param('threadId') threadId: string,
    @Body() body: ReviewDeliveryCandidateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.review(threadId, body, user.userId, user.tenantId);
  }

  @Post(':threadId/delivery/rework')
  rework(
    @Param('threadId') threadId: string,
    @Body() body: ReworkDeliveryDto | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.rework(
      threadId,
      body ?? {},
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/deployment')
  deploy(
    @Param('threadId') threadId: string,
    @Body() body: StartDeliveryDeploymentDto | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.deploy(
      threadId,
      body ?? {},
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/deployment/reconcile')
  reconcileDeployment(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.reconcileDeployment(
      threadId,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/deployment/rollback')
  rollbackDeployment(
    @Param('threadId') threadId: string,
    @Body() body: RollbackDeliveryDeploymentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.rollbackDeployment(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/acceptance')
  decideAcceptance(
    @Param('threadId') threadId: string,
    @Body() body: DecideBusinessAcceptanceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.decideAcceptance(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/archive')
  archive(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.archive(threadId, user.userId, user.tenantId);
  }

  @Post(':threadId/delivery/pull-request')
  createPullRequest(
    @Param('threadId') threadId: string,
    @Body() body: CreateDeliveryPullRequestDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.createPullRequest(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/pull-request/refresh')
  refreshPullRequest(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.refreshPullRequest(
      threadId,
      user.userId,
      user.tenantId,
    );
  }

  @Get(':threadId/delivery/merge-check')
  mergeCheck(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.mergeCheck(threadId, user.userId, user.tenantId);
  }

  @Post(':threadId/delivery/coding/pause')
  pauseCoding(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.pause(threadId, user.userId, user.tenantId);
  }

  @Post(':threadId/delivery/coding/resume')
  resumeCoding(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.resume(threadId, user.userId, user.tenantId);
  }

  @Get(':threadId/delivery/observability')
  observability(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.getObservability(threadId, user.userId, user.tenantId);
  }

  @Post(':threadId/delivery/supervisor/round')
  supervisorRound(
    @Param('threadId') threadId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.applySupervisorRound(
      threadId,
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post(':threadId/delivery/ci/retry')
  retryCi(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.retryCi(threadId, user.userId, user.tenantId);
  }

  @Get(':threadId/delivery/candidate/diff')
  candidateDiff(
    @Param('threadId') threadId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.delivery.candidateDiff(threadId, user.userId, user.tenantId);
  }
}
