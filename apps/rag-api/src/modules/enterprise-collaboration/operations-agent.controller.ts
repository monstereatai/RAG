import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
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
  evidenceIdInput,
  OperationsAgentService,
  operationsAlertShareInput,
  operationsDiagnosticInput,
} from './operations-agent.service';

@Controller('collaboration/projects/:projectId/operations')
@UseGuards(JwtAuthGuard)
export class OperationsAgentController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly operations: OperationsAgentService,
  ) {}

  @Get('profile')
  async profile(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.operations.profile(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post('diagnostics')
  async run(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.operations.run(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(operationsDiagnosticInput, body),
    );
  }

  @Get('diagnostics/:runId')
  async receipt(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    return this.operations.receipt(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, runId),
    );
  }

  @Get('diagnostics/:runId/evidence/:evidenceId')
  async evidence(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Param('evidenceId') evidenceId: string,
  ) {
    return this.operations.evidence(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, runId),
      parse(evidenceIdInput, evidenceId),
    );
  }

  @Post('diagnostics/:runId/evidence/:evidenceId/share')
  async shareAlert(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Param('evidenceId') evidenceId: string,
    @Body() body: unknown,
  ) {
    const { groupId } = parse(operationsAlertShareInput, body);
    return this.operations.shareAlert(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, runId),
      parse(evidenceIdInput, evidenceId),
      groupId,
    );
  }

  @Get('shared-alerts/:shareId')
  async sharedAlert(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('shareId') shareId: string,
    @Query('groupId') groupId: unknown,
  ) {
    return this.operations.sharedAlert(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(evidenceIdInput, shareId),
      parse(resourceId, groupId),
    );
  }

  @Get('tasks/:taskId')
  async task(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.operations.task(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, taskId),
    );
  }
}
