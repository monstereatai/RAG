# 数字工程师 V1 落地现状盘点

> 盘点日期：2026-12-17（Asia/Shanghai）。代码基线：`main@06cfac26` 加本轮未提交工作区改动。
> 依据：用户方案《企业 AI 产研中台与数字工程师执行方案》与当前仓库源码、运行环境实测。
> 约定：本文只记录能核对的事实；本轮未执行或依赖外部环境的能力标为"接口待环境/未实现"，不以 mock、单测或文档声明替代实测。


## 0. P0–P2 更新（2026-12-17 13:44，覆盖下文旧限制）

> 本文 §1–§9 是 2026-12-17 早先的 MVP 盘点；随后按 `docs/implementation/2026-12-17-v1-workflow-handoff.md` 完成 P0–P2 一轮重构，旧段落中「进程内、无 commit、无 CI/部署」等描述仅作历史记录。最新证据以 handoff 实施方回填、`docs/quality/acceptance-criteria.md` §10 与 `ROADMAP.md` 2026-12-17 13:40 条为准。

- P0 已落地：BullMQ+Redis 租约/心跳/恢复队列、artifact Git 基线 + 真实 commit、独立 CI Provider/签名回调/门禁、测试部署适配器与冒烟/对账/回滚、逐项业务验收/归档；真实单任务本地 E2E 已到 `archive`（OpenSandbox+DeepSeek+真实队列+真实 commit；CI/部署为本地模拟 HTTP 服务）。
- P1/P2 已落地控制面/模块：Planner/Scheduler 已接入 Spec 计划与初始波次；Runtime 任务单/预算/权限/Skill 模块与 CI 失败修复归因接入；multi-worker、Supervisor、observability、evaluation 独立模块与测试；observability 只读 trace/回放有真实 HTTP 读取。
- **仍未验收**：真实 Jenkins/目标部署/Git 远端 PR、真实多 OpenSandbox 工作区并行（P1.09）、Supervisor 主流程触发（P2.11）、真实模型 token/费用采集、真实浏览器登录态 E2E/截图、单 vs 多 Worker 实测对照与 POC。未完成项在 handoff 中保持未勾选。

## 1. 结论摘要

- **V1 已有可复用的治理底座**：六岗位产研工作流、岗位依赖、人工审批、修订/局部重跑、取消与恢复、Redis LangGraph checkpoint、BullMQ 派发、运行/任务/事件/Artifact 记录都已存在。V1 岗位产出的是 Markdown 交付物和低代码/验收 Schema，**不直接修改代码**。
- **代码执行能力原本在另一条项目工作区路径**：现有 `ProductionProjectWorkspaceService`（ZIP/Git 仓库来源、OpenSandbox 工作区、受控命令、差异检查、QA 检查、分支推送）、`ProductionProjectWorkspaceAgentService` + `AgentLoopService`、`CodingTaskService`、`ProductionTestAgentService`、只读 Git Provider。它们可复用，但本轮之前没有从"已审批岗位交付物"自动进入编码/检查/人工审核的闭环。
- **本轮新增的是控制面**：`apps/rag-api/src/modules/workflow/delivery/` 增加独立 delivery 状态机、Spec 审批、单岗位隔离编码适配、本地必测检查、人工 Review、交付 API，以及 Admin API / Admin Web 工作流详情页接入。V1 的 `workflow.status` 与旧 checkpoint 语义不变；不新增数据库表或迁移。
- **当前不是生产就绪，但已有一条真实本地 E2E**：初次盘点时 Docker daemon 未运行；随后启动 Docker Desktop、`rag-dev-postgres`、`rag-dev-redis`、`rag-dev-opensandbox` 与 RAG API，使用 DeepSeek 在本机 OpenSandbox 中完成一次 artifact 来源的后端改造（真实 build/lint/test），并人工 Review 为 `accepted`（§6）。真实 Git 仓库/PR/MR、外部 CI、测试环境部署、多实例并发/崩溃恢复、Admin Web 登录态 E2E 与 Java/Vue/React POC 仍未验证。
- **主要剩余风险**：编码 attempt 在当前 API 进程内异步执行、未入队；一次只跑 Spec 中的第一个编码岗位；候选没有 Git commit；本地检查与执行在同一信任域，不是独立 CI；交付事件只保存在投递记录内（上限 200 条），没有独立追加式审计表；V1 `WorkflowView.delivery` 仍有旧占位字段，需与新 `DeliveryView` 区分。

## 2. 仓库与可复用基础

### 2.1 技术栈与目录

