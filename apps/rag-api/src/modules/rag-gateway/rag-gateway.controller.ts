import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { JwtPayload } from '../../common/interfaces/api-response.interface';
import {
  RagContextDto,
  RagProjectSearchDto,
  RagSearchDto,
} from './rag-gateway.dto';
import { RagGatewayService } from './rag-gateway.service';
import { ApiScopes } from '../../common/decorators/api-scopes.decorator';

@Controller('rag')
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:search')
export class RagGatewayController {
  constructor(private readonly ragGatewayService: RagGatewayService) {}

  @Post('search')
  search(@Body() body: RagSearchDto, @CurrentUser() user: JwtPayload) {
    return this.ragGatewayService.search(body, user.userId, user.tenantId);
  }

  @Post('search/projects')
  searchProjects(
    @Body() body: RagProjectSearchDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ragGatewayService.searchProjects(
      body,
      user.userId,
      user.tenantId,
    );
  }

  @Post('context')
  context(@Body() body: RagContextDto, @CurrentUser() user: JwtPayload) {
    return this.ragGatewayService.context(body, user.userId, user.tenantId);
  }
}
