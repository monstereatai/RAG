# E15 群调度防循环

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| E15.01 来源标识 | verified | `classifyGroupMessageSource` → human/agent/system/channel |
| E15.02 禁止 Agent 回复自动触发同伴 | verified | 非 `explicitTaskApi` 时 agent/system → 拒绝 @ 调度 |
| E15.03 上限 | verified | maxForwards / maxDepth / maxConcurrentDispatches |
| E15.04 终止原因 | verified | `terminationHint` + rejected reasons |
| E15.05 测试 | verified | `group-dispatch-guard.spec.ts`；`group-business-flow` 走 guarded plan |

委派预算仍复用 `run-budget` / `delegation-scope`。
