import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, In, type EntityManager } from 'typeorm';
import {
  BusinessProjectMembers,
  BusinessProjects,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  EnterpriseAgentAccess,
  EnterpriseAgentAuditEvents,
  EnterpriseAgentDefinitions,
  EnterpriseAgentProjectBindings,
  EnterpriseAgentVersions,
  type EnterpriseAgentAccessRow,
  type EnterpriseAgentAuditEventRow,
  type EnterpriseAgentProjectBindingRow,
  type EnterpriseAgentRow,
  type EnterpriseAgentVersionRow,
} from '../../providers/db/entities/enterprise-agent-registry.entity';
import type {
  EnterpriseAgentDefinition,
  EnterpriseAgentRoleFamily,
  EnterpriseAgentThread,
  EnterpriseAgentVersionConfig,
  EnterpriseAgentVersionHistoryEntry,
  EnterpriseAgentVisibility,
} from './enterprise-agent.types';

const BUILTIN_SEEDS: Array<{
  agentId: string;
  roleFamily: EnterpriseAgentRoleFamily;
  jobTitle: string;
  displayName: string;
  aliases: string[];
  promptRef: string;
  toolRefs: string[];
  skillRefs: string[];
  knowledgeBaseRefs: string[];
}> = [
  {
    agentId: 'digital.generic.assistant',
    roleFamily: 'generic',
    jobTitle: '通用数字员工',
    displayName: '通用助手',
    aliases: ['助手', 'generic'],
    promptRef: 'role-preset:business-owner',
    toolRefs: ['rag.search'],
    skillRefs: [],
    knowledgeBaseRefs: ['tenant.default'],
  },
  {
    agentId: 'digital.prod_dev.coordinator',
    roleFamily: 'prod_dev',
    jobTitle: '产研协调员',
    displayName: '产研数字员工',
    aliases: ['产研', '六岗位'],
    promptRef: 'workflow:production-six-roles',
    toolRefs: ['workflow.production'],
    skillRefs: ['coding-task'],
    knowledgeBaseRefs: ['tenant.default'],
  },
  {
    agentId: 'ecommerce-operator',
    roleFamily: 'ecommerce',
    jobTitle: '电商运营',
    displayName: '电商数字员工',
    aliases: ['电商', '店铺'],
    promptRef: 'ecommerce-agent',
    toolRefs: ['ecommerce.write', 'ecommerce.query'],
    skillRefs: ['commerce-ops'],
    knowledgeBaseRefs: ['project.commerce'],
  },
  {
    agentId: 'project-data-analyst',
    roleFamily: 'data',
    jobTitle: '数据分析师',
    displayName: '数据数字员工',
    aliases: ['数据', '分析'],
    promptRef: 'analytics-agent',
    toolRefs: ['analytics.query'],
    skillRefs: ['text2sql'],
    knowledgeBaseRefs: ['project.analytics'],
  },
  {
    agentId: 'digital.ops.sre',
    roleFamily: 'ops',
    jobTitle: '运维值班',
    displayName: '运维数字员工',
    aliases: ['运维', 'SRE'],
    promptRef: 'operations-agent',
    toolRefs: ['ops.runbook', 'ops.incident'],
    skillRefs: ['recovery'],
    knowledgeBaseRefs: ['ops.runbooks'],
  },
];

export interface EnterpriseAgentAuditContext {
  actorUserId?: string;
  requestId?: string;
}

function parseStringArray(raw: string, field: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      Array.isArray(value) &&
      value.every((item) => typeof item === 'string')
    ) {
      return value;
    }
  } catch {
    // Report corrupt durable state as a server error below.
  }
  throw new InternalServerErrorException(
    `Stored Enterprise Agent ${field} is invalid`,
  );
}

function definitionFromRow(row: EnterpriseAgentRow): EnterpriseAgentDefinition {
  return {
    tenantId: row.tenantId,
    agentId: row.agentId,
    roleFamily: row.roleFamily as EnterpriseAgentRoleFamily,
    jobTitle: row.jobTitle,
    displayName: row.displayName,
    aliases: parseStringArray(row.aliasesJson, 'aliases'),
    ...(row.orgUnitId ? { orgUnitId: row.orgUnitId } : {}),
    visibility: row.visibility as EnterpriseAgentDefinition['visibility'],
    enabled: row.enabled,
    currentVersion: row.currentVersion,
    ...(row.avatarUrl ? { avatarUrl: row.avatarUrl } : {}),
  };
}

function versionFromRow(
  row: EnterpriseAgentVersionRow,
): EnterpriseAgentVersionConfig {
  return {
    tenantId: row.tenantId,
    agentId: row.agentId,
    version: row.version,
    published: true,
    ...(row.promptRef ? { promptRef: row.promptRef } : {}),
    ...(row.modelRef ? { modelRef: row.modelRef } : {}),
    ...(row.runtimeRef ? { runtimeRef: row.runtimeRef } : {}),
    skillRefs: parseStringArray(row.skillRefsJson, 'skillRefs'),
    knowledgeBaseRefs: parseStringArray(
      row.knowledgeBaseRefsJson,
      'knowledgeBaseRefs',
    ),
    toolRefs: parseStringArray(row.toolRefsJson, 'toolRefs'),
    ...(row.approvalPolicyRef
      ? { approvalPolicyRef: row.approvalPolicyRef }
      : {}),
    ...(row.budgetPolicyRef ? { budgetPolicyRef: row.budgetPolicyRef } : {}),
    ...(row.evalSuiteRef ? { evalSuiteRef: row.evalSuiteRef } : {}),
    frozenAt: row.frozenAt.toISOString(),
  };
}

