# 数字工程师 V1 落地实施计划

> **2026-12-17 下午后续**：已按 [P0–P2 实施交接清单](2026-12-17-v1-workflow-handoff.md) 继续；P0 队列/Git commit/独立 CI/测试部署/业务验收/归档已实现并跑通模拟 Provider 的完整本地 E2E，P1/P2 控制面与模块已落地。本文 W1–W8 是较早的 MVP 实施记录，**当前状态与未勾选阻塞以 handoff 回填和 [验收标准 §10](../quality/acceptance-criteria.md) 为准**。

> 状态：本轮代码、本地自动化与一条真实 OpenSandbox + DeepSeek + Redis/PG + RAG Admin HTTP E2E 完成（2026-12-17，Asia/Shanghai）；Git 仓库/PR/CI、多实例恢复与 POC 验收待完成。  
> 依据：用户方案 §13 分阶段计划、§16 第一版功能清单、§0.1/§0.2 增量原则，以及 [现状盘点](../assessment/current-state.md)。
> 范围边界：只在 V1 产研工作流上增量；不改 V2、不新增数据库 schema/迁移、不自动合并或部署、不改 `.env`/CI/CD。

## 1. 目标与完成定义

在现有 V1 产研工作流完成岗位审批后，建立一条可查询、可审批、可取消、可人工审核的"数字工程师"交付链路：

`已审批 handoff → 不可变 Change Spec → 人工 Spec 审批 → 单岗位隔离编码 → 本地必测检查 → 候选与门禁 → 人工 Review → accepted / 返工`。

**本轮完成定义（DoD）**

- delivery 控制面与 API 可工作：Spec 摘要/审批绑定、候选与检查记录绑定、Review 门禁、attempt 上限 2、取消与 stale 失效、幂等冲突语义有单测/浏览器 mock 级证据。
- 复用既有执行底座：`WorkspaceCodingHarness` 调用现有 Workspace/Workspace Agent/AgentLoop，不新建通用执行框架。
- 不改变 V1 `workflow.status`、旧 checkpoint 路径和既有审批/取消/恢复行为。
- Admin API/Web 在既有工作流详情页展示交付状态、Spec、候选、只读检查与 Review；不提供合并/部署按钮。
- 归档方案要求的六类文档与 ADR；全部结论能区分"本轮已实现（本地自动化验证通过）""接口待环境""未实现"。
- 不把 mock/单测结果写成真实沙箱、真实 Git、真实 CI 或 POC 验收。

## 2. 与方案阶段的对应

| 方案阶段 | 要求 | 本轮状态 | 说明 |
| --- | --- | --- | --- |
| 阶段 0：现状调研与架构确认 | 现状评估、ADR、POC 任务集、威胁模型、里程碑计划 | **部分完成** | 现状盘点/目标架构/ADR/威胁模型/验收标准已交付；POC 任务集没有真实业务任务，未选定 |
| 阶段 1：Harness POC | 比较 OpenHands/OpenCode、形成 ADR、选定生产 Harness | **未开始（待环境）** | 没有接入或评估任一外部 Harness；仅保留 `CodingHarness` 接口与本地适配器 |
| 阶段 2：研发数字工程师 MVP | 任务 API、Agent Registry、Harness Adapter、Sandbox、Git 仓库、事件、最小质量门禁 | **部分（控制面 + 真实单任务 E2E）** | 状态机/API/Spec/审批/本地检查/Review 已落码；真实 OpenSandbox + DeepSeek artifact 来源单任务 E2E 到 accepted；Git 分支/PR、CI、外部 Harness 未接入 |
| 阶段 3：企业上下文与研发工作流 | V1 已审批上下文交接、证据、角色配置、跨角色协同 | **部分** | 复用 V1 审批 handoff、`promptVersion`/`instructionDigest` 摘要与岗位工具权限补强；Agent/角色/Skills 版本管理、前后端并行拆分未做 |
| 阶段 4：生产化与规模化 | 资源限制/审计/成本/可靠恢复/多实例 | **未实现** | 无 DB 表、无独立队列、无成本核算、无跨实例恢复；需后续审批 |

## 3. 本轮工作包

