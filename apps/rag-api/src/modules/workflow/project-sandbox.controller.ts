import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { DataSource, MoreThan } from 'typeorm';
import { z } from 'zod';
import { ApiScopes } from '../../common/decorators/api-scopes.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { GeneratedArtifactEntity } from '../../providers/db/entities/generated-artifact.entity';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { BusinessProjectsService } from '../enterprise-collaboration/business-projects.service';
import { CollaborationAccessService } from '../enterprise-collaboration/collaboration-access.service';
import {
  parseCollaborationInput,
  resourceId,
} from '../enterprise-collaboration/collaboration.dto';
import { ProductionProjectWorkspaceService } from './production-project-workspace.service';

const role = z.enum(['frontend', 'backend', 'qa']);
const repository = z.object({
  sourceProvider: z.enum(['github', 'gitee', 'gitlab']),
  sourceRepositoryId: z.string().min(1).max(80),
  sourceRepositoryName: z.string().min(1),
  sourceEdited: z.literal(false).optional(),
  restoredFromArtifactId: z.undefined().optional(),
});
const metadata = z.object({
  studio: z.literal('production'),
  target: z.enum([
    'vue-page',
    'react-page',
    'vue-dashboard',
    'react-dashboard',
    'nestjs-api',
    'git-repository',
  ]),
  role: role.optional().catch(undefined),
  roles: z.array(role).optional().catch(undefined),
});
const sourceInput = z
  .object({
    artifactId: resourceId,
    role,
    origin: z.enum(['zip', 'git']),
  })
  .strict();
const commandInput = z
  .object({ task: z.enum(['lint', 'test', 'build']) })
  .strict();
const discardInput = z.object({ confirmDiscard: z.literal(true) }).strict();

function workspaceSource(
  artifact: Pick<
    GeneratedArtifactEntity,
    'id' | 'title' | 'filename' | 'metadata'
  >,
) {
  if (!artifact.filename.toLowerCase().endsWith('.zip')) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(artifact.metadata ?? 'null') as unknown;
  } catch {
    return null;
  }
  const parsed = metadata.safeParse(raw).data;
  if (!parsed) return null;
  const repo =
    parsed.target === 'git-repository'
      ? repository.safeParse(raw).data
      : undefined;
  const roles =
    parsed.target === 'git-repository'
      ? [
          ...new Set([
            ...(parsed.roles ?? []),
            ...(parsed.role ? [parsed.role] : []),
          ]),
        ]
      : [
          parsed.target === 'nestjs-api'
            ? ('backend' as const)
            : ('frontend' as const),
        ];
  if (!roles.length) return null;
  return {
    id: artifact.id,
    title: artifact.title,
    roles,
    repository: repo
      ? {
          provider: repo.sourceProvider,
          repositoryId: repo.sourceRepositoryId,
          name: repo.sourceRepositoryName,
        }
      : null,
  };
}

@Controller('collaboration/projects/:projectId/workflows/:threadId/sandbox')
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:workflow')
export class ProjectSandboxController {
  constructor(
    private readonly db: DataSource,
    private readonly access: CollaborationAccessService,
    private readonly projects: BusinessProjectsService,
    private readonly artifacts: ArtifactsService,
    private readonly workspace: ProductionProjectWorkspaceService,
  ) {}

  @Get()
  async status(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
  ) {
    const { actor, threadId } = await this.scope(user, projectId, rawThreadId);
    return this.workspace.getStatus(threadId, actor.userId, actor.tenantId);
  }

