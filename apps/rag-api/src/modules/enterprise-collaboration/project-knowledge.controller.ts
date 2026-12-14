import { Body, Controller, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { CollaborationAccessService } from './collaboration-access.service';
import { parseCollaborationInput as parse } from './collaboration.dto';
import { ProjectKnowledgeService } from './project-knowledge.service';

const id = z.string().trim().min(1).max(64);
@Controller('collaboration/projects/:projectId/knowledge-bases')
export class ProjectKnowledgeController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly knowledge: ProjectKnowledgeService,
  ) {}
  @Post()
  async create(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') project: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    return this.knowledge.create(
      actor,
      parse(id, project),
      parse(
        z.object({ name: z.string().trim().min(1).max(160) }).strict(),
        body,
      ).name,
    );
  }
  @Put(':kb')
  async bind(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') project: string,
    @Param('kb') kb: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    return this.knowledge.bind(
      actor,
      parse(id, project),
      parse(id, kb),
      parse(z.object({ enabled: z.boolean() }).strict(), body).enabled,
    );
  }
  @Put(':kb/documents/:docId')
  async link(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') project: string,
    @Param('kb') kb: string,
    @Param('docId') doc: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    return this.knowledge.link(
      actor,
      parse(id, project),
      parse(id, kb),
      parse(id, doc),
      parse(z.object({ indexGeneration: id }).strict(), body).indexGeneration,
    );
  }
}
