# C09 数据大盘口径（定义先行）

| 指标 | 口径 | 权威来源 |
| --- | --- | --- |
| 任务成功率 | 终态 success / (success+failed+cancelled) | `GET /api/admin/agent-ops/runs/summary` |
| 延迟 | p50/p95 若有；否则 avgResponseTime | dashboard overview + run duration |
| Token | 运行用量字段合计 | run/query log |
| 费用 | **估算** `costUsd`，非账单 | run-center；须与真实账单区分展示 |
| 失败类型 | 错误码/phase 聚合 | RUN_ERROR / traces |
| 配额 | TenantQuotaGuard 运行时限制 | O09；管理 UI 待接 |

C09.01 本定义验收。C09.02–C09.05 需在 `/dashboard` 接入 runs/summary 与空态后再验。
