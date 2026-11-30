import {
  executeImportBatch,
  formatImportResultCsv,
  parseDelimitedImport,
  previewImportBatch,
  retryFailedImportRows,
} from './batch-business-import';

describe('batch-business-import (F11)', () => {
  const schema = [
    { key: 'recordId', required: true },
    { key: 'amount', required: true, type: 'number' as const },
  ];

  it('validates, imports in chunks, retries failures, and exports results', () => {
    const rows = parseDelimitedImport(
      'recordId,amount\nS1,10\nS1,11\n,abc\nS2,5\n',
    );
    expect(rows).toHaveLength(4);
    const preview = previewImportBatch({
      batchId: 'b1',
      sourceKind: 'csv',
      schemaVersion: 'sales.v1',
      schema,
      rows,
      dedupeKey: 'recordId',
    });
    expect(preview.issues.some((item) => item.code === 'duplicate')).toBe(true);
    expect(preview.readyCount).toBe(2);

    const store = new Set<string>();
    let failOnce = true;
    const result = executeImportBatch({
      preview,
      actorId: 'u1',
      confirmedSchemaVersion: 'sales.v1',
      chunkSize: 1,
      writeRow: (row) => {
        const id = row.values.recordId;
        if (id === 'S2' && failOnce) {
          failOnce = false;
          return { ok: false, error: 'timeout' };
        }
        if (store.has(id)) return { ok: false, error: 'duplicate_write' };
        store.add(id);
        return { ok: true, resourceId: id };
      },
    });
    expect(result.results.filter((item) => item.status === 'succeeded')).toHaveLength(1);
    expect(result.results.filter((item) => item.status === 'failed')).toHaveLength(1);

    const retried = retryFailedImportRows(
      result,
      (rowIndex) => {
        const row = rows.find((item) => item.rowIndex === rowIndex)!;
        store.add(row.values.recordId);
        return { ok: true, resourceId: row.values.recordId };
      },
      'u1',
    );
    expect(retried.results.every((item) => item.status !== 'failed')).toBe(true);
    expect(formatImportResultCsv(retried)).toContain('receiptId');
  });
});
