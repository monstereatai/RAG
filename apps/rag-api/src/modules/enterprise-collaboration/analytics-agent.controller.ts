import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { CollaborationAccessService } from './collaboration-access.service';
import {
  parseCollaborationInput as parse,
  resourceId,
} from './collaboration.dto';
import {
  AnalyticsAgentService,
  analyticsQuery,
  analyticsSqlPreview,
  analyticsSqlExecution,
} from './analytics-agent.service';

const reportQuery = z
  .object({
    format: z.enum(['md', 'csv', 'xlsx']).default('md'),
    result: z.coerce.number().int().min(0).max(3).default(0),
  })
  .strict();

@Controller('collaboration/projects/:projectId/analytics')
@UseGuards(JwtAuthGuard)
export class AnalyticsAgentController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly analytics: AnalyticsAgentService,
  ) {}

  @Get('profile')
  async profile(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.analytics.profile(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post('queries')
  async query(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.analytics.query(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(analyticsQuery, body),
    );
  }

  @Post('sql/preview')
  async previewSql(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.analytics.previewSql(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(analyticsSqlPreview, body),
    );
  }

  @Post('sql/execute')
  async executeSql(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.analytics.executeSql(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(analyticsSqlExecution, body),
    );
  }

  @Get('queries/:runId')
  async receipt(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    return this.analytics.receipt(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, runId),
    );
  }
  @Get('queries/:runId/report/download')
  async report(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Query() query: unknown,
    @Res() response: Response,
  ) {
    const { format, result } = parse(reportQuery, query);
    const document = await this.analytics.report(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, runId),
      format,
      result,
    );
    response.setHeader('Content-Type', document.contentType);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(document.body);
  }
}
