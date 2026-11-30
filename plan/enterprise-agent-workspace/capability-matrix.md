# A02 现有能力矩阵与实施队列

> Batch 0 · A02.01–A02.05 汇总。所有结论均带 文件:行号 证据；行号以当前工作区为准（含未提交修改）。

## 1. 能力表（A02.01）

| 能力 | 入口 | 服务 | 存储 | 测试 | 状态 |
| --- | --- | --- | --- | --- | --- |
| QA Ops 工作台 | `apps/admin-web/src/pages/qa-ops/qa-ops-controller.tsx`（1287 行）→ `service.ts:3` | Admin API `modules/qa-ops/qa-ops.controller.ts:27`（`admin/qa-ops`，26+ 路由）→ `RagClientService`（`modules/rag-client/`）→ RAG API `modules/qa-ops/qa-ops.controller.ts:23`（薄代理 101 行）+ `modules/agui` | `conversation/message/query-log/rag_feedback` 实体（`providers/db/entities/`）+ 附件（`conversation-attachment.service.ts:894行`） | `qa-ops.controller.spec.ts:485行`、`qa-ops-agui-stream-proxy.service.spec.ts`、rag 侧 agui spec×3 | 已实现（管理侧闭环） |
| Agent Ops 运行中心 | `admin-web/src/pages/agent-ops/agent-ops-controller.tsx:965行` + `workflow-detail/`（15 文件） | Admin API `modules/agent-ops/agent-ops.controller.ts:27`（30+ 路由）→ RAG API `modules/agent-ops-admin/agent-ops-admin.controller.ts:104`（`rag/admin/agent-ops`，含重试 `retry-agent-run-record.ts`）→ `agent-runs/agent-tasks/workflow` 服务 | `agent_run/agent_task/agent_action/agent_runtime_event/agent-collaboration-message` 实体 | `agent-ops.controller.spec.ts:398行`、`agent-ops-admin.controller.spec.ts:387行`、`agent-runs.service.spec.ts` | 已实现（取消/重试/预算/协作消息齐全） |
| AG-UI 流 | RAG API `modules/agui/agui.controller.ts:33`：`POST admin/attachments:41`、`SSE stream:129`、`SSE admin/stream:168` | `agui.service.ts:20 stream()`（复用 ChatService，事件映射 RUN_*，AbortSignal 断连停止） | 同 QA Ops 会话存储 + 附件 | `agui.service.spec.ts`、`agui.controller.spec.ts`、`conversation-attachment.service.spec.ts:479行` | 已实现 |
| RAG 问答（员工 Web） | RAG API `modules/chat/chat.controller.ts:31`：`POST :53`、`SSE stream:77`、`cancel:162`、`resume:235` | `chat.service.ts` → `chat-lifecycle.service.ts:43`（`startRun:61`、`finalize:156`、`resume:477`）→ `chat-context-builder.ts`、`role-presets.ts` | `conversation/message` + 向量嵌入 `conversation-embedding.service.ts:777行` | `chat.service.spec.ts:785行`、`conversation.service.spec.ts`、`rag-feedback.service.spec.ts` | 已实现（员工侧主链路） |
| 六岗位产研工作流 | `modules/workflow/workflow.controller.ts:33`（`POST production:75`、`resume:152`、`revise:193`、`cancel:178`、队列运维 `:43/:48/:62`） | `production-workflow.service.ts:167行` + `production-workflow.control.ts:1093行` + `production-workflow.role-support.ts`（岗位计划 `production-workflow.plan.ts:69行`）+ BullMQ `production-workflow-queue.service.ts:13`（队列 `production-workflow`） | `agent_runs`（`production_workflow` 路由）+ `domain-event-outbox` 事务（`domain-events.service.ts:84-106`） | `production-workflow.service.spec.ts:1213行`、`production-project-workspace.service.spec.ts:1734行`、queue spec | 已实现（单进程内最完整的工作流） |
| CodingTask | `modules/workflow/project-coding-tasks.controller.ts:159`（create/get/changes/download/cancel:323/resume:336/review:349）+ Admin 转发 `agent-ops-admin.controller.ts:516-629` | `coding-task.service.ts:52`（`submit:73`、`processJob:724` → `ProductionProjectWorkspaceAgentService.runWithExecutionOptions`、验证任务 `processVerificationJob:1179`） | `agent_task` + 迁移 `1794000000000-AddCodingTaskFields.ts`；租户/线程/属主一致性校验 `:733-741` | `workflow-dispatch-contract.spec.ts`、workspace/agent spec | 已实现（真实执行链，非模拟） |
| Artifact | `modules/artifacts/artifacts.controller.ts:20`（`rag/admin/artifacts`，分享 `:59-98`）+ 公开分享 `public-artifacts.controller.ts:7`（`artifacts/shared/:token:11`）+ 版本与决策 `project-artifact-versions.controller.ts:37`（`decision:99`） | `artifacts.service.ts:633行`、`artifact-generator.service.ts:389行`、`production-artifact-studio.service.ts`（535 行 support） | `generated_artifact/artifact_share/artifact_dependency/artifact_access_log` 实体 | `artifact-generator.service.spec.ts`、`production-artifact-studio.service.spec.ts:594行`、`public-artifacts.controller.spec.ts` | 已实现（版本/Diff/分享授权有实体承载） |
| Sandbox/预览 | `modules/workflow/project-sandbox.controller.ts:107`（`collaboration/projects/:projectId/workflows/:threadId/sandbox`，GET:119/sources:129/create:170/resume:232/commands:251/export:274/destroy:294）+ 预览票据 `agent-ops-admin.controller.ts:672` | RAG API 沙箱控制器 + 独立进程 `apps/preview-runner/`（`src/server.mjs`、`contracts.mjs`+spec） | 进程内/外部 runner，持久化边界待核实 | `contracts.spec.mjs` | 部分（HTTP 契约完整；OpenSandbox/容器级真实执行与产物落盘授权待专项验收） |
| 企业协作群/项目 | `modules/enterprise-collaboration/enterprise-collaboration.controller.ts:48`（`collaboration/directory`） | `collaboration-groups.service.ts:445行`、`collaboration-access.service.ts:87行` | 迁移 `1794100000000-AddEnterpriseCollaboration.ts:32/94/131/183/212/248` 建 6 表（groups/members/messages/business_projects/members/links） | 目录/访问服务无独立 spec（缺口） | 部分（存储+目录就绪，群消息 SSE/调度入口未见） |
| 四类业务 Agent（H） | `analytics-agent.controller.ts:35`、`ecommerce-agent.controller.ts:35`、`operations-agent.controller.ts:130`、产研复用 workflow | `analytics-agent.service.ts:685行`、`analytics-text2sql.client.ts:301行`、`ecommerce-agent.service.ts:762行`、`operations-agent.service.ts:660行`、`operations-runbooks.service.ts:712行`、`operations-recovery.service.ts:248行` | 各自运行记录 + `operations-observability.spec.ts:684行` 等测试 | spec×15+ | 大部分已实现（电商/分析/运维 controller+service+契约测试齐） |
| 钉钉（出站） | `providers/notify/dingtalk.provider.ts:30`（`notifyApproval:108`、`notifyAlert:124`、`forwardRagAnswer:134`，签名 `:162`） | webhook 单向出站 | 无 | smoke `:86` | 部分（仅出站；J05 入站接收、卡片回调缺失） |
| 评测 | `modules/agent-evals/agent-eval.controller.ts:13`（`POST evaluate`） | `agent-eval.service.ts:48`（`evaluate:54`、LLM judge `:287`） | `evaluation_case` 实体 + `modules/evaluation-reports/` | `agent-eval.service.spec.ts:162行` | 部分（单次评估可用；数据集管理/分业务批量评测缺失） |
| 桌面端 | `desktop/deepseek-harness/apps/desktop/src/main.ts`、`ipc.ts`、`host-process.ts` | 独立 pnpm workspace（Node 24.9+），复用 Admin API 业务接口 | 本地 | vitest 多配置 | 部分（源码归属已定（decisions.md），原生授权/签名验收归 Batch 6/N02-N09） |

