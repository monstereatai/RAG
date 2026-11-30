# G01 Project 领域模型盘点

| 概念 | 存储 / 代码 | 字段 / 行为 |
| --- | --- | --- |
| Business Project | `business_projects` | id, tenantId, ownerUserId, name, type(`production/ecommerce/analytics/operations`), status, templateVersionId |
| 成员 | `business_project_members` | role owner/admin/member, status active/removed |
| 资源链接 | `business_project_links` | resourceType + resourceId + sourceMessageId |
| Conversation | `conversations` | 可经 link `thread` 关联，不自动授项目权 |
| Workflow / Run | `agent_runs` + link `workflow`/`run` | threadId 作为产研运行 ID |
| 群默认项目 | link `group_default` | E06.01 已验 |

CRUD / 分页 / 归档：`BusinessProjectsService` + controller；桌面与 user-web 复用同一 API。

## G01.05 策略

- 归档项目：写入/启动新任务拒绝（`status !== 'active'` → Conflict）。
- 租户隔离：所有查询带 `actor.tenantId`。
- 成员权限：owner/admin 可改设置；member 只读+参与。
