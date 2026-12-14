import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../../common/interfaces/api-response.interface';
import { IamMembershipEntity } from '../../providers/db/entities/iam-membership.entity';
import { UserEntity } from '../../providers/db/entities/user.entity';
import { IamService } from '../iam/iam.service';
import type { ResourcePage } from './collaboration.dto';
import { buildCollaborationDirectory } from './enterprise-agent-directory';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import { EnterpriseAgentFavoritesService } from './enterprise-agent-favorites.service';

export interface CollaborationActor {
  tenantId: string;
  userId: string;
}

@Injectable()
export class CollaborationAccessService {
  constructor(
    private readonly iam: IamService,
    @InjectDataSource() private readonly db: DataSource,
    private readonly agents: EnterpriseAgentRegistry,
    private readonly agentFavorites: EnterpriseAgentFavoritesService,
  ) {}

  async authenticate(user?: JwtPayload): Promise<CollaborationActor> {
    const tenantId = user?.tenantId?.trim();
    const userId = user?.userId?.trim();
    if (!tenantId || !userId || (user?.authType && user.authType !== 'jwt')) {
      throw new ForbiddenException('需要有租户上下文的员工登录');
    }
    await this.requireTenantMember(tenantId, userId);
    return { tenantId, userId };
  }

  async requireTenantMember(tenantId: string, userId: string): Promise<void> {
    if (!(await this.iam.hasPermission(userId, 'platform.read', tenantId))) {
      throw new ForbiddenException('租户成员身份无效或已停用');
    }
  }

  async requireTenantAdmin(actor: CollaborationActor): Promise<void> {
    const roles = await this.iam.listRoleNames(actor.userId, actor.tenantId);
    if (!roles.includes('admin')) {
      throw new ForbiddenException('需要租户管理员权限');
    }
  }

  async listEmployees(actor: CollaborationActor, page: ResourcePage) {
    const query = this.db
      .getRepository(UserEntity)
      .createQueryBuilder('employee')
      .select(['employee.id', 'employee.username'])
      .innerJoin(
        IamMembershipEntity,
        'membership',
        'membership.userId = employee.id',
      )
      .where(
        'membership.tenantId = :tenantId AND membership.status = :active',
        {
          tenantId: actor.tenantId,
          active: 'active',
        },
      )
      .andWhere(
        '(employee.tenantId = :tenantId OR (:tenantId = :legacy AND employee.tenantId IS NULL))',
        { legacy: 'legacy' },
      );
    if (page.cursor)
      query.andWhere('employee.id > :cursor', { cursor: page.cursor });
    if (page.q)
      query.andWhere(
        "(employee.id = :id OR LOWER(employee.username) LIKE :pattern ESCAPE '!')",
        {
          id: page.q,
          pattern: '%' + page.q.toLowerCase().replace(/[!%_]/g, '!$&') + '%',
        },
      );
    const rows = await query
      .orderBy('employee.id', 'ASC')
      .take(page.limit + 1)
      .getMany();
    const humans = rows
      .slice(0, page.limit)
      .map(({ id, username }) => ({ id, username }));
    const [authorizedIds, definitions] = await Promise.all([
      this.agents.listAuthorizedAgentIds(actor.tenantId, actor.userId),
      this.agents.listDefinitions(actor.tenantId, { enabledOnly: true }),
    ]);
    const authorizedAgentIds = new Set(authorizedIds);
    const availableAgents = definitions.filter((agent) =>
      authorizedAgentIds.has(agent.agentId),
    );
    const defaults = new Set<string>();
    const favoriteIds = await this.agentFavorites.resolveFavoriteIds({
      tenantId: actor.tenantId,
      userId: actor.userId,
      agentIds: availableAgents.map((agent) => agent.agentId),
      defaults,
    });
    const merged = await buildCollaborationDirectory({
      registry: this.agents,
      tenantId: actor.tenantId,
      userId: actor.userId,
      humans,
      favoriteIds,
      q: page.q,
    });
    return {
      items: merged.items,
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  }

  setAgentFavorite(
    actor: CollaborationActor,
    agentId: string,
    favorite: boolean,
  ): Promise<{ agentId: string; favorite: boolean }> {
    return this.agentFavorites.setFavorite({ ...actor, agentId, favorite });
  }
}
