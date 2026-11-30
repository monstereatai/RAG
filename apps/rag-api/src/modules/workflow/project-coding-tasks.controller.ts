import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ApiScopes } from '../../common/decorators/api-scopes.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SkipTransform } from '../../common/decorators/skip-transform.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { BusinessProjectsService } from '../enterprise-collaboration/business-projects.service';
import { CollaborationAccessService } from '../enterprise-collaboration/collaboration-access.service';
import {
  parseCollaborationInput,
  resourceId,
} from '../enterprise-collaboration/collaboration.dto';
import { CodingTaskService } from './coding-task.service';
import { compareWorkspaceFile } from './project-coding-diff';
import {
  ReviewWorkspaceCodingTaskDto,
  SubmitWorkspaceCodingTaskDto,
} from './production-project-workspace.dto';

const checkNames = ['lint', 'test', 'build'] as const;
const checkResult = z.object({
  status: z.enum(['passed', 'failed', 'not_run', 'not_applicable']),
  command: z.string().nullish(),
  exitCode: z.number().int().nullable().optional(),
  outputTruncated: z.boolean().optional(),
});
const qaCheck = checkResult.extend({
  name: z.enum(checkNames),
  summary: z
    .string()
    .transform((text) => text.slice(0, 4_000))
    .optional(),
});

