import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableForeignKey,
  TableIndex,
} from 'typeorm';

const TABLE = 'business_project_workspaces';

/** Stores only opaque DSH Workspace ids; local paths remain on the DSH Host. */
export class AddBusinessProjectWorkspaces1794300000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable(TABLE)) return;
    await queryRunner.createTable(
      new Table({
        name: TABLE,
        columns: [
          { name: 'id', type: 'varchar', length: '64', isPrimary: true },
          { name: 'tenantId', type: 'varchar', length: '64' },
          { name: 'projectId', type: 'varchar', length: '64' },
          { name: 'userId', type: 'varchar', length: '64' },
          { name: 'workspaceId', type: 'varchar', length: '36' },
          {
            name: 'createdAt',
            type: 'timestamp',
            default: 'CURRENT_TIMESTAMP',
          },
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'FK_business_workspace_project',
            columnNames: ['tenantId', 'projectId'],
            referencedTableName: 'business_projects',
            referencedColumnNames: ['tenantId', 'id'],
            onDelete: 'CASCADE',
          }),
        ],
        indices: [
          new TableIndex({
            name: 'UQ_business_workspace_user_workspace',
            columnNames: ['tenantId', 'userId', 'workspaceId'],
            isUnique: true,
          }),
          new TableIndex({
            name: 'IDX_business_workspace_project_user',
            columnNames: ['tenantId', 'projectId', 'userId'],
          }),
        ],
      }),
      true,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable(TABLE))
      await queryRunner.dropTable(TABLE, true);
  }
}
