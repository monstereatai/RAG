import {
  BadRequestException,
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
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import {
  cancelRunRequestSchema,
  resumeRunRequestSchema,
} from './contracts/orchestration-v2.types';
import { AgentOrchestrationV2Service } from './application/orchestration-v2.service';

const eventQuerySchema = z
  .object({
    beforeSequence: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();

@Controller('agent-runtime/v2')
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:agent')
export class AgentOrchestrationV2Controller {
  constructor(private readonly orchestration: AgentOrchestrationV2Service) {}

  @Get('capabilities')
  capabilities(@CurrentUser() user: JwtPayload) {
    return this.orchestration.capabilities(user);
  }

  @Post('runs')
  start(@Body() body: unknown, @CurrentUser() user: JwtPayload) {
    return this.orchestration.start(body, user);
  }

  @Get('runs/:runId')
  get(@Param('runId') runId: string, @CurrentUser() user: JwtPayload) {
    return this.orchestration.get(runId, user);
  }

  @Get('runs/:runId/events')
  events(
    @Param('runId') runId: string,
    @Query() query: Record<string, unknown>,
    @CurrentUser() user: JwtPayload,
  ) {
    const parsed = eventQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }
    return this.orchestration.events(
      runId,
      user,
      parsed.data.beforeSequence,
      parsed.data.limit,
    );
  }

  @Post('runs/:runId/resume')
  resume(
    @Param('runId') runId: string,
    @Body() body: unknown,
    @CurrentUser() user: JwtPayload,
  ) {
    const parsed = resumeRunRequestSchema.safeParse(body ?? {});
    if (!parsed.success)
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    return this.orchestration.resume(runId, parsed.data, user);
  }

  @Post('runs/:runId/cancel')
  cancel(
    @Param('runId') runId: string,
    @Body() body: unknown,
    @CurrentUser() user: JwtPayload,
  ) {
    const parsed = cancelRunRequestSchema.safeParse(body ?? {});
    if (!parsed.success)
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    return this.orchestration.cancel(runId, parsed.data, user);
  }
}