  @Get('sources')
  async sources(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
    @Query('cursor') rawCursor: unknown,
  ) {
    const { actor, threadId } = await this.scope(user, projectId, rawThreadId);
    const cursor = parseCollaborationInput(resourceId.optional(), rawCursor);
    const limit = 30;
    const records = await this.db.getRepository(GeneratedArtifactEntity).find({
      select: { id: true, title: true, filename: true, metadata: true },
      where: {
        ownerUserId: actor.userId,
        tenantId: actor.tenantId,
        threadId,
        kind: 'code',
        status: 'ready',
        ...(cursor ? { id: MoreThan(cursor) } : {}),
      },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return {
      items: records.slice(0, limit).flatMap((record) => {
        const source = workspaceSource(record);
        if (!source) return [];
        const { repository, ...details } = source;
        return [
          {
            ...details,
            repository: repository
              ? { provider: repository.provider, name: repository.name }
              : null,
          },
        ];
      }),
      nextCursor: records.length > limit ? records[limit - 1].id : null,
    };
  }

  @Post()
  async start(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
    @Body() rawInput: unknown,
  ) {
    const { actor, threadId } = await this.scope(
      user,
      projectId,
      rawThreadId,
      true,
    );
    const input = parseCollaborationInput(sourceInput, rawInput);
    const artifact = await this.artifacts.getStudioVersion(
      input.artifactId,
      actor.userId,
      threadId,
      { tenantId: actor.tenantId, manager: this.db.manager },
    );
    const source =
      artifact.kind === 'code' && artifact.status === 'ready'
        ? workspaceSource(artifact)
        : null;
    if (!source?.roles.includes(input.role)) {
      throw new NotFoundException('找不到该岗位可用的工作区源码');
    }
    const task = input.role === 'qa' ? 'verify' : 'code';
    if (input.origin === 'git') {
      if (!source.repository)
        throw new NotFoundException('找不到已授权的 Git 来源');
      await this.workspace.validateCodingArtifact(
        threadId,
        actor.userId,
        actor.tenantId,
        artifact.id,
        input.role,
        task,
        true,
      );
      return this.workspace.startWorkspace(
        threadId,
        actor.userId,
        actor.tenantId,
        undefined,
        input.role,
        task,
        true,
        source.repository,
      );
    }
    return this.workspace.startWorkspace(
      threadId,
      actor.userId,
      actor.tenantId,
      artifact.id,
      input.role,
      task,
      true,
    );
  }

  @Post('resume')
  async resume(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
  ) {
    const { actor, threadId } = await this.scope(
      user,
      projectId,
      rawThreadId,
      true,
    );
    return this.workspace.resumeWorkspace(
      threadId,
      actor.userId,
      actor.tenantId,
    );
  }

  @Post('commands')
  async runCommand(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
    @Body() rawInput: unknown,
  ) {
    const { actor, threadId } = await this.scope(
      user,
      projectId,
      rawThreadId,
      true,
    );
    const { task } = parseCollaborationInput(commandInput, rawInput);
    return this.workspace.runCommand(
      threadId,
      actor.userId,
      actor.tenantId,
      `npm run ${task}`,
      240,
    );
  }

  @Post('export')
  async export(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
  ) {
    const { actor, threadId } = await this.scope(
      user,
      projectId,
      rawThreadId,
      true,
    );
    const { id, title, filename } = await this.workspace.exportWorkspace(
      threadId,
      actor.userId,
      actor.tenantId,
    );
    return { id, title, filename };
  }

  @Post('destroy')
  async destroy(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') rawThreadId: string,
    @Body() rawInput: unknown,
  ) {
    const { actor, threadId } = await this.scope(
      user,
      projectId,
      rawThreadId,
      true,
    );
    const { confirmDiscard } = parseCollaborationInput(discardInput, rawInput);
    return this.workspace.destroyWorkspace(
      threadId,
      actor.userId,
      actor.tenantId,
      confirmDiscard,
    );
  }

  private async scope(
    user: JwtPayload,
    rawProjectId: string,
    rawThreadId: string,
    write = false,
  ) {
    const actor = await this.access.authenticate(user);
    const threadId = parseCollaborationInput(resourceId, rawThreadId);
    const projectId = parseCollaborationInput(resourceId, rawProjectId);
    await this.projects.latestWorkflowRun(actor, projectId, threadId, write);
    return { actor, threadId };
  }
}
