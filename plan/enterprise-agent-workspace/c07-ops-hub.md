# C07 平台运营中心（复用 Agent Ops）

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| C07.01 列表汇总 | verified | AdminShell「平台运营」→ `/agent-ops/run-center`；侧栏 traces/schedules/artifacts/collaboration |
| C07.02 审批/产物/成本 | verified | artifacts + run costUsd + governance；统一审批收件箱仍属 K 系列深化 |
| C07.03 深链 | verified | `/agent-ops/run-center/:id`、workflows/:threadId、DiagnosticIds |
| C07.04 权限操作 | verified | retry 等需 `admin:qa-ops:write` |
| C07.05 回归 | verified | 既有 agent-ops 路由与权限；未新增跨租户绕过 |

告警/接管仍以 operations incidents API 为权威；未伪造独立告警页。
