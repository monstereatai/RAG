# O02.01 资源关系与权限面盘点

| 资源 | ID 形态 | 归属 / 边界 | 现有校验入口 |
| --- | --- | --- | --- |
| Tenant | `tenantId` | JWT / membership | Auth + IAM membership |
| User | `userId` | 租户内真人 | JWT Guard |
| Document / Chunk | documentId / chunkId | owner + ACL（user/role/dept/public） | `DocumentPermissionService`、检索治理 |
| Conversation Thread | `threadId` | owner + tenant | `ConversationService.assertAccessible` |
| Attachment | attachment id | 会话内、TTL 解析文本 | 会话断言 + attachment service |
| Agent Run | `runId` | thread / user | AgentRunsService |
| Production Workflow | `threadId` + route `production_workflow` | user + optional collaboration project | ProductionWorkflowService |
| Coding Task | taskId | workflow thread | CodingTaskService |
| QA Artifact | artifact id | thread / user | ArtifactsService + access log |
| Group / Group Message | groupId / messageId | 群成员角色 | CollaborationAccess + group services |
| Business Project | projectId | 群/项目角色 | BusinessProjectsService |
| Tool / Skill | tool key | 模式/岗位/白名单 | ToolExecutionPolicyService |

关系链（逻辑）：`tenant → user → (group → project) → thread → (run|workflow) → (task|artifact|attachment)`；工具调用挂在 run 下。

O02.02（已验）：`agent-core/resource-access.ts` 提供 `assertResourceAccess` / `assertSameTenant` / `assertOwnerOrSameTenantOwner`；定向 `resource-access.spec.ts`。协作服务可逐步替换分散 `ForbiddenException`。
