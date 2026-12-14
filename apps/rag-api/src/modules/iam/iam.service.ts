import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { In, IsNull, Repository } from 'typeorm';
import { IamTenantEntity } from '../../providers/db/entities/iam-tenant.entity';
import { IamMembershipEntity } from '../../providers/db/entities/iam-membership.entity';
import { IamRoleEntity } from '../../providers/db/entities/iam-role.entity';
import { IamPermissionEntity } from '../../providers/db/entities/iam-permission.entity';
import { IamMembershipRoleEntity } from '../../providers/db/entities/iam-membership-role.entity';
import { IamRolePermissionEntity } from '../../providers/db/entities/iam-role-permission.entity';
import { UserEntity } from '../../providers/db/entities/user.entity';
import { API_SCOPE_CODES } from '../../common/decorators/api-scopes.decorator';

const READER_PERMISSION_CODES = [
  'rag:agent',
  'rag:chat',
  'rag:documents',
  'rag:graph',
  'rag:memory',
  'rag:obsidian',
  'rag:search',
  'rag:speech',
  'rag:structured',
  'rag:summary',
  'rag:workflow',
] as const;

@Injectable()
export class IamService {
  constructor(
    @InjectRepository(IamTenantEntity)
    private readonly tenants: Repository<IamTenantEntity>,
    @InjectRepository(IamMembershipEntity)
    private readonly memberships: Repository<IamMembershipEntity>,
    @InjectRepository(IamRoleEntity)
    private readonly roles: Repository<IamRoleEntity>,
    @InjectRepository(IamPermissionEntity)
    private readonly permissions: Repository<IamPermissionEntity>,
    @InjectRepository(IamMembershipRoleEntity)
    private readonly membershipRoles: Repository<IamMembershipRoleEntity>,
    @InjectRepository(IamRolePermissionEntity)
    private readonly rolePermissions: Repository<IamRolePermissionEntity>,
  ) {}

  async ensureTenant(
    tenantId: string,
    name = tenantId,
  ): Promise<IamTenantEntity> {
    const existing = await this.tenants.findOneBy({ id: tenantId });
    let tenant = existing;
    if (!tenant) {
      try {
        tenant = await this.tenants.save(
          this.tenants.create({
            id: tenantId,
            slug: tenantId,
            name,
            status: 'active',
          }),
        );
      } catch (error) {
        if (!this.isUniqueViolation(error)) throw error;
        tenant = await this.tenants.findOneBy({ id: tenantId });
        if (!tenant) throw error;
      }
    }

    // 新租户不能因为没有迁移时种子角色而“登录成功但没有权限”。
    // 默认只授予 platform.read，管理员角色也必须显式再绑定其他权限。
    const platformRead = await this.ensurePermission(
      'platform.read',
      'Read platform resources',
    );
    const apiPermissions = await Promise.all(
      API_SCOPE_CODES.map((code) =>
        this.ensurePermission(code, `Access ${code} API`),
      ),
    );
    const reader = await this.ensureRole(
      tenantId,
      'reader',
      'Tenant read-only role',
    );
    await this.ensureRolePermission(reader, platformRead);
    for (const code of READER_PERMISSION_CODES) {
      const permission = apiPermissions.find((item) => item.code === code);
      if (permission) await this.ensureRolePermission(reader, permission);
    }
    const admin = await this.ensureRole(
      tenantId,
      'admin',
      'Tenant administrator role',
    );
    await this.ensureRolePermission(admin, platformRead);
    for (const permission of apiPermissions) {
      await this.ensureRolePermission(admin, permission);
    }
    return tenant;
  }

