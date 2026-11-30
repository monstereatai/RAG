# O09 成本与资源限制盘点

## O09.01 配额与成本规则（现有）

| 维度 | 实现 | 规则要点 |
| --- | --- | --- |
| 租户请求速率 | `TenantQuotaGuard` Redis `rag:quota:req:{scope}:{window}` | 窗口内请求计数，超限拒绝 |
| 租户日成本 | `rag:quota:cost:{scope}:{YYYY-MM-DD}` | 日预算；原子预留失败不扣费 |
| Agent Run 步骤/工具 | `agentRun.maxSteps` / maxToolCalls | 单次 run 硬上限 |
| 上下文 Token | short-term memory budget + context engineering | 历史/系统段预算裁剪 |
| 工具超时 | Tool Registry `timeoutMs` | 单工具超时 |
| 队列公平 | `QueueIdempotencyService` 多租户轮询 + 单租户并发上限 | I08 |

岗位/员工级细粒度配额尚未统一表结构；当前以租户 + run 配置为主。

## O09.02 限流面

- HTTP：`TenantQuotaGuard`（可挂全局/模块）
- 工具：调用次数、超时、审批门禁
- 附件：大小/数量/类型
- 失败关闭：分布式配额存储不可用时 fail-closed（单测覆盖）

- O09.03（已验）：`enqueue-quota.ts` 入队前 rate/budget 决策；`TenantQuotaGuard` 请求路径保留。
- O09.04（已验）：429 返回 `retryAfterSeconds` + `QUOTA_*` code；admin-web `quota-error.ts` 解析提示。
- O09.05（已验）：`quota-peak.spec.ts` — 500 人群 filtered 非广播、预算耗尽并发入队全部 defer。
