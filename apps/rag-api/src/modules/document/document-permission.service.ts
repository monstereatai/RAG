import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { In, Repository } from 'typeorm';
import { DocumentPermissionEntity } from '../../providers/db/entities/document-permission.entity';
import { DocumentMetaEntity } from '../../providers/db/entities/document-meta.entity';
import { UserEntity } from '../../providers/db/entities/user.entity';
import {
  BusinessProjectMembers,
  BusinessProjects,
  type BusinessProject,
  type BusinessProjectMember,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { RedisProvider } from '../../providers/redis/redis.provider';
import { IamService } from '../iam/iam.service';

export interface PermissionSubject {
  type: 'user' | 'role' | 'department' | 'public';
  id: string;
}

const ADMIN_PRINCIPAL_PATTERN = /^admin:[a-f0-9]{58}$/;

@Injectable()
export class DocumentPermissionService {
  /**
   * 文档 ACL（访问控制列表）解析器。有效权限为 public、用户直授、角色、部门和文档所有者的并集；
   * 结果短暂缓存，但每次权限写入都会失效全部 ACL 缓存，优先保证权限收敛正确性。
   */
  constructor(
    @InjectRepository(DocumentPermissionEntity)
    private readonly permissionRepo: Repository<DocumentPermissionEntity>,
    @InjectRepository(DocumentMetaEntity)
    private readonly documentMetaRepo: Repository<DocumentMetaEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly redisProvider: RedisProvider,
    @Optional() private readonly iamService?: IamService,
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @InjectRepository(BusinessProjects)
    private readonly businessProjectRepo?: Repository<BusinessProject>,
    @Optional()
    @InjectRepository(BusinessProjectMembers)
    private readonly businessProjectMemberRepo?: Repository<BusinessProjectMember>,
  ) {}

  async grantOwner(docId: string, userId: string): Promise<void> {
    await this.setPermissions(docId, [{ type: 'user', id: userId }]);
  }

  /** 写入侧也校验租户上下文，避免异步 Worker 被篡改 userId 后跨租户落库。 */
  async assertTenant(
    userId: string,
    requestedTenantId?: string,
    trustedAdminPrincipal = false,
  ): Promise<void> {
    const tenantId = requestedTenantId?.trim();
    if (trustedAdminPrincipal) {
      const configuredTenantId = process.env.RAG_ADMIN_TENANT_ID?.trim();
      if (!ADMIN_PRINCIPAL_PATTERN.test(userId) || !configuredTenantId) {
        throw new ForbiddenException('trusted Admin principal is invalid');
      }
      if (tenantId !== configuredTenantId) {
        throw new ForbiddenException(
          'tenant scope does not match Admin tenant',
        );
      }
      return;
    }
    const requireTenantContext =
      this.configService?.get<boolean>('auth.requireTenantContext') === true;
    if (!tenantId) {
      if (requireTenantContext) {
        throw new ForbiddenException(
          'tenant context is required for document writes',
        );
      }
      return;
    }
    const principal = await this.userRepo.findOne({
      select: ['tenantId'],
      where: { id: userId },
    });
    const principalTenantId = principal?.tenantId?.trim();
    if (requireTenantContext && !principalTenantId) {
      throw new ForbiddenException(
        'tenant membership is required for tenant-scoped document writes',
      );
    }
    if (principalTenantId && principalTenantId !== tenantId) {
      throw new ForbiddenException('tenant scope does not match current user');
    }
  }

  /** 用完整授权列表替换旧记录，避免增量写入留下已撤销主体的历史 read 权限。 */
  async setPermissions(
    docId: string,
    subjects: PermissionSubject[],
  ): Promise<void> {
    // ACL 替换必须原子完成，避免“先删旧权限、后写新权限”期间的并发检索
    // 看到空集合。缓存只在事务提交后失效，确保读请求不会拿到半成品状态。
    await this.permissionRepo.manager.transaction(async (manager) => {
      await manager.delete(DocumentPermissionEntity, { docId });
      if (subjects.length > 0) {
        await manager.save(
          DocumentPermissionEntity,
          subjects.map((subject) => ({
            id: randomUUID(),
            docId,
            subjectType: subject.type,
            subjectId: subject.id,
            action: 'read' as const,
          })),
        );
      }
    });
    await this.invalidateAllPermissionCache();
  }

  /**
   * 返回当前用户可见文档集合。检索层必须将该集合作为强制过滤条件，
   * 不能仅依赖召回结果中的 userId，以免共享／部门文档出现越权或遗漏。
   */
  async getAllowedDocIds(
    userId: string,
    roles: string[] = [],
    departmentIds: string[] = [],
    requestedTenantId?: string,
    trustedAdminPrincipal = false,
    requestedProjectId?: string,
    purpose?: 'retrieval',
  ): Promise<Set<string>> {
    const configuredAdminTenantId = process.env.RAG_ADMIN_TENANT_ID?.trim();
    if (
      trustedAdminPrincipal &&
      (!ADMIN_PRINCIPAL_PATTERN.test(userId) ||
        !configuredAdminTenantId ||
        requestedTenantId?.trim() !== configuredAdminTenantId)
    ) {
      throw new ForbiddenException('trusted Admin principal is invalid');
    }
    const principal = trustedAdminPrincipal
      ? { role: 'admin', tenantId: configuredAdminTenantId }
      : await this.userRepo.findOne({
          select: ['role', 'tenantId'],
          where: { id: userId },
        });
    const principalTenantId = principal?.tenantId?.trim() || undefined;
    const tenantId = requestedTenantId?.trim() || principalTenantId || null;
    const requireTenantContext =
      this.configService?.get<boolean>('auth.requireTenantContext') === true;
    if (requireTenantContext && !tenantId) {
      throw new ForbiddenException(
        'tenant context is required for document access',
      );
    }
    if (requireTenantContext && !principalTenantId) {
      throw new ForbiddenException(
        'tenant membership is required for document access',
      );
    }
    if (
      requestedTenantId?.trim() &&
      principalTenantId &&
      requestedTenantId.trim() !== principalTenantId
    ) {
      throw new ForbiddenException('tenant scope does not match current user');
    }
    if (requestedProjectId !== undefined) {
      const requestedTenant = requestedTenantId?.trim();
      if (!requestedTenant || principalTenantId !== requestedTenant) {
        throw new ForbiddenException('project scope is not accessible');
      }
      await this.assertActiveProjectMember(
        userId,
        requestedTenant,
        requestedProjectId,
      );
    }
    // 共享范围只用于无项目限定的检索，不写入通用 ACL 缓存。
    const resolveIds = (ids: string[]) =>
      purpose === 'retrieval' && requestedProjectId === undefined &&
      tenantId && principalTenantId === tenantId
        ? this.resolveTenantSearchIds(tenantId, ids)
        : new Set(ids);
    const iamRoles = tenantId
      ? ((await this.iamService?.listRoleNames(userId, tenantId)) ?? [])
      : [];
    const resolvedRoles = [
      ...new Set([
        ...roles,
        ...(principal?.role ? [principal.role] : []),
        ...iamRoles,
      ]),
    ].sort();
    const cacheKey = this.cacheKey(
      userId,
      resolvedRoles,
      departmentIds,
      tenantId,
    );
    // A project search must see ACL revocation even if Redis invalidation failed.
    const cached =
      requestedProjectId === undefined
        ? await this.redisProvider.get(cacheKey)
        : null;
    if (cached) {
      return resolveIds(JSON.parse(cached) as string[]);
    }

    const permissions = await this.permissionRepo.find({
      where: [
        { subjectType: 'public', action: 'read' },
        { subjectType: 'user', subjectId: userId, action: 'read' },
        ...(resolvedRoles.length > 0
          ? [
              {
                subjectType: 'role' as const,
                subjectId: In(resolvedRoles),
                action: 'read' as const,
              },
            ]
          : []),
        ...(departmentIds.length > 0
          ? [
              {
                subjectType: 'department' as const,
                subjectId: In(departmentIds),
                action: 'read' as const,
              },
            ]
          : []),
      ],
    });
    const owned = await this.documentMetaRepo.find({
      select: ['docId'],
      where: { userId },
    });
    const ids = [
      ...new Set([
        ...permissions.map((item) => item.docId),
        ...owned.map((item) => item.docId),
      ]),
    ];
    const tenantScopedIds = tenantId
      ? await this.filterDocumentsToTenant(
          ids,
          tenantId,
          trustedAdminPrincipal ? userId : undefined,
        )
      : ids;
    await this.redisProvider.set(
      cacheKey,
      JSON.stringify(tenantScopedIds),
      300,
    );
    return resolveIds(tenantScopedIds);
  }

  private async resolveTenantSearchIds(
    tenantId: string,
    allowedIds: string[],
  ): Promise<Set<string>> {
    // grantOwner 只创建上传者 read。空 ACL、额外授权和知识库绑定均不自动共享。
    const rows: { docId: string }[] = await this.documentMetaRepo.query(
      `SELECT d."docId" FROM documents_meta d
       WHERE d."tenantId" = $1
         AND d."reviewStatus" = 'approved' AND d."lifecycleStatus" = 'effective'
         AND (d."effectiveAt" IS NULL OR d."effectiveAt" <= CURRENT_TIMESTAMP)
         AND (d."expiredAt" IS NULL OR d."expiredAt" > CURRENT_TIMESTAMP)
         AND (d."docId" = ANY($2::varchar[]) OR (
           d."projectId" IS NULL AND d."roleScope" IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM knowledge_base_documents k WHERE k."docId" = d."docId"
           )
           AND EXISTS (
             SELECT 1 FROM document_permissions p WHERE p."docId" = d."docId"
             GROUP BY p."docId"
             HAVING COUNT(*) = 1 AND BOOL_AND(
               p."subjectType" = 'user' AND p."subjectId" = d."userId"
               AND p.action = 'read' AND (p."tenantId" IS NULL OR p."tenantId" = $1)
             )
           )
         ))`,
      [tenantId, allowedIds],
    );
    return new Set(rows.map((row) => row.docId));
  }

  async canRead(
    docId: string,
    userId: string,
    roles: string[] = [],
    requestedTenantId?: string,
    trustedAdminPrincipal = false,
  ): Promise<boolean> {
    const allowed = await this.getAllowedDocIds(
      userId,
      roles,
      [],
      requestedTenantId,
      trustedAdminPrincipal,
    );
    return allowed.has(docId);
  }

  private async assertActiveProjectMember(
    userId: string,
    tenantId: string | null,
    requestedProjectId: string,
  ): Promise<void> {
    const projectId = requestedProjectId.trim();
    if (
      !projectId ||
      !tenantId ||
      !this.businessProjectRepo ||
      !this.businessProjectMemberRepo
    ) {
      throw new ForbiddenException('project scope is not accessible');
    }
    const project = await this.businessProjectRepo.findOneBy({
      id: projectId,
      tenantId,
      status: 'active',
    });
    if (!project) {
      throw new ForbiddenException('project scope is not accessible');
    }
    const member = await this.businessProjectMemberRepo.findOneBy({
      tenantId,
      projectId,
      userId,
      status: 'active',
    });
    if (!member) {
      throw new ForbiddenException('project scope is not accessible');
    }
  }

  private async filterDocumentsToTenant(
    docIds: string[],
    tenantId: string,
    trustedAdminOwnerId?: string,
  ): Promise<string[]> {
    if (docIds.length === 0) return [];
    const docs = await this.documentMetaRepo.find({
      select: ['docId', 'userId'],
      where: { docId: In(docIds) },
    });
    const ownerIds = [
      ...new Set(
        docs
          .map((doc) => doc.userId)
          .filter(
            (ownerId): ownerId is string =>
              typeof ownerId === 'string' &&
              ownerId !== trustedAdminOwnerId &&
              !(trustedAdminOwnerId && ADMIN_PRINCIPAL_PATTERN.test(ownerId)),
          ),
      ),
    ];
    const tenantOwners = ownerIds.length
      ? await this.userRepo.find({
          select: ['id'],
          where: { id: In(ownerIds), tenantId },
        })
      : [];
    const allowedOwners = new Set(tenantOwners.map((user) => user.id));
    return docs
      .filter(
        (doc) =>
          doc.userId &&
          (allowedOwners.has(doc.userId) ||
            doc.userId === trustedAdminOwnerId ||
            Boolean(
              trustedAdminOwnerId && ADMIN_PRINCIPAL_PATTERN.test(doc.userId),
            )),
      )
      .map((doc) => doc.docId);
  }

  private cacheKey(
    userId: string,
    roles: string[],
    departmentIds: string[],
    tenantId: string | null = null,
  ): string {
    return `doc-acl:${tenantId ?? 'legacy'}:${userId}:${roles.sort().join(',')}:${departmentIds.sort().join(',')}`;
  }

  private async invalidateAllPermissionCache(): Promise<void> {
    const redis = this.redisProvider as RedisProvider & {
      scan?: (pattern: string) => Promise<string[]>;
    };
    const keys = redis.scan
      ? await redis.scan('doc-acl:*')
      : await redis.keys('doc-acl:*');
    await Promise.all(keys.map((key) => this.redisProvider.del(key)));
  }
}
