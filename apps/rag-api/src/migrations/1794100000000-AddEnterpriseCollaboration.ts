import { MigrationInterface, QueryRunner, Table } from 'typeorm';

const GROUPS = 'collaboration_groups';
const GROUP_MEMBERS = 'collaboration_group_members';
const GROUP_MESSAGES = 'collaboration_group_messages';
const PROJECTS = 'business_projects';
const PROJECT_MEMBERS = 'business_project_members';
const PROJECT_LINKS = 'business_project_links';
const ENTERPRISE_KEY_CONSTRAINT = 'CHK_collab_groups_enterprise_key';

const id = (name: string) => ({ name, type: 'varchar', length: '64' });
const label = (name: string) => ({ name, type: 'varchar', length: '32' });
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

export class AddEnterpriseCollaboration1794100000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const isMySql = q.connection.options.type === 'mysql';
    const kind = q.connection.driver.escape('type');
    const enterpriseKey = q.connection.driver.escape('enterpriseKey');
    const checkEnterpriseKey =
      `(${kind} = 'enterprise' AND ${enterpriseKey} IS NOT NULL AND ${enterpriseKey} = 'enterprise')` +
      ` OR (${kind} <> 'enterprise' AND ${enterpriseKey} IS NULL)`;
    await q.createTable(
      new Table({
        name: GROUPS,
        columns: [
          { ...id('id'), isPrimary: true },
          id('tenantId'),
          id('ownerUserId'),
          { name: 'name', type: 'varchar', length: '160' },
          label('type'),
          { ...label('status'), default: "'active'" },
          // All enterprise groups use the same key. Other group types leave it null.
          { ...label('enterpriseKey'), isNullable: true },
          { name: 'settings', type: 'text', isNullable: true },
          { name: 'lastMessageSequence', type: 'bigint', default: 0 },
          createdAt,
          updatedAt,
        ],
        indices: [
          {
            name: 'UQ_collab_groups_tenant_id',
            columnNames: ['tenantId', 'id'],
            isUnique: true,
          },
          {
            name: 'UQ_collab_groups_enterprise',
            columnNames: ['tenantId', 'enterpriseKey'],
            isUnique: true,
          },
          {
            name: 'IDX_collab_groups_tenant_status',
            columnNames: ['tenantId', 'status'],
          },
        ],
        checks: isMySql
          ? []
          : [
              {
                name: ENTERPRISE_KEY_CONSTRAINT,
                expression: checkEnterpriseKey,
              },
            ],
      }),
      true,
    );

    if (isMySql) {
      // The MySQL TypeORM driver does not emit TableCheck definitions.
      const existing: unknown = await q.query(
        `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?`,
        [GROUPS, ENTERPRISE_KEY_CONSTRAINT],
      );
      if (!Array.isArray(existing)) {
        throw new Error('Could not inspect the enterprise group constraint');
      }
      if (existing.length === 0) {
        await q.query(
          `ALTER TABLE \`${GROUPS}\` ADD CONSTRAINT \`${ENTERPRISE_KEY_CONSTRAINT}\` CHECK (${checkEnterpriseKey})`,
        );
      }
    }

    await q.createTable(
      new Table({
        name: GROUP_MEMBERS,
        columns: [
          { ...id('id'), isPrimary: true },
          id('tenantId'),
          id('groupId'),
          label('memberType'),
          id('memberId'),
          label('role'),
          { ...label('status'), default: "'active'" },
          createdAt,
          updatedAt,
        ],
        foreignKeys: [
          {
            name: 'FK_collab_members_group',
            columnNames: ['tenantId', 'groupId'],
            referencedTableName: GROUPS,
            referencedColumnNames: ['tenantId', 'id'],
          },
        ],
        indices: [
          {
            name: 'UQ_collab_members_group_member',
            columnNames: ['tenantId', 'groupId', 'memberType', 'memberId'],
            isUnique: true,
          },
          {
            name: 'IDX_collab_members_identity',
            columnNames: ['tenantId', 'memberType', 'memberId', 'status'],
          },
        ],
      }),
      true,
    );

    await q.createTable(
      new Table({
        name: GROUP_MESSAGES,
        columns: [
          { ...id('id'), isPrimary: true },
          id('tenantId'),
          id('groupId'),
          { name: 'sequence', type: 'bigint' },
          label('senderType'),
          id('senderId'),
          { name: 'idempotencyKey', type: 'varchar', length: '128' },
          { name: 'content', type: 'text' },
          { name: 'mentions', type: 'text', isNullable: true },
          { ...id('replyToMessageId'), isNullable: true },
          { name: 'attachmentRefs', type: 'text', isNullable: true },
          createdAt,
        ],
        foreignKeys: [
          {
            name: 'FK_collab_messages_group',
            columnNames: ['tenantId', 'groupId'],
            referencedTableName: GROUPS,
            referencedColumnNames: ['tenantId', 'id'],
          },
        ],
        indices: [
          {
            name: 'UQ_collab_messages_tenant_id',
            columnNames: ['tenantId', 'id'],
            isUnique: true,
          },
          {
            name: 'UQ_collab_messages_sequence',
            columnNames: ['tenantId', 'groupId', 'sequence'],
            isUnique: true,
          },
          {
            name: 'UQ_collab_messages_idempotency',
            columnNames: [
              'tenantId',
              'groupId',
              'senderType',
              'senderId',
              'idempotencyKey',
            ],
            isUnique: true,
          },
        ],
      }),
      true,
    );

    await q.createTable(
      new Table({
        name: PROJECTS,
        columns: [
          { ...id('id'), isPrimary: true },
          id('tenantId'),
          id('ownerUserId'),
          { name: 'name', type: 'varchar', length: '160' },
          label('type'),
          { ...label('status'), default: "'active'" },
          { ...id('templateVersionId'), isNullable: true },
          createdAt,
          updatedAt,
        ],
        indices: [
          {
            name: 'UQ_business_projects_tenant_id',
            columnNames: ['tenantId', 'id'],
            isUnique: true,
          },
          {
            name: 'IDX_business_projects_status',
            columnNames: ['tenantId', 'status', 'createdAt'],
          },
        ],
      }),
      true,
    );

    await q.createTable(
      new Table({
        name: PROJECT_MEMBERS,
        columns: [
          { ...id('id'), isPrimary: true },
          id('tenantId'),
          id('projectId'),
          id('userId'),
          label('role'),
          { ...label('status'), default: "'active'" },
          createdAt,
          updatedAt,
        ],
        foreignKeys: [
          {
            name: 'FK_business_members_project',
            columnNames: ['tenantId', 'projectId'],
            referencedTableName: PROJECTS,
            referencedColumnNames: ['tenantId', 'id'],
          },
        ],
        indices: [
          {
            name: 'UQ_business_members_project_user',
            columnNames: ['tenantId', 'projectId', 'userId'],
            isUnique: true,
          },
          {
            name: 'IDX_business_members_user_status',
            columnNames: ['tenantId', 'userId', 'status'],
          },
        ],
      }),
      true,
    );

    await q.createTable(
      new Table({
        name: PROJECT_LINKS,
        columns: [
          { ...id('id'), isPrimary: true },
          id('tenantId'),
          id('projectId'),
          label('resourceType'),
          id('resourceId'),
          { ...id('sourceMessageId'), isNullable: true },
          createdAt,
        ],
        foreignKeys: [
          {
            name: 'FK_business_links_project',
            columnNames: ['tenantId', 'projectId'],
            referencedTableName: PROJECTS,
            referencedColumnNames: ['tenantId', 'id'],
          },
          {
            name: 'FK_business_links_source_message',
            columnNames: ['tenantId', 'sourceMessageId'],
            referencedTableName: GROUP_MESSAGES,
            referencedColumnNames: ['tenantId', 'id'],
          },
        ],
        indices: [
          {
            name: 'UQ_business_links_project_resource',
            columnNames: [
              'tenantId',
              'projectId',
              'resourceType',
              'resourceId',
            ],
            isUnique: true,
          },
          {
            name: 'IDX_business_links_resource',
            columnNames: ['tenantId', 'resourceType', 'resourceId'],
          },
        ],
      }),
      true,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    for (const table of [
      PROJECT_LINKS,
      PROJECT_MEMBERS,
      PROJECTS,
      GROUP_MESSAGES,
      GROUP_MEMBERS,
      GROUPS,
    ]) {
      await q.dropTable(table, true);
    }
  }
}