## 2. 调用链追踪（A02.02）

### 2.1 QA Ops 页面 → 存储
`admin-web/src/pages/qa-ops/qa-ops-controller.tsx` → `service.ts`（`/admin/qa-ops/*` 请求）→ `admin-api/src/modules/qa-ops/qa-ops.controller.ts:27`（conversations/records/stats/attachments/artifacts；`:399` SSE 经 `qa-ops-agui-stream-proxy.service.ts:4` 用 `RagClientService` 转发）→ RAG API `modules/qa-ops/qa-ops.controller.ts:23` → `modules/agui/agui.service.ts:20`（复用 ChatService）→ `providers/db/entities/conversation.entity.ts`、`message.entity.ts`、`query-log.entity.ts`。测试：`qa-ops.controller.spec.ts`（admin 485 行）+ rag 侧 3 个 spec。

### 2.2 员工问答 SSE → 会话持久化
`chat.controller.ts:77 @Sse('stream')`（abort 传播 `:96`）→ `chat.service.ts:267行 chat()`（SSE 仅适配传输，持久化收敛 `:90-92` 注释）→ `chat-lifecycle.service.ts:61 startRun` / `:156 finalizeChatResult` / `:716 persistConversationResult` → `conversation.service.ts:913行` + `conversation-embedding.service.ts:777行`；反馈走 `rag-feedback.service.ts:456行`（`POST feedback:65`）。测试：`chat.service.spec.ts:785行`。

