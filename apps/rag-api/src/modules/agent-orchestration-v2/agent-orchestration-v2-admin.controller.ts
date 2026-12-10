import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../../common/decorators/public.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { ServiceTokenGuard } from '../../common/guards/service-token.guard';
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

/**
 * Internal bridge for Admin API. Browser requests must use the Admin API, which
 * enforces admin permissions before attaching its service token and actor id.
 */
@Public()
@Controller('rag/admin/agent-ops/v2')
@UseGuards(ServiceTokenGuard)
export class AgentOrchestrationV2AdminController {
  constructor(private readonly orchestration: AgentOrchestrationV2Service) {}

  @Get('capabilities')
  capabilities(@Req() request: Request) {
    return this.orchestration.capabilities(this.actor(request));
  }

  @Post('runs')
  start(@Body() body: unknown, @Req() request: Request) {
    return this.orchestration.start(body, this.actor(request));
  }

  @Get('runs/:runId')
  get(@Param('runId') runId: string, @Req() request: Request) {
    return this.orchestration.get(runId, this.actor(request));
  }

  @Get('runs/:runId/events')
  events(
    @Param('runId') runId: string,
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
  ) {
    const parsed = eventQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }
    return this.orchestration.events(
      runId,
      this.actor(request),
      parsed.data.beforeSequence,
      parsed.data.limit,
    );
  }

  @Post('runs/:runId/resume')
  resume(
    @Param('runId') runId: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const parsed = resumeRunRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }
    return this.orchestration.resume(runId, parsed.data, this.actor(request));
  }

  @Post('runs/:runId/cancel')
  cancel(
    @Param('runId') runId: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const parsed = cancelRunRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }
    return this.orchestration.cancel(runId, parsed.data, this.actor(request));
  }

  private actor(request: Request): JwtPayload {
    const userId = this.header(request, 'x-admin-actor-id');
    if (!userId || userId.length > 128) {
      throw new BadRequestException('x-admin-actor-id is required');
    }
    const tenantId = this.header(request, 'x-admin-tenant-id') || 'legacy';
    if (tenantId.length > 128) {
      throw new BadRequestException('x-admin-tenant-id is invalid');
    }
    return {
      userId,
      username: 'admin-backend',
      role: 'admin',
      authType: 'service',
      tenantId,
    };
  }

  private header(request: Request, name: string): string | undefined {
    const value = request.headers[name];
    return typeof value === 'string' ? value.trim() || undefined : undefined;
  }
}
