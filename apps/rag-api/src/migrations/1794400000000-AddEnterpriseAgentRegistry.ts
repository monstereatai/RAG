import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableForeignKey,
  TableIndex,
} from 'typeorm';

const AGENTS = 'enterprise_agents';
const VERSIONS = 'enterprise_agent_versions';
const ACCESS = 'enterprise_agent_access';
const PROJECT_BINDINGS = 'enterprise_agent_project_bindings';
const AUDIT_EVENTS = 'enterprise_agent_audit_events';
const TABLES = [AGENTS, VERSIONS, ACCESS, PROJECT_BINDINGS, AUDIT_EVENTS];

const tenantId = { name: 'tenantId', type: 'varchar', length: '64' };
const agentId = { name: 'agentId', type: 'varchar', length: '128' };
const createdAt = {
  name: 'createdAt',
  type: 'timestamp',
  default: 'CURRENT_TIMESTAMP',
};
const updatedAt = {
  name: 'updatedAt',
  type: 'timestamp',
  default: 'CURRENT_TIMESTAMP',
};

export class AddEnterpriseAgentRegistry1794400000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const existing: boolean[] = [];
    for (const tableName of TABLES) {
      existing.push(await q.hasTable(tableName));
    }
    if (existing.every(Boolean)) return;
    if (existing.some(Boolean)) {
      throw new Error(
        'Partial Enterprise Agent Registry schema exists; inspect it before migration.',
      );
    }

    await q.createTable(
      new Table({
        name: AGENTS,
        columns: [
          { ...tenantId, isPrimary: true },
          { ...agentId, isPrimary: true },
          { name: 'roleFamily', type: 'varchar', length: '32' },
          { name: 'jobTitle', type: 'varchar', length: '160' },
          { name: 'displayName', type: 'varchar', length: '160' },
          { name: 'aliases', type: 'text' },
          {
            name: 'orgUnitId',
            type: 'varchar',
            length: '64',
            isNullable: true,
          },
          { name: 'visibility', type: 'varchar', length: '32' },
          { name: 'enabled', type: 'boolean', default: true },
          { name: 'currentVersion', type: 'integer', default: 1 },
          {
            name: 'avatarUrl',
            type: 'varchar',
            length: '512',
            isNullable: true,
          },
          createdAt,
          updatedAt,
        ],
        indices: [
          new TableIndex({
            name: 'IDX_enterprise_agents_tenant_enabled',
            columnNames: ['tenantId', 'enabled'],
          }),
          new TableIndex({
            name: 'IDX_enterprise_agents_tenant_role',
            columnNames: ['tenantId', 'roleFamily'],
          }),
        ],
      }),
    );

    await q.createTable(
      new Table({
        name: VERSIONS,
        columns: [
          { ...tenantId, isPrimary: true },
          { ...agentId, isPrimary: true },
          { name: 'version', type: 'integer', isPrimary: true },
          {
            name: 'promptRef',
            type: 'varchar',
            length: '256',
            isNullable: true,
          },
          {
            name: 'modelRef',
            type: 'varchar',
            length: '256',
            isNullable: true,
          },
          {
            name: 'runtimeRef',
            type: 'varchar',
            length: '256',
            isNullable: true,
          },
          { name: 'skillRefs', type: 'text' },
          { name: 'knowledgeBaseRefs', type: 'text' },
          { name: 'toolRefs', type: 'text' },
          {
            name: 'approvalPolicyRef',
            type: 'varchar',
            length: '128',
            isNullable: true,
          },
          {
            name: 'budgetPolicyRef',
            type: 'varchar',
            length: '128',
            isNullable: true,
          },
          {
            name: 'evalSuiteRef',
            type: 'varchar',
            length: '128',
            isNullable: true,
          },
          { name: 'createdBy', type: 'varchar', length: '64' },
          { name: 'frozenAt', type: 'timestamp' },
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'FK_enterprise_agent_versions_agent',
            columnNames: ['tenantId', 'agentId'],
            referencedTableName: AGENTS,
            referencedColumnNames: ['tenantId', 'agentId'],
          }),
        ],
        indices: [
          new TableIndex({
            name: 'IDX_enterprise_agent_versions_frozen',
            columnNames: ['tenantId', 'agentId', 'frozenAt'],
          }),
        ],
      }),
    );

    await q.createTable(
      new Table({
        name: ACCESS,
        columns: [
          { ...tenantId, isPrimary: true },
          { ...agentId, isPrimary: true },
          {
            name: 'subjectType',
            type: 'varchar',
            length: '32',
            isPrimary: true,
          },
          {
            name: 'subjectId',
            type: 'varchar',
            length: '64',
            isPrimary: true,
          },
          { name: 'createdBy', type: 'varchar', length: '64' },
          createdAt,
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'FK_enterprise_agent_access_agent',
            columnNames: ['tenantId', 'agentId'],
            referencedTableName: AGENTS,
            referencedColumnNames: ['tenantId', 'agentId'],
          }),
        ],
        indices: [
          new TableIndex({
            name: 'IDX_enterprise_agent_access_subject',
            columnNames: ['tenantId', 'subjectType', 'subjectId'],
          }),
        ],
      }),
    );

    await q.createTable(
      new Table({
        name: PROJECT_BINDINGS,
        columns: [
          { ...tenantId, isPrimary: true },
          { name: 'projectId', type: 'varchar', length: '64', isPrimary: true },
          { ...agentId, isPrimary: true },
          { name: 'enabled', type: 'boolean', default: true },
          { name: 'createdBy', type: 'varchar', length: '64' },
          { name: 'updatedBy', type: 'varchar', length: '64' },
          createdAt,
          updatedAt,
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'FK_enterprise_agent_project_project',
            columnNames: ['tenantId', 'projectId'],
            referencedTableName: 'business_projects',
            referencedColumnNames: ['tenantId', 'id'],
          }),
          new TableForeignKey({
            name: 'FK_enterprise_agent_project_agent',
            columnNames: ['tenantId', 'agentId'],
            referencedTableName: AGENTS,
            referencedColumnNames: ['tenantId', 'agentId'],
          }),
        ],
        indices: [
          new TableIndex({
            name: 'IDX_enterprise_agent_project_agent',
            columnNames: ['tenantId', 'agentId', 'enabled'],
          }),
        ],
      }),
    );

    await q.createTable(
      new Table({
        name: AUDIT_EVENTS,
        columns: [
          { name: 'id', type: 'varchar', length: '64', isPrimary: true },
          tenantId,
          { ...agentId },
          { name: 'actorUserId', type: 'varchar', length: '64' },
          { name: 'action', type: 'varchar', length: '64' },
          { name: 'version', type: 'integer', isNullable: true },
          { name: 'beforeSnapshot', type: 'text', isNullable: true },
          { name: 'afterSnapshot', type: 'text', isNullable: true },
          {
            name: 'requestId',
            type: 'varchar',
            length: '128',
            isNullable: true,
          },
          createdAt,
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'FK_enterprise_agent_audit_agent',
            columnNames: ['tenantId', 'agentId'],
            referencedTableName: AGENTS,
            referencedColumnNames: ['tenantId', 'agentId'],
          }),
        ],
        indices: [
          new TableIndex({
            name: 'IDX_enterprise_agent_audit_tenant_agent_time',
            columnNames: ['tenantId', 'agentId', 'createdAt'],
          }),
          new TableIndex({
            name: 'IDX_enterprise_agent_audit_request',
            columnNames: ['tenantId', 'requestId'],
          }),
        ],
      }),
    );
  }

  async down(q: QueryRunner): Promise<void> {
    for (const tableName of TABLES) {
      if (!(await q.hasTable(tableName))) continue;
      const escapedTable = q.connection.driver.escape(tableName);
      const result: unknown = await q.query(
        `SELECT COUNT(*) AS row_count FROM ${escapedTable}`,
      );
      const first = Array.isArray(result)
        ? (result[0] as Record<string, unknown> | undefined)
        : undefined;
      const count = Number(first?.row_count ?? first?.ROW_COUNT ?? 0);
      if (count > 0) {
        throw new Error(
          `Refusing to drop non-empty ${tableName}; export and review Registry data before rollback.`,
        );
      }
    }

    for (const tableName of [
      AUDIT_EVENTS,
      PROJECT_BINDINGS,
      ACCESS,
      VERSIONS,
      AGENTS,
    ]) {
      if (await q.hasTable(tableName)) await q.dropTable(tableName, true);
    }
  }
}