### 2.3 AG-UI 管理流
`agui.controller.ts:129 @Sse('stream')` / `:168 admin/stream` → `agui.service.ts:33 stream()`：`runId=randomUUID():48`、会话创建/校验 `:74-90`、AbortController `:44`、事件相位 `:52-58` → 附件经 `conversation-attachment.service.ts`（894 行，上传/校验/绑定）。测试：`agui.service.spec.ts:190行`。

### 2.4 Agent Ops 运行操作链
`admin-web agent-ops/service.ts:892行` → `admin-api agent-ops.controller.ts:27`（schedules `:31-93`、workflows resume/revise/cancel `:130/:145/:156`、artifacts/code-edit/workspace/simulated-sync `:189-279`）→ `rag-api agent-ops-admin.controller.ts:104` 同构路由（workspace coding-tasks `:516`、dev-server `:645/:663`、preview-ticket `:672`、export `:753`）→ `agent-runs.service.ts:23`（`cancel:339`、`beginResume:408`、`recoverStaleRuns:53`、取消信号重试 `:128`、预算超限事件 `:789`）→ `agent_run/agent_task/agent_runtime_event` 实体。

### 2.5 产研工作流 → BullMQ → CodingTask
`workflow.controller.ts:75 POST production` → `production-workflow.service.ts` → `domain-events.service.ts:106 emitInTransaction`（outbox 同事务）→ `production-workflow-queue.service.ts:13`（BullMQ `Queue+Worker`，`PRODUCTION_WORKFLOW_QUEUE='production-workflow'`，429 指数退避 `:17-33`）→ `coding-task.service.ts:724 processJob`（身份一致性 `:733-741`、`workspace.validateCodingArtifact:763`、`workspaceAgent.runWithExecutionOptions:769`）→ `production-project-workspace-agent.service.ts:395行`。测试：`production-workflow.service.spec.ts`、`workflow-dispatch-contract.spec.ts`。

### 2.6 Artifact 生成 → 分享
`artifacts.controller.ts:25 POST` → `artifacts.service.ts`（分享 `:59-98`，授权日志实体 `artifact-access-log.entity.ts`）→ 公开访问 `public-artifacts.controller.ts:11/:20/:43`（token 校验）→ 生成队列 `artifact-queue.service.ts:108行`。版本链：`project-artifact-versions.controller.ts:69 POST/:99 decision` → `project-artifact-versions.service.ts:590行`。

### 2.7 沙箱/预览
`project-sandbox.controller.ts:170 POST`（创建）、`:251 commands`、`:274 export` → 独立进程 `apps/preview-runner/src/server.mjs`（HTTP 契约 `contracts.mjs`+`contracts.spec.mjs`）；管理端取预览票据 `agent-ops-admin.controller.ts:672`。缺口：runner 的目录授权与产物写回鉴权未见服务端校验代码。

### 2.8 企业协作目录
`enterprise-collaboration.controller.ts:48` → `collaboration-groups.service.ts` → 迁移 `1794100000000` 六表 + 实体 `enterprise-collaboration.entity.ts`（EntitySchema）。业务 Agent 子链：`analytics-agent.controller.ts:54 queries` → `analytics-text2sql.client.ts`（安全 SQL 预览 `:67`/执行 `:80`）。

