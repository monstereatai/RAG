# 实施决策

## 复用位置与待核实边界

| 能力 | 当前证据 | 待核对 |
| --- | --- | --- |
| QA Ops 与 AG-UI | `apps/admin-web/src/pages/qa-ops/`、Admin API QA Ops 路由、RAG API `modules/agui` | 登录态页面、SSE 生命周期、附件调用和存储 |
| Agent Ops、六岗位与 CodingTask | Admin API `modules/agent-ops`、RAG API `modules/workflow/coding-task.service.ts` 和 `workflow-dispatch-contract.ts` | 项目与执行映射、实际 worker、追加需求和交付 |
| RAG、Agent Runtime | `apps/rag-api/src/modules/chat/`、`modules/agent-runtime/`、`src/tools/tool-registry.ts` | 路由复用、权限传播、业务 Agent 工具隔离 |
| Artifact 与 Sandbox | `modules/workflow/production-artifact-studio.service.ts`、`apps/preview-runner/`、ROADMAP 的 OpenSandbox 记录 | 产物读取授权、版本/Diff、沙箱真实执行 |
| 队列、Checkpoint 与评测 | `modules/metrics/bullmq-queue-metrics.service.ts`、`providers/langgraph-checkpointer/redis-checkpointer.ts`、`modules/agent-evals/` | 跨进程恢复、队列副作用、真实评测 |
| 钉钉 | `apps/rag-api/src/providers/notify/dingtalk.provider.ts` | 已定位出站通知实现，入站、绑定、卡片回调与真实闭环待专项核验 |
| 桌面端 | 本仓库 `desktop/deepseek-harness/apps/desktop` 和 `desktop/deepseek-harness/packages/client/ui-production-workflow` | 原生权限盘点、运行与安装验证、支持平台与签名环境 |

以上为 Batch 0 的源码定位，调用链和完整能力矩阵仍在审计。

## 桌面源码归属

最终维护入口为 RAG 下的 `desktop/deepseek-harness/`。复制现有 Electron 源码和任务中心工作区改动，沿用 Node 24.9+、pnpm 11 的独立锁文件和桌面构建命令。RAG 主工作区继续沿用原 Node 和 pnpm 约束。现有 Admin API 与业务服务继续作为桌面业务接口。兼容插件的默认构建来源也改为仓库内副本。

本地任务执行、窗口和目录授权沿用 Electron 宿主边界。服务端任务、审批和可共享数据通过现有 Admin API。原生授权与 IPC 的逐项验收归 Batch 6。验证顺序为工作区安装、共享产物构建、Electron 构建和桌面任务中心定向测试。

直接复用 Electron 可保留现有桌面渲染插件、preload、IPC、目录选择与更新逻辑。单独采用浏览器页面仍需要为原生能力建设宿主。更换为 Tauri 需要重写既有宿主接口和更新流程，增加宿主维护与验证范围。选择复用 Electron 后，平台目标沿用导入项目的 macOS、Windows 和 Linux 构建配置，各平台运行与签名仍需对应环境验收。

原生信任边界可从 `apps/desktop/src/main.ts` 的隔离渲染窗口、`ipc.ts` 与各 preload 入口、`host-process.ts` 的独立宿主和 `update-coordinator.ts` 的更新流程追踪。通过宿主选择或授权的本地路径用于当前工作区，远程任务和共享成果的权限由 Admin API 与 RAG 服务校验。交付时仍须检查 IPC 输入、路径和跨用户边界。

## Batch 2 首批持久化方案

现有 `agent_collaboration_messages` 按 thread/run 记录岗位之间的过程消息。企业群需要独立的成员生命周期、消息历史和权限边界。现有 IAM membership 可以校验真人所属租户，现有 domain event outbox 可以承接提交后的消息事件。团队管理、问答会话、产研工作流和产物继续使用各自的存储，通过带资源类型的显式 ID 关联。

用户已批准纯新增表的 TypeORM migration 和隔离库验证。`apps/rag-api/src/migrations/1794100000000-AddEnterpriseCollaboration.ts` 覆盖首批 E01、E03、G01、G02 所需持久化。

| 表 | 最小职责与约束 |
| --- | --- |
| `collaboration_groups` | 租户、名称、类型、所有者、状态、设置，租户内只允许一个企业总群 |
| `collaboration_group_members` | 群、成员类型、真人/Agent 标识、群角色、状态；租户和群内成员唯一 |
| `collaboration_group_messages` | 群内有序游标、发送者类型及 ID、正文、结构化提及、引用、附件引用、发送幂等键；群内游标及幂等键唯一 |
| `business_projects` | 租户、项目类型、状态、所有者和模板版本引用 |
| `business_project_members` | 项目成员与角色，租户内按项目和成员唯一 |
| `business_project_links` | 项目与群、会话、Task、Run、Workflow、Artifact 的类型化关联和来源消息；按项目、资源类型和资源 ID 去重 |

迁移已用隔离 PostgreSQL 和 MySQL 验证。应用从 RAG 员工 JWT 取得租户，用活跃 IAM membership 及资源成员或所有者权限校验。消息落库和出站事件同事务，API 使用稳定游标分页。实体映射关闭 schema 自动同步。现有数据无需回填。

RAG 员工 Web 复用现有登录。桌面协作使用独立的 RAG 员工登录，Host 保存凭证并访问固定协作 API，Admin API 任务中心保持原认证入口。两种账号不建立隐式租户映射。

现有资源只建立类型化链接；挂到项目不会自动授予原资源访问权限。阶段内按原资源所有者校验 Thread、Task、Run、Artifact。产研 Workflow 使用原接口的 `threadId` 作为关联 ID，以现有 `agent_runs` 的 `production_workflow` 路由识别；Run 链接继续用 `runId`。工作流候选按线程去重并按所属用户和租户过滤。历史记录须归入明确租户后才可作为项目关联候选。审批、验证和数据源的单独定位仍待接入。

产研入口由 `workflow.controller.ts` 的 `POST /workflows/production` 创建，`GET /workflows/production/:threadId` 查询，`POST .../resume` 和 `POST .../revise` 推进已有状态。管理端转发的 Agent Ops API 在同一 `threadId` 下提供取消、工作区 CodingTask、交接及产物操作。原六岗位依赖保留在 `production-workflow.plan.ts`，项目关联只写已有的 `business_project_links`。

## Batch 2 数字员工存储方案

现有 `role-presets.ts` 负责问答提示词角色。现有 `platform_plugins` 负责全局插件与策略，记录没有租户字段。两者可以作为岗位配置引用，企业数字员工仍需带租户的实例、可发布版本和私聊会话绑定，才能实现 D01、D02 和 D05 的启停、授权、版本固定和历史恢复。

拟新增三张表，迁移为纯新增且只在隔离库执行。

| 表 | 最小职责与约束 |
| --- | --- |
| `enterprise_agent_definitions` | 租户、稳定 Agent ID、岗位、名称、别名、可见范围、启停状态和当前版本；同名由稳定 ID 区分 |
| `enterprise_agent_versions` | 租户和 Agent、版本号、冻结后的模型/提示词/运行时/知识库/Skills/工具/预算/审批策略引用；同 Agent 版本唯一 |
| `enterprise_agent_threads` | 租户、员工、Agent、可选项目与现有 RAG 会话 ID；保证私聊只能按原始 actor 与项目范围恢复 |

群内 Agent 成员可复用已有 `collaboration_group_members` 的 Agent 类型，权限与启用状态在每次调度前重新读取。现有任务、Run、审批和工作流存储继续复用。
