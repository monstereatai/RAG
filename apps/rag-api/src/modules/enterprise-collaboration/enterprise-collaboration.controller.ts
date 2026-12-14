import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  type MessageEvent,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Sse,
  StreamableFile,
} from '@nestjs/common';
import {
  catchError,
  exhaustMap,
  of,
  takeUntil,
  timer,
  type Observable,
} from 'rxjs';
import { z } from 'zod';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipTransform } from '../../common/decorators/skip-transform.decorator';
import { JwtPayload } from '../../common/interfaces/api-response.interface';
import { BusinessProjectsService } from './business-projects.service';
import { CollaborationAccessService } from './collaboration-access.service';
import {
  createGroup,
  createProject,
  collaborationMessageSearch,
  collaborationTaskSearch,
  documentPreviewCursor,
  messageSequence,
  messagePage,
  parseCollaborationInput as parse,
  projectResourceType,
  projectContextRequest,
  projectDocumentsPage,
  resourceId,
  resourcePage,
  sendGroupMessage,
  updateGroupDefaultProject,
  updateGroupMember,
  updateMember,
  updateResource,
  workspaceLinksPage,
  workspaceId as workspaceIdSchema,
} from './collaboration.dto';
import { CollaborationGroupsService } from './collaboration-groups.service';
import { GroupMessagePrefsService } from './group-message-prefs.service';

const groupMessagePrefsPatch = z
  .object({
    pinMessageId: resourceId.optional(),
    unpinMessageId: resourceId.optional(),
    muted: z.boolean().optional(),
    unreadCursor: z.union([messageSequence, z.null()]).optional(),
  })
  .strict();
const agentFavoritePatch = z.object({ favorite: z.boolean() }).strict();

@Controller('collaboration/directory')
export class CollaborationDirectoryController {
  constructor(private readonly access: CollaborationAccessService) {}

  @Get()
  async list(@CurrentUser() user: JwtPayload, @Query() query: unknown) {
    return this.access.listEmployees(
      await this.access.authenticate(user),
      parse(resourcePage, query),
    );
  }

  @Patch('agents/:agentId/favorite')
  async setFavorite(
    @CurrentUser() user: JwtPayload,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    return this.access.setAgentFavorite(
      actor,
      parse(resourceId, agentId),
      parse(agentFavoritePatch, body).favorite,
    );
  }
}

@Controller('collaboration/search')
export class CollaborationSearchController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
    private readonly projects: BusinessProjectsService,
  ) {}

  @Get('messages')
  async searchMessages(
    @CurrentUser() user: JwtPayload,
    @Query() query: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    const input = parse(collaborationMessageSearch, query);
    return this.groups.searchMessages(actor, input.q, input.limit);
  }

  @Get('tasks')
  async searchTasks(@CurrentUser() user: JwtPayload, @Query() query: unknown) {
    const actor = await this.access.authenticate(user);
    return this.projects.searchWorkflowTasks(
      actor,
      parse(collaborationTaskSearch, query),
    );
  }
}