## 3. 队列 / Checkpoint / 评测 / 鉴权现状（A02.03）

### 3.1 任务队列（BullMQ）
- 依赖：`apps/rag-api/package.json:161`（@nestjs/bullmq 11.0.4）、`:177`（bullmq 5.79.2）。
- 队列实例：`production-workflow-queue.service.ts:13`（产研/CodingTask 派发）、`modules/jobs/scheduled-job-queue.service.ts:3`（定时任务，自建 `Queue+Worker` `:53/:62`）、`modules/artifacts/artifact-queue.service.ts`。
- 可观测：`modules/metrics/bullmq-queue-metrics.service.ts:8`（`Queue+QueueEvents`，Prom 指标 `:46/:52/:58/:64`）；队列运维 API `workflow.controller.ts:43/:48/:62`（status/failed/retry）。
- 结论：单队列+Worker 模式成熟，重试/限流退避有实现（`production-workflow-queue.service.ts:17-33`）；I08（幂等）由 outbox 幂等键 `domain-events.service.ts:109/:155` 承接。缺口：多队列拓扑与独立 worker 进程部署（跨进程水平扩展）未见配置。

### 3.2 Checkpoint（Redis/LangGraph）
- `providers/langgraph-checkpointer/redis-checkpointer.ts:26 class RedisCheckpointer extends BaseCheckpointSaver`；Redis 未启用时断言失败 `:46-47/:126-127/:184-185`；原子性测试 `redis-checkpointer.atomic.spec.ts`、`redis-checkpointer.spec.ts`。
- 运行恢复：`chat-lifecycle.service.ts:477 resume`、`agent-runs.service.ts:53 recoverStaleRuns`、`:128 retryPendingStaleCancellationSignals`。结论：I09 有代码与测试支撑；缺跨进程断点接管验证（同 3.1）。

### 3.3 评测
- `agent-eval.service.ts:54 evaluate`（LLM judge `:287`）、`evaluation_case` 实体、`modules/evaluation-reports/`、admin-web 评测治理面板 `agent-ops-eval-governance-panels.ts:663行`。
- 缺口：评测数据集版本管理、分业务批量回归（O11/O12）只有单点 evaluate 接口。

### 3.4 鉴权（IAM/JWT/租户）
- RAG API：`modules/auth/auth.service.ts:474行`（JWT + `token-store/redis.token-store.ts:29`）、SSE 票据 `sse-ticket.service.ts:58行`。
- IAM：`modules/iam/iam.service.ts:28`（`ensureTenant:44`、`ensureMembership:100`、`hasPermission:193`、默认租户 `legacy:176`）；迁移 `1788100000000-AddTenantIamRuntimeGovernance.ts`、`1788200000000-DefaultLegacyTenantScope.ts`。
- Admin API：`modules/auth/jwt.strategy.ts:30`、`modules/permission/roles.guard.ts:24`。
- 资源级权限现状分散：`document-permission.entity.ts`、`artifact-access-log.entity.ts`、`collaboration-access.service.ts:87行`。结论：租户框架就绪（O01 大体实现）；O02/O03（资源级权限与有效授权计算）仍为点状实现，缺统一授权计算器。

## 4. 父任务覆盖标记（A02.04，按模块）

图例：✅已实现 ◐部分 ○缺失 ⛔阻塞。依据 = 上文证据，不重复展开。

