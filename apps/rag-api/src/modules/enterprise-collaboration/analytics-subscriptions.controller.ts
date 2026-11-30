import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { AnalyticsSubscriptionsService } from './analytics-subscriptions.service';
import { subscriptionInput } from './analytics-subscription.policy';
import { CollaborationAccessService } from './collaboration-access.service';
import {
  parseCollaborationInput as parse,
  resourceId,
} from './collaboration.dto';

const change = z.object({ enabled: z.boolean() }).strict();

@Controller('collaboration/projects/:projectId/analytics/subscriptions')
@UseGuards(JwtAuthGuard)
export class AnalyticsSubscriptionsController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly subscriptions: AnalyticsSubscriptionsService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.subscriptions.list(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post()
  async create(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() input: unknown,
  ) {
    return this.subscriptions.create(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(subscriptionInput, input),
    );
  }

  @Patch(':id')
  async setEnabled(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    return this.subscriptions.setEnabled(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, id),
      parse(change, input).enabled,
    );
  }
}