@Controller('collaboration/groups')
export class CollaborationGroupsController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
    private readonly projects: BusinessProjectsService,
    private readonly messagePrefs: GroupMessagePrefsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: JwtPayload, @Query() query: unknown) {
    const actor = await this.access.authenticate(user);
    const page = await this.groups.list(actor, parse(resourcePage, query));
    const prefs = await Promise.all(
      page.items.map((group) =>
        this.messagePrefs.get(actor.tenantId, actor.userId, group.id),
      ),
    );
    const availableGroups = page.items.flatMap((group, index) =>
      prefs[index]?.available === false
        ? []
        : [{ groupId: group.id, after: prefs[index]?.unreadCursor }],
    );
    const unreadCounts = await this.groups.unreadCounts(actor, availableGroups);
    return {
      ...page,
      items: page.items.map((group, index) => {
        if (prefs[index]?.available === false) {
          return { ...group, messagePrefsAvailable: false };
        }
        return {
          ...group,
          messagePrefsAvailable: true,
          unreadCount: unreadCounts[group.id] ?? 0,
          muted: prefs[index]?.muted ?? false,
        };
      }),
    };
  }

  @Post()
  async create(@CurrentUser() user: JwtPayload, @Body() body: unknown) {
    return this.groups.create(
      await this.access.authenticate(user),
      parse(createGroup, body),
    );
  }

  @Get(':id')
  async get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.groups.detail(
      await this.access.authenticate(user),
      parse(resourceId, id),
    );
  }

  /** E14.01 — pin / mute / unread cursor (Redis, cross-device). */
  @Get(':id/message-prefs')
  async getMessagePrefs(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    const actor = await this.access.authenticate(user);
    const groupId = parse(resourceId, id);
    await this.groups.detail(actor, groupId);
    return this.messagePrefs.get(actor.tenantId, actor.userId, groupId);
  }

  @Patch(':id/message-prefs')
  async patchMessagePrefs(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    const groupId = parse(resourceId, id);
    await this.groups.detail(actor, groupId);
    return this.messagePrefs.patch(
      actor.tenantId,
      actor.userId,
      groupId,
      parse(groupMessagePrefsPatch, body),
    );
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.groups.update(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(updateResource, body),
    );
  }

  @Get(':id/members')
  async members(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.groups.members(
      await this.access.authenticate(user),
      parse(resourceId, id),
    );
  }

  @Get(':id/projects')
  async linkedProjects(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.projects.list(
      await this.access.authenticate(user),
      parse(resourcePage, query),
      parse(resourceId, id),
    );
  }

  @Get(':id/default-project')
  async defaultProject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return {
      project: await this.projects.groupDefault(
        await this.access.authenticate(user),
        parse(resourceId, id),
      ),
    };
  }

  @Put(':id/default-project')
  async setDefaultProject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return {
      project: await this.projects.setGroupDefault(
        await this.access.authenticate(user),
        parse(resourceId, id),
        parse(updateGroupDefaultProject, body).projectId,
      ),
    };
  }

  // path-to-regexp v8 + Swagger 不支持 :param(regex)；human|agent 由 zod 校验。
  @Put(':id/members/:memberType/:memberId')
  async putTypedMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('memberType') memberType: string,
    @Param('memberId') memberId: string,
    @Body() body: unknown,
  ) {
    const parsed = parse(updateGroupMember, {
      ...(body && typeof body === 'object' ? body : {}),
      memberType,
    });
    return this.groups.setGroupMember(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parsed.memberType,
      parse(resourceId, memberId),
      parsed.role,
    );
  }

  @Delete(':id/members/:memberType/:memberId')
  async removeTypedMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('memberType') memberType: string,
    @Param('memberId') memberId: string,
  ) {
    const typed = parse(updateGroupMember, {
      memberType,
      role: 'member',
    }).memberType;
    return this.groups.setGroupMember(
      await this.access.authenticate(user),
      parse(resourceId, id),
      typed,
      parse(resourceId, memberId),
      null,
    );
  }

  @Put(':id/members/:userId')
  async putMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    return this.groups.setMember(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, userId),
      parse(updateMember, body).role,
    );
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.groups.setMember(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, userId),
      null,
    );
  }

  @Get(':id/messages')
  async messages(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.groups.listMessages(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(messagePage, query),
    );
  }

  @Post(':id/messages')
  async send(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.groups.sendMessage(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(sendGroupMessage, body),
    );
  }

  @Post(':id/messages/:messageId/projects')
  async createMessageProject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Body() body: unknown,
  ) {
    return this.projects.createFromMessage(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, messageId),
      parse(createProject, body),
    );
  }

  @Put(':id/messages/:messageId/projects/:projectId')
  async bindMessageProject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.bindMessage(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, messageId),
      parse(resourceId, projectId),
    );
  }

  @Sse(':id/messages/stream')
  @SkipTransform()
  async followMessages(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query('after') after: string | undefined,
    @Headers('last-event-id') lastEventId: string | undefined,
  ): Promise<Observable<MessageEvent>> {
    const groupId = parse(resourceId, id);
    const actor = await this.access.authenticate(user);
    let cursor = parse(messagePage, { after: after ?? lastEventId }).after;
    await this.groups.detail(actor, groupId);

    return timer(0, 2_500).pipe(
      exhaustMap(async (): Promise<MessageEvent> => {
        await this.access.requireTenantMember(actor.tenantId, actor.userId);
        const page = await this.groups.listMessages(actor, groupId, {
          after: cursor,
          limit: 50,
        });
        const last = page.items[page.items.length - 1];
        if (!last) return { type: 'heartbeat', data: {} };
        cursor = last.sequence;
        return { type: 'messages', id: cursor, data: page };
      }),
      takeUntil(timer(60_000)),
      catchError(() => of({ type: 'closed', data: {} })),
    );
  }

  @Get(':id/messages/:messageId')
  async getMessage(
    @CurrentUser() user: JwtPayload,
    @Param('id') groupId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.groups.getMessage(
      await this.access.authenticate(user),
      parse(resourceId, groupId),
      parse(resourceId, messageId),
    );
  }
}