  async ensureMembership(
    userId: string,
    tenantId = 'legacy',
    defaultRoleName: 'reader' | 'admin' = 'reader',
  ): Promise<IamMembershipEntity> {
    await this.ensureTenant(tenantId);
    const existing = await this.memberships.findOneBy({ tenantId, userId });
    let membership = existing;
    if (!membership) {
      try {
        membership = await this.memberships.save(
          this.memberships.create({
            id: randomUUID(),
            tenantId,
            userId,
            status: 'active',
          }),
        );
      } catch (error) {
        if (!this.isUniqueViolation(error)) throw error;
        membership = await this.memberships.findOneBy({ tenantId, userId });
        if (!membership) throw error;
      }
    }
    const defaultRole = await this.roles.findOneBy({
      tenantId,
      name: defaultRoleName,
    });
    if (defaultRole) {
      const binding = await this.membershipRoles.findOneBy({
        membershipId: membership.id,
        roleId: defaultRole.id,
      });
      if (!binding) {
        try {
          await this.membershipRoles.save(
            this.membershipRoles.create({
              membershipId: membership.id,
              roleId: defaultRole.id,
            }),
          );
        } catch (error) {
          if (!this.isUniqueViolation(error)) throw error;
        }
      }
    }
    return membership;
  }

  async listPermissions(
    userId: string,
    tenantId = 'legacy',
  ): Promise<string[]> {
    const tenant = await this.tenants.findOneBy({ id: tenantId });
    if (!tenant || tenant.status !== 'active') return [];
    const membership = await this.memberships.findOneBy({
      tenantId,
      userId,
      status: 'active',
    });
    if (!membership) return [];
    const assignments = await this.membershipRoles.find({
      where: { membershipId: membership.id },
    });
    if (assignments.length === 0) return [];
    const roleIds = assignments.map((assignment) => assignment.roleId);
    const rolePermissions = await this.rolePermissions.find({
      where: { roleId: In(roleIds) },
    });
    if (rolePermissions.length === 0) return [];
    const permissionRows = await this.permissions.find({
      where: { id: In(rolePermissions.map((item) => item.permissionId)) },
    });
    return [...new Set(permissionRows.map((permission) => permission.code))];
  }

  async listRoleNames(userId: string, tenantId = 'legacy'): Promise<string[]> {
    const membership = await this.memberships.findOneBy({
      tenantId,
      userId,
      status: 'active',
    });
    if (membership == null) return [];
    const assignments = await this.membershipRoles.find({
      where: { membershipId: membership.id },
    });
    if (assignments.length === 0) return [];
    const roles = await this.roles.find({
      where: { id: In(assignments.map((item) => item.roleId)) },
    });
    return [...new Set(roles.map((role) => role.name))];
  }

  async hasPermission(
    userId: string,
    permission: string,
    tenantId = 'legacy',
  ): Promise<boolean> {
    const permissions = await this.listPermissions(userId, tenantId);
    return permissions.includes(permission) || permissions.includes('*');
  }

  async listActiveTenantMembers(
    tenantId: string,
    page: { q?: string; cursor?: string; limit: number },
  ): Promise<{
    items: Array<{ userId: string; username: string }>;
    nextCursor: string | null;
  }> {
    const tenant = await this.tenants.findOneBy({ id: tenantId });
    if (tenant?.status !== 'active') {
      return { items: [], nextCursor: null };
    }
    const query = this.memberships
      .createQueryBuilder('membership')
      .innerJoin(UserEntity, 'employee', 'employee.id = membership.userId')
      .where(
        'membership.tenantId = :tenantId AND membership.status = :active',
        { tenantId, active: 'active' },
      )
      .andWhere(
        '(employee.tenantId = :tenantId OR (:tenantId = :legacy AND employee.tenantId IS NULL))',
        { tenantId, legacy: 'legacy' },
      );
    if (page.cursor) {
      query.andWhere('employee.id > :cursor', { cursor: page.cursor });
    }
    if (page.q) {
      query.andWhere(
        "(employee.id = :id OR LOWER(employee.username) LIKE :pattern ESCAPE '!')",
        {
          id: page.q,
          pattern: `%${page.q.toLowerCase().replace(/[!%_]/g, '!$&')}%`,
        },
      );
    }
    const rows = await query
      .select('employee.id', 'userId')
      .addSelect('employee.username', 'username')
      .orderBy('employee.id', 'ASC')
      .take(page.limit + 1)
      .getRawMany<{ userId: string; username: string }>();
    return {
      items: rows.slice(0, page.limit),
      nextCursor:
        rows.length > page.limit
          ? rows[page.limit - 1]?.userId ?? null
          : null,
    };
  }