function definitionSnapshotValue(definition: EnterpriseAgentDefinition) {
  return {
    tenantId: definition.tenantId,
    agentId: definition.agentId,
    roleFamily: definition.roleFamily,
    jobTitle: definition.jobTitle,
    displayName: definition.displayName,
    aliases: [...definition.aliases],
    orgUnitId: definition.orgUnitId ?? null,
    visibility: definition.visibility,
    enabled: definition.enabled,
    currentVersion: definition.currentVersion,
    avatarUrl: definition.avatarUrl ?? null,
  };
}

function definitionSnapshot(definition: EnterpriseAgentDefinition): string {
  return JSON.stringify(definitionSnapshotValue(definition));
}

function versionSnapshotValue(version: EnterpriseAgentVersionConfig) {
  return {
    tenantId: version.tenantId,
    agentId: version.agentId,
    version: version.version,
    promptRef: version.promptRef ?? null,
    modelRef: version.modelRef ?? null,
    runtimeRef: version.runtimeRef ?? null,
    skillRefs: [...version.skillRefs],
    knowledgeBaseRefs: [...version.knowledgeBaseRefs],
    toolRefs: [...version.toolRefs],
    approvalPolicyRef: version.approvalPolicyRef ?? null,
    budgetPolicyRef: version.budgetPolicyRef ?? null,
    evalSuiteRef: version.evalSuiteRef ?? null,
    frozenAt: version.frozenAt,
  };
}

function versionSnapshot(version: EnterpriseAgentVersionConfig): string {
  return JSON.stringify(versionSnapshotValue(version));
}

function copyVersionConfig(
  config: EnterpriseAgentVersionConfig,
): EnterpriseAgentVersionConfig {
  return {
    ...config,
    skillRefs: [...config.skillRefs],
    knowledgeBaseRefs: [...config.knowledgeBaseRefs],
    toolRefs: [...config.toolRefs],
  };
}

function normalizeAuditContext(context?: EnterpriseAgentAuditContext): {
  actorUserId: string;
  requestId: string | null;
} {
  const actorUserId = context?.actorUserId?.trim() || 'system';
  if (actorUserId.length > 64) {
    throw new ConflictException('actorUserId must be 64 characters or fewer');
  }
  const requestId = context?.requestId?.trim() || null;
  if (requestId && requestId.length > 128) {
    throw new ConflictException('requestId must be 128 characters or fewer');
  }
  return { actorUserId, requestId };
}

