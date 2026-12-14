import { Table } from 'typeorm';
import { AddBusinessProjectWorkspaces1794300000000 } from '../../migrations/1794300000000-AddBusinessProjectWorkspaces';

describe('AddBusinessProjectWorkspaces migration', () => {
  it('creates a tenant/user scoped mapping table with project FK and opaque Workspace ID', async () => {
    let created: Table | undefined;
    const queryRunner = {
      hasTable: jest.fn().mockResolvedValue(false),
      createTable: jest.fn().mockImplementation((table: Table) => {
        created = table;
        return Promise.resolve();
      }),
    };

    await new AddBusinessProjectWorkspaces1794300000000().up(
      queryRunner as never,
    );

    expect(queryRunner.createTable).toHaveBeenCalledTimes(1);
    expect(created?.name).toBe('business_project_workspaces');
    expect(created?.findColumnByName('workspaceId')).toMatchObject({
      type: 'varchar',
      length: '36',
    });
    expect(created?.columns.map((column) => column.name)).not.toContain('path');
    expect(created?.indices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'UQ_business_workspace_user_workspace',
          columnNames: ['tenantId', 'userId', 'workspaceId'],
          isUnique: true,
        }),
        expect.objectContaining({
          name: 'IDX_business_workspace_project_user',
          columnNames: ['tenantId', 'projectId', 'userId'],
        }),
      ]),
    );
    expect(created?.foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          columnNames: ['tenantId', 'projectId'],
          referencedTableName: 'business_projects',
          referencedColumnNames: ['tenantId', 'id'],
          onDelete: 'CASCADE',
        }),
      ]),
    );
  });

  it('is safe to run twice and rollback drops only the additive table', async () => {
    const queryRunner = {
      hasTable: jest.fn().mockResolvedValue(true),
      createTable: jest.fn(),
      dropTable: jest.fn(),
    };
    const migration = new AddBusinessProjectWorkspaces1794300000000();

    await migration.up(queryRunner as never);
    await migration.down(queryRunner as never);

    expect(queryRunner.createTable).not.toHaveBeenCalled();
    expect(queryRunner.dropTable).toHaveBeenCalledWith(
      'business_project_workspaces',
      true,
    );
  });
});
