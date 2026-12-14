import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  ServiceUnavailableException,
  StreamableFile,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, type EntityManager, IsNull, Or, MoreThan } from 'typeorm';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipTransform } from '../../common/decorators/skip-transform.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import {
  GroupAttachmentUploads,
  GroupAttachments,
  type GroupAttachmentUploadRow,
} from '../../providers/db/entities/enterprise-workspace.entity';
import { ObjectStorageProvider } from '../../providers/object-storage/object-storage.provider';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import {
  parseCollaborationInput as parse,
  resourceId,
} from './collaboration.dto';
import { DEFAULT_ATTACHMENT_POLICY } from './channel-attachment-security';

const chunkSize = 48 * 1024;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const uuid = z.string().uuid();
const partsSchema = z.record(z.string().regex(/^\d+$/), digest);
const uploadBody = z
  .object({
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/^[^/\\\r\n]+$/),
    byteSize: z
      .number()
      .int()
      .positive()
      .max(DEFAULT_ATTACHMENT_POLICY.maxBytes),
    sha256: digest,
  })
  .strict();
const partBody = z
  .object({
    data: z
      .string()
      .min(1)
      .max((chunkSize * 4) / 3)
      .base64(),
    sha256: digest,
  })
  .strict();

@Controller('collaboration/groups/:groupId')
export class GroupAttachmentsController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
    private readonly storage: ObjectStorageProvider,
    private readonly config: ConfigService,
  ) {}
  private async authorize(
    actor: CollaborationActor,
    groupId: string,
    manager = this.db.manager,
  ) {
    const { group } = await this.groups.authorize(manager, actor, groupId);
    if (group.status !== 'active') throw new ConflictException('工作群已归档');
  }
  private async upload(
    m: EntityManager,
    actor: CollaborationActor,
    groupId: string,
    id: string,
    lock = false,
  ) {
    await this.authorize(actor, groupId, m);
    const row = await m.findOne(GroupAttachmentUploads, {
      where: {
        id: parse(uuid, id),
        tenantId: actor.tenantId,
        ownerId: actor.userId,
        groupId,
        expiresAt: Or(IsNull(), MoreThan(new Date())),
      },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!row) throw new NotFoundException('上传会话不存在或已过期');
    return row;
  }
  @Post('uploads')
  async start(
    @CurrentUser() user: JwtPayload,
    @Param('groupId') raw: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    const groupId = parse(resourceId, raw);
    const input = parse(uploadBody, body);
    await this.authorize(actor, groupId);
    const maxBytes = Number(
      this.config.get('GROUP_ATTACHMENT_MAX_BYTES') ??
        DEFAULT_ATTACHMENT_POLICY.maxBytes,
    );
    const ttl = Number(this.config.get('GROUP_ATTACHMENT_TTL_SECONDS') ?? 0);
    if (
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1 ||
      !Number.isSafeInteger(ttl) ||
      ttl < 0 ||
      ttl > 31536000
    )
      throw new ServiceUnavailableException('群附件配额或有效期配置无效');
    if (input.byteSize > maxBytes)
      throw new ConflictException('超过单文件配额');
    // Re-selecting the same file after a restart can reuse only this owner's open upload.
    const existing = await this.db.manager.findOne(GroupAttachmentUploads, {
      where: {
        tenantId: actor.tenantId,
        ownerId: actor.userId,
        groupId,
        filename: input.filename,
        byteSize: String(input.byteSize),
        sha256: input.sha256,
        status: 'open',
        chunkSize,
        expiresAt: Or(IsNull(), MoreThan(new Date())),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    if (existing) {
      return {
        id: existing.id,
        chunkSize,
        expiresAt: existing.expiresAt,
        parts: partsSchema.parse(JSON.parse(existing.parts)),
      };
    }
    const id = randomUUID(),
      expiresAt = ttl === 0 ? null : new Date(Date.now() + ttl * 1000);
    await this.db.manager.insert(GroupAttachmentUploads, {
      ...input,
      id,
      groupId,
      tenantId: actor.tenantId,
      ownerId: actor.userId,
      byteSize: String(input.byteSize),
      chunkSize,
      expiresAt,
      parts: '{}',
      status: 'open',
    });
    return { id, chunkSize, expiresAt };
  }
  @Get('uploads/:id')
  async status(
    @CurrentUser() user: JwtPayload,
    @Param('groupId') group: string,
    @Param('id') id: string,
  ) {
    const actor = await this.access.authenticate(user);
    const row = await this.upload(this.db.manager, actor, group, id);
    return {
      id,
      status: row.status,
      chunkSize: row.chunkSize,
      expiresAt: row.expiresAt,
      parts: partsSchema.parse(JSON.parse(row.parts)),
    };
  }
  @Put('uploads/:id/parts/:number')
  async part(
    @CurrentUser() user: JwtPayload,
    @Param('groupId') group: string,
    @Param('id') id: string,
    @Param('number') number: string,
    @Body() body: unknown,
  ) {
    const actor = await this.access.authenticate(user);
    const index = Number(parse(z.string().regex(/^(0|[1-9]\d{0,3})$/), number));
    const input = parse(partBody, body);
    const data = Buffer.from(input.data, 'base64');
    if (hash(data) !== input.sha256)
      throw new ConflictException('分片校验失败');
    return this.db.transaction(async (m) => {
      const row = await this.upload(m, actor, group, id, true);
      if (
        row.status !== 'open' ||
        data.length !==
          Math.min(row.chunkSize, Number(row.byteSize) - index * row.chunkSize)
      )
        throw new ConflictException('分片位置、长度或状态不符');
      const parts = partsSchema.parse(JSON.parse(row.parts));
      if (parts[index] && parts[index] !== input.sha256)
        throw new ConflictException('分片内容冲突');
      if (!parts[index]) {
        await this.storage.putObject({
          key: `group-uploads/${id}/${index}`,
          body: data,
          contentType: 'application/octet-stream',
        });
        parts[index] = input.sha256;
        await m.update(
          GroupAttachmentUploads,
          { id, tenantId: actor.tenantId },
          { parts: JSON.stringify(parts), updatedAt: new Date() },
        );
      }
      return { index, sha256: input.sha256 };
    });
  }
  private async assemble(row: GroupAttachmentUploadRow) {
    const parts = partsSchema.parse(JSON.parse(row.parts));
    const count = Math.ceil(Number(row.byteSize) / row.chunkSize);
    if (Object.keys(parts).length !== count)
      throw new ConflictException('仍有分片未上传');
    const buffers: Buffer[] = [];
    for (let i = 0; i < count; i++) {
      const bytes = await this.storage.getObject(
        `group-uploads/${row.id}/${i}`,
      );
      if (hash(bytes) !== parts[i])
        throw new ConflictException('存储分片校验失败');
      buffers.push(bytes);
    }
    const file = Buffer.concat(buffers);
    if (file.length !== Number(row.byteSize) || hash(file) !== row.sha256)
      throw new ConflictException('文件校验失败');
    return file;
  }
  @Post('uploads/:id/complete')
  async finish(
    @CurrentUser() user: JwtPayload,
    @Param('groupId') groupId: string,
    @Param('id') id: string,
  ) {
    const actor = await this.access.authenticate(user);
    return this.db.transaction(async (m) => {
      const row = await this.upload(m, actor, groupId, id, true);
      const key = { tenantId: actor.tenantId, id };
      if (row.status === 'complete') return { attachmentId: id };
      if (row.status !== 'open') throw new ConflictException('上传已关闭');
      await this.assemble(row);
      await m.insert(GroupAttachments, {
        ...key,
        groupId,
        ownerId: actor.userId,
        uploadId: id,
        messageId: null,
        objectKey: `group-uploads/${id}`,
        status: 'ready',
        expiresAt: row.expiresAt,
      });
      await m.update(GroupAttachmentUploads, key, {
        status: 'complete',
        updatedAt: new Date(),
      });
      return { attachmentId: id };
    });
  }
  @Get('attachments/:id')
  @SkipTransform()
  async download(
    @CurrentUser() user: JwtPayload,
    @Param('groupId') groupId: string,
    @Param('id') raw: string,
  ) {
    const actor = await this.access.authenticate(user);
    const key = {
      tenantId: actor.tenantId,
      groupId,
      expiresAt: Or(IsNull(), MoreThan(new Date())),
    };
    const file = await this.db.manager.findOneBy(GroupAttachments, {
      ...key,
      id: parse(uuid, raw),
      status: 'attached',
    });
    if (!file?.messageId) throw new NotFoundException('附件不可访问');
    await this.authorize(actor, groupId);
    await this.groups.getMessage(actor, groupId, file.messageId);
    const row = await this.db.manager.findOneByOrFail(GroupAttachmentUploads, {
      ...key,
      id: file.uploadId,
      status: 'complete',
    });
    const data = await this.assemble(row);
    await this.groups.getMessage(actor, groupId, file.messageId);
    if (file.expiresAt && file.expiresAt.getTime() <= Date.now())
      throw new NotFoundException('附件已过期');
    return new StreamableFile(data, {
      type: 'application/octet-stream',
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
      length: data.length,
    });
  }
}