function definitionRow(
  definition: EnterpriseAgentDefinition,
  currentVersion: number,
  now = new Date(),
): EnterpriseAgentRow {
  return {
    tenantId: definition.tenantId,
    agentId: definition.agentId,
    roleFamily: definition.roleFamily,
    jobTitle: definition.jobTitle,
    displayName: definition.displayName,
    aliasesJson: JSON.stringify(definition.aliases),
    orgUnitId: definition.orgUnitId ?? null,
    visibility: definition.visibility,
    enabled: definition.enabled,
    currentVersion,
    avatarUrl: definition.avatarUrl ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

function versionRow(
  version: EnterpriseAgentVersionConfig,
  createdBy: string,
): EnterpriseAgentVersionRow {
  return {
    tenantId: version.tenantId,
    agentId: version.agentId,
    version: version.version,
    promptRef: version.promptRef ?? null,
    modelRef: version.modelRef ?? null,
    runtimeRef: version.runtimeRef ?? null,
    skillRefsJson: JSON.stringify(version.skillRefs),
    knowledgeBaseRefsJson: JSON.stringify(version.knowledgeBaseRefs),
    toolRefsJson: JSON.stringify(version.toolRefs),
    approvalPolicyRef: version.approvalPolicyRef ?? null,
    budgetPolicyRef: version.budgetPolicyRef ?? null,
    evalSuiteRef: version.evalSuiteRef ?? null,
    createdBy,
    frozenAt: new Date(version.frozenAt),
  };
}

@Injectable()
export class EnterpriseAgentRegistry {
  private readonly threads = new Map<string, EnterpriseAgentThread>();
  private readonly seededTenants = new Set<string>();

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  private defKey(tenantId: string, agentId: string) {
    return { tenantId, agentId };
  }

  private threadKey(
    tenantId: string,
    employeeUserId: string,
    agentId: string,
    projectId?: string,
  ): string {
    return `${tenantId}::${employeeUserId}::${agentId}::${projectId ?? '_'}`;
  }

  private async appendAudit(
    manager: EntityManager,
    event: Omit<EnterpriseAgentAuditEventRow, 'id' | 'createdAt'>,
  ): Promise<void> {
    await manager.insert(EnterpriseAgentAuditEvents, {
      ...event,
      id: randomUUID(),
      createdAt: new Date(),
    });
  }

  private async seedTenant(tenantId: string): Promise<void> {
    if (this.seededTenants.has(tenantId)) return;
    const seed = async (manager: EntityManager) => {
      for (const item of BUILTIN_SEEDS) {
        const found = await manager.findOne(EnterpriseAgentDefinitions, {
          where: this.defKey(tenantId, item.agentId),
        });
        const now = new Date();
        if (!found) {
          const definition: EnterpriseAgentDefinition = {
            tenantId,
            agentId: item.agentId,
            roleFamily: item.roleFamily,
            jobTitle: item.jobTitle,
            displayName: item.displayName,
            aliases: [...item.aliases],
            visibility: 'tenant',
            enabled: true,
            currentVersion: 1,
          };
          await manager.insert(
            EnterpriseAgentDefinitions,
            definitionRow(definition, 1, now),
          );
          const version: EnterpriseAgentVersionConfig = {
            tenantId,
            agentId: item.agentId,
            version: 1,
            published: true,
            promptRef: item.promptRef,
            modelRef: 'default',
            runtimeRef: 'agent-core',
            skillRefs: [...item.skillRefs],
            knowledgeBaseRefs: [...item.knowledgeBaseRefs],
            toolRefs: [...item.toolRefs],
            approvalPolicyRef: 'default-write',
            budgetPolicyRef: 'tenant-quota',
            evalSuiteRef: 'agent-smoke',
            frozenAt: now.toISOString(),
          };
          await manager.insert(
            EnterpriseAgentVersions,
            versionRow(version, 'system:seed'),
          );
          await this.appendAudit(manager, {
            tenantId,
            agentId: item.agentId,
            actorUserId: 'system:seed',
            action: 'agent.seeded',
            version: 1,
            beforeSnapshot: null,
            afterSnapshot: JSON.stringify({
              definition: definitionSnapshotValue(definition),
              version: versionSnapshotValue(version),
            }),
            requestId: null,
          });
          continue;
        }

        // Repair only a missing version 1 for an existing seed; never overwrite its definition.
        const versionOne = await manager.findOne(EnterpriseAgentVersions, {
          where: { tenantId, agentId: item.agentId, version: 1 },
        });
        if (!versionOne && found.currentVersion === 1) {
          const version: EnterpriseAgentVersionConfig = {
            tenantId,
            agentId: item.agentId,
            version: 1,
            published: true,
            promptRef: item.promptRef,
            modelRef: 'default',
            runtimeRef: 'agent-core',
            skillRefs: [...item.skillRefs],
            knowledgeBaseRefs: [...item.knowledgeBaseRefs],
            toolRefs: [...item.toolRefs],
            approvalPolicyRef: 'default-write',
            budgetPolicyRef: 'tenant-quota',
            evalSuiteRef: 'agent-smoke',
            frozenAt: now.toISOString(),
          };
          await manager.insert(
            EnterpriseAgentVersions,
            versionRow(version, 'system:seed'),
          );
          await this.appendAudit(manager, {
            tenantId,
            agentId: item.agentId,
            actorUserId: 'system:seed',
            action: 'agent.seed_version_repaired',
            version: 1,
            beforeSnapshot: null,
            afterSnapshot: versionSnapshot(version),
            requestId: null,
          });
        }
      }
    };

    try {
      await this.db.transaction(seed);
      this.seededTenants.add(tenantId);
    } catch (error) {
      // Concurrent first reads may race on the composite primary key. Accept only
      // the duplicate-key winner after verifying that every seed is now durable.
      const complete = await Promise.all(
        BUILTIN_SEEDS.map(async (item) => {
          const [definition, version] = await Promise.all([
            this.db.manager.findOne(EnterpriseAgentDefinitions, {
              where: this.defKey(tenantId, item.agentId),
            }),
            this.db.manager.findOne(EnterpriseAgentVersions, {
              where: { tenantId, agentId: item.agentId, version: 1 },
            }),
          ]);
          return Boolean(definition && version);
        }),
      );
      if (!complete.every(Boolean)) throw error;
      this.seededTenants.add(tenantId);
    }
  }

  async ensureTenant(tenantId: string): Promise<void> {
    await this.seedTenant(tenantId.trim() || 'legacy');
  }

  async listDefinitions(
    tenantId: string,
    opts?: { q?: string; enabledOnly?: boolean },
  ): Promise<EnterpriseAgentDefinition[]> {
    await this.ensureTenant(tenantId);
    const rows = await this.db.manager.find(EnterpriseAgentDefinitions, {
      where: {
        tenantId: tenantId.trim() || 'legacy',
        ...(opts?.enabledOnly ? { enabled: true } : {}),
      },
    });
    const q = opts?.q?.trim().toLowerCase();
    return rows
      .map(definitionFromRow)
      .filter((item) => {
        if (!q) return true;
        return [item.agentId, item.displayName, item.jobTitle, ...item.aliases]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.agentId.localeCompare(b.agentId));
  }

  async getDefinition(
    tenantId: string,
    agentId: string,
    manager?: EntityManager,
  ): Promise<EnterpriseAgentDefinition> {
    await this.ensureTenant(tenantId);
    const found = await (manager ?? this.db.manager).findOne(
      EnterpriseAgentDefinitions,
      {
        where: this.defKey(tenantId.trim() || 'legacy', agentId),
      },
    );
    if (!found) throw new NotFoundException(`agent ${agentId} not found`);
    return definitionFromRow(found);
  }

  async getPublishedVersion(
    tenantId: string,
    agentId: string,
    manager?: EntityManager,
  ): Promise<EnterpriseAgentVersionConfig> {
    const definition = await this.getDefinition(tenantId, agentId, manager);
    const version = await (manager ?? this.db.manager).findOne(
      EnterpriseAgentVersions,
      {
        where: {
          tenantId: definition.tenantId,
          agentId,
          version: definition.currentVersion,
        },
      },
    );
    if (!version) {
      throw new NotFoundException(`published version for ${agentId} missing`);
    }
    return copyVersionConfig(versionFromRow(version));
  }

  async getVersionConfig(
    tenantId: string,
    agentId: string,
    versionNumber: number,
    manager?: EntityManager,
  ): Promise<EnterpriseAgentVersionConfig> {
    if (!Number.isInteger(versionNumber) || versionNumber < 1) {
      throw new BadRequestException('version must be a positive integer');
    }
    const definition = await this.getDefinition(tenantId, agentId, manager);
    const row = await (manager ?? this.db.manager).findOne(
      EnterpriseAgentVersions,
      {
        where: {
          tenantId: definition.tenantId,
          agentId,
          version: versionNumber,
        },
      },
    );
    if (!row) {
      throw new NotFoundException(
        `agent version ${versionNumber} for ${agentId} not found`,
      );
    }
    return copyVersionConfig(versionFromRow(row));
  }

  async listVersions(
    tenantId: string,
    agentId: string,
    limit = 50,
  ): Promise<EnterpriseAgentVersionHistoryEntry[]> {
    const definition = await this.getDefinition(tenantId, agentId);
    const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = await this.db.manager.find(EnterpriseAgentVersions, {
      where: { tenantId: definition.tenantId, agentId },
    });
    return rows
      .sort((left, right) => right.version - left.version)
      .slice(0, boundedLimit)
      .map((row) => ({
        ...copyVersionConfig(versionFromRow(row)),
        createdBy: row.createdBy,
      }));
  }

  async rollbackVersion(
    tenantId: string,
    agentId: string,
    sourceVersion: number,
    auditContext?: EnterpriseAgentAuditContext,
  ): Promise<EnterpriseAgentVersionConfig> {
    await this.ensureTenant(tenantId);
    if (!Number.isInteger(sourceVersion) || sourceVersion < 1) {
      throw new ConflictException('sourceVersion must be a positive integer');
    }
    const audit = normalizeAuditContext(auditContext);
    return this.db.transaction(async (manager) => {
      const key = this.defKey(tenantId.trim() || 'legacy', agentId);
      const definition = await manager.findOne(EnterpriseAgentDefinitions, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition)
        throw new NotFoundException(`agent ${agentId} not found`);
      const source = await manager.findOne(EnterpriseAgentVersions, {
        where: {
          tenantId: definition.tenantId,
          agentId,
          version: sourceVersion,
        },
      });
      if (!source) {
        throw new NotFoundException(`agent version ${sourceVersion} not found`);
      }
      const current = await manager.findOne(EnterpriseAgentVersions, {
        where: {
          tenantId: definition.tenantId,
          agentId,
          version: definition.currentVersion,
        },
      });
      if (!current) {
        throw new NotFoundException(`published version for ${agentId} missing`);
      }
      if (sourceVersion === definition.currentVersion) {
        throw new ConflictException('cannot roll back to the current version');
      }

      const sourceConfig = versionFromRow(source);
      const previousConfig = versionFromRow(current);
      const restored: EnterpriseAgentVersionConfig = {
        ...sourceConfig,
        version: definition.currentVersion + 1,
        published: true,
        skillRefs: [...sourceConfig.skillRefs],
        knowledgeBaseRefs: [...sourceConfig.knowledgeBaseRefs],
        toolRefs: [...sourceConfig.toolRefs],
        frozenAt: new Date().toISOString(),
      };
      await manager.insert(
        EnterpriseAgentVersions,
        versionRow(restored, audit.actorUserId),
      );
      await manager.update(EnterpriseAgentDefinitions, key, {
        currentVersion: restored.version,
        updatedAt: new Date(),
      });
      const restoredDefinition = {
        ...definitionFromRow(definition),
        currentVersion: restored.version,
      };
      await this.appendAudit(manager, {
        tenantId: definition.tenantId,
        agentId,
        actorUserId: audit.actorUserId,
        action: 'agent.version_rolled_back',
        version: restored.version,
        beforeSnapshot: JSON.stringify({
          definition: definitionSnapshotValue(definitionFromRow(definition)),
          version: versionSnapshotValue(previousConfig),
        }),
        afterSnapshot: JSON.stringify({
          definition: definitionSnapshotValue(restoredDefinition),
          sourceVersion,
          version: versionSnapshotValue(restored),
        }),
        requestId: audit.requestId,
      });
      return copyVersionConfig(restored);
    });
  }

  async upsertDefinition(
    input: Omit<EnterpriseAgentDefinition, 'currentVersion'> & {
      currentVersion?: number;
    },
    auditContext?: EnterpriseAgentAuditContext,
  ): Promise<EnterpriseAgentDefinition> {
    await this.ensureTenant(input.tenantId);
    const audit = normalizeAuditContext(auditContext);
    const scopedTenantId = input.tenantId.trim() || 'legacy';
    const nextBase = {
      ...input,
      tenantId: scopedTenantId,
      aliases: [...input.aliases],
    };
    return this.db.transaction(async (manager) => {
      const key = this.defKey(scopedTenantId, input.agentId);
      const existing = await manager.findOne(EnterpriseAgentDefinitions, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      const expectedVersion = existing?.currentVersion ?? 1;
      if (
        input.currentVersion !== undefined &&
        input.currentVersion !== expectedVersion
      ) {
        throw new ConflictException(
          `agent currentVersion can only advance through publishVersion (expected ${expectedVersion})`,
        );
      }
      const next: EnterpriseAgentDefinition = {
        ...nextBase,
        currentVersion: expectedVersion,
      };
      const now = new Date();
      if (existing) {
        await manager.update(EnterpriseAgentDefinitions, key, {
          roleFamily: next.roleFamily,
          jobTitle: next.jobTitle,
          displayName: next.displayName,
          aliasesJson: JSON.stringify(next.aliases),
          orgUnitId: next.orgUnitId ?? null,
          visibility: next.visibility,
          enabled: next.enabled,
          avatarUrl: next.avatarUrl ?? null,
          updatedAt: now,
        });
      } else {
        await manager.insert(
          EnterpriseAgentDefinitions,
          definitionRow(next, expectedVersion, now),
        );
      }
      const before = existing
        ? definitionSnapshot(definitionFromRow(existing))
        : null;
      const after = definitionSnapshot(next);
      if (before !== after) {
        await this.appendAudit(manager, {
          tenantId: next.tenantId,
          agentId: next.agentId,
          actorUserId: audit.actorUserId,
          action: existing ? 'agent.updated' : 'agent.created',
          version: expectedVersion,
          beforeSnapshot: before,
          afterSnapshot: after,
          requestId: audit.requestId,
        });
      }
      return { ...next, aliases: [...next.aliases] };
    });
  }

  async createAgent(
    input: {
      tenantId: string;
      agentId: string;
      roleFamily: EnterpriseAgentRoleFamily;
      jobTitle: string;
      displayName: string;
      aliases: string[];
      visibility: EnterpriseAgentVisibility;
      orgUnitId?: string;
    } & EnterpriseAgentAuditContext,
  ): Promise<{
    definition: EnterpriseAgentDefinition;
    version: EnterpriseAgentVersionConfig;
  }> {
    await this.ensureTenant(input.tenantId);
    const tenantId = input.tenantId.trim() || 'legacy';
    const audit = normalizeAuditContext(input);
    return this.db.transaction(async (manager) => {
      const key = this.defKey(tenantId, input.agentId);
      const existing = await manager.findOne(EnterpriseAgentDefinitions, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      if (existing) {
        throw new ConflictException(`agent ${input.agentId} already exists`);
      }

      const now = new Date();
      const definition: EnterpriseAgentDefinition = {
        tenantId,
        agentId: input.agentId,
        roleFamily: input.roleFamily,
        jobTitle: input.jobTitle,
        displayName: input.displayName,
        aliases: [...input.aliases],
        ...(input.orgUnitId ? { orgUnitId: input.orgUnitId } : {}),
        visibility: input.visibility,
        enabled: false,
        currentVersion: 1,
      };
      const version: EnterpriseAgentVersionConfig = {
        tenantId,
        agentId: input.agentId,
        version: 1,
        published: true,
        skillRefs: [],
        knowledgeBaseRefs: [],
        toolRefs: [],
        frozenAt: now.toISOString(),
      };
      await manager.insert(
        EnterpriseAgentDefinitions,
        definitionRow(definition, 1, now),
      );
      await manager.insert(
        EnterpriseAgentVersions,
        versionRow(version, audit.actorUserId),
      );
      await this.appendAudit(manager, {
        tenantId,
        agentId: input.agentId,
        actorUserId: audit.actorUserId,
        action: 'agent.created',
        version: 1,
        beforeSnapshot: null,
        afterSnapshot: JSON.stringify({
          definition: definitionSnapshotValue(definition),
          version: versionSnapshotValue(version),
        }),
        requestId: audit.requestId,
      });
      return { definition, version: copyVersionConfig(version) };
    });
  }

  async publishVersion(
    config: Omit<EnterpriseAgentVersionConfig, 'frozenAt' | 'published'> & {
      frozenAt?: string;
    },
    auditContext?: EnterpriseAgentAuditContext,
  ): Promise<EnterpriseAgentVersionConfig> {
    await this.ensureTenant(config.tenantId);
    const audit = normalizeAuditContext(auditContext);
    return this.db.transaction(async (manager) => {
      const key = this.defKey(
        config.tenantId.trim() || 'legacy',
        config.agentId,
      );
      const definition = await manager.findOne(EnterpriseAgentDefinitions, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition)
        throw new NotFoundException(`agent ${config.agentId} not found`);
      if (
        !Number.isInteger(config.version) ||
        config.version <= definition.currentVersion
      ) {
        throw new ConflictException(
          `agent version must be a new integer greater than ${definition.currentVersion}`,
        );
      }
      const existing = await manager.findOne(EnterpriseAgentVersions, {
        where: {
          tenantId: definition.tenantId,
          agentId: config.agentId,
          version: config.version,
        },
      });
      if (existing) {
        throw new ConflictException(
          `agent version ${config.version} is already published`,
        );
      }
      const previous = await manager.findOne(EnterpriseAgentVersions, {
        where: {
          tenantId: definition.tenantId,
          agentId: config.agentId,
          version: definition.currentVersion,
        },
      });
      const frozen: EnterpriseAgentVersionConfig = {
        ...config,
        tenantId: definition.tenantId,
        skillRefs: [...config.skillRefs],
        knowledgeBaseRefs: [...config.knowledgeBaseRefs],
        toolRefs: [...config.toolRefs],
        published: true,
        frozenAt: config.frozenAt ?? new Date().toISOString(),
      };
      await manager.insert(
        EnterpriseAgentVersions,
        versionRow(frozen, audit.actorUserId),
      );
      await manager.update(EnterpriseAgentDefinitions, key, {
        currentVersion: frozen.version,
        updatedAt: new Date(),
      });
      const afterDefinition = {
        ...definitionFromRow(definition),
        currentVersion: frozen.version,
      };
      await this.appendAudit(manager, {
        tenantId: definition.tenantId,
        agentId: config.agentId,
        actorUserId: audit.actorUserId,
        action: 'agent.version_published',
        version: frozen.version,
        beforeSnapshot: JSON.stringify({
          definition: definitionSnapshotValue(definitionFromRow(definition)),
          version: previous
            ? versionSnapshotValue(versionFromRow(previous))
            : null,
        }),
        afterSnapshot: JSON.stringify({
          definition: definitionSnapshotValue(afterDefinition),
          version: versionSnapshotValue(frozen),
        }),
        requestId: audit.requestId,
      });
      return copyVersionConfig(frozen);
    });
  }

  async setEnabled(
    tenantId: string,
    agentId: string,
    enabled: boolean,
    auditContext?: EnterpriseAgentAuditContext,
  ): Promise<void> {
    await this.ensureTenant(tenantId);
    const audit = normalizeAuditContext(auditContext);
    await this.db.transaction(async (manager) => {
      const key = this.defKey(tenantId.trim() || 'legacy', agentId);
      const row = await manager.findOne(EnterpriseAgentDefinitions, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException(`agent ${agentId} not found`);
      if (row.enabled === enabled) return;
      const before = definitionFromRow(row);
      const after = { ...before, enabled };
      await manager.update(EnterpriseAgentDefinitions, key, {
        enabled,
        updatedAt: new Date(),
      });
      await this.appendAudit(manager, {
        tenantId: before.tenantId,
        agentId,
        actorUserId: audit.actorUserId,
        action: enabled ? 'agent.enabled' : 'agent.disabled',
        version: before.currentVersion,
        beforeSnapshot: definitionSnapshot(before),
        afterSnapshot: definitionSnapshot(after),
        requestId: audit.requestId,
      });
    });
  }

  async grantAgent(
    tenantId: string,
    userId: string,
    agentId: string,
    auditContext?: EnterpriseAgentAuditContext,
  ): Promise<void> {
    await this.ensureTenant(tenantId);
    const audit = normalizeAuditContext(auditContext);
    await this.db.transaction(async (manager) => {
      const definition = await manager.findOne(EnterpriseAgentDefinitions, {
        where: this.defKey(tenantId.trim() || 'legacy', agentId),
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition)
        throw new NotFoundException(`agent ${agentId} not found`);
      if (definition.visibility !== 'private') {
        throw new ConflictException(
          'Individual access is only configurable for private agents',
        );
      }
      const existing = await manager.findOne(EnterpriseAgentAccess, {
        where: {
          tenantId: definition.tenantId,
          agentId,
          subjectType: 'user',
          subjectId: userId,
        },
      });
      if (existing) return;
      await manager.insert(EnterpriseAgentAccess, {
        tenantId: definition.tenantId,
        agentId,
        subjectType: 'user',
        subjectId: userId,
        createdBy: audit.actorUserId,
        createdAt: new Date(),
      } satisfies EnterpriseAgentAccessRow);
      await this.appendAudit(manager, {
        tenantId: definition.tenantId,
        agentId,
        actorUserId: audit.actorUserId,
        action: 'agent.access_granted',
        version: definition.currentVersion,
        beforeSnapshot: null,
        afterSnapshot: JSON.stringify({
          subjectType: 'user',
          subjectId: userId,
        }),
        requestId: audit.requestId,
      });
    });
  }

  async revokeAgent(
    tenantId: string,
    userId: string,
    agentId: string,
    auditContext?: EnterpriseAgentAuditContext,
  ): Promise<void> {
    await this.ensureTenant(tenantId);
    const audit = normalizeAuditContext(auditContext);
    await this.db.transaction(async (manager) => {
      const key = this.defKey(tenantId.trim() || 'legacy', agentId);
      const definition = await manager.findOne(EnterpriseAgentDefinitions, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition)
        throw new NotFoundException(`agent ${agentId} not found`);
      if (definition.visibility !== 'private') {
        throw new ConflictException(
          'Individual access is only configurable for private agents',
        );
      }
      const accessKey = {
        tenantId: definition.tenantId,
        agentId,
        subjectType: 'user' as const,
        subjectId: userId,
      };
      const existing = await manager.findOne(EnterpriseAgentAccess, {
        where: accessKey,
      });
      if (!existing) return;
      await manager.delete(EnterpriseAgentAccess, accessKey);
      await this.appendAudit(manager, {
        tenantId: definition.tenantId,
        agentId,
        actorUserId: audit.actorUserId,
        action: 'agent.access_revoked',
        version: definition.currentVersion,
        beforeSnapshot: JSON.stringify({
          subjectType: 'user',
          subjectId: userId,
        }),
        afterSnapshot: null,
        requestId: audit.requestId,
      });
    });
  }

  async listGrantedUserIds(
    tenantId: string,
    agentId: string,
    userIds: readonly string[],
  ): Promise<string[]> {
    const definition = await this.getDefinition(tenantId, agentId);
    if (definition.visibility !== 'private') {
      throw new ConflictException(
        'Individual access is only configurable for private agents',
      );
    }
    if (userIds.length === 0) return [];
    const rows = await this.db.manager.find(EnterpriseAgentAccess, {
      where: {
        tenantId: definition.tenantId,
        agentId,
        subjectType: 'user',
        subjectId: In([...userIds]),
      },
    });
    return rows.map(({ subjectId }) => subjectId);
  }

  async listAllGrantedUserIds(
    tenantId: string,
    agentId: string,
  ): Promise<string[]> {
    const definition = await this.getDefinition(tenantId, agentId);
    if (definition.visibility !== 'private') {
      throw new ConflictException(
        'Individual access is only configurable for private agents',
      );
    }
    const rows = await this.db.manager.find(EnterpriseAgentAccess, {
      where: {
        tenantId: definition.tenantId,
        agentId,
        subjectType: 'user',
      },
      order: { subjectId: 'ASC' },
    });
    return rows.map(({ subjectId }) => subjectId);
  }

  async listAuthorizedAgentIds(
    tenantId: string,
    userId: string,
  ): Promise<string[]> {
    await this.ensureTenant(tenantId);
    const scopedTenant = tenantId.trim() || 'legacy';
    const granted = await this.db.manager.find(EnterpriseAgentAccess, {
      where: { tenantId: scopedTenant, subjectType: 'user', subjectId: userId },
    });
    // Tenant-visible Agents remain implicitly available even when this user
    // also has explicit private Agent grants. org_unit visibility must be
    // resolved against IAM membership by an authorization service.
    const enabled = await this.listDefinitions(scopedTenant, {
      enabledOnly: true,
    });
    const enabledById = new Map(enabled.map((item) => [item.agentId, item]));
    const tenantVisible = enabled
      .filter((item) => item.visibility === 'tenant')
      .map((item) => item.agentId);
    const privateGranted = granted
      .map((item) => enabledById.get(item.agentId))
      .flatMap((item) =>
        item?.visibility === 'private' ? [item.agentId] : [],
      );
    return [...new Set([...tenantVisible, ...privateGranted])];
  }

  async assertAgentCallable(input: {
    tenantId: string;
    userId: string;
    agentId: string;
    projectId?: string;
  }): Promise<EnterpriseAgentDefinition> {
    const definition = await this.getDefinition(input.tenantId, input.agentId);
    if (!definition.enabled) {
      throw new ForbiddenException(`agent ${input.agentId} is disabled`);
    }
    const allowed = await this.listAuthorizedAgentIds(
      input.tenantId,
      input.userId,
    );
    if (!allowed.includes(input.agentId)) {
      throw new ForbiddenException(`agent ${input.agentId} not authorized`);
    }
    if (input.projectId) {
      const tenantId = input.tenantId.trim() || 'legacy';
      const project = await this.db.manager.findOne(BusinessProjects, {
        where: {
          tenantId,
          id: input.projectId,
          status: 'active',
        },
      });
      if (!project) {
        throw new ForbiddenException('project unavailable for Agent execution');
      }
      const member = await this.db.manager.findOne(BusinessProjectMembers, {
        where: {
          tenantId,
          projectId: input.projectId,
          userId: input.userId,
          status: 'active',
        },
      });
      if (!member) {
        throw new ForbiddenException(
          'project membership required for Agent execution',
        );
      }
      const binding = await this.db.manager.findOne(
        EnterpriseAgentProjectBindings,
        {
          where: {
            tenantId,
            projectId: input.projectId,
            agentId: input.agentId,
            enabled: true,
          },
        },
      );
      if (!binding) {
        throw new ForbiddenException('Agent is not enabled for this project');
      }
    }
    return definition;
  }

  async setProjectBinding(
    input: {
      tenantId: string;
      projectId: string;
      agentId: string;
      enabled: boolean;
    } & EnterpriseAgentAuditContext,
  ): Promise<EnterpriseAgentProjectBindingRow> {
    await this.ensureTenant(input.tenantId);
    const audit = normalizeAuditContext(input);
    return this.db.transaction(async (manager) => {
      const definition = await manager.findOne(EnterpriseAgentDefinitions, {
        where: this.defKey(input.tenantId.trim() || 'legacy', input.agentId),
        lock: { mode: 'pessimistic_write' },
      });
      if (!definition)
        throw new NotFoundException(`agent ${input.agentId} not found`);
      const project = await manager.findOne(BusinessProjects, {
        where: {
          tenantId: definition.tenantId,
          id: input.projectId,
        },
      });
      if (!project) {
        throw new NotFoundException(`project ${input.projectId} not found`);
      }
      if (input.enabled && project.status !== 'active') {
        throw new ConflictException(`project ${input.projectId} is not active`);
      }
      const key = {
        tenantId: definition.tenantId,
        projectId: input.projectId,
        agentId: input.agentId,
      };
      const existing = await manager.findOne(EnterpriseAgentProjectBindings, {
        where: key,
        lock: { mode: 'pessimistic_write' },
      });
      const now = new Date();
      const row: EnterpriseAgentProjectBindingRow = {
        ...key,
        enabled: input.enabled,
        createdBy: existing?.createdBy ?? audit.actorUserId,
        updatedBy: audit.actorUserId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      if (existing) {
        if (existing.enabled === input.enabled) return existing;
        await manager.update(EnterpriseAgentProjectBindings, key, {
          enabled: input.enabled,
          updatedBy: audit.actorUserId,
          updatedAt: now,
        });
      } else {
        await manager.insert(EnterpriseAgentProjectBindings, row);
      }
      await this.appendAudit(manager, {
        tenantId: definition.tenantId,
        agentId: input.agentId,
        actorUserId: audit.actorUserId,
        action: input.enabled
          ? 'agent.project_binding_enabled'
          : 'agent.project_binding_disabled',
        version: definition.currentVersion,
        beforeSnapshot: existing
          ? JSON.stringify({
              projectId: input.projectId,
              enabled: existing.enabled,
            })
          : null,
        afterSnapshot: JSON.stringify({
          projectId: input.projectId,
          enabled: input.enabled,
        }),
        requestId: audit.requestId,
      });
      return row;
    });
  }

  async listProjectBindings(input: {
    tenantId: string;
    agentId?: string;
    projectId?: string;
    enabledOnly?: boolean;
  }): Promise<EnterpriseAgentProjectBindingRow[]> {
    const rows = await this.db.manager.find(EnterpriseAgentProjectBindings, {
      where: {
        tenantId: input.tenantId.trim() || 'legacy',
        ...(input.agentId ? { agentId: input.agentId } : {}),
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.enabledOnly ? { enabled: true } : {}),
      },
    });
    return rows.sort((a, b) => a.projectId.localeCompare(b.projectId));
  }

  async listProjectBindingOptions(
    tenantId: string,
    agentId: string,
  ): Promise<
    Array<{
      projectId: string;
      projectName: string;
      projectType: string;
      projectStatus: string;
      enabled: boolean;
      createdBy: string | null;
      updatedBy: string | null;
    }>
  > {
    const tenant = tenantId.trim() || 'legacy';
    await this.getDefinition(tenant, agentId);
    const [projects, bindings] = await Promise.all([
      this.db.manager.find(BusinessProjects, { where: { tenantId: tenant } }),
      this.listProjectBindings({ tenantId: tenant, agentId }),
    ]);
    const byProjectId = new Map(
      bindings.map((binding) => [binding.projectId, binding]),
    );
    return projects
      .map((project) => {
        const binding = byProjectId.get(project.id);
        return {
          projectId: project.id,
          projectName: project.name,
          projectType: project.type,
          projectStatus: project.status,
          enabled: binding?.enabled ?? false,
          createdBy: binding?.createdBy ?? null,
          updatedBy: binding?.updatedBy ?? null,
        };
      })
      .sort(
        (a, b) =>
          a.projectName.localeCompare(b.projectName) ||
          a.projectId.localeCompare(b.projectId),
      );
  }

  async listAuditEvents(input: {
    tenantId: string;
    agentId: string;
    limit?: number;
  }): Promise<EnterpriseAgentAuditEventRow[]> {
    const rows = await this.db.manager.find(EnterpriseAgentAuditEvents, {
      where: {
        tenantId: input.tenantId.trim() || 'legacy',
        agentId: input.agentId,
      },
    });
    return rows
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, Math.min(500, Math.max(1, input.limit ?? 100)));
  }

  async bindOrGetThread(input: {
    tenantId: string;
    employeeUserId: string;
    agentId: string;
    conversationId: string;
    projectId?: string;
  }): Promise<EnterpriseAgentThread> {
    await this.assertAgentCallable({
      tenantId: input.tenantId,
      userId: input.employeeUserId,
      agentId: input.agentId,
    });
    const key = this.threadKey(
      input.tenantId,
      input.employeeUserId,
      input.agentId,
      input.projectId,
    );
    const existing = this.threads.get(key);
    if (existing) {
      if (existing.conversationId !== input.conversationId) {
        throw new ForbiddenException(
          'agent DM thread already bound to another conversation',
        );
      }
      return { ...existing };
    }
    const now = new Date().toISOString();
    const thread: EnterpriseAgentThread = {
      tenantId: input.tenantId,
      employeeUserId: input.employeeUserId,
      agentId: input.agentId,
      conversationId: input.conversationId,
      projectId: input.projectId,
      createdAt: now,
      updatedAt: now,
    };
    this.threads.set(key, thread);
    return { ...thread };
  }

  getThread(input: {
    tenantId: string;
    employeeUserId: string;
    agentId: string;
    projectId?: string;
  }): EnterpriseAgentThread | undefined {
    const found = this.threads.get(
      this.threadKey(
        input.tenantId,
        input.employeeUserId,
        input.agentId,
        input.projectId,
      ),
    );
    return found ? { ...found } : undefined;
  }

  async scopeForRole(
    agentId: string,
    tenantId: string,
  ): Promise<{
    roleFamily: EnterpriseAgentRoleFamily;
    toolRefs: string[];
    skillRefs: string[];
    knowledgeBaseRefs: string[];
  }> {
    const [version, definition] = await Promise.all([
      this.getPublishedVersion(tenantId, agentId),
      this.getDefinition(tenantId, agentId),
    ]);
    return {
      roleFamily: definition.roleFamily,
      toolRefs: [...version.toolRefs],
      skillRefs: [...version.skillRefs],
      knowledgeBaseRefs: [...version.knowledgeBaseRefs],
    };
  }
}
