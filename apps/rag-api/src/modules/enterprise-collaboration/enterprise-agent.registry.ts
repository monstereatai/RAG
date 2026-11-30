import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  EnterpriseAgentDefinition,
  EnterpriseAgentRoleFamily,
  EnterpriseAgentThread,
  EnterpriseAgentVersionConfig,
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

@Injectable()
export class EnterpriseAgentRegistry {
  private readonly definitions = new Map<string, EnterpriseAgentDefinition>();
  private readonly versions = new Map<string, EnterpriseAgentVersionConfig>();
  private readonly threads = new Map<string, EnterpriseAgentThread>();
  private readonly authorizedAgents = new Map<string, Set<string>>();

  constructor() {
    this.seedTenant('legacy');
  }

  private defKey(tenantId: string, agentId: string): string {
    return `${tenantId}::${agentId}`;
  }

  private versionKey(tenantId: string, agentId: string, version: number): string {
    return `${tenantId}::${agentId}::v${version}`;
  }

  private threadKey(
    tenantId: string,
    employeeUserId: string,
    agentId: string,
    projectId?: string,
  ): string {
    return `${tenantId}::${employeeUserId}::${agentId}::${projectId ?? '_'}`;
  }

  seedTenant(tenantId: string): void {
    const now = new Date().toISOString();
    for (const seed of BUILTIN_SEEDS) {
      const key = this.defKey(tenantId, seed.agentId);
      if (this.definitions.has(key)) continue;
      this.definitions.set(key, {
        tenantId,
        agentId: seed.agentId,
        roleFamily: seed.roleFamily,
        jobTitle: seed.jobTitle,
        displayName: seed.displayName,
        aliases: seed.aliases,
        visibility: 'tenant',
        enabled: true,
        currentVersion: 1,
      });
      this.versions.set(this.versionKey(tenantId, seed.agentId, 1), {
        tenantId,
        agentId: seed.agentId,
        version: 1,
        published: true,
        promptRef: seed.promptRef,
        modelRef: 'default',
        runtimeRef: 'agent-core',
        skillRefs: seed.skillRefs,
        knowledgeBaseRefs: seed.knowledgeBaseRefs,
        toolRefs: seed.toolRefs,
        approvalPolicyRef: 'default-write',
        budgetPolicyRef: 'tenant-quota',
        evalSuiteRef: 'agent-smoke',
        frozenAt: now,
      });
    }
  }

  ensureTenant(tenantId: string): void {
    this.seedTenant(tenantId.trim() || 'legacy');
  }

