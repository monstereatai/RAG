import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ApiScopes } from '../../common/decorators/api-scopes.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { CollaborationAccessService } from '../enterprise-collaboration/collaboration-access.service';
import {
  parseCollaborationInput as parse,
  resourceId,
} from '../enterprise-collaboration/collaboration.dto';
import {
  followupDecision,
  followupRequest,
  ProjectWorkflowFollowupsService,
} from './project-workflow-followups.service';

const id = z.string().regex(/^[a-f0-9]{64}$/);

@Controller('collaboration/projects/:projectId/workflows/:threadId/followups')
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:workflow')
export class ProjectWorkflowFollowupsController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly followups: ProjectWorkflowFollowupsService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Query('cursor') cursor: unknown,
  ) {
    return this.followups.list(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(id.optional(), cursor),
    );
  }

  @Post()
  async propose(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Body() body: unknown,
  ) {
    return this.followups.propose(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(followupRequest, body),
    );
  }

  @Post(':id/decision')
  async decide(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('id') followupId: string,
    @Body() body: unknown,
  ) {
    return this.followups.decide(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(id, followupId),
      parse(followupDecision, body),
    );
  }
}
