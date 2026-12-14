import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, LessThan } from 'typeorm';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import {
  EmployeeNotifications,
  type EmployeeNotificationRow,
} from '../../providers/db/entities/enterprise-workspace.entity';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import { GroupMessagePrefsService } from './group-message-prefs.service';
import {
  parseCollaborationInput as parse,
  resourceId,
  resourcePage,
} from './collaboration.dto';

@Controller('collaboration/notifications')
export class EmployeeNotificationsController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
    private readonly prefs: GroupMessagePrefsService,
  ) {}
  private async visible(
    actor: CollaborationActor,
    row: EmployeeNotificationRow,
  ) {
    const prefs = await this.prefs.get(
      actor.tenantId,
      actor.userId,
      row.groupId,
    );
    if (!prefs.available || prefs.muted) return false;
    try {
      await this.groups.getMessage(actor, row.groupId, row.messageId);
      const { id, name, status, type } = await this.groups.detail(
        actor,
        row.groupId,
      );
      return status === 'active' ? { id, name, status, type } : false;
    } catch (error) {
      if (error instanceof NotFoundException) return false;
      throw error;
    }
  }
  @Get()
  async list(@CurrentUser() user: JwtPayload, @Query() query: unknown) {
    const actor = await this.access.authenticate(user);
    const { limit, cursor } = parse(
      resourcePage.omit({ q: true }).strict(),
      query,
    );
    const repo = this.db.getRepository(EmployeeNotifications);
    const anchor = cursor
      ? await repo.findOneBy({ ...actor, id: cursor })
      : null;
    if (cursor && !anchor) throw new NotFoundException('通知游标无效');
    const rows = await repo.find({
      where: anchor
        ? [
            { ...actor, createdAt: LessThan(anchor.createdAt) },
            { ...actor, createdAt: anchor.createdAt, id: LessThan(anchor.id) },
          ]
        : actor,
      order: { createdAt: 'DESC', id: 'DESC' },
      take: limit + 1,
    });
    const items = [];
    let last: string | null = null;
    for (const row of rows.slice(0, limit)) {
      last = row.id;
      const group = await this.visible(actor, row);
      if (!group) continue;
      const { id, kind, groupId, messageId, readAt, createdAt } = row;
      items.push({ id, kind, groupId, messageId, readAt, createdAt, group });
    }
    return { items, nextCursor: rows.length > limit ? last : null };
  }
  @Patch(':id/read')
  async read(@CurrentUser() user: JwtPayload, @Param('id') raw: string) {
    const actor = await this.access.authenticate(user);
    const key = { ...actor, id: parse(resourceId, raw) };
    const repo = this.db.getRepository(EmployeeNotifications);
    const row = await repo.findOneBy(key);
    if (!row || !(await this.visible(actor, row)))
      throw new NotFoundException('通知不可访问');
    if (!row.readAt)
      await repo.update({ ...key, readAt: IsNull() }, { readAt: new Date() });
    return { id: key.id, read: true };
  }
}