| 工作包 | 内容 | 代码位置（当前工作区） | 状态 | 验收抓手 |
| --- | --- | --- | --- | --- |
| W1 交付控制面 | `DeliveryRecord`、状态机、Spec 审批、Review/返工、attempt 上限、stale、取消 | `apps/rag-api/src/modules/workflow/delivery/delivery.{types,service,helpers,store}.ts` | 已实现；本地自动化 + 真实单任务 E2E 通过 | `delivery.service.spec.ts` 覆盖正常/驳回/返工/取消/stale/attempt 用尽 |
| W2 Spec 与版本绑定 | handoff 重算、writePaths/受保护路径、acceptanceIds/requiredChecks/source/executorRole 校验、规范化 digest、promptVersion/instructionDigest sources | `delivery/runtime.ts`、`production-workflow.query.ts` | 已实现；本地自动化 + 真实 E2E 通过 | `runtime.spec.ts`；`verifySpec`、`buildChangeSpec` |
| W3 编码适配 | `CodingHarness` 接口 + `WorkspaceCodingHarness`（复用 Workspace/Workspace Agent/AgentLoop） | `delivery/coding-harness.ts`、`workspace-coding-harness.ts` | 已实现；真实 OpenSandbox + DeepSeek artifact 来源 E2E 到 accepted（单岗位；Git 来源未验） | 真实工作区、命令、diff 与 build/lint/test 已跑；`workspace-coding-harness.spec.ts` + E2E |
| W4 本地检查与门禁 | 服务端检查报告、`assessCandidate`、skip/fail/infra 分类、证据摘要 | `delivery/workflow.ts`、`delivery.service.ts` | 已实现；真实 build/lint/test 与人工 Review 到 accepted | `workflow.spec.ts` 覆盖缺项/重复/旧批次/环境/skipped/failed/infra |
| W5 候选与 Review | 候选摘要/环境/批次、Review 绑定 candidateDigest、返工反馈、superseded | `delivery/workflow.ts`、`delivery.service.ts`、`delivery.types.ts` | 已实现；真实 E2E candidate + Review approved | 服务/控制器定向测试 |
| W6 交付 API 与前端 | RAG 7 个 delivery 路由；Admin API 代理；Admin Web 详情页交付区（轮询/只读检查/操作按钮） | `delivery/production-delivery.*`、`agent-ops-admin.controller.ts`、`apps/admin-api`、`apps/admin-web` | 已实现；RAG Admin HTTP E2E + 本地代理/前端测试通过 | 真实 Admin API→RAG 代理、Admin Web 登录态浏览器 E2E 未验 |
| W7 V1 上下文与权限加固 | 仅注入已审批上游；`currentTools` 实时收缩；工具不可用 fail-closed；产物失败处理；交接补充 revision/evidence | `production-workflow.execution.ts`、`role-support.ts`、`role-input.ts`、`delivery/runtime.ts` | 已实现；本地自动化验证通过 | `production-workflow.service.spec.ts`、`runtime.spec.ts` 新用例 + 既有 workflow 回归 |
| W8 文档与验收 | 六类方案交付文档 + ADR + README 索引 | `docs/assessment`、`docs/architecture`、`docs/implementation`、`docs/security`、`docs/quality`、`docs/README.md` | 已交付；验证结果已回写 | 本套文档；`docs/README.md` 入口 |

## 4. 已实现 / 真实 E2E / 未验证 / 未实现

### 本轮已实现（本地自动化验证 + 一条真实单任务 E2E）

- 独立 delivery 状态机（`not_applicable/not_started/awaiting_spec/spec_pending/spec_rejected/spec_approved/coding/awaiting_review/rework_required/blocked/cancelled/accepted/stale`）。
- Change Spec 不可变构建与 SHA-256 绑定、验收项/必测项/写范围/来源/`executorRole` 校验、Spec 审批、stale 失效；`availableAcceptanceIds` 与 `availableRoles` 驱动 UI 表单。
- `CodingHarness` 抽象与 `WorkspaceCodingHarness` 本地适配；复用既有 Workspace + Workspace Agent + AgentLoop；真实 E2E 在 artifact 来源的 NestJS 样例上跑到 `accepted`。
- 服务端 `lint/test/build` 检查报告、确定性 `assessCandidate`、候选摘要/批次/环境绑定、attempt 上限 2、Review 通过/驳回、返工、取消、superseded 历史。
- RAG 直连 7 个交付路由、Admin API 代理、Admin Web 工作流详情页交付区（按钮按 `allowedActions` 显示，无合并/部署按钮）。
- V1 岗位上下文/工具撤权/fail-closed 补强；旧 checkpoint 兼容处理（`reviewStatus` 缺失兜底、工具只收缩）。
- 真实 E2E 暴露并修复：`executorRole`（backend artifact 不再被默认 frontend 启动）、DeepSeek jsonMode 的 `type` 别名与说明文字包裹、`node_modules` 导致文件计数误报、lockfile 显式 write scope。

