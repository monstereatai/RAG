# F11 批量导入与补录

| 子项 | 证据 |
| --- | --- |
| F11.01 解析映射 | `parseDelimitedImport` + schema |
| F11.02 行级校验/去重/预览 | `previewImportBatch` |
| F11.03 版本确认分批写入 | `executeImportBatch` chunkSize + schemaVersion |
| F11.04 行 receipt / 失败重试 / CSV 结果 | `retryFailedImportRows` / `formatImportResultCsv` |
| F11.05 测试 | `batch-business-import.spec.ts` |
