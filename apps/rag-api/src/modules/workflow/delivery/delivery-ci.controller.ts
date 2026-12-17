import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { Public } from '../../../common/decorators/public.decorator';
import { ProductionDeliveryService } from './delivery.service';

/**
 * 独立 CI 的签名回调入口。不使用用户 JWT；来源认证由 HMAC 签名完成，
 * 候选摘要、检查批次、环境、事件 ID 与状态由 DeliveryCiCoordinator 校验。
 */
@Controller('workflows/production')
@Public()
export class DeliveryCiController {
  constructor(private readonly delivery: ProductionDeliveryService) {}

  @Post(':threadId/delivery/ci/callback')
  @HttpCode(200)
  ciCallback(
    @Param('threadId') threadId: string,
    @Headers('x-ci-signature') signature: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.delivery.handleCiCallback(threadId, signature, body);
  }
}
