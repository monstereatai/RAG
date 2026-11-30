/**
 * F11 — batch import / backfill with row validation, preview, and per-row receipts.
 */

import { createSideEffectReceipt, type SideEffectReceipt } from '../agent-core/side-effect-receipt';

export type ImportSourceKind = 'csv' | 'excel' | 'document' | 'image_ocr';

export interface BusinessSchemaField {
  key: string;
  required?: boolean;
  type?: 'string' | 'number' | 'date';
}

export interface ImportRow {
  rowIndex: number;
  values: Record<string, string>;
}

export interface RowValidationIssue {
  rowIndex: number;
  field?: string;
  code: 'missing_field' | 'type_mismatch' | 'duplicate' | 'empty_row';
  message: string;
}

export interface ImportBatchPreview {
  batchId: string;
  sourceKind: ImportSourceKind;
  schemaVersion: string;
  rows: ImportRow[];
  issues: RowValidationIssue[];
  duplicateKeys: string[];
  readyCount: number;
}

export interface ImportBatchResult {
  batchId: string;
  schemaVersion: string;
  results: Array<{
    rowIndex: number;
    status: 'succeeded' | 'failed' | 'skipped';
    receipt?: SideEffectReceipt;
    error?: string;
  }>;
}

export function parseDelimitedImport(
  text: string,
  sourceKind: ImportSourceKind = 'csv',
): ImportRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0]!.split(',').map((item) => item.trim());
  void sourceKind;
  return lines.slice(1).map((line, index) => {
    const cells = line.split(',').map((item) => item.trim());
    const values: Record<string, string> = {};
    headers.forEach((header, i) => {
      values[header] = cells[i] ?? '';
    });
    return { rowIndex: index + 1, values };
  });
}

export function previewImportBatch(input: {
  batchId: string;
  sourceKind: ImportSourceKind;
  schemaVersion: string;
  schema: BusinessSchemaField[];
  rows: ImportRow[];
  dedupeKey?: string;
}): ImportBatchPreview {
  const issues: RowValidationIssue[] = [];
  const seen = new Map<string, number>();
  const duplicateKeys: string[] = [];

  for (const row of input.rows) {
    const empty = Object.values(row.values).every((value) => !value.trim());
    if (empty) {
      issues.push({
        rowIndex: row.rowIndex,
        code: 'empty_row',
        message: 'empty row',
      });
      continue;
    }
    for (const field of input.schema) {
      const raw = row.values[field.key] ?? '';
      if (field.required && !raw.trim()) {
        issues.push({
          rowIndex: row.rowIndex,
          field: field.key,
          code: 'missing_field',
          message: `${field.key} required`,
        });
      }
      if (field.type === 'number' && raw.trim() && Number.isNaN(Number(raw))) {
        issues.push({
          rowIndex: row.rowIndex,
          field: field.key,
          code: 'type_mismatch',
          message: `${field.key} must be number`,
        });
      }
    }
    if (input.dedupeKey) {
      const key = row.values[input.dedupeKey]?.trim() ?? '';
      if (key) {
        if (seen.has(key)) {
          duplicateKeys.push(key);
          issues.push({
            rowIndex: row.rowIndex,
            field: input.dedupeKey,
            code: 'duplicate',
            message: `duplicate ${input.dedupeKey}=${key}`,
          });
        } else {
          seen.set(key, row.rowIndex);
        }
      }
    }
  }

  const badRows = new Set(issues.map((item) => item.rowIndex));
  return {
    batchId: input.batchId,
    sourceKind: input.sourceKind,
    schemaVersion: input.schemaVersion,
    rows: input.rows,
    issues,
    duplicateKeys: [...new Set(duplicateKeys)],
    readyCount: input.rows.filter((row) => !badRows.has(row.rowIndex)).length,
  };
}

export function executeImportBatch(input: {
  preview: ImportBatchPreview;
  actorId: string;
  confirmedSchemaVersion: string;
  chunkSize?: number;
  writeRow: (row: ImportRow) => { ok: true; resourceId: string } | { ok: false; error: string };
}): ImportBatchResult {
  if (input.confirmedSchemaVersion !== input.preview.schemaVersion) {
    throw new Error('import schema version mismatch');
  }
  const badRows = new Set(input.preview.issues.map((item) => item.rowIndex));
  const chunkSize = Math.max(1, input.chunkSize ?? 50);
  const results: ImportBatchResult['results'] = [];
  const ready = input.preview.rows.filter((row) => !badRows.has(row.rowIndex));

  for (let offset = 0; offset < ready.length; offset += chunkSize) {
    const chunk = ready.slice(offset, offset + chunkSize);
    for (const row of chunk) {
      const written = input.writeRow(row);
      if (!written.ok) {
        results.push({
          rowIndex: row.rowIndex,
          status: 'failed',
          error: written.error,
          receipt: createSideEffectReceipt({
            receiptId: `import_${input.preview.batchId}_${row.rowIndex}_fail`,
            operation: 'batch.import',
            idempotencyKey: `${input.preview.batchId}:${row.rowIndex}`,
            status: 'failed',
            actor: input.actorId,
            errorCode: written.error,
          }),
        });
        continue;
      }
      results.push({
        rowIndex: row.rowIndex,
        status: 'succeeded',
        receipt: createSideEffectReceipt({
          receiptId: `import_${input.preview.batchId}_${row.rowIndex}`,
          operation: 'batch.import',
          idempotencyKey: `${input.preview.batchId}:${row.rowIndex}`,
          status: 'confirmed',
          actor: input.actorId,
          resourceId: written.resourceId,
        }),
      });
    }
  }

  for (const row of input.preview.rows) {
    if (badRows.has(row.rowIndex) && !results.some((item) => item.rowIndex === row.rowIndex)) {
      results.push({ rowIndex: row.rowIndex, status: 'skipped' });
    }
  }

  return {
    batchId: input.preview.batchId,
    schemaVersion: input.preview.schemaVersion,
    results: results.sort((a, b) => a.rowIndex - b.rowIndex),
  };
}

export function retryFailedImportRows(
  result: ImportBatchResult,
  writeRow: (rowIndex: number) => { ok: true; resourceId: string } | { ok: false; error: string },
  actorId: string,
): ImportBatchResult {
  const next = result.results.map((item) => {
    if (item.status !== 'failed') return item;
    const written = writeRow(item.rowIndex);
    if (!written.ok) {
      return {
        ...item,
        error: written.error,
        receipt: createSideEffectReceipt({
          receiptId: `import_${result.batchId}_${item.rowIndex}_retry_fail`,
          operation: 'batch.import',
          idempotencyKey: `${result.batchId}:${item.rowIndex}`,
          status: 'failed',
          actor: actorId,
          errorCode: written.error,
        }),
      };
    }
    return {
      rowIndex: item.rowIndex,
      status: 'succeeded' as const,
      receipt: createSideEffectReceipt({
        receiptId: `import_${result.batchId}_${item.rowIndex}_retry`,
        operation: 'batch.import',
        idempotencyKey: `${result.batchId}:${item.rowIndex}`,
        status: 'confirmed',
        actor: actorId,
        resourceId: written.resourceId,
      }),
    };
  });
  return { ...result, results: next };
}

export function formatImportResultCsv(result: ImportBatchResult): string {
  const lines = ['rowIndex,status,receiptId,error'];
  for (const item of result.results) {
    lines.push(
      [
        item.rowIndex,
        item.status,
        item.receipt?.receiptId ?? '',
        item.error ?? '',
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