  listDefinitions(tenantId: string, opts?: { q?: string; enabledOnly?: boolean }) {
    this.ensureTenant(tenantId);
    const q = opts?.q?.trim().toLowerCase();
    return [...this.definitions.values()]
      .filter((item) => item.tenantId === tenantId)
      .filter((item) => (opts?.enabledOnly ? item.enabled : true))
      .filter((item) => {
        if (!q) return true;
        const hay = [item.agentId, item.displayName, item.jobTitle, ...item.aliases]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => a.agentId.localeCompare(b.agentId));
  }

  getDefinition(tenantId: string, agentId: string): EnterpriseAgentDefinition {
    this.ensureTenant(tenantId);
    const found = this.definitions.get(this.defKey(tenantId, agentId));
    if (!found) throw new NotFoundException(`agent ${agentId} not found`);
    return found;
  }

  getPublishedVersion(
    tenantId: string,
    agentId: string,
  ): EnterpriseAgentVersionConfig {
    const def = this.getDefinition(tenantId, agentId);
    const version = this.versions.get(
      this.versionKey(tenantId, agentId, def.currentVersion),
    );
    if (!version?.published) {
      throw new NotFoundException(`published version for ${agentId} missing`);
    }
    return version;
  }

  upsertDefinition(
    input: Omit<EnterpriseAgentDefinition, 'currentVersion'> & {
      currentVersion?: number;
    },
  ): EnterpriseAgentDefinition {
    this.ensureTenant(input.tenantId);
    const key = this.defKey(input.tenantId, input.agentId);
    const existing = this.definitions.get(key);
    const next: EnterpriseAgentDefinition = {
      ...input,
      aliases: [...input.aliases],
      currentVersion: input.currentVersion ?? existing?.currentVersion ?? 1,
      favoriteOf: [...(input.favoriteOf ?? existing?.favoriteOf ?? [])],
    };
    this.definitions.set(key, next);
    return next;
  }

  publishVersion(
    config: Omit<EnterpriseAgentVersionConfig, 'frozenAt' | 'published'> & {
      frozenAt?: string;
    },
  ): EnterpriseAgentVersionConfig {
    const def = this.getDefinition(config.tenantId, config.agentId);
    const frozen: EnterpriseAgentVersionConfig = {
      ...config,
      skillRefs: [...config.skillRefs],
      knowledgeBaseRefs: [...config.knowledgeBaseRefs],
      toolRefs: [...config.toolRefs],
      published: true,
      frozenAt: config.frozenAt ?? new Date().toISOString(),
    };
    this.versions.set(
      this.versionKey(config.tenantId, config.agentId, config.version),
      frozen,
    );
    this.definitions.set(this.defKey(config.tenantId, config.agentId), {
      ...def,
      currentVersion: config.version,
    });
    return frozen;
  }

  setEnabled(tenantId: string, agentId: string, enabled: boolean): void {
    const def = this.getDefinition(tenantId, agentId);
    this.definitions.set(this.defKey(tenantId, agentId), { ...def, enabled });
  }

  grantAgent(tenantId: string, userId: string, agentId: string): void {
    this.getDefinition(tenantId, agentId);
    const key = `${tenantId}::${userId}`;
    const set = this.authorizedAgents.get(key) ?? new Set<string>();
    set.add(agentId);
    this.authorizedAgents.set(key, set);
  }

  listAuthorizedAgentIds(tenantId: string, userId: string): string[] {
    this.ensureTenant(tenantId);
    const granted = this.authorizedAgents.get(`${tenantId}::${userId}`);
    if (granted && granted.size > 0) return [...granted];
    // Default: all enabled tenant-visible agents are authorized.
    return this.listDefinitions(tenantId, { enabledOnly: true }).map(
      (item) => item.agentId,
    );
  }

  assertAgentCallable(input: {
    tenantId: string;
    userId: string;
    agentId: string;
  }): EnterpriseAgentDefinition {
    const def = this.getDefinition(input.tenantId, input.agentId);
    if (!def.enabled) {
      throw new ForbiddenException(`agent ${input.agentId} is disabled`);
    }
    const allowed = this.listAuthorizedAgentIds(input.tenantId, input.userId);
    if (!allowed.includes(input.agentId)) {
      throw new ForbiddenException(`agent ${input.agentId} not authorized`);
    }
    return def;
  }

  toggleFavorite(
    tenantId: string,
    userId: string,
    agentId: string,
    favorite: boolean,
  ): EnterpriseAgentDefinition {
    const def = this.getDefinition(tenantId, agentId);
    const set = new Set(def.favoriteOf ?? []);
    if (favorite) set.add(userId);
    else set.delete(userId);
    const next = { ...def, favoriteOf: [...set] };
    this.definitions.set(this.defKey(tenantId, agentId), next);
    return next;
  }

  bindOrGetThread(input: {
    tenantId: string;
    employeeUserId: string;
    agentId: string;
    conversationId: string;
    projectId?: string;
  }): EnterpriseAgentThread {
    this.assertAgentCallable({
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
      return existing;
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
    return thread;
  }

  getThread(input: {
    tenantId: string;
    employeeUserId: string;
    agentId: string;
    projectId?: string;
  }): EnterpriseAgentThread | undefined {
    return this.threads.get(
      this.threadKey(
        input.tenantId,
        input.employeeUserId,
        input.agentId,
        input.projectId,
      ),
    );
  }

  /** D04 — role switch must not inherit previous tool grants. */
  scopeForRole(agentId: string, tenantId: string): {
    roleFamily: EnterpriseAgentRoleFamily;
    toolRefs: string[];
    skillRefs: string[];
    knowledgeBaseRefs: string[];
  } {
    const version = this.getPublishedVersion(tenantId, agentId);
    const def = this.getDefinition(tenantId, agentId);
    return {
      roleFamily: def.roleFamily,
      toolRefs: [...version.toolRefs],
      skillRefs: [...version.skillRefs],
      knowledgeBaseRefs: [...version.knowledgeBaseRefs],
    };
  }
}
