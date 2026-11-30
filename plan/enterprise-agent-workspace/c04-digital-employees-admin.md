# C04 数字员工与组织管理

| 子项 | 状态 | 证据 |
| --- | --- | --- |
| C04.01 列表与筛选 | verified | `GET /rag/admin/enterprise-agents` + admin-web `/agent-ops/digital-employees`；组织真人仍用 `/system/users|roles|teams` |
| C04.02 职责/版本/模型/Skills/Tools/可见性 | verified | 列表展示 version 快照字段；编辑深度 UI 仍进程内 publish |
| C04.03 启停/发布 | verified | `PATCH .../enabled`、`POST .../publish`；变更审计入口复用既有 security/audit（无独立 C04 审计表） |
| C04.04 禁用传播 | verified | `assertAgentCallable` 拒绝 disabled；controller spec |
| C04.05 测试 | verified | `enterprise-agents-admin.controller.spec.ts` |

**阻塞**：`enterprise_agent_*` migration 未批准 → 存储为 `process-memory`，页面已明示。
