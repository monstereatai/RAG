import { Module } from '@nestjs/common';
import { RagModule } from '../../rag/rag.module';
import { EnterpriseCollaborationModule } from '../enterprise-collaboration/enterprise-collaboration.module';
import { SkillsModule } from '../skills/skills.module';
import { RagGatewayController } from './rag-gateway.controller';
import { RagGatewayService } from './rag-gateway.service';

@Module({
  imports: [RagModule, SkillsModule, EnterpriseCollaborationModule],
  controllers: [RagGatewayController],
  providers: [RagGatewayService],
})
export class RagGatewayModule {}