const workspaceCheck = checkResult.extend({
  output: z.string().optional(),
  reason: z.string().optional(),
});
const digest = z.string().regex(/^[0-9a-f]{64}$/i);
const changedFile = z.object({
  path: z.string().min(1).max(1_024),
  sha256: digest,
});
const workspaceVerification = z.object({
  checkedAt: z.string().optional(),
  source: z
    .object({ baseArtifactId: resourceId, filesSha256: digest })
    .nullish()
    .catch(null),
  checksSha256: digest.optional().catch(undefined),
  checks: z
    .object({
      lint: workspaceCheck.optional().catch(undefined),
      test: workspaceCheck.optional().catch(undefined),
      build: workspaceCheck.optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  diff: z
    .object({
      added: z.array(changedFile),
      modified: z.array(
        changedFile
          .omit({ sha256: true })
          .extend({ seedSha256: digest, workspaceSha256: digest }),
      ),
      deleted: z.array(changedFile),
    })
    .optional()
    .catch(undefined),
});

function projectWorkspaceVerification(
  value: unknown,
  artifactId: string,
  outputArtifactId: string | null,
) {
  const record = workspaceVerification.safeParse(value).data;
  const changes = record?.diff;
  const limit = 100;
  const checks = checkNames.flatMap((name) => {
    const check = record?.checks?.[name];
    if (!check) return [];
    return [
      {
        name,
        status: check.status,
        command: check.command === `npm run ${name}` ? check.command : null,
        exitCode: check.exitCode ?? null,
        reason: check.reason?.slice(0, 500) ?? null,
        summary: check.output?.slice(-4_000) ?? '',
        outputTruncated:
          check.outputTruncated === true || (check.output?.length ?? 0) > 4_000,
      },
    ];
  });
  return {
    checkedAt: record?.checkedAt ?? null,
    checks,
    delivery:
      outputArtifactId &&
      record?.source?.baseArtifactId === artifactId &&
      record.checksSha256
        ? {
            artifactId: outputArtifactId,
            filesSha256: record.source.filesSha256,
          }
        : null,
    changes: changes
      ? {
          added: changes.added.slice(0, limit),
          modified: changes.modified.slice(0, limit),
          deleted: changes.deleted.slice(0, limit),
          truncated: [changes.added, changes.modified, changes.deleted].some(
            (files) => files.length > limit,
          ),
        }
      : null,
  };
}

const qaReport = z.object({
  artifactId: resourceId.optional(),
  artifactVersion: z.string().optional(),
  requiresHumanReview: z.boolean().optional(),
  status: z.enum(['passed', 'failed', 'incomplete', 'not_run']).optional(),
  checks: z.array(qaCheck).max(3).catch([]),
  diagnosis: z
    .string()
    .transform((text) => text.slice(0, 4_000))
    .optional(),
  logsArtifactId: resourceId.nullable().optional(),
  suggestedFixes: z
    .array(z.string())
    .catch([])
    .transform((fixes) => fixes.slice(0, 10).map((fix) => fix.slice(0, 1_500))),
  review: z
    .object({
      decision: z.enum(['approved', 'rejected']),
      reviewerUserId: resourceId,
      reviewedAt: z.string(),
      comment: z.string().nullable().optional(),
    })
    .nullish(),
});

@Controller(
  'collaboration/projects/:projectId/workflows/:threadId/coding-tasks',
)
@UseGuards(JwtAuthGuard)
@ApiScopes('rag:workflow')
export class ProjectCodingTasksController {
  constructor(
    private readonly access: CollaborationAccessService,
    private readonly projects: BusinessProjectsService,
    private readonly codingTasks: CodingTaskService,
    private readonly artifacts: ArtifactsService,
  ) {}

  @Post()
  async submit(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Body() body: SubmitWorkspaceCodingTaskDto,
  ) {
    return this.codingTasks.submit({
      ...(await this.scope(user, projectId, threadId, true)),
      body,
    });
  }

  @Get(':taskId')
  async get(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
  ) {
    const task = await this.codingTasks.get({
      ...(await this.scope(user, projectId, threadId)),
      taskId: parseCollaborationInput(resourceId, taskId),
      omitRuntimeEvents: true,
    });
    const isVerification = task.role === 'qa' && task.taskType === 'verify';
    const report = isVerification
      ? qaReport.safeParse(task.verification).data
      : undefined;
    return {
      taskId: task.taskId,
      runId: task.runId,
      parentRunId: task.parentRunId,
      role: task.role,
      taskType: task.taskType,
      artifactId: task.artifactId,
      outputArtifactId: task.outputArtifactId,
      status: task.status,
      attempt: task.attempt,
      summary: task.summary,
      codingVerification:
        task.taskType === 'code'
          ? projectWorkspaceVerification(
              task.verification,
              task.artifactId,
              task.outputArtifactId,
            )
          : undefined,
      qa: isVerification
        ? {
            artifactVersion: report?.artifactVersion ?? null,
            status: report?.status ?? null,
            checks:
              report?.checks.map(({ command, ...check }) => ({
                ...check,
                command: command === `npm run ${check.name}` ? command : null,
              })) ?? [],
            diagnosis: report?.diagnosis ?? null,
            suggestedFixes: report?.suggestedFixes ?? [],
            canReview:
              report?.requiresHumanReview === true &&
              !!task.outputArtifactId &&
              ['waiting_review', 'verification_failed'].includes(task.status),
            reportAvailable: !!report && !!task.outputArtifactId,
            logsAvailable: !!report?.logsArtifactId,
            sourceAvailable:
              report?.artifactId === task.artifactId &&
              !!report?.artifactVersion,
            review: report?.review ?? null,
          }
        : undefined,
    };
  }

  @Get(':taskId/changes')
  async compareFile(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Query('path') rawPath: unknown,
  ) {
    const scope = await this.scope(user, projectId, threadId);
    const path = parseCollaborationInput(z.string().min(1).max(1_024), rawPath);
    const task = await this.codingTasks.get({
      ...scope,
      taskId: parseCollaborationInput(resourceId, taskId),
      omitRuntimeEvents: true,
    });
    const changes =
      task.taskType === 'code'
        ? projectWorkspaceVerification(
            task.verification,
            task.artifactId,
            task.outputArtifactId,
          ).changes
        : null;
    const modified = changes?.modified.find((file) => file.path === path);
    const added = changes?.added.find((file) => file.path === path);
    const deleted = changes?.deleted.find((file) => file.path === path);
    if (!modified && !added && !deleted)
      throw new NotFoundException('没有该文件的变更记录');
    return compareWorkspaceFile(
      this.artifacts,
      scope,
      task.artifactId,
      task.outputArtifactId,
      {
        path,
        baseSha256: modified?.seedSha256 ?? deleted?.sha256 ?? null,
        headSha256: modified?.workspaceSha256 ?? added?.sha256 ?? null,
      },
    );
  }

  @SkipTransform()
  @Get(':taskId/files/:kind/download')
  async download(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Param('kind') rawKind: string,
  ) {
    const kind = parseCollaborationInput(
      z.enum(['report', 'logs', 'source', 'delivery']),
      rawKind,
    );
    const scope = {
      ...(await this.scope(user, projectId, threadId)),
      taskId: parseCollaborationInput(resourceId, taskId),
    };
    const file =
      kind === 'delivery'
        ? await this.codingTasks.getDeliveryFile(scope)
        : kind === 'source'
          ? await this.codingTasks.getVerifiedSourceFile(scope)
          : kind === 'report'
            ? await this.codingTasks.getReportFile(scope)
            : await this.codingTasks.getLogsFile(scope);
    const filename = encodeURIComponent(file.artifact.filename).replace(
      /'/g,
      '%27',
    );
    return new StreamableFile(file.body, {
      ...(kind === 'delivery' && { type: 'application/zip' }),
      disposition: `attachment; filename*=UTF-8''${filename}`,
      length: file.body.length,
    });
  }

  @Post(':taskId/cancel')
  async cancel(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.codingTasks.cancel({
      ...(await this.scope(user, projectId, threadId)),
      taskId: parseCollaborationInput(resourceId, taskId),
    });
  }

  @Post(':taskId/resume')
  async resume(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.codingTasks.resume({
      ...(await this.scope(user, projectId, threadId, true)),
      taskId: parseCollaborationInput(resourceId, taskId),
    });
  }

  @Post(':taskId/review')
  async review(
    @CurrentUser() user: JwtPayload,
    @Param('projectId') projectId: string,
    @Param('threadId') threadId: string,
    @Param('taskId') taskId: string,
    @Body() body: ReviewWorkspaceCodingTaskDto,
  ) {
    return this.codingTasks.review({
      ...(await this.scope(user, projectId, threadId, true)),
      taskId: parseCollaborationInput(resourceId, taskId),
      body,
    });
  }

  private async scope(
    user: JwtPayload,
    projectId: string,
    rawThreadId: string,
    requireEditor = false,
  ) {
    const actor = await this.access.authenticate(user);
    const threadId = parseCollaborationInput(resourceId, rawThreadId);
    await this.projects.latestWorkflowRun(
      actor,
      parseCollaborationInput(resourceId, projectId),
      threadId,
      requireEditor,
    );
    return { threadId, ownerUserId: actor.userId, tenantId: actor.tenantId };
  }
}
