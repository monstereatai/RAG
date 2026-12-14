import { Table } from 'typeorm';
import { AddEnterpriseAgentRegistry1794400000000 } from '../../migrations/1794400000000-AddEnterpriseAgentRegistry';

describe('AddEnterpriseAgentRegistry migration', () => {
  it('creates five tenant-scoped tables and project/agent composite foreign keys', async () => {
    const tables: Table[] = [];
    const queryRunner = {
      hasTable: jest.fn().mockResolvedValue(false),
      createTable: jest.fn().mockImplementation((table: Table) => {
        tables.push(table);
        return Promise.resolve();
      }),
    };

    await new AddEnterpriseAgentRegistry1794400000000().up(
      queryRunner as never,
    );

    expect(tables.map(({ name }) => name)).toEqual([
      'enterprise_agents',
      'enterprise_agent_versions',
      'enterprise_agent_access',
      'enterprise_agent_project_bindings',
      'enterprise_agent_audit_events',
    ]);
    expect(
      tables.find(({ name }) => name === 'enterprise_agents')?.primaryColumns,
    ).toEqual([
      expect.objectContaining({ name: 'tenantId' }),
      expect.objectContaining({ name: 'agentId' }),
    ]);
    expect(
      tables.find(({ name }) => name === 'enterprise_agent_versions')
        ?.primaryColumns,
    ).toEqual([
      expect.objectContaining({ name: 'tenantId' }),
      expect.objectContaining({ name: 'agentId' }),
      expect.objectContaining({ name: 'version' }),
    ]);
    const projectBindings = tables.find(
      ({ name }) => name === 'enterprise_agent_project_bindings',
    );
    expect(projectBindings?.foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          columnNames: ['tenantId', 'projectId'],
          referencedTableName: 'business_projects',
          referencedColumnNames: ['tenantId', 'id'],
        }),
        expect.objectContaining({
          columnNames: ['tenantId', 'agentId'],
          referencedTableName: 'enterprise_agents',
          referencedColumnNames: ['tenantId', 'agentId'],
        }),
      ]),
    );
    const audit = tables.find(
      ({ name }) => name === 'enterprise_agent_audit_events',
    );
    expect(audit?.foreignKeys[0]?.onDelete).not.toBe('CASCADE');
    expect(projectBindings?.foreignKeys[0]?.onDelete).not.toBe('CASCADE');
    expect(audit?.findColumnByName('beforeSnapshot')?.type).toBe('text');
  });

  it('is idempotent only for a complete schema and fails on partial schema', async () => {
    const complete = {
      hasTable: jest.fn().mockResolvedValue(true),
      createTable: jest.fn(),
    };
    await new AddEnterpriseAgentRegistry1794400000000().up(complete as never);
    expect(complete.createTable).not.toHaveBeenCalled();

    const partial = {
      hasTable: jest.fn((tableName: string) =>
        Promise.resolve(tableName === 'enterprise_agents'),
      ),
      createTable: jest.fn(),
    };
    await expect(
      new AddEnterpriseAgentRegistry1794400000000().up(partial as never),
    ).rejects.toThrow(/Partial Enterprise Agent Registry schema/);
    expect(partial.createTable).not.toHaveBeenCalled();
  });

  it('drops only empty additive tables and refuses rollback after data exists', async () => {
    const dropped: string[] = [];
    const queryRunner = {
      connection: { driver: { escape: (name: string) => `"${name}"` } },
      hasTable: jest.fn().mockResolvedValue(true),
      query: jest.fn().mockResolvedValue([{ row_count: '0' }]),
      dropTable: jest.fn((name: string) => {
        dropped.push(name);
        return Promise.resolve();
      }),
    };
    const migration = new AddEnterpriseAgentRegistry1794400000000();

    await migration.down(queryRunner as never);
    expect(dropped).toEqual([
      'enterprise_agent_audit_events',
      'enterprise_agent_project_bindings',
      'enterprise_agent_access',
      'enterprise_agent_versions',
      'enterprise_agents',
    ]);

    dropped.length = 0;
    queryRunner.query.mockResolvedValueOnce([{ row_count: '1' }]);
    await expect(migration.down(queryRunner as never)).rejects.toThrow(
      /Refusing to drop non-empty enterprise_agents/,
    );
    expect(dropped).toHaveLength(0);
  });
});
