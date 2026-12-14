import { EntitySchema } from 'typeorm';
import { BusinessProjects } from './enterprise-collaboration.entity';

export interface EnterpriseAgentRow {
  tenantId: string;
  agentId: string;
  roleFamily: string;
  jobTitle: string;
  displayName: string;
  aliasesJson: string;
  orgUnitId: string | null;
  visibility: string;
  enabled: boolean;
  currentVersion: number;
  avatarUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnterpriseAgentVersionRow {
  tenantId: string;
  agentId: string;
  version: number;
  promptRef: string | null;
  modelRef: string | null;
  runtimeRef: string | null;
  skillRefsJson: string;
  knowledgeBaseRefsJson: string;
  toolRefsJson: string;
  approvalPolicyRef: string | null;
  budgetPolicyRef: string | null;
  evalSuiteRef: string | null;
  createdBy: string;
  frozenAt: Date;
}

export interface EnterpriseAgentAccessRow {
  tenantId: string;
  agentId: string;
  subjectType: 'user' | 'org_unit';
  subjectId: string;
  createdBy: string;
  createdAt: Date;
}

export interface EnterpriseAgentProjectBindingRow {
  tenantId: string;
  projectId: string;
  agentId: string;
  enabled: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnterpriseAgentAuditEventRow {
  id: string;
  tenantId: string;
  agentId: string;
  actorUserId: string;
  action: string;
  version: number | null;
  beforeSnapshot: string | null;
  afterSnapshot: string | null;
  requestId: string | null;
  createdAt: Date;
}

const tenantScope = { type: 'varchar', length: 64 } as const;
const agentScope = { type: 'varchar', length: 128 } as const;
const tenantId = { ...tenantScope, primary: true } as const;
const agentId = { ...agentScope, primary: true } as const;
const reference = { type: 'varchar', length: 256, nullable: true } as const;
const createdAt = { type: 'timestamp', createDate: true } as const;
const updatedAt = { type: 'timestamp', updateDate: true } as const;

export const EnterpriseAgentDefinitions = new EntitySchema<EnterpriseAgentRow>({
  name: 'EnterpriseAgentDefinitionRow',
  tableName: 'enterprise_agents',
  synchronize: false,
  columns: {
    tenantId,
    agentId,
    roleFamily: { type: 'varchar', length: 32 },
    jobTitle: { type: 'varchar', length: 160 },
    displayName: { type: 'varchar', length: 160 },
    aliasesJson: { name: 'aliases', type: 'text' },
    orgUnitId: { type: 'varchar', length: 64, nullable: true },
    visibility: { type: 'varchar', length: 32 },
    enabled: { type: 'boolean', default: true },
    currentVersion: { type: 'integer', default: 1 },
    avatarUrl: { type: 'varchar', length: 512, nullable: true },
    createdAt,
    updatedAt,
  },
  indices: [
    {
      name: 'IDX_enterprise_agents_tenant_enabled',
      columns: ['tenantId', 'enabled'],
    },
    {
      name: 'IDX_enterprise_agents_tenant_role',
      columns: ['tenantId', 'roleFamily'],
    },
  ],
});

export const EnterpriseAgentVersions =
  new EntitySchema<EnterpriseAgentVersionRow>({
    name: 'EnterpriseAgentVersionRow',
    tableName: 'enterprise_agent_versions',
    synchronize: false,
    columns: {
      tenantId,
      agentId,
      version: { type: 'integer', primary: true },
      promptRef: reference,
      modelRef: reference,
      runtimeRef: reference,
      skillRefsJson: { name: 'skillRefs', type: 'text' },
      knowledgeBaseRefsJson: { name: 'knowledgeBaseRefs', type: 'text' },
      toolRefsJson: { name: 'toolRefs', type: 'text' },
      approvalPolicyRef: { type: 'varchar', length: 128, nullable: true },
      budgetPolicyRef: { type: 'varchar', length: 128, nullable: true },
      evalSuiteRef: { type: 'varchar', length: 128, nullable: true },
      createdBy: { type: 'varchar', length: 64 },
      frozenAt: { type: 'timestamp' },
    },
    foreignKeys: [
      {
        name: 'FK_enterprise_agent_versions_agent',
        target: EnterpriseAgentDefinitions,
        columnNames: ['tenantId', 'agentId'],
        referencedColumnNames: ['tenantId', 'agentId'],
      },
    ],
    indices: [
      {
        name: 'IDX_enterprise_agent_versions_frozen',
        columns: ['tenantId', 'agentId', 'frozenAt'],
      },
    ],
  });

export const EnterpriseAgentAccess = new EntitySchema<EnterpriseAgentAccessRow>(
  {
    name: 'EnterpriseAgentAccessRow',
    tableName: 'enterprise_agent_access',
    synchronize: false,
    columns: {
      tenantId,
      agentId,
      subjectType: { type: 'varchar', length: 32, primary: true },
      subjectId: { type: 'varchar', length: 64, primary: true },
      createdBy: { type: 'varchar', length: 64 },
      createdAt,
    },
    foreignKeys: [
      {
        name: 'FK_enterprise_agent_access_agent',
        target: EnterpriseAgentDefinitions,
        columnNames: ['tenantId', 'agentId'],
        referencedColumnNames: ['tenantId', 'agentId'],
      },
    ],
    indices: [
      {
        name: 'IDX_enterprise_agent_access_subject',
        columns: ['tenantId', 'subjectType', 'subjectId'],
      },
    ],
  },
);

export const EnterpriseAgentProjectBindings =
  new EntitySchema<EnterpriseAgentProjectBindingRow>({
    name: 'EnterpriseAgentProjectBindingRow',
    tableName: 'enterprise_agent_project_bindings',
    synchronize: false,
    columns: {
      tenantId,
      projectId: { type: 'varchar', length: 64, primary: true },
      agentId,
      enabled: { type: 'boolean', default: true },
      createdBy: { type: 'varchar', length: 64 },
      updatedBy: { type: 'varchar', length: 64 },
      createdAt,
      updatedAt,
    },
    foreignKeys: [
      {
        name: 'FK_enterprise_agent_project_project',
        target: BusinessProjects,
        columnNames: ['tenantId', 'projectId'],
        referencedColumnNames: ['tenantId', 'id'],
      },
      {
        name: 'FK_enterprise_agent_project_agent',
        target: EnterpriseAgentDefinitions,
        columnNames: ['tenantId', 'agentId'],
        referencedColumnNames: ['tenantId', 'agentId'],
      },
    ],
    indices: [
      {
        name: 'IDX_enterprise_agent_project_agent',
        columns: ['tenantId', 'agentId', 'enabled'],
      },
    ],
  });

export const EnterpriseAgentAuditEvents =
  new EntitySchema<EnterpriseAgentAuditEventRow>({
    name: 'EnterpriseAgentAuditEventRow',
    tableName: 'enterprise_agent_audit_events',
    synchronize: false,
    columns: {
      id: { type: 'varchar', length: 64, primary: true },
      tenantId: tenantScope,
      agentId: agentScope,
      actorUserId: { type: 'varchar', length: 64 },
      action: { type: 'varchar', length: 64 },
      version: { type: 'integer', nullable: true },
      beforeSnapshot: { type: 'text', nullable: true },
      afterSnapshot: { type: 'text', nullable: true },
      requestId: { type: 'varchar', length: 128, nullable: true },
      createdAt,
    },
    foreignKeys: [
      {
        name: 'FK_enterprise_agent_audit_agent',
        target: EnterpriseAgentDefinitions,
        columnNames: ['tenantId', 'agentId'],
        referencedColumnNames: ['tenantId', 'agentId'],
      },
    ],
    indices: [
      {
        name: 'IDX_enterprise_agent_audit_tenant_agent_time',
        columns: ['tenantId', 'agentId', 'createdAt'],
      },
      {
        name: 'IDX_enterprise_agent_audit_request',
        columns: ['tenantId', 'requestId'],
      },
    ],
  });

export const enterpriseAgentRegistryEntities = [
  EnterpriseAgentDefinitions,
  EnterpriseAgentVersions,
  EnterpriseAgentAccess,
  EnterpriseAgentProjectBindings,
  EnterpriseAgentAuditEvents,
];