- `apps/rag-api/`：NestJS + TypeScript RAG 后端，也是产研工作流与数字工程师交付 API 所在服务。
- `apps/admin-api/`：NestJS 管理后台代理服务；`apps/admin-web/`：React + Vite + Ant Design 管理端；`apps/user-web/`：React 用户端。
- 仓库没有 Java/Maven/Gradle/Spring Boot 工程。`apps/preview-runner/package.json` 依赖 Vue 只是预览运行器，不代表有 Vue 目标项目。仓库没有用于 POC 的 Vue/React/Java 真实研发任务集。
- 数据层：PostgreSQL（业务/审计）、Redis（checkpoint、队列、交付状态）、Milvus/Elasticsearch 等检索依赖；本轮 delivery 不使用新表。

### 2.2 V1 产研工作流（已有）

- 六岗位 `product/design/frontend/backend/qa/operations`，按依赖形成 sequential/hierarchical 批次；`workflowVersion` 1/2/3 与旧 `executeBatch` 路径保留。
- 岗位结构化产物、证据校验、上下文预算、按岗位工具白名单、审批（auto/required/risk_based）、修订、局部重跑、取消与恢复。
- 可靠性：`requestId` + 请求哈希幂等、BullMQ job、DomainEvents Outbox、Redis lease、按岗位 checkpoint、审批 checkpoint 身份、旧 checkpoint 兼容路径。
- 相关入口：`production-workflow.execution.ts`、`production-workflow.control.ts`、`production-workflow.state-service.ts`、`production-workflow.query.ts`、`production-workflow.revision.ts`。
- 本轮对 V1 的增量补强：岗位只接收已审核依赖产物（旧 checkpoint 缺 `reviewStatus` 时按已完成角色兼容）；岗位工具与插件实时交集 `currentTools`；岗位检索工具 blocked/failed 时暂停，不再继续假装生成；产物写入失败分类处理；交接消息补充 revision/evidence；`codingContext()` 补充 `revisionNumber`、各岗位 `promptVersion` 与实际附加岗位指令的 `instructionDigest`。这些不改变 V1 的 `status` 枚举和既有 checkpoint 节点。

### 2.3 本轮前已有的执行/交付相关能力

- **项目工作区**（`production-project-workspace.service.ts`）：从已审核交付物 ZIP 或 Git 仓库启动 OpenSandbox 隔离工作区；受控命令、依赖/构建/测试、差异检查、开发服务器、预览、导出、销毁；已有 Redis 租约与 fencing。Git 仓库来源当前按仓库默认分支创建 `codex/<工作流ID>` 分支，不自动推送。
- **工作区 Agent**（`production-project-workspace-agent.service.ts` + `agent-loop`）：按步骤检查/命令/完成，受控命令白名单与超时、取消、checkpoint；这是本轮编码适配器直接复用的执行器。
- **CodingTask / 测试 Agent**（`coding-task.service.ts`、`production-test-agent.service.ts`）：异步 Coding/QA 任务、Run/Task/Event、检查日志 Artifact、人工审阅与返工；本轮 delivery 没有调用 `CodingTaskService`（delivery 的 `CodingTask` 是自己的任务 DTO），后续可再接。
- **Git Provider**（`production-git-provider.service.ts`）：GitHub/Gitee/GitLab 仓库只读列举与解析、克隆环境；没有创建 PR/MR 或 CI 状态接口。
- **记录与审计**：`generated_artifacts`、`agent_runs`、`agent_tasks`、`agent_runtime_events`、`domain_events` 等实体与查询；`EnterpriseAgentRegistry` 已有数字员工定义/版本/授权/审计，但未接入 V1 六岗位与交付角色配置。
- **可复用文档**：`docs/architecture/ARCHITECTURE.md` 的 2.1.3 长任务执行、`docs/AGENT_RUNTIME.md` 的审批/取消/恢复。

### 2.4 本轮新增（本轮工作区改动）

- `apps/rag-api/src/modules/workflow/delivery/`：`delivery.types.ts`、`delivery-store.ts`、`delivery.helpers.ts`、`delivery.service.ts`、`coding-harness.ts`、`workspace-coding-harness.ts`、`runtime.ts`、`workflow.ts`、`scheduler.ts`、`production-delivery.dto.ts`、`production-delivery.controller.ts` 与单测。
- 入口：RAG 直连 `/api/v1/workflows/production/:threadId/delivery`（GET、spec、spec/approve、coding/start、coding/cancel、review、rework）；Admin API 为 `/api/admin/agent-ops/workflows/:threadId/delivery` 下的代理路由；Admin Web 在工作流详情页新增"数字工程师交付"区域（状态、Spec、Candidate、只读检查、Review 与操作，轮询 `GET delivery`）。
- 状态与存储：独立 `DeliveryRecord` 存于 `DeliveryStateStore`（Redis key `production:delivery:<threadId>`；无 Redis 时进程内 Map 回退）。不修改 V1 workflow state，不新增数据库 schema/迁移。
- 控制面契约的临时执行基线：`.tmp/goals/delivery-api-contract.md`（临时文件，不作长期真源；正式以 controller/DTO/types 和本套文档为准）。
- 本轮边界：不改 V2、不接生产发布/自动合并、不改 `.env` 或 CI/CD。详细状态与边界见 [目标架构](../architecture/target-architecture.md)。

