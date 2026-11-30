# A03 公共领域标识

审计日期：2026-11-30。状态以当前仓库源码为准。

## 决策：workflow 关联键

产研 workflow **没有独立 `workflowId` 列**。`business_project_links.resourceType='workflow'` 的 `resourceId` 使用生产工作流的 **threadId**，并用 `agent_runs.route='production_workflow'` 过滤，避免把普通 QA thread 当成 workflow。见 `decisions.md` 与 `business-projects.service.ts` 的 `configureResourceTarget`。

这不是把任意 threadId 当 workflowId；是正式约定「workflow 关联键 = production threadId + route 校验」。

## ID 盘点

| 资源 | 类型 | 生成 | 域 / 租户 | 生命周期 |
| --- | --- | --- | --- | --- |
| tenantId | varchar(64) | IAM `ensureTenant`；缺省 `legacy` | IAM | active/suspended |
| userId | varchar(64) | 登录用户；Admin→RAG `admin:<digest>` | Auth/IAM | membership |
| groupId | varchar(64) | `randomUUID()` | 企业协作，强制租户 | active/archived |
| projectId | varchar(64) | `randomUUID()` | 项目空间，强制租户 | 成员角色 + 归档 |
| threadId | varchar(64) | 默认 `randomUUID()`，可客户端传入 | Chat / 产研共用会话键 | conversations |
| messageId（QA） | varchar(64) | `randomUUID()` | Chat → conversationId | messages 表；API 现透出 `id` |
| messageId（群） | varchar(64) | `randomUUID()` + 幂等键 | 协作群，强制租户 | sequence 游标 |
| runId | varchar(64) | `randomUUID()` | Agent Runtime | running→终态 |
| taskId | varchar(64) | `randomUUID()` | Agent Tasks / CodingTask | 可挂 run/thread |
| workflow 关联 | **threadId** | 见上决策 | 经 `route=production_workflow` | 1 thread : N runs |
| artifactId | varchar(64) | `randomUUID()` | Artifacts | queued→ready/failed |
| attachmentId | UUID 字符串 | `randomUUID()` | AG-UI Redis 附件 | 会话级 TTL |

## 跨执行器关系

- thread → runs（1:N）、tasks、artifacts
- project ↔ 资源：`business_project_links(resourceType, resourceId)` 去重
- Runtime 适配器并行接受 `runId?` / `threadId?` / `taskId?`；Workflow status/cancel **强制 threadId**
- Admin Agent Ops 路径：`workflows/:threadId/...`

## 类型化定位

- Zod `projectResourceType`：`thread|task|run|workflow|artifact|approval|verification|data_source`
- `attachment` / 群消息未纳入对外 project resource enum（刻意边界）
- 无统一 ID 前缀；同名资源靠稳定 ID + 资源类型区分

## 验证证据

- 协作 HTTP e2e：拒绝普通会话 / Run ID / 跨租户作为 workflow 关联（见 `verification.md` 企业协作章节）
- `configureResourceTarget` 对 workflow 强制 `route = production_workflow` 且 `idColumn = threadId`
- 2026-11-30：会话消息 `decodeMessage` 透出 DB `id`，Admin Web 历史加载优先使用服务端 id
