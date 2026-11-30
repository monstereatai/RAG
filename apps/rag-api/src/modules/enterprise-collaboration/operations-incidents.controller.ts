import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { CollaborationAccessService } from './collaboration-access.service';
import {
  parseCollaborationInput as parse,
  resourceId,
} from './collaboration.dto';
import { OperationsIncidentsService } from './operations-incidents.service';
import { operationsAlertReceiverRegistration } from './operations-alert-input';

@Controller('collaboration')
@UseGuards(JwtAuthGuard)
export class OperationsIncidentsController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly incidents: OperationsIncidentsService,
  ) {}

  @Public()
  @HttpCode(202)
  @Post('operations/alertmanager/:receiverId')
  receive(
    @Param('receiverId') receiverId: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
  ) {
    return this.incidents.receive(
      parse(resourceId, receiverId),
      authorization,
      body,
    );
  }

  @Get('projects/:projectId/operations/incidents')
  async list(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.incidents.list(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Get('projects/:projectId/operations/alert-receivers')
  async listReceivers(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.incidents.listReceivers(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post('projects/:projectId/operations/alert-receivers')
  async upsertReceiver(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.incidents.upsertReceiver(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(operationsAlertReceiverRegistration, body),
    );
  }

  @Post('projects/:projectId/operations/incidents/:incidentId/takeover')
  async takeOver(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('incidentId') incidentId: string,
  ) {
    return this.incidents.takeOver(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, incidentId),
    );
  }
}
