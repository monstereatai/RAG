import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager, In } from 'typeorm';
import {
  BusinessProjects,
  BusinessProjectMembers,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  EnterpriseKnowledgeBases,
  KnowledgeBaseDocuments,
  ProjectKnowledgeBases,
} from '../../providers/db/entities/enterprise-workspace.entity';
import { DocumentMetaEntity } from '../../providers/db/entities/document-meta.entity';
import { DocumentChunkEntity } from '../../providers/db/entities/document-chunk.entity';
import { DocumentPermissionService } from '../document/document-permission.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';

@Injectable()
export class ProjectKnowledgeService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: CollaborationAccessService,
    private readonly permissions: DocumentPermissionService,
  ) {}
  private async check(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    write = false,
  ) {
    const { tenantId, userId } = actor;
    if (write) await this.access.requireTenantAdmin(actor);
    const lock = write ? { mode: 'pessimistic_write' as const } : undefined;
    if (
      !(await manager.findOne(BusinessProjects, {
        where: { tenantId, id: projectId, status: 'active' },
        lock,
      })) ||
      !(await manager.findOne(BusinessProjectMembers, {
        where: { tenantId, projectId, userId, status: 'active' },
        lock,
      }))
    )
      throw new ForbiddenException('无有效项目访问权限');
  }
  async create(actor: CollaborationActor, projectId: string, name: string) {
    return this.db.transaction(async (m) => {
      await this.check(m, actor, projectId, true);
      const id = randomUUID(),
        { tenantId, userId: createdBy } = actor;
      await m.insert(EnterpriseKnowledgeBases, {
        id,
        tenantId,
        name,
        status: 'active',
        createdBy,
      });
      await m.insert(ProjectKnowledgeBases, {
        tenantId,
        projectId,
        knowledgeBaseId: id,
        status: 'active',
        createdBy,
        updatedBy: createdBy,
      });
      return { id, name };
    });
  }
  async bind(
    actor: CollaborationActor,
    projectId: string,
    knowledgeBaseId: string,
    enabled: boolean,
  ) {
    return this.db.transaction(async (m) => {
      await this.check(m, actor, projectId, true);
      const { tenantId, userId } = actor;
      const key = { tenantId, projectId, knowledgeBaseId };
      if (
        !(await m.findOne(EnterpriseKnowledgeBases, {
          where: { tenantId, id: knowledgeBaseId, status: 'active' },
          lock: { mode: 'pessimistic_write' },
        }))
      )
        throw new ForbiddenException('知识库不可用');
      const status = enabled ? 'active' : 'disabled';
      if (await m.existsBy(ProjectKnowledgeBases, key))
        await m.update(ProjectKnowledgeBases, key, {
          status,
          updatedBy: userId,
          updatedAt: new Date(),
        });
      else if (enabled)
        await m.insert(ProjectKnowledgeBases, {
          ...key,
          status,
          createdBy: userId,
          updatedBy: userId,
        });
      return { knowledgeBaseId, status };
    });
  }
  private async requireBinding(
    m: EntityManager,
    tenantId: string,
    projectId: string,
    knowledgeBaseId: string,
    write = false,
  ) {
    const lock = write ? { mode: 'pessimistic_write' as const } : undefined;
    if (
      !(await m.findOne(EnterpriseKnowledgeBases, {
        where: { tenantId, id: knowledgeBaseId, status: 'active' },
        lock,
      })) ||
      !(await m.findOne(ProjectKnowledgeBases, {
        where: { tenantId, projectId, knowledgeBaseId, status: 'active' },
        lock,
      }))
    )
      throw new ForbiddenException('知识库未启用或未关联当前项目');
  }
  async link(
    actor: CollaborationActor,
    projectId: string,
    knowledgeBaseId: string,
    docId: string,
    indexGeneration: string,
  ) {
    return this.db.transaction(async (m) => {
      await this.check(m, actor, projectId, true);
      const { tenantId, userId } = actor;
      await this.requireBinding(m, tenantId, projectId, knowledgeBaseId, true);
      const doc = await m.findOne(DocumentMetaEntity, {
        select: ['docId', 'indexGeneration', 'docVersion'],
        where: { docId, tenantId, projectId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !doc ||
        !doc.indexGeneration ||
        doc.indexGeneration !== indexGeneration
      )
        throw new ConflictException('文档与项目或索引代次不匹配');
      const allowed = await this.permissions.getAllowedDocIds(
        userId,
        [],
        [],
        tenantId,
        false,
        projectId,
      );
      if (!allowed.has(docId)) throw new ForbiddenException('文档不可访问');
      const key = { tenantId, knowledgeBaseId, docId, indexGeneration };
      if (
        !(await m.existsBy(KnowledgeBaseDocuments, {
          ...key,
          linkStatus: 'active',
        }))
      ) {
        await m.update(
          KnowledgeBaseDocuments,
          { tenantId, knowledgeBaseId, docId, linkStatus: 'active' },
          { linkStatus: 'retired' },
        );
        await m.insert(KnowledgeBaseDocuments, {
          ...key,
          docVersion: doc.docVersion,
          linkStatus: 'active',
          linkSource: 'explicit',
          createdBy: userId,
        });
      }
      return { docId, indexGeneration };
    });
  }
  async linkedDocIds(
    actor: CollaborationActor,
    projectId: string,
    knowledgeBaseId: string,
  ) {
    const m = this.db.manager;
    await this.check(m, actor, projectId);
    await this.requireBinding(m, actor.tenantId, projectId, knowledgeBaseId);
    const docs = await m
      .createQueryBuilder(DocumentMetaEntity, 'doc')
      .innerJoin(
        KnowledgeBaseDocuments.options.name,
        'link',
        'link.docId = doc.docId AND link.tenantId = doc.tenantId AND link.indexGeneration = doc.indexGeneration',
      )
      .where({ tenantId: actor.tenantId, projectId })
      .andWhere(
        'link.knowledgeBaseId = :knowledgeBaseId AND link.linkStatus = :active',
        {
          knowledgeBaseId,
          active: 'active',
        },
      )
      .select(['doc.docId'])
      .getMany();
    return new Set(docs.map((doc) => doc.docId));
  }
  async visibleChunks(
    actor: CollaborationActor,
    projectId: string,
    knowledgeBaseId: string,
    chunks: readonly { id: string; docId: string }[],
  ) {
    const m = this.db.manager;
    const { tenantId, userId } = actor;
    await this.check(m, actor, projectId);
    await this.requireBinding(m, tenantId, projectId, knowledgeBaseId);
    const ids = await this.permissions.getAllowedDocIds(
      userId,
      [],
      [],
      tenantId,
      false,
      projectId,
    );
    const candidates = chunks.filter((c) => ids.has(c.docId));
    if (!candidates.length) return new Set<string>();
    const rows = await m
      .createQueryBuilder(DocumentChunkEntity, 'chunk')
      .innerJoin(
        DocumentMetaEntity,
        'doc',
        'doc.docId = chunk.docId AND doc.tenantId = chunk.tenantId AND doc.indexGeneration = chunk.indexGeneration',
      )
      .innerJoin(
        KnowledgeBaseDocuments.options.name,
        'link',
        'link.docId = doc.docId AND link.tenantId = doc.tenantId AND link.indexGeneration = doc.indexGeneration',
      )
      .where({ tenantId, id: In(candidates.map((c) => c.id)) })
      .andWhere(
        'doc.projectId = :projectId AND link.knowledgeBaseId = :knowledgeBaseId AND link.linkStatus = :active',
        { projectId, knowledgeBaseId, active: 'active' },
      )
      .select(['chunk.id', 'chunk.docId'])
      .getMany();
    const byId = new Map(rows.map((r) => [r.id, r.docId]));
    return new Set(
      candidates.filter((c) => byId.get(c.id) === c.docId).map((c) => c.id),
    );
  }
}