| 模块 | 父任务 | 判定 | 关键证据/缺口 |
| --- | --- | --- | --- |
| A 盘点 | A01 | ✅ | 本报告+decisions.md |
| | A02 | ◐→本文完成 | capability-matrix.md |
| | A03–A05 | ◐ | A03 领域标识未见统一前缀约定；A04 事件契约=`domain-events.service.ts:84`+`workflow-dispatch-contract.ts`；A05 共享 UI 未盘点 admin-web 之外的包 |
| | A06–A07 | ○ | 应用边界/模块注册无代码 |
| B 工作台 | B01–B13 | ◐ | 页面在 `admin-web/src/pages/qa-ops/`（7 文件 2921 行），附件上限 `service.ts:51-53`；逐条 UI 验收未做 |
| | B14–B21 | ○/◐ | P1/P2 批次未启动迹象 |
| C 后台 | C01–C03 | ◐ | 菜单 `admin-api/modules/menus/`、任务 `modules/task/task.service.ts:37行`（过薄，C02 配置/执行分离未见） |
| | C04–C10 | ○ | 数字员工/渠道/运营中心页面缺 |
| D 数字员工 | D01–D05 | ◐ | decisions.md 已定三表方案（`enterprise_agent_definitions/versions/threads`）未落迁移；现状仅 `role-presets.ts:280行` + `platform-plugin.entity.ts`（无租户字段） |
| | D06–D08 | ○ | |
| E 工作群 | E01–E03 | ◐ | 迁移 `1794100000000` 六表已建（`:32-:248`）+ `collaboration-groups.service.ts`；群消息发送/SSE 入口未见 controller 路由 |
| | E04–E16 | ○ | @ 选择器、精确调度、卡片等缺 |
| F 结构化数据 | F01–F10 | ◐ | `analytics-text2sql.client.ts:301行`（预览/执行分离 `analytics-agent.controller.ts:67/:80`）、`structured` 模块、`analytics-semantics.ts:432行`；写入确认/审计（F05/F06/F10）未见统一实现 |
| | F11–F14 | ○ | |
| G 项目空间 | G01–G05 | ✅/◐ | `business_projects/_members/_links` 表已建（迁移 `:183/:212/:248`）；产研接入 `workflow.controller.ts:75`；G03 项目上下文待核实 |
| | G06–G13 | ○ | |
| H 业务 Agent | H01–H09 | ✅/◐ | 产研复用 workflow；电商 `ecommerce-agent.controller.ts:35-200`（含审批 `:133-200`）；分析 `analytics-agent.controller.ts:35-105` |
| | H10–H19 | ○/◐ | H11 外部店铺、H19 定时分析（`scheduled-analysis-panel.ts:359行` 有 UI，服务端 `modules/jobs/` 有队列） |
| | H20–H25 | ✅/◐ | 运维 `operations-agent.controller.ts:130`、runbooks `operations-runbooks.service.ts:712行`、恢复 `operations-recovery.service.ts:248行`；H25 事件驱动响应进行中（H25 agent 并行） |
| I 共享 Core | I01–I10 | ✅/◐ | `tool-registry.ts:19`（含 mcp_tools `:77` + 租户 ACL 注释 `:13`）、`tool-execution-policy.service.ts`、agent-runs/tasks 分离、outbox 幂等 `:109`、预算 `agent-runs.service.ts:789` |
| | I11–I16 | ◐/○ | 轨迹 `trace-span.entity.ts`+`tracing` 模块；任务中心=Agent Ops；多 Agent 协作 `agent-collaboration` 模块 |
| J 渠道 | J01–J18 | ◐/○ | 仅出站 `dingtalk.provider.ts:30`；Channel Gateway/入站/企微全缺（Batch 4 主战场） |
| K 审批交付 | K01–K09 | ◐ | 电商审批 `ecommerce-agent.controller.ts:133-200`、运维审批/Runbook `operations-runbook-gateway.ts:238行`、分享 `artifacts.controller.ts:59`；统一审批中心缺 |
| L 主动化 | L01–L08 | ◐/○ | 定时任务 `scheduled-job-queue.service.ts:32`、周报 `weekly-summary` 模块、通知 `admin-api/modules/notify/`（processor+gateway）；业务事件触发（L02）依赖 domain events 但无订阅执行器闭环 |
| M 知识记忆 | M01/M08 | ◐ | `memory`、`team-wiki`、`feishu`、`obsidian` 模块 + 统一搜索 `search-ops`（admin 侧）；记忆分层（M02/M03）缺 |
| | M02–M07/M09 | ○/◐ | |
| N 桌面 | N01 | ✅ | decisions.md 桌面归属章节（复用 Electron 定案） |
| | N02–N12 | ◐/○ | 源码在 `desktop/deepseek-harness/apps/desktop/src/`（`main.ts`、`ipc.ts`、`host-process.ts`）；原生授权验收归 Batch 6 |
| O 安全工程 | O01–O03 | ✅/◐ | IAM 三表+迁移；O02/O03 点状 |
| | O04–O10 | ◐ | `tool-execution-policy.service.ts`、审计 `audit-logs`（admin）、`security-audit.service.ts:35行`、tracing |
| | O11–O17 | ○/◐ | 评测单点；可观测大盘 `metrics.service.ts:454行`+`bullmq-queue-metrics`；端到端自动化缺 |