const linkedGroupsPage = resourcePage.omit({ q: true });
const resourceCandidatePage = resourcePage.extend({
  type: projectResourceType,
});
const linkGroup = z.object({ sourceMessageId: resourceId.optional() }).strict();

@Controller('collaboration/projects')
export class BusinessProjectsController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly projects: BusinessProjectsService,
    private readonly artifacts: ArtifactsService,
  ) {}

  @Get('workspace-links')
  async workspaceLinks(
    @CurrentUser() user: JwtPayload,
    @Query() query: unknown,
  ) {
    return this.projects.listWorkspaceLinks(
      await this.access.authenticate(user),
      parse(workspaceLinksPage, query),
    );
  }

  /** Remove only the current user's link; works after project access is revoked. */
  @Delete('workspace-links/:workspaceId')
  async unlinkWorkspace(
    @CurrentUser() user: JwtPayload,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.projects.unlinkWorkspace(
      await this.access.authenticate(user),
      parse(workspaceIdSchema, workspaceId),
    );
  }

  @Get()
  async list(@CurrentUser() user: JwtPayload, @Query() query: unknown) {
    return this.projects.list(
      await this.access.authenticate(user),
      parse(resourcePage, query),
    );
  }

  @Post()
  async create(@CurrentUser() user: JwtPayload, @Body() body: unknown) {
    return this.projects.create(
      await this.access.authenticate(user),
      parse(createProject, body),
    );
  }

  @Get('artifacts')
  async workflowArtifacts(
    @CurrentUser() user: JwtPayload,
    @Query() query: unknown,
  ) {
    return this.projects.listWorkflowArtifacts(
      await this.access.authenticate(user),
      parse(resourcePage, query),
    );
  }

  @Get(':id')
  async get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.projects.detail(
      await this.access.authenticate(user),
      parse(resourceId, id),
    );
  }

  @Put(':id/workspaces/:workspaceId')
  async linkWorkspace(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.projects.linkWorkspace(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(workspaceIdSchema, workspaceId),
    );
  }

  @Get(':projectId/documents')
  async projectDocuments(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.projects.projectDocuments(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(projectDocumentsPage, { cursor, limit }),
    );
  }

  @Get(':projectId/documents/:docId/preview')
  async projectDocument(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('docId') docId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.projects.projectDocument(
      await this.access.authenticate(user),
      parse(resourceId, projectId),
      parse(resourceId, docId),
      cursor === undefined ? undefined : parse(documentPreviewCursor, cursor),
    );
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.projects.update(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(updateResource, body),
    );
  }

  @Get(':id/members')
  async members(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.projects.members(
      await this.access.authenticate(user),
      parse(resourceId, id),
    );
  }

  @Put(':id/members/:userId')
  async putMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    return this.projects.setMember(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, userId),
      parse(updateMember, body).role,
    );
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.projects.setMember(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, userId),
      null,
    );
  }

  @Get(':id/groups')
  async groups(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.projects.listLinkedGroups(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(linkedGroupsPage, query),
    );
  }

  @Put(':id/groups/:groupId')
  async link(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('groupId') groupId: string,
    @Body() body: unknown,
  ) {
    return this.projects.linkGroup(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, groupId),
      parse(linkGroup, body).sourceMessageId,
    );
  }

  @Delete(':id/groups/:groupId')
  async unlinkGroup(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('groupId') groupId: string,
  ) {
    return this.projects.unlink(
      await this.access.authenticate(user),
      parse(resourceId, id),
      'group',
      parse(resourceId, groupId),
    );
  }

  @Get(':id/resources')
  async resources(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.projects.listOwnedResourceLinks(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(linkedGroupsPage, query),
    );
  }

  @Post(':id/context')
  @HttpCode(200)
  async projectContext(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.projects.buildProjectContext(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(projectContextRequest, body),
    );
  }

  @Get(':id/source-messages')
  async sourceMessages(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.projects.listSourceMessages(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(linkedGroupsPage, query),
    );
  }

  @Get(':id/source-messages/:messageId')
  async sourceMessage(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
  ) {
    return this.projects.getSourceMessage(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, messageId),
    );
  }

  @Get(':id/resource-candidates')
  async candidates(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    const { type, ...page } = parse(resourceCandidatePage, query);
    return this.projects.listResourceCandidates(
      actor,
      parse(resourceId, id),
      type,
      page,
    );
  }

  @Get(':id/workflows/:threadId/latest-run')
  async latestWorkflowRun(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('threadId') threadId: string,
  ) {
    return this.projects.latestWorkflowRun(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, threadId),
    );
  }

  @Get(':id/workflows/:threadId/outputs/:kind')
  async workflowOutputs(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Param('kind') kind: string,
    @Query() query: unknown,
  ) {
    return this.projects.listWorkflowOutputs(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, threadId),
      parse(z.enum(['task', 'artifact']), kind),
      parse(linkedGroupsPage, query),
    );
  }

  @Get(':id/workflows/:threadId/outputs/artifact/:artifactId')
  async workflowArtifactPreview(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Param('artifactId') artifactId: string,
  ) {
    return this.projects.previewWorkflowArtifact(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(resourceId, threadId),
      parse(resourceId, artifactId),
    );
  }

  @SkipTransform()
  @Get(':id/workflows/:threadId/outputs/artifact/:artifactId/download')
  async downloadWorkflowArtifact(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('threadId') rawThreadId: string,
    @Param('artifactId') rawArtifactId: string,
  ) {
    const actor = await this.access.authenticate(user);
    const threadId = parse(resourceId, rawThreadId);
    const artifactId = parse(resourceId, rawArtifactId);
    await this.projects.latestWorkflowRun(
      actor,
      parse(resourceId, id),
      threadId,
    );
    const { artifact, body } = await this.artifacts.getFileOwned(
      artifactId,
      actor.userId,
      { tenantId: actor.tenantId, threadId },
    );
    const filename = encodeURIComponent(artifact.filename).replace(/'/g, '%27');
    return new StreamableFile(body, {
      disposition: `attachment; filename*=UTF-8''${filename}`,
      length: body.length,
    });
  }

  @Put(':id/resources/:type/:resourceId')
  async putResource(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('type') type: string,
    @Param('resourceId') target: string,
  ) {
    return this.projects.linkOwnedResource(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(projectResourceType, type),
      parse(resourceId, target),
    );
  }

  @Get(':id/resources/:type/:resourceId/location')
  async locateResource(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('type') type: string,
    @Param('resourceId') target: string,
  ) {
    return this.projects.locateResource(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(z.enum(['approval', 'verification', 'data_source']), type),
      parse(resourceId, target),
    );
  }

  @Delete(':id/resources/:type/:resourceId')
  async removeResource(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('type') type: string,
    @Param('resourceId') target: string,
  ) {
    return this.projects.unlink(
      await this.access.authenticate(user),
      parse(resourceId, id),
      parse(projectResourceType, type),
      parse(resourceId, target),
    );
  }
}
