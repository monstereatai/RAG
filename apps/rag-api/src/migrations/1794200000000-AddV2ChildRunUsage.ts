import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddV2ChildRunUsage1794200000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('agent_runs');
    if (!table) return;
    const additions = [
      new TableColumn({
        name: 'orchestrationParentRunId',
        type: 'varchar',
        length: '64',
        isNullable: true,
        default: null,
      }),
      new TableColumn({ name: 'modelCallCount', type: 'int', default: 0 }),
      new TableColumn({ name: 'inputTokenCount', type: 'int', default: 0 }),
      new TableColumn({ name: 'outputTokenCount', type: 'int', default: 0 }),
      new TableColumn({ name: 'tokenCount', type: 'int', default: 0 }),
    ];
    const existingColumns = new Set(table.columns.map((column) => column.name));
    for (const column of additions) {
      if (!existingColumns.has(column.name)) {
        await queryRunner.addColumn('agent_runs', column);
        existingColumns.add(column.name);
      }
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const table = await queryRunner.getTable('agent_runs');
    if (!table) return;
    for (const name of [
      'tokenCount',
      'outputTokenCount',
      'inputTokenCount',
      'modelCallCount',
      'orchestrationParentRunId',
    ]) {
      const column = table.findColumnByName(name);
      if (column) await queryRunner.dropColumn('agent_runs', column);
    }
  }
}