## 5. 复用点、缺口与实施队列（A02.05）

### 5.1 直接复用点
1. 会话/问答主链（chat + agui + conversation 存储）——E 群消息、D 私聊直接挂接。
2. BullMQ 队列 + outbox 幂等（`production-workflow-queue.service.ts` + `domain-events.service.ts:106`）——L02 事件触发、E05 精确调度可复用同一模式。
3. agent_run/agent_task/预算/取消（`agent-runs.service.ts`）——I12 任务中心已具雏形。
4. IAM 三表+JWT+租户 scope（`iam.service.ts`）——所有新表带 `tenantId` 即可接入。
5. Artifact 版本/分享/访问日志（`project-artifact-versions.service.ts`、`artifacts.controller.ts:59`）——K07/K08 基础。
6. 桌面 Electron 宿主（decisions.md 定案）——N02 起只做验收与补齐。

### 5.2 关键缺口（按风险排序）
1. **E 群消息无发送/SSE 入口**：六表已建但 `enterprise-collaboration` 下没有群消息 POST/SSE 路由（controller 路由仅 directory/analytics/ecommerce/operations）——Batch 2 核心 MVP 阻塞点。
2. **D 数字员工实例无存储**：三表方案未落迁移，D01–D05 全部阻塞于此后。
3. **Channel Gateway 不存在**：J01–J03 无代码，钉钉仅出站 webhook（`dingtalk.provider.ts:30`）。
4. **统一审批中心缺**：审批散落电商/运维两处，K01 需要聚合层。
5. **资源级权限计算器缺**（O02/O03）：权限校验散点，接 E08 群消息授权前必须收敛。
6. **跨进程队列水平扩展未验证**：Worker 与 API 同进程（`production-workflow-queue.service.ts`），I08/I09 的跨进程恢复需部署级验证。
7. **评测数据集与批量回归缺**（O11/O12）。
8. **沙箱产物写回鉴权待核实**（`project-sandbox.controller.ts` → preview-runner 边界）。

### 5.3 实施队列建议（依赖排序）
1. **A02 收尾 → A03/A04/A05**（契约与标识，B1 前置；A04 直接扩 `domain-events` + `workflow-dispatch-contract.ts`）。
2. **O01–O03 权限收敛**（E08/D01 前置；新增统一授权计算服务，复用 `iam.service.ts` + membership）。
3. **D01–D05 数字员工存储**（落 decisions.md 三表迁移 → Registry/私聊/启停；依赖 2）。
4. **E01–E05 群聊 MVP**（群消息发送/SSE/@调度复用 1、3、BullMQ；依赖 2、3）。
5. **G01–G05 项目空间补齐**（表已建，补项目上下文与入口聚合；依赖 4 的 project links）。
6. **F05–F10 受控写入与审计**（复用 tool-execution-policy + outbox；依赖 2）。
7. **K01 统一审批中心**（聚合电商/运维审批；依赖 4）。
8. **J01–J03 Channel Gateway → J04–J06 钉钉入站**（复用 notify.provider 出站；依赖 2、4）。
9. **L01–L02 主动化**（复用 scheduled-job-queue + outbox 订阅执行器；依赖 8 之外可并行）。
10. **O11–O13 评测/可观测**（依赖以上主干稳定后收口）。

## 6. A02 子任务状态建议

- **A02.01 能力表：completed**。证据：本报告 §1，12 项能力均给出入口/服务/存储/测试/状态五元组。
- **A02.02 调用链：completed**。证据：本报告 §2，8 条链路均落到存储实体并带文件:行号。
- **A02.03 基础设施核对：completed**。证据：本报告 §3，BullMQ/Checkpointer/评测/鉴权均有行号级结论（含 package.json 依赖版本）。
- **A02.04 父任务覆盖：completed**。证据：本报告 §4，A–O 全部 15 个模块的 203 父任务按聚类覆盖并给出判定。
- **A02.05 复用与队列：completed**。证据：本报告 §5，6 项复用点、8 项缺口、10 步依赖排序队列。
