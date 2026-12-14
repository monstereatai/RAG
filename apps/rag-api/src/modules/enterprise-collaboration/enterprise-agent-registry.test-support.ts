import { EntitySchema, type DataSource, type EntityManager } from 'typeorm';

type Row = Record<string, unknown>;
type EntityToken = EntitySchema<unknown>;

function clone<T>(value: T): T {
  return structuredClone(value);
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

function primaryKey(entity: EntityToken): string[] {
  return Object.entries(entity.options.columns).flatMap(([key, value]) =>
    (value as { primary?: boolean }).primary ? [key] : [],
  );
}

function createManager(state: Map<EntityToken, Row[]>): EntityManager {
  return {
    findOne: jest.fn((entity: EntityToken, options: { where: Row }) => {
      const row = (state.get(entity) ?? []).find((item) =>
        matches(item, options.where),
      );
      return Promise.resolve(row ? clone(row) : null);
    }),
    find: jest.fn((entity: EntityToken, options?: { where?: Row }) => {
      const rows = state.get(entity) ?? [];
      return Promise.resolve(
        clone(
          options?.where
            ? rows.filter((row) => matches(row, options.where!))
            : rows,
        ),
      );
    }),
    insert: jest.fn((entity: EntityToken, value: Row) => {
      const rows = state.get(entity) ?? [];
      const key = primaryKey(entity);
      if (
        rows.some((row) => key.every((field) => row[field] === value[field]))
      ) {
        return Promise.reject(
          new Error(`duplicate primary key in ${entity.options.tableName}`),
        );
      }
      state.set(entity, [...rows, clone(value)]);
      return Promise.resolve({ identifiers: [] });
    }),
    update: jest.fn((entity: EntityToken, where: Row, partial: Row) => {
      const rows = state.get(entity) ?? [];
      let affected = 0;
      state.set(
        entity,
        rows.map((row) => {
          if (!matches(row, where)) return row;
          affected += 1;
          return { ...row, ...clone(partial) };
        }),
      );
      return Promise.resolve({ affected });
    }),
    delete: jest.fn((entity: EntityToken, where: Row) => {
      const rows = state.get(entity) ?? [];
      const remaining = rows.filter((row) => !matches(row, where));
      state.set(entity, remaining);
      return Promise.resolve({ affected: rows.length - remaining.length });
    }),
  } as unknown as EntityManager;
}

export function createEnterpriseAgentRegistryDataSource() {
  let state = new Map<EntityToken, Row[]>();
  let transactionQueue = Promise.resolve();
  const source = {
    get manager() {
      return createManager(state);
    },
    transaction<T>(
      operation: (manager: EntityManager) => Promise<T>,
    ): Promise<T> {
      const run = transactionQueue.then(async () => {
        const working = new Map<EntityToken, Row[]>(
          [...state.entries()].map(([entity, rows]) => [entity, clone(rows)]),
        );
        const result = await operation(createManager(working));
        state = working;
        return result;
      });
      transactionQueue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
  return source as unknown as DataSource;
}
