# O08 运行追踪与审计

## O08.01 关联契约

`apps/rag-api/src/modules/agent-core/run-correlation.ts` 定义：

```ts
{ correlationId, traceId?, runId?, threadId?, messageId?, taskId?, artifactId? }
```

- `createRunCorrelation`：缺省生成 `corr_*`
- `mergeRunCorrelation`：可追加 task/artifact，**不替换**根 `correlationId`

定向：`run-correlation.spec.ts`。

- O08.02 / O08.03（已验）：`structured-audit-event.ts` 强制真实 `actor.id`，detail 走 `redactAuditValue`；定向 `structured-audit-event.spec.ts`。
- O08.04（已验）：`DiagnosticIds` 可复制 correlation/trace/run；接入 `WorkbenchState` 错误/越权态。
- O08.05（已验）：`structured-audit-access.spec.ts` 覆盖完整链路、部分失败、重复消息、无权审计读取。