## 3. 方案能力映射速览

完整逐项映射（方案 §16 第一版功能清单）见 [验收标准](../quality/acceptance-criteria.md)。

- **本轮已实现（本地自动化 + 一条真实单任务 E2E 通过；Git/PR/CI/POC 待验收）**：独立交付状态机与 API、Spec 版本绑定与审批、单岗位隔离编码适配（复用 Workspace Agent/AgentLoop）、写范围与受保护路径校验、本地 `lint/test/build` 检查与候选登记、人工 Review、返工上限（2 次）、Admin API/Web 交付区、V1 上下文与工具权限补强。
- **接口待环境**：真实 OpenSandbox 隔离执行、真实 Git 仓库克隆与基线核对、项目上下文/规范真实读取、真实模型编码、Redis 多实例锁与状态持久化、真实并发/取消/故障恢复。
- **未实现/未接入**：OpenHands/OpenCode 等外部 Harness、Git 分支/commit/PR/MR 交付、外部 CI、测试环境部署与业务验收、Java/Spring Boot 与 Vue/React 专业化、Playwright/截图、Agent/角色/Skills 版本管理、成本核算、独立 QA/Review Agent、POC 任务集与指标。

## 4. 当前运行环境与验证边界

- 2026-12-17 初次盘点时 RAG API、PostgreSQL（5433）、Redis（6379）、OpenSandbox（8090）均无监听，Docker daemon 未运行。**随后已启动 Docker Desktop 与本地依赖**：OpenSandbox Server 1.1.0、PostgreSQL 16、Redis 7.4.9、RAG API 3000；真实 E2E 使用 OpenSandbox 8090 和 DeepSeek。
- 尚未接入：真实 Git Provider 写权限/仓库来源、Git commit/PR/MR、外部 CI、测试部署、真实 Admin API→RAG HTTP 代理、Admin Web 登录态浏览器 E2E、多实例并发/崩溃恢复、资源上限与销毁、Java/Vue/React POC。以上不能标记为已验收。
- 已执行的真实 E2E 是 **artifact 来源、单个 backend 岗位、单实例 API、一个 NestJS 样品**；它证明了隔离工作区、真实模型编码、服务端检查、delivery 状态和人工 Review 的最小闭环，不等同生产就绪或 POC。
- 详细命令、结果与证据限制见 [验收标准](../quality/acceptance-criteria.md) §9 与 `ROADMAP.md`。

## 5. 已知差异与风险（需后续收口）

