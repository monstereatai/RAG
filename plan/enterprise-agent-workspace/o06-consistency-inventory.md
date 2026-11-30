# O06.01 业务操作幂等 / 事务 / 唯一约束盘点

| 操作 | 幂等键 | 事务 / 锁 | 唯一约束 / Receipt |
| --- | --- | --- | --- |
| Domain event 写出 | `idempotencyKey` | Outbox 事务 | aggregate + key |
| 队列投递 | tenant+op+key → `jobId` | fencingToken | confirmed / unknown |
| 工具写操作 | tool policy + Redis marker | 执行外壳 | 不可变结果事件 + 预览 |
| 群消息 | client `idempotencyKey` | 服务写入 | DB UQ（migration 17941…） |
| 从消息建项目 | origin link | 服务层 | 同源幂等 |
| 产研 workflow 启动 | `requestId` UUID | 状态机 | threadId 运行记录 |
| QA→产研转换 | localStorage pending `requestId` | 前端 | 同载荷复用 |
| Runbook 外部写 | fence + 独立 rollback key | 超时 → unknown 先查询 | receipt |
| Artifact 版本 | version 号 | 版本服务 | 不可变版本行 |
| 电商写 | 悲观锁 / 快照 | 服务内 | 审批快照 |

- O06.02–O06.04（已验）：`side-effect-receipt.ts` — `markSideEffectUnknown`、`decideSideEffectNextStep`（unknown→query_then_decide）、`assertSameIdempotencyKey`；定向 `side-effect-receipt.spec.ts`。
- O06.05（已验）：`side-effect-faults.ts` 覆盖写入无回包、重复回调、并发写、Worker 宕机；定向 `side-effect-faults.spec.ts`。