  async isActiveTenantMember(userId: string, tenantId: string): Promise<boolean> {
    const tenant = await this.tenants.findOneBy({ id: tenantId });
    if (tenant?.status !== 'active') return false;
    const membership = await this.memberships.findOneBy({
      tenantId,
      userId,
      status: 'active',
    });
    if (!membership) return false;
    const user = await this.memberships.manager.findOne(UserEntity, {
      where:
        tenantId === 'legacy'
          ? [{ id: userId, tenantId: 'legacy' }, { id: userId, tenantId: IsNull() }]
          : { id: userId, tenantId },
      select: { id: true },
    });
    return user !== null;
  }

  async listTenantMemberStates(
    tenantId: string,
    userIds: readonly string[],
  ): Promise<Array<{ userId: string; username: string; active: boolean }>> {
    const uniqueIds = [...new Set(userIds.filter(Boolean))];
    if (uniqueIds.length === 0) return [];
    const [tenant, users, memberships] = await Promise.all([
      this.tenants.findOneBy({ id: tenantId }),
      this.memberships.manager.find(UserEntity, {
        where: { id: In(uniqueIds) },
        select: { id: true, username: true, tenantId: true },
      }),
      this.memberships.find({
        where: { tenantId, userId: In(uniqueIds) },
      }),
    ]);
    const activeUserIds = new Set(
      memberships
        .filter((item) => item.status === 'active')
        .map((item) => item.userId),
    );
    const userById = new Map(users.map((user) => [user.id, user]));
    return uniqueIds.map((userId) => {
      const user = userById.get(userId);
      const belongsToTenant =
        user !== undefined &&
        (user.tenantId === tenantId ||
          (tenantId === 'legacy' && user.tenantId === null));
      return {
        userId,
        // Do not disclose usernames from another tenant through stale grants.
        username: belongsToTenant ? user.username : userId,
        active:
          tenant?.status === 'active' &&
          belongsToTenant &&
          activeUserIds.has(userId),
      };
    });
  }

  async listRoles(tenantId = 'legacy'): Promise<IamRoleEntity[]> {
    return this.roles.find({
      where: [{ tenantId }, { tenantId: IsNull() }],
      order: { name: 'ASC' },
    });
  }

  private async ensurePermission(
    code: string,
    description: string,
  ): Promise<IamPermissionEntity> {
    const existing = await this.permissions.findOneBy({ code });
    if (existing) return existing;
    try {
      return await this.permissions.save(
        this.permissions.create({
          id: code.replace(/[^a-z0-9-]/gi, '-').slice(0, 64),
          code,
          description,
        }),
      );
    } catch (error) {
      if (!this.isUniqueViolation(error)) throw error;
      const concurrent = await this.permissions.findOneBy({ code });
      if (!concurrent) throw error;
      return concurrent;
    }
  }

  private async ensureRole(
    tenantId: string,
    name: string,
    description: string,
  ): Promise<IamRoleEntity> {
    const existing = await this.roles.findOneBy({ tenantId, name });
    if (existing) return existing;
    try {
      return await this.roles.save(
        this.roles.create({
          id: randomUUID(),
          tenantId,
          name,
          description,
          isSystem: true,
        }),
      );
    } catch (error) {
      if (!this.isUniqueViolation(error)) throw error;
      const concurrent = await this.roles.findOneBy({ tenantId, name });
      if (!concurrent) throw error;
      return concurrent;
    }
  }

  private async ensureRolePermission(
    role: IamRoleEntity,
    permission: IamPermissionEntity,
  ): Promise<void> {
    const existing = await this.rolePermissions.findOneBy({
      roleId: role.id,
      permissionId: permission.id,
    });
    if (existing) return;
    try {
      await this.rolePermissions.save(
        this.rolePermissions.create({
          roleId: role.id,
          permissionId: permission.id,
          grantedAt: new Date(),
        }),
      );
    } catch (error) {
      if (!this.isUniqueViolation(error)) throw error;
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    const candidate = error as {
      code?: string;
      driverError?: { code?: string };
    };
    const code = candidate?.code ?? candidate?.driverError?.code;
    return (
      code === '23505' ||
      code === 'ER_DUP_ENTRY' ||
      code === 'SQLITE_CONSTRAINT'
    );
  }
}
