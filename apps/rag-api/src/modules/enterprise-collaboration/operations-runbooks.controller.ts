import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { CollaborationAccessService } from './collaboration-access.service';
import {
  parseCollaborationInput as parse,
  resourceId,
} from './collaboration.dto';
import {
  OperationsRunbooksService,
  runbookDecisionInput,
  runbookProposalInput,
} from './operations-runbooks.service';

@Controller('collaboration/projects/:projectId/operations/runbooks')
@UseGuards(JwtAuthGuard)
export class OperationsRunbooksController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly runbooks: OperationsRunbooksService,
  ) {}

  @Get()
  async catalog(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.runbooks.catalog(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Get('plans')
  async list(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.runbooks.list(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post('plans')
  async propose(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.runbooks.propose(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(runbookProposalInput, body),
    );
  }

  @Get('plans/:planId')
  async detail(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('planId') planId: string,
  ) {
    return this.runbooks.detail(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, planId),
    );
  }

  @Patch('plans/:planId/decision')
  async decide(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('planId') planId: string,
    @Body() body: unknown,
  ) {
    return this.runbooks.decide(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, planId),
      parse(runbookDecisionInput, body),
    );
  }

  @Get('plans/:planId/recovery')
  async recoveryStatus(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('planId') planId: string,
  ) {
    return this.runbooks.recoveryReport(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, planId),
    );
  }

  @Get('plans/:planId/recovery/:reportId')
  async recoveryDetail(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('planId') planId: string,
    @Param('reportId') reportId: string,
  ) {
    return this.runbooks.recoveryReport(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, planId),
      false,
      parse(resourceId, reportId),
    );
  }

  @Post('plans/:planId/recovery')
  async verifyRecovery(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('planId') planId: string,
  ) {
    return this.runbooks.recoveryReport(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, planId),
      true,
    );
  }
}
