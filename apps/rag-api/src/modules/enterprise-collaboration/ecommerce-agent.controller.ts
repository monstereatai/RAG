import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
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
  commerceImport,
  commerceMetricQuery,
  commerceMetricPublication,
  commerceQuestion,
  commerceReport,
  commerceSaleDecision,
  commerceSaleDraft,
  commerceSaleText,
  parseCommerceSaleText,
} from './ecommerce-agent.contract';
import { EcommerceAgentService } from './ecommerce-agent.service';

const approvalId = z.string().regex(/^[a-f0-9]{64}$/);
const receiptTarget = z.object({ groupId: resourceId }).strict();

@Controller('collaboration/projects/:projectId/ecommerce')
@UseGuards(JwtAuthGuard)
export class EcommerceAgentController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly agent: EcommerceAgentService,
  ) {}

  @Get('profile')
  async profile(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.agent.profile(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Get('shops')
  async shops(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.agent.shops(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post('sources')
  async import(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    const { requestId, ...snapshot } = parse(commerceImport, body);
    return this.agent.importSource(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      requestId,
      snapshot,
    );
  }

  @Post('reports')
  async report(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.agent.report(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(commerceReport, body),
    );
  }
  @Post('ask')
  async ask(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.agent.ask(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(commerceQuestion, body),
    );
  }

  @Post('metrics')
  async metrics(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.agent.metrics(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(commerceMetricQuery, body),
    );
  }

  @Post('metrics/publish')
  async publishMetrics(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    const { groupId, ...query } = parse(commerceMetricPublication, body);
    return this.agent.publishMetrics(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      groupId,
      query,
    );
  }

  @Get('sales/approvals')
  async salesApprovals(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.agent.salesApprovals(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
    );
  }

  @Post('sales/approvals')
  async proposeSale(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    return this.agent.proposeSale(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(commerceSaleDraft, body),
    );
  }

  @Post('sales/approvals/:id/decision')
  async decideSale(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.agent.decideSale(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(approvalId, id),
      parse(commerceSaleDecision, body),
    );
  }

  @Get('sales/approvals/:id')
  async saleApproval(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('id') id: string,
  ) {
    return this.agent.salesApproval(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(approvalId, id),
    );
  }

  @Post('sales/approvals/:id/publish-receipt')
  async publishReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.agent.publishSalesReceipt(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(approvalId, id),
      parse(receiptTarget, body).groupId,
    );
  }

  @Post('sales/approvals/from-text')
  async proposeText(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    const draft = parseCommerceSaleText(parse(commerceSaleText, body));
    if (!draft) {
      throw new BadRequestException(
        '请补全有效的编号、日期、金额和数量，例如：录入销售 编号 S1 日期 2026-11-27 金额 12.50 数量 2',
      );
    }
    return this.agent.proposeSale(actor, parse(resourceId, projectId), draft);
  }
}
