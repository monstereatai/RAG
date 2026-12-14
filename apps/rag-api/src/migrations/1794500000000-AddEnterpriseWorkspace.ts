import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableForeignKey,
  TableIndex,
  type TableColumnOptions,
} from 'typeorm';

const field = (
  name: string,
  length = 64,
  isNullable = false,
): TableColumnOptions => ({
  name,
  type: 'varchar',
  length: String(length),
  isNullable,
});
const date = (name: string, isNullable = false): TableColumnOptions => ({
  name,
  type: 'timestamp',
  isNullable,
  ...(isNullable || name === 'expiresAt'
    ? {}
    : { default: 'CURRENT_TIMESTAMP' }),
});
const ref = (table: string, column: string, target = 'id') =>
  new TableForeignKey({
    columnNames: ['tenantId', column],
    referencedTableName: table,
    referencedColumnNames: ['tenantId', target],
  });
const idx = (name: string, columnNames: string[], isUnique = false) =>
  new TableIndex({ name, columnNames: ['tenantId', ...columnNames], isUnique });
const project = () => ref('business_projects', 'projectId');
const group = () => ref('collaboration_groups', 'groupId');
const message = () => ref('collaboration_group_messages', 'messageId');
const kb = () => ref('enterprise_knowledge_bases', 'knowledgeBaseId');
function table(
  name: string,
  keys: string[],
  columns: TableColumnOptions[],
  foreignKeys: TableForeignKey[] = [],
  indices: TableIndex[] = [],
) {
  return new Table({
    name,
    columns: [
      { ...field('tenantId'), isPrimary: true },
      ...columns.map((c) => ({ ...c, isPrimary: keys.includes(c.name) })),
      date('createdAt'),
    ],
    foreignKeys,
    indices,
  });
}
function schema() {
  return [
    table(
      'enterprise_knowledge_bases',
      ['id'],
      [
        field('id'),
        field('name', 160),
        field('status', 16),
        field('createdBy'),
        date('updatedAt'),
      ],
    ),
    table(
      'business_project_knowledge_bases',
      ['projectId', 'knowledgeBaseId'],
      [
        field('projectId'),
        field('knowledgeBaseId'),
        field('status', 16),
        field('createdBy'),
        field('updatedBy'),
        date('updatedAt'),
      ],
      [project(), kb()],
    ),
    table(
      'knowledge_base_documents',
      ['knowledgeBaseId', 'docId', 'indexGeneration'],
      [
        field('knowledgeBaseId'),
        field('docId'),
        field('indexGeneration'),
        field('docVersion', 64, true),
        field('linkStatus', 16),
        field('linkSource', 32),
        field('createdBy'),
      ],
      [
        kb(),
        new TableForeignKey({
          columnNames: ['docId'],
          referencedTableName: 'documents_meta',
          referencedColumnNames: ['docId'],
        }),
      ],
      [idx('IDX_kbd_generation', ['docId', 'indexGeneration'])],
    ),
    table(
      'enterprise_agent_dispatches',
      ['messageId', 'agentId'],
      [
        field('messageId'),
        field('agentId', 128),
        { name: 'agentVersion', type: 'integer' },
        field('groupId'),
        field('projectId', 64, true),
        field('actorId'),
        field('status', 24),
        { name: 'snapshot', type: 'text' },
        field('threadId', 64, true),
        { name: 'answer', type: 'text', isNullable: true },
        date('updatedAt'),
      ],
      [
        message(),
        group(),
        project(),
        new TableForeignKey({
          columnNames: ['tenantId', 'agentId', 'agentVersion'],
          referencedTableName: 'enterprise_agent_versions',
          referencedColumnNames: ['tenantId', 'agentId', 'version'],
        }),
      ],
      [idx('IDX_dispatch_state', ['status', 'createdAt'])],
    ),
    table(
      'group_attachment_uploads',
      ['id'],
      [
        field('id'),
        field('groupId'),
        field('ownerId'),
        field('filename', 255),
        field('sha256'),
        { name: 'byteSize', type: 'bigint' },
        { name: 'chunkSize', type: 'integer' },
        { name: 'parts', type: 'text' },
        field('status', 16),
        date('expiresAt', true),
        date('updatedAt'),
      ],
      [group()],
      [
        idx('IDX_group_upload_expiry', ['status', 'expiresAt']),
        idx('UQ_group_upload_owner', ['groupId', 'ownerId', 'id'], true),
      ],
    ),
    table(
      'group_attachments',
      ['id'],
      [
        field('id'),
        field('groupId'),
        field('ownerId'),
        field('uploadId'),
        field('messageId', 64, true),
        field('objectKey', 256),
        field('status', 16),
        date('expiresAt', true),
      ],
      [
        message(),
        new TableForeignKey({
          columnNames: ['tenantId', 'groupId', 'ownerId', 'uploadId'],
          referencedTableName: 'group_attachment_uploads',
          referencedColumnNames: ['tenantId', 'groupId', 'ownerId', 'id'],
        }),
      ],
      [
        idx('UQ_group_file_upload', ['uploadId'], true),
        idx('IDX_group_file_message', ['messageId']),
      ],
    ),
    table(
      'employee_notifications',
      ['id'],
      [
        field('id'),
        field('userId'),
        field('groupId'),
        field('messageId'),
        field('kind', 32),
        date('readAt', true),
      ],
      [group(), message()],
      [
        idx('UQ_employee_message', ['userId', 'messageId', 'kind'], true),
        idx('IDX_employee_inbox', ['userId', 'createdAt', 'id']),
      ],
    ),
  ];
}

