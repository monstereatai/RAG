# A04 共享 API 与事件契约

审计日期：2026-11-30。

## 已有契约面

| 类别 | 位置 | 说明 |
| --- | --- | --- |
| HTTP 信封 | `common/interfaces/api-response.interface.ts` | `{ code, data, message }` |
| 协作 DTO | `enterprise-collaboration/collaboration.dto.ts` | zod，含 `resourceId` max 64 |
| 产研派发 | `workflow/workflow-dispatch-contract.ts` | 事件名与 payload |
| AG-UI | `agui/agui.types.ts` | RUN_/TEXT_MESSAGE_/TOOL_CALL_/STATE_DELTA/CUSTOM；可选 requestId |
| Domain Event | `domain-events.service.ts` DomainEventInput | tenantId、aggregate、idempotencyKey |
| Runtime | `runtime-adapters/runtime-adapter.contract.ts` | start/status/cancel/resume + RuntimeErrorCode |
| Admin 客户端 | `admin-api/.../rag-client/` | 服务令牌 HTTP 薄适配，非 npm SDK |
| 队列幂等 | `agent-core/queue-idempotency.service.ts` | 确定性 jobId |

## 增量字段约定（沿用现有，不全量重造）

| 字段 | 现状 | 约定 |
| --- | --- | --- |
| version | 路径 `/api/v1`；内部 QUERY_PLAN_VERSION | 新事件不强制 schemaVersion，重大破坏才升路径 |
| scope | JWT scopes + 资源成员 | 执行前重算，不信任客户端 scope 声明 |
| correlation | AG-UI requestId；部分 ops traceId | 新写操作优先带 requestId / 幂等键 |
| idempotency | 群消息、outbox、workflow job | 写接口可重复提交不得重复副作用 |

## 薄适配

已有：Rag/Loop/Workflow/CodingTask RuntimeAdapter、Admin RagClient、QA Ops AG-UI proxy。  
保持原 API 路径兼容；新模块经契约调用，不复制业务实现。

## 错误 / 鉴权 / 取消 / 序列

- HTTP → ApiResponse；Runtime `mapExecutorError`
- JwtAuthGuard / ServiceTokenGuard / IAM / collaboration-access
- Chat/AG-UI Abort + `POST .../conversations/:threadId/cancel`；agent-runs.cancel；workflow/coding cancel
- `agent_runtime_events.sequence`；群消息 sequence 游标

## 测试与文档

局部契约测试：`runtime-adapters.spec.ts`、`workflow-dispatch-contract.spec.ts`、`ecommerce-agent.contract.spec.ts`、enterprise-collaboration e2e。  
本文档 + `a03-domain-ids.md` 作为 A04 盘点交付；正式 OpenAPI/共享 SDK 仍属后续增强，不阻塞 Batch 1 契约复用。