### 仍未验证（本轮不能宣称完成）

- 真实 Git 仓库来源 clone、`baseCommit` 对齐、commit/branch/push、PR/MR 创建。
- 外部 CI 报告、测试环境部署、业务验收归档；当前本地 `build/lint/test` 不是独立 CI。
- 真实 Admin API→RAG HTTP 代理、Admin Web 登录态浏览器 E2E 与生产形态截图。
- 真实 JWT/IAM/项目编辑者审批、多租户隔离、撤权后重查。
- 多实例 Redis 锁/并发、进程崩溃自动恢复、执行取消/超时的资源清理、沙箱销毁与资源上限/egress 实测、故障注入。
- Java/Maven/Gradle/Spring Boot、Vue/React 专业化和任何 POC 任务集/指标；真实 E2E 仅一个 NestJS 样例、一个 backend 岗位、artifact 来源。
- Prompt Injection/越界/凭据等安全对抗测试；无独立 QA/Review Agent；无模型成本记录。

### 未实现/未接入（不能算完成）

- OpenHands/OpenCode 选型与 POC；外部 Harness 接入。
- Git commit/branch/push、PR/MR、外部 CI、测试部署/业务验收、自动合并（明确禁止）。
- Java/Maven/Gradle、JUnit/Mockito/Testcontainers/REST Assured、数据库 migration 生成；Vue/React 识别、Playwright/E2E、页面截图。
- 独立 QA/Review Agent、测试计划/缺陷报告自动化、质量报告 Artifact。
- Agent 岗位注册/角色版本/Skills 版本/模型配置中心；`EnterpriseAgentRegistry` 未接入 V1 岗位。
- 模型调用/成本记录；独立追加式交付审计（事件内嵌 `DeliveryRecord`、≤200 条）；`agent_runs`/`agent_tasks` 映射（当前只有 AgentLoop 的 `agent.loop.*` 进 `agent_runtime_events`）。
- 多 change 拆分、前后端双岗位并行、子任务依赖与权限模型；`scheduler.ts` 仍为单 change/单 worker。
- 队列化 attempt、跨进程取消/自动恢复/断点续跑（当前 attempt 在 API 进程内异步执行；重启可停在 `coding`，需取消后手动重试）。
- 数据库 schema/迁移（本轮不做；方案 §9 实体不建表）。
- POC 任务集、§14 指标、PR 接受率/CI 通过率等实测报告。

## 5. 阻塞与已确认的实现边界

1. **环境（已部分解除）**：初次盘点时 Docker daemon/OpenSandbox/Redis/PG 未运行；后已启动 Docker Desktop 与本地依赖并完成真实 E2E。剩余外部输入是 Git Provider 凭据/仓库、CI、测试环境与生产级资源限制。
2. **外部集成**：GitHub/Gitee/GitLab 写权限、PR/MR API、CI 回调、测试部署环境；需目标环境确认后另立变更，不在本轮自动接入。
3. **POC 输入缺失**：仓库没有 Java/Spring Boot 项目，Vue 仅 `preview-runner` 依赖，没有可选的 3–5 个真实任务；需业务提供仓库/任务/验收标准。
4. **已确认的契约边界**：
   - 未配置 Harness 时 `startAttempt` 直接抛 503，状态不变；状态落 `blocked/rework_required` 只发生在已启动 attempt 的失败路径。
   - `allowedActions.cancel` 不含 `spec_rejected`；服务端 `cancel` 仍可取消该状态；`rework_required` 时 UI 只显示带反馈的返工，`allowedActions.startCoding=false`。
   - 旧 `WorkflowView.delivery` 是静态计划占位，`DeliveryView` 才是权威；Admin Web 只读新接口。
   - 重启残留 `coding` 无自动恢复：需先 `cancel` 再在未用尽 attempt 时 `startCoding`。
   - `CodingTask.allowedTools` 是声明字段；实际命令边界复用既有 Workspace Agent/AgentLoop 策略。
   - repository 来源才校验 `git rev-parse HEAD == baseCommit`；真实 E2E 为 artifact 来源。
   - 有 `acceptanceSchema` 时 `acceptanceIds` 必须来自其 `checks[].id`；无 Schema 时允许任意非空。
   - 同一 owner 可提出/批准/Review，无四眼；锁文件（package-lock 等）只有显式列入 `writePaths` 才可交付；`package.json` 等仍受保护。
   - 模型兼容仅接受 `action|type` 别名并从说明文字中提取完整 JSON 对象，不执行自然语言中的隐含动作。