export class AddEnterpriseWorkspace1794500000000 implements MigrationInterface {
  private async exists(q: QueryRunner, tables: Table[]) {
    const existing = await q.getTables(tables.map((t) => t.name));
    if (!existing.length) return false;
    for (const t of tables) {
      const actual = existing.find((x) => x.name === t.name);
      if (
        !actual ||
        t.columns.some((c) => !actual.findColumnByName(c.name)) ||
        t.primaryColumns
          .map((c) => c.name)
          .sort()
          .join() !==
          actual.primaryColumns
            .map((c) => c.name)
            .sort()
            .join() ||
        t.foreignKeys.some(
          (f) =>
            !actual.foreignKeys.some(
              (a) =>
                a.referencedTableName === f.referencedTableName &&
                a.columnNames.join() === f.columnNames.join() &&
                a.referencedColumnNames.join() ===
                  f.referencedColumnNames.join(),
            ),
        ) ||
        t.indices.some(
          (i) =>
            !actual.indices.some(
              (a) =>
                a.name === i.name &&
                a.isUnique === i.isUnique &&
                [...a.columnNames].sort().join() ===
                  [...i.columnNames].sort().join(),
            ),
        )
      )
        throw new Error(
          'Partial or incompatible enterprise workspace schema: ' + t.name,
        );
    }
    return true;
  }
  async up(q: QueryRunner) {
    const tables = schema();
    if (await this.exists(q, tables)) return;
    for (const name of [
      'business_projects',
      'documents_meta',
      'collaboration_groups',
      'collaboration_group_messages',
      'enterprise_agent_versions',
    ]) {
      if (!(await q.hasTable(name)))
        throw new Error('Missing prerequisite: ' + name);
    }
    for (const t of tables) await q.createTable(t);
  }
  async down(q: QueryRunner) {
    const tables = schema();
    if (!(await this.exists(q, tables))) return;
    for (const t of tables) {
      const rows: unknown = await q.query(
        'SELECT 1 FROM ' + q.connection.driver.escape(t.name) + ' LIMIT 1',
      );
      if (!Array.isArray(rows) || rows.length)
        throw new Error(
          'Refusing to drop non-empty enterprise workspace: ' + t.name,
        );
    }
    for (const t of tables.reverse()) await q.dropTable(t.name);
  }
}