1. **两个 delivery 字段并存**：`ProductionWorkflowEvents.view()` 仍附带早期静态 `deliveryView(state)`（`changes/stages` 字符串结构，`codeDeliveryStatus` 只有三种取值）；完整状态在 `GET .../delivery` 的 `DeliveryView`。两者不是同一状态源，页面与新功能应以 `DeliveryView` 为准；旧字段是否保留/收敛待定。
2. **执行过程不持久排队**：`ProductionDeliveryService` 在当前 API 进程内 `launchAttempt()` 异步执行，未入 BullMQ/Outbox；进程重启后 `coding` 状态可能没有活跃执行器，当前没有自动接管/恢复扫描，也没有自动把 `coding` 重置为可重试状态（`startCoding` 在 `coding` 时直接返回当前视图）。可选的人工恢复路径是：先 `cancel` 将残留 `coding` 置为 `cancelled`，再在未达 attempt 上限时 `startCoding`；不会自动续跑 AgentLoop 检查点。`spec_approved/rework_required/blocked/cancelled` 且未达 attempt 上限时可手动 `startCoding`/`rework`。
3. **一次只执行一个岗位**：`spec.executorRole` 选择本次 attempt 的岗位（缺省取 `spec.responsibilities[0]`；真实 E2E 选择后端）；frontend/backend 同时存在时不会自动并行或依次执行两个岗位，也没有按角色拆分 Change。`scheduler.ts` 的拆分/并行留待第二阶段。
4. **没有 Git commit/PR**：Workspace Agent 产出按文件内容校验，`revision` 是工作区 `filesSha256`，候选 `commit` 在默认适配器中未设置；没有 branch 创建、commit、push、PR/MR 或 CI 状态。测试部署阶段在视图中为 `not_available`。
5. **本地检查不是独立 CI**：`lint/test/build` 由工作区验证在同一个隔离工作区执行，结果与 `candidate.digest` 绑定；检查报告由服务端生成、无 HTTP 写入入口，但证据是哈希派生 `evidenceId`，输出只截断保存 4000 字符，没有独立证据 Artifact/签名。
6. **`baseCommit` 约束仅覆盖 repository 来源**：克隆仓库后以 `git rev-parse HEAD` 精确比对 Spec `baseCommit`，不一致即冲突；没有 `git checkout` 任意基线。`artifact` 来源不做 HEAD 校验。DTO 只校验非空/长度，不强制 40 位 SHA。
7. **`allowedTools` 目前是声明字段**：default harness 没有读取 `task.allowedTools` 做运行时校验；实际命令边界由既有 WorkSpace Agent/工作区允许列表承担。
8. **交付审计主要在内嵌事件**：`DeliveryRecord.events` 最多保留 200 条；`Workspace Agent → AgentLoop` 会向 `agent_runtime_events` 写入 `agent.loop.*` 执行事件（带 threadId/runId/taskId），但未创建 `agent_runs`/`agent_tasks` 行，spec/审批/check/review 也不单独进 runtime events 或独立审计表。
9. **并发与恢复边界**：`DeliveryStateStore` 用 Redis `setIfAbsent` 锁（30s TTL）+ 进程内串行化，无 fencing token、无锁续期；无 Redis 时 Map 回退仅单进程有效。没有真实 Redis 并发验证。
10. **审核分离**：当前同一位 workflow owner 可提出 Spec、批准 Spec、执行 Review（无强制四眼/双人审批）；审批事件记录 actor 与 digest，但没有独立审批角色或双人规则。
11. **角色/技能/工具/模型版本未固化**：handoff 的 `promptVersion` 与 `instructionDigest`（实际岗位指令摘要）已进入 Spec sources；skills 只是 `runtimeProfile` 名称，工具策略与模型标识未进入 Spec 摘要；没有 Agent Registry 接入。
12. **POC 缺失**：方案 §14 要求的 Vue、React、Java/Spring Boot 真实任务和指标均没有；没有 POC 任务集或真实 baseline，不能报告完成率/CI 通过率/PR 接受率。

## 6. 本轮实际执行的本地验证

- **真实 E2E（一次，单任务）**：Docker Desktop + `rag-dev-postgres` + `rag-dev-redis` + `rag-dev-opensandbox` + RAG API；既有 completed workflow `29351dcf-84e4-45ef-b9a0-42868733f68e` 以 artifact 来源、`executorRole=backend`，经 RAG Admin HTTP 完成 `GET → Spec → approve → coding → awaiting_review → review → accepted`。DeepSeek 在真实 OpenSandbox 工作区改出 `src/bootstrap.ts`、`src/main.ts`、`test/health.test.js`、`package-lock.json`；服务端真实执行 `build/lint/test` 全部 passed，候选 digest `b7e7c4ed…`，人工 Review approved。API 重启后 Redis delivery 记录仍可读。
- E2E 暴露并修复：执行岗位选择（`executorRole`）、DeepSeek jsonMode 的 `type` 别名与说明文字包裹、`node_modules` 导致文件计数误报、lockfile 显式写入范围。证据 JSON 在 `.tmp/goals/e2e-accepted-view-20261217.json`（临时、不入 Git）。
- 本地自动化：RAG delivery 4 suites / 33 tests、workflow 25 suites / 226 tests、agent-ops-admin 2 suites / 20 tests 通过；`npm run build`、`tsc --noEmit -p tsconfig.build.json`、delivery 目录 ESLint 通过。Admin API 5 suites / 85 tests 与 build；Admin Web 5 files / 30 tests、全项目 tsc、目标 Biome 通过。
- UI：`awaiting_review` / `rework_required` 两张 1360×900 fullPage 截图已人工检查，`pageErrors=[]`，无合并/部署按钮；截图位于 `.tmp/goals/screenshots/`（临时、不入 Git），使用 mock controller，不是真实浏览器登录态 E2E。
- 未执行：真实 Git 仓库来源/PR/CI、测试部署、Admin API→RAG 真实 HTTP 代理与 Admin Web 登录态 E2E、多实例并发/崩溃恢复/销毁与资源上限、Java/Vue/React POC。逐项见 [验收标准](../quality/acceptance-criteria.md) §9；`ROADMAP.md` 已同步。
- 已核对的源码入口：`apps/rag-api/src/modules/workflow/delivery/`、`production-workflow.*.ts`、`production-project-workspace-agent.service.ts`、`production-project-workspace.service.ts`、`apps/admin-api/src/modules/agent-ops/agent-ops.controller.ts`、`apps/admin-web/src/pages/agent-ops/workflow-detail/workflow-detail-delivery-*`。
- 未知项：目标环境 Git Provider 写权限与 CI 回调、多实例并发/恢复行为、资源上限与网络策略实测、生产发布审批流程。以上不编造。