5. **未决设计**：Spec 无验收 Schema 时的 acceptanceIds 语义、测试文件与 lockfile 边界、本地检查非独立 CI、四眼审批、队列/恢复/成本。进入下一阶段评审。
6. **角色配置/模型成本**：本轮未接 Agent Registry/模型 usage；若 POC 要求可复现，需补 prompt/instruction 之外的 tool policy/model/skills 版本。

## 6. 后续顺序建议

1. **已完成**：启动本机 Docker 依赖，跑通 RAG Admin HTTP 的 `spec → approve → start → awaiting_review → review → accepted` 真实单任务 E2E，并记录限制。
2. **下一步（真实可靠性）**：用真实 Redis 多实例/并发与崩溃故障验证 Spec/审批/取消/恢复；给 attempt 入现有队列、支持跨进程接管与沙箱清理；补执行取消/超时测试。
3. **再接 Git/CI**：实现 Git 分支与 PR/MR 适配器、外部 CI 报告摄入；保持 `awaiting_review` 人工门与 `autoMerge=false`；补真实 Git 来源/baseCommit E2E。
4. **Admin 真联调与安全**：在真实登录态下验收 Admin API→RAG→Web 全链路、owner/项目编辑者权限与多租户拒绝；补 Prompt Injection/越界/脱敏对抗测试。
5. **最后做 POC 与规模化**：选 3–5 个真实任务（Vue、React、Java/Spring Boot、前后端协同、独立测试），采集 §14 指标；再考虑表结构、队列、多实例、成本核算与 Agent Registry 接入。

## 7. 验证约定

- 具体验收场景、命令与指标见 [验收标准](../quality/acceptance-criteria.md)；威胁与残余风险见 [威胁模型](../security/threat-model.md)。
- 本地自动化与真实 E2E 结果见 [验收标准](../quality/acceptance-criteria.md) §9 与 `ROADMAP.md`；真实 E2E 只覆盖单任务，不由单测或该 E2E 代替 POC/生产验收。
- 项目级进度真源仍是根目录 `ROADMAP.md`；本文件是本次方案的分阶段实施计划，不另建时间戳验证报告。

## 8. 本轮验证记录（2026-12-17 本地实测）

- **真实 E2E**：本机 Docker Desktop + OpenSandbox Server 1.1.0 + PostgreSQL 16 + Redis 7.4.9 + DeepSeek + RAG API；既有 completed workflow `29351dcf-84e4-45ef-b9a0-42868733f68e`，artifact 来源、backend 岗位。结果到 `accepted`：candidate digest `b7e7c4ed…`、revision `5cb56cdb…`，changedPaths `package-lock.json / src/bootstrap.ts / src/main.ts / test/health.test.js`；真实 build/lint/test 全 passed；人工 Review approved。证据 `.tmp/goals/e2e-accepted-view-20261217.json`（临时）。
- RAG：delivery 4 suites / 33 tests、workflow 25 suites / 226 tests、agent-ops-admin 2 suites / 20 tests 通过；`npm run build`、`tsc --noEmit -p tsconfig.build.json` 通过；delivery 目录 ESLint 0 error/0 warning。
- Admin API：5 suites / 85 tests 与 build 通过；Admin Web：5 files / 30 tests、全项目 tsc、目标 Biome 通过。
- UI：`awaiting_review` / `rework_required` 两张 1360×900 fullPage 截图已人工检查（`pageErrors=[]`，无合并/部署按钮）；mock controller 夹具，不代表真实 API 联调。
- 未执行：Git 仓库/PR/CI/测试部署、Admin API→RAG 真实 HTTP 代理与 Admin Web 登录态 E2E、多实例/崩溃恢复/销毁/资源上限、Vue/React/Java POC 与 §14 指标；保持 blocked/not_measured。
- 逐项命令、结果与证据限制见 [验收标准](../quality/acceptance-criteria.md) §9。
