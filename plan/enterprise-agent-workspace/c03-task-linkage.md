# C03 任务与产物联动

## C03.01 确认请求契约

`apps/admin-web/src/pages/qa-ops/workbench/qa-convert.ts` 定义：

- `QaConvertToWorkflowRequest`：`threadId` + `messageId` + `brief` + `projectId` + 可选 `collaborationProjectId` + 幂等 `requestId`
- `buildQaConvertRequest`：相同载荷复用 localStorage 中的 `requestId`，防重复点击
- QA 消息操作「发起产研」→ 确认弹窗 → 调用现有 `startProductionWorkflow`

## C03.02 创建 API + 任务卡跳转

- 确认后调用 `/api/admin/agent-ops/workflows`，附带 `sourceConversationThreadId` / `sourceMessageId`（前端契约；后端可渐进落库）
- 成功跳转 `/agent-ops/workflows/:threadId`
- 工作台 workflow 任务卡增加「查看产研详情」

## C03.04 回到原消息

- QA 支持 `?threadId=&messageId=` 深链并滚动定位
- Agent Run 详情「查看原始会话」在有 `sourceMessageId` 时带上 message 参数

## C03.03 产研页项目对话入口

- 工作流详情「项目对话」→ `projectScopedQaPath`（`projectScope` / `projectId` / 可选 `collaborationProjectId` + `threadId`）
- QA 头栏展示 scope 提示，避免无边界会话误用

## 未闭环

- C03.05 完整权限/双端同 run 浏览器验收；后端持久化 QA `sourceMessageId` 仍待（不改 schema 红线前仅契约透传）
- 项目 scope 目前是入口提示，尚未强制服务端按 project 过滤会话列表
