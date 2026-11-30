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
import { ProjectArtifactVersionsService } from './project-artifact-versions.service';

const proposal = z
  .object({
    requestId: z.uuid(),
    artifactId: resourceId,
    operation: z.enum(['edit', 'restore']),
    instruction: z.string().trim().min(1).max(4000).optional(),
  })
  .strict();
const review = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(2000).default(''),
  })
  .strict();

@Controller(
  'collaboration/projects/:projectId/workflows/:threadId/version-proposals',
)
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:workflow')
export class ProjectArtifactVersionsController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly versions: ProjectArtifactVersionsService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Query('cursor') cursor: unknown,
  ) {
    return this.versions.list(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(
        z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
        cursor,
      ),
    );
  }

  @Post()
  async propose(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Body() body: unknown,
  ) {
    return this.versions.propose(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(proposal, body),
    );
  }

  @Get(':id')
  async get(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('id') id: string,
  ) {
    return this.versions.get(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(resourceId, id),
    );
  }

  @Post(':id/decision')
  async decide(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const decision = parse(review, body);
    return this.versions.decide(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, threadId),
      parse(resourceId, id),
      decision.decision,
      decision.reason,
    );
  }
}
