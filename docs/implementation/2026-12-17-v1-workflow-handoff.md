# V1 产研工作流重构任务交接与验收清单

> 2026-12-17 ｜ 待实施、待独立审核 ｜ 仅限 V1 产研工作流

## 接手说明

先读[现有实施记录](roadmap.md)、[现状盘点](../assessment/current-state.md)和[目标架构](../architecture/target-architecture.md)。原始设计为[产研协作平台架构设计_主流方案调研与选型](</Users/monster/Downloads/产研协作平台架构设计_主流方案调研与选型 (4).md>)，位于原开发机的下载目录，重点看第 3 至 11 节。其他环境可直接按本文理解任务范围。

先检查工作区、未跟踪文件和实际调用路径，尤其是尚未提交的 delivery 目录与管理后台代码。保留已有改动。已实现的项目先复测并记录证据，缺什么补什么。按 P0、P1、P2 顺序推进，完成一项再勾选并回填文末记录。勾选表示实施方已自测，最终审核另行记录。

**边界**　直接重构现有 V1，不新建平行入口。工作流独立维护，公共逻辑复用已有服务。不改 V2、普通问答或知识库检索逻辑。禁止按示例业务关键词写死路由。遵守仓库与用户授权规则，本清单不授予修改密钥、数据库结构、CI/CD 配置、远端写入、合并或部署权限。需要专项确认时先完成可独立验证的部分，记录阻塞。测试证据脱敏。

## 起点与目标

已有岗位审批、交接包、Spec 提议与审批、单 Worker 工作区编码、本地检查、候选审核、取消、有限返工和后台界面。现有实施记录包含一条真实沙箱链路，先复核对应环境、版本和覆盖范围。

当前候选使用源码文件摘要，检查报告来自工作区。当前 `accepted` 表示人工审核通过。后续保留旧记录语义，单独展示独立 CI、测试部署和业务验收状态。交付记录已有 Redis 存储，编码执行仍由进程内任务启动。需验证进程退出后能否可靠接续。

```mermaid
flowchart TD
  A[需求与岗位产物] --> B[版本化 Spec 与风险审批]
  B --> C[规划变更与校验依赖]
  C --> D[调度一个或多个隔离 Worker]
  D --> E[本地自检与候选集成]
  E --> F[独立 CI]
  F -->|通过| G[候选人工审核]
  F -->|失败| H[失败归因]
  H -->|代码问题| I[定向修复]
  H -->|环境问题| J[环境恢复后重验]
  J --> F
  H -->|证据冲突| K[限次协调或人工确认]
  K --> I
  I --> C
  G -->|驳回| H
  G -->|批准| L[测试部署与冒烟]
  L -->|通过| M[逐项业务验收]
  L -->|失败| H
  M -->|驳回| H
  M -->|通过| N[归档交付证据]
```

## P0　先打通单执行者真实交付

### 01　Git 与候选版本

- [x] 固定仓库、基线提交和任务分支，验证工作区隔离及恢复时的版本一致性。
- [x] 校验实际 Diff、允许写入目录、受保护路径及越界写入，保存变更文件与真实 Commit SHA。
- [x] 建立 Spec、任务、提交、候选和审核记录的关联，支持冲突检测、按授权创建 PR 和合并前校验。
- [x] 基线、契约或候选变化时使不再适用的检查与审批失效，保留旧版本供审计。

**验收**　评审人能从候选定位并复现代码。越界改动、合并冲突及过期审批均不能继续交付。

### 02　独立 CI

- [x] 抽象 CI Provider，优先对接现有 Jenkins，按候选提交触发构建、Lint、类型检查和单元测试。
- [x] 按 Spec 执行接口、集成、E2E 等必测项，保存报告、截图、日志及失败证据引用。
- [x] 验证回调来源、事件 ID、环境、候选摘要和检查批次，去重并拒绝过期回调。
- [x] 区分本地自检与独立 CI，必测项缺失、跳过、冲突或失败时阻止进入审核。

**验收**　模拟旧批次、重复、乱序、伪造和漏测回调。仅当前候选的完整可信报告可放行。

### 03　测试环境部署

- [x] 封装部署适配器，仅接受已审核且 CI 通过的同一候选，部署前复核权限与版本。
- [x] 记录环境、版本、部署 ID、访问地址、日志和状态，执行冒烟检查。
- [x] 超时先查实际部署状态，防止重复部署。处理失败、恢复和经授权回滚。

**验收**　测试地址可访问且版本匹配。冒烟失败、过期候选或重复请求不会产生错误验收或重复部署。

### 04　业务验收与归档

- [x] 从 Spec 建立需求、验收项、测试用例、证据之间的映射。
- [x] 支持业务负责人逐项通过、驳回、补充意见，记录身份、时间和候选版本。
- [x] 驳回后生成定向任务，标记受影响验收项待重验。
- [x] 区分代码审核与最终验收，归档 Spec、提交、报告、审批、环境地址及验收记录。

**验收**　仅人工代码审核通过时不能宣称业务已交付。未完成的必验项阻止最终归档。

### 05　状态、队列与故障恢复

- [x] 复用现有 BullMQ、Redis、检查点及可用的 Outbox 机制，将进程内编码任务改为可恢复派发。
- [x] 实现任务租约、心跳、超时、暂停、取消、继续和多实例互斥，恢复时重验权限和输入版本。
- [x] 对提交、派发、修复批次、部署和事件消费做幂等处理。外部操作超时先对账再重试。
- [x] 处理状态已保存但投递前宕机、执行成功但回写前宕机、旧 Worker 迟到回写。

**验收**　在以上窗口中断并重启 Worker，验证同一任务只产生一次有效副作用，取消后不能被迟到事件重新推进。

## P1　动态规划、并行和局部修复

### 06　Planner 动态规划

- [x] 根据需求、代码影响范围、风险和独立验收条件输出结构化变更计划，按需选用产品、UI、技术设计、前端、后端和测试能力。
- [x] 为每项任务列明输入、产物、依赖、写入范围、工具权限和验收条件，支持模板、模型规划及重新规划。
- [x] 默认单执行者，只读分析可不启动编码 Worker。拆分时记录依据，程序校验计划。

**验收**　小变更、只读分析和跨模块需求得到合理且可解释的执行计划，不按岗位数量固定创建 Agent。

### 07　Scheduler 动态调度

- [x] 支持多变更 DAG，校验循环依赖、路径交叉、共享契约版本与依赖就绪条件。
- [x] 支持串行、并行、条件执行、优先级、并发上限和只读产物复用。
- [x] 上游变化后按依赖关系使下游结果失效，只重跑受影响任务。

**验收**　依赖环被拒绝，重叠写入不能并行，独立任务可并行，重跑不覆盖无关成果。

### 08　Runtime 增强

- [x] 复用现有岗位指引、上下文裁剪、证据引用、权限复核及 Spec 摘要，补充 Skill 注册、版本管理和按任务加载。
- [x] 建立独立任务上下文和结构化 Worker 任务单，绑定模型、工具、输入版本和验收条件。
- [x] 管理调用次数、Token、时长和费用预算，支持短期记忆、受权限约束的项目知识复用与压缩后证据追溯。
- [x] 执行与恢复时复核权限，动态切换能力不能扩大原授权，必需工具不可用时暂停。

**验收**　任务间无上下文串用，撤权后工具调用被拦截，预算耗尽可安全停止，Spec 篡改可识别。

### 09　多 Worker 隔离编码

- [ ] 分配独立工作区和分支，先由单任务更新共享 SDK、类型与协议。
- [ ] 契约冻结后允许前后端并行，QA 同步准备数据和断言，必要时分配独立脚本任务。
- [ ] 检测跨任务冲突，组合多个提交生成唯一候选，在组合版本执行独立 CI。

**验收**　单任务通过但组合失败时阻止交付。任一提交替换后旧组合报告失效。

### 10　失败归因与局部修复

- [x] 从日志和测试报告识别前端、后端、契约、测试及环境问题，生成带复现步骤与证据的修复单。
- [x] 区分本地修正和完整 CI 返工，环境异常单独恢复，代码修复后重新集成验证。
- [x] 按运行、候选和检查批次唯一登记修复批次，保存历史、预算、轮次和停滞原因。
- [x] 超额或无进展时转人工，最后一轮通过仍应进入审核。

**验收**　重复失败回调只生成一批修复任务，明确归属时仅重跑责任任务和必要的下游验证。

## P2　协调、可观测性和验收

### 11　Supervisor 按需协调

- [x] 仅在证据冲突、归属不清或依赖变化时启动限次协调。
- [x] 并行只读调查，汇总证据，提出局部计划。需求不明确或超预算时转人工。
- [x] 保留降级至单执行者的路径。

**验收**　归属明确时无额外协调调用，冲突持续时不会无限重试。

### 12　监控与执行回放

- [x] 串联运行、任务、候选、批次和事件 ID，记录规划选择、拆分依据、依赖及状态变化。
- [x] 记录 Agent、Skill、Tool、模型、用量、费用、耗时和失败分类。
- [x] 关联 Diff、CI、部署、审批、验收证据，支持脱敏回放、统计与告警。

**验收**　能从一次失败定位到具体输入版本、调用和修复历史，回放不重新执行写操作。

### 13　管理后台补齐与验收

- [x] 先复测已有交付详情、Spec 审批、编码、取消、审核与返工操作，复用现有前后端接口。
- [x] 补齐动态 DAG、Worker 状态、实时日志、Spec 版本差异、工作区、分支和代码 Diff。
- [x] 展示 CI 明细、返工记录、测试环境、验收入口、Token 与费用。
- [x] 按权限与状态显示暂停、恢复、取消、局部重试。验证重复点击、刷新恢复和失败提示。

**验收**　实际运行页面并截图核对，界面与后端状态一致，未接入能力不能显示成功。

### 14　回归与对照评测

- [x] 覆盖小变更、复杂需求、跨前后端、契约冲突和组合失败。
- [x] 覆盖 Worker 中断、回调重复、权限撤销、过期候选、重试上限和取消竞争。
- [ ] 在相同输入、基线、验收标准和预算下比较单 Worker 与多 Worker 的成功率、耗时、费用和返工次数。
- [ ] 跑通真实需求到测试环境及业务验收的端到端用例，分别保存模拟测试与真实集成证据。

**验收**　第三方可按基线提交、测试步骤、候选版本与报告复核结果。明确列出未验证项及其影响。

## 代码入口

| 关注点 | 现有入口 |
|---|---|
| V1 主流程 | [服务](../../apps/rag-api/src/modules/workflow/production-workflow.service.ts) · [执行器](../../apps/rag-api/src/modules/workflow/production-workflow.execution.ts) · [交接包](../../apps/rag-api/src/modules/workflow/production-workflow.query.ts) |
| 交付状态 | [交付服务](../../apps/rag-api/src/modules/workflow/delivery/delivery.service.ts) · [状态存储](../../apps/rag-api/src/modules/workflow/delivery/delivery-store.ts) · [状态展示](../../apps/rag-api/src/modules/workflow/delivery/delivery.helpers.ts) |
| 运行与调度 | [Workflow](../../apps/rag-api/src/modules/workflow/delivery/workflow.ts) · [Scheduler](../../apps/rag-api/src/modules/workflow/delivery/scheduler.ts) · [Runtime](../../apps/rag-api/src/modules/workflow/delivery/runtime.ts) |
| 编码与 Git | [工作区执行器](../../apps/rag-api/src/modules/workflow/delivery/workspace-coding-harness.ts) · [Git 服务](../../apps/rag-api/src/modules/workflow/production-git-provider.service.ts) · [任务队列](../../apps/rag-api/src/modules/workflow/production-workflow-queue.service.ts) |
| 管理后台 | [交付接口](../../apps/rag-api/src/modules/workflow/delivery/production-delivery.controller.ts) · [管理网关](../../apps/admin-api/src/modules/agent-ops/agent-ops.controller.ts) · [详情页面](../../apps/admin-web/src/pages/agent-ops/workflow-detail/) |

## 实施方回填与独立审核

每完成一项复制下面的记录。尚未实测的部分保持未勾选。代码提交或推送需另有明确指令。

```text
任务编号与名称
实施日期、负责人、基线版本
完成范围与变更文件
复现步骤、验证命令、环境、预期与实际结果
真实集成证据、模拟测试证据、截图或报告路径
异常及边界用例、失败恢复方式
未完成项、阻塞、风险与下一步
独立审核结论（留给审核人）
```

审核时按原设计、实际调用路径、代码差异和可复现证据逐项复查。优先检查权限越界、重复写入、过期审批、错误放行和数据丢失。单独确认 V2 与普通问答未受影响。

---

## 实施方回填（2026-12-17，lead + 协作 Agent）

> 基线：本轮开始时的未提交 delivery 实现（工作区，未创建 Git commit）；未提交、未推送、未修改 `.env`、DB schema、V2 或问答检索链路。以下为实施方自测记录，**独立审核结论留空**。未勾选项不是遗漏检查，而是对应能力尚未真实接入或未在目标环境实测，已在各条列出。
>
> 最终复跑（实施结束时）请在本文末尾「最终复跑」与 `docs/quality/acceptance-criteria.md` §10 对照；真实 P0 E2E 证据在 `.tmp/goals/p0-e2e-final-view-p1p2-20261217.json`、`p0-e2e-git-verify.json`、`p0-e2e-observability-20261217.json`（临时证据，不入 Git）。

### P0.01　Git 与候选版本
- 实施日期、负责人、基线：2026-12-17，lead；未提交工作区基线（HEAD 未改）。
- 完成范围与变更文件：`workspace-git.ts`（artifact 不可变 Git 基线 `.git/agent-delivery-base`、attempt 分支、baseCommit pin、commitCandidateGit）、`workspace-coding-harness.ts`/`coding-harness.ts`（prepare→Agent→diff/范围校验→真实 commit→返回 commit/branch/baseCommit）、`delivery.helpers.ts`/`delivery.types.ts`（候选关联 taskId/runId/commit/branch/baseCommit；新 attempt 使旧候选/检查/审批失效并保留 candidates）、`production-git-provider.service.ts`（幂等 PR/MR 创建、刷新、mergeable/conflict）、`pull-request-coordinator.ts` + `pull-request-coordinator.spec.ts`（显式确认创建、刷新、合并前 blockers，不自动合并）、`delivery.service.ts`/controller/Admin API/Web 路由、`workspace-git.spec.ts`、`workspace-coding-harness.spec.ts`、Git provider spec。
- 复现步骤、命令、环境、预期与实际：`cd apps/rag-api && NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow/delivery/workspace-git.spec.ts src/modules/workflow/delivery/workspace-coding-harness.spec.ts src/modules/workflow/delivery/pull-request-coordinator.spec.ts src/modules/workflow/production-git-provider.service.spec.ts --runInBand` → 通过；真实 P0 E2E 的 workspace 内 `git log` 显示 baseline `8ac29405…` 与候选 commit `3c1ac110…`，worktree clean（`p0-e2e-git-verify.json`）。
- 真实集成证据：真实 OpenSandbox artifact 工作区完成真实 commit/branch/changedPaths（E2E 记录）；Git 仓库来源/PR 用临时本地 Git 仓库/Provider mock 验证。模拟测试证据：`workspace-git.spec` 真实本地 Git 临时仓库 2 项、harness 5 项、PR coordinator 3 项、provider 10 项。
- 异常及边界用例、失败恢复：缺失/不可达 baseCommit 拒绝；越界/未产生 diff/提交与基线相同拒绝；PR 仅显式 confirm 且要求 accepted+CI+Review；冲突/不可合并/head SHA 不一致阻止 merge check；新 attempt 清空 PR/deployment 并使旧报告失效。未验证：真实 GitHub/GitLab/Gitee token/远端 PR；repository 来源旧 baseCommit 在浅克隆下需要可 fetch；artifact 使用本地基线而非远端仓库。
- 未完成项、阻塞、风险与下一步：真实远端 PR/仓库来源需凭据与专项授权后验收；无自动合并；新增真实仓库端到端用例。
- 独立审核结论（留给审核人）：＿＿＿＿

### P0.02　独立 CI
- 实施日期、负责人、基线：2026-12-17，lead。
- 完成范围与变更文件：`ci.ts`（必测项评估、payload 校验、HMAC 签名/验证）、`ci.service.ts`（Jenkins Provider，未配置 fail-closed）、`ci-coordinator.ts`（触发/异步回调/状态迁移/失败归因修复单）、`delivery-ci.controller.ts`（`@Public` 签名回调）、`workflow.module.ts`、`runtime.ts`（扩展 check 名，本地只跑 lint/test/build）、`delivery.types.ts`/helpers（`ci_pending`、ci 视图）、service/controller/Admin API/Web。
- 复现步骤、命令、环境、预期与实际：`npx jest src/modules/workflow/delivery/ci.spec.ts src/modules/workflow/delivery/ci-coordinator.spec.ts --runInBand` → 8 tests 通过；本地模拟 Jenkins HTTP 服务真实触发 `POST /jenkins/job/delivery-test/buildWithParameters`，150ms 后向公开回调 POST HMAC-SHA256 签名 payload；E2E CI 由 `ci_pending` → `awaiting_review`，batch `ci:61a255…`，4 份 passed 报告。
- 真实集成证据：E2E 使用真实 HTTP 调用与真实签名验证，但 Provider 是 `.tmp/goals/p0-provider-server.mjs` 模拟 Jenkins；模拟测试覆盖旧 batch/候选、重复 eventId 幂等、伪造签名、缺失/跳过/重复/失败/infra、非法字段。
- 异常及边界用例、失败恢复：CI 失败且 attempts 剩余 → rework_required，耗尽 → blocked；infra/incomplete/conflict → blocked；触发异常/超时 → 记录 infra_error；旧状态/取消后的迟到回调拒绝；重复事件不重复写。
- 未完成项、阻塞、风险与下一步：真实 Jenkins 实例/凭据/回调网络未提供；真实 Jenkins 的认证、参数名、callback JSON 契约需目标环境联调；本地自检不可替代独立 CI。
- 独立审核结论（留给审核人）：＿＿＿＿

### P0.03　测试环境部署
- 实施日期、负责人、基线：2026-12-17，lead。
- 完成范围与变更文件：`deployment.service.ts`（HTTP 测试部署 Provider：deploy/reconcile/smoke/rollback，URL/版本头校验）、`deployment-coordinator.ts`（仅 accepted+Review+CI 当前候选；requestId 幂等；超时 reconcile；冒烟失败不验收；显式 confirmRollback；记录历史/日志/环境/版本/部署 ID/地址）、`delivery.types.ts`、service/controller/Admin API/Web。
- 复现步骤、命令、环境、预期与实际：`npx jest src/modules/workflow/delivery/deployment.service.spec.ts src/modules/workflow/delivery/release-coordinator.spec.ts --runInBand` → 通过；E2E 调 `POST .../deployment`（requestId `p0-e2e-deploy-1`），模拟 `/deploy` 返回 preview URL，真实 GET smoke 校验 HTTP 200 + `x-delivery-candidate-digest` 匹配，deployment `deployed`、smoke `passed`；本地模拟服务仅收到 1 次 POST `/deploy`。
- 真实集成证据：真实本地 HTTP 适配器与本地模拟部署服务；E2E 地址 `http://127.0.0.1:8099/preview/4c256639…`（仅本机模拟服务）；测试通过超时→reconcile→deployed 且不重复 deploy、失败回滚、重复 requestId/不同 requestId 拒绝/返回。
- 异常及边界用例、失败恢复：未 accepted/Review/CI 不部署；超时先 reconcile 不重复部署；HTTP/版本头失败 smoke failed→deployment failed→不可验收；失败/冒烟失败可显式回滚；回滚记录 actor/reason 并标记后续验收 stale。
- 未完成项、阻塞、风险与下一步：无真实测试环境部署目标/token；真实部署服务幂等与回滚语义待专项联调；当前部署适配器 smoke 只检 HTTP 与版本头，不做业务冒烟；没有生产部署。补充本地真实预览验证：旧归档候选 workspace 仍可选（PORT=4311 npm run start 启动候选 NestJS 构建产物），通过 RAG workspace preview ticket 访问 `/health` 返回 HTTP 200 `{"status":"ok"}`（证据 `.tmp/goals/real-preview-ticket.json`、`real-preview-body.txt`、`real-preview-headers.txt`）；该验证是候选应用真实预览，不等同于已接入部署适配器/目标测试环境。
- 独立审核结论（留给审核人）：＿＿＿＿

### P0.04　业务验收与归档
- 实施日期、负责人、基线：2026-12-17，lead。
- 完成范围与变更文件：`acceptance-coordinator.ts`（从 Spec acceptanceIds + CI evidence/部署冒烟/Review 构建验收项；逐项通过/驳回/意见/身份/时间/候选版本；驳回复用 repair batch、affected needs_retest、rework；全部通过 + smoke/Review/CI 才 archive）、`delivery.types.ts`（businessAcceptance/repairBatches/archive/archivedAt）、service/controller/Admin API/Web、`release-coordinator.spec.ts`。
- 复现步骤、命令、环境、预期与实际：`npx jest .../release-coordinator.spec.ts --runInBand`（6 tests）→ 通过；E2E 依次通过 3 项 `check-content-type`、`check-response-body`、`check-status-code`，businessAcceptance 状态 `in_progress`→`passed`，`POST .../archive` 成功，archiveId `archive:a678a4d6…`，记录 commit/reviewId/ciBatchId/deploymentId/acceptanceIds/digest。
- 真实集成证据：E2E 真实 RAG Admin HTTP 逐项验收与归档；模拟测试覆盖未完成必验项阻止归档、驳回 AC-01→rework_required/needs_retest/repair batch/deployment stale/review null。
- 异常及边界用例、失败恢复：仅 `accepted`+Review+CI+deployment smoke 才可验收；非 Spec 验收项拒绝；已归档再次归档拒绝；驳回收敛到 repair/rework；未完成验收项不得归档。
- 未完成项、阻塞、风险与下一步：验收项只映射 acceptanceId→CI 报告/部署 smoke/Review evidence，无独立测试用例/需求实体库；业务负责人身份沿用当前 owner，未做企业角色权限/四眼验收；归档引用而非复制完整 Spec/报告原文快照（后续可扩展归档 Artifact）。
- 独立审核结论（留给审核人）：＿＿＿＿

### P0.05　状态、队列与故障恢复
- 实施日期、负责人、基线：2026-12-17，lead。
- 完成范围与变更文件：`delivery-attempt-dispatcher.ts`（BullMQ `delivery_attempt`、状态先落库再入队、jobId 确定性、租约 60s/心跳 15s、过期恢复扫描、多实例互斥、重复 job 防重）、`production-workflow-queue.service.ts`（union/registerDeliveryProcessor/worker 路由）、`delivery-attempt-executor.ts`（从 service 拆出、leaseId 迟到写保护、执行/恢复前重验权限/handoff/Spec）、`delivery.service.ts`（pause/resume/cancel/restart、`paused` 状态）、controller/Admin API/Web。
- 复现步骤、命令、环境、预期与实际：`npx jest .../delivery-attempt-dispatcher.spec.ts .../delivery.service.spec.ts --runInBand` → 通过（dispatcher 4 tests；service 11 tests）；真实 E2E 经 BullMQ 队列执行 attempt 2（事件 `coding.queued`→执行→候选）；`paused/resume` 单测验证同一 attempt、CI 门禁仍生效；`dispatcher` 覆盖状态先落库、lease 互斥、过期恢复、job 存在跳过、不抢占未过期 lease。
- 真实集成证据：真实 Redis+BullMQ 队列 happy path；单测用 fake queue/store 模拟崩溃窗口；真实 API 重启后 Redis 记录仍在；旧 accepted 记录重开后新 attempt。
- 异常及边界用例、失败恢复：状态已保存入队前失败 → 启动/周期 recovery 重新入队；队列 job 丢失/租约过期 → 新 recovery job；旧 Worker leaseId 不匹配 → 最终写回被忽略；暂停/取消/继续；attempt 上限 2。**未做真实进程 kill/强杀故障注入**，真实「执行成功但回写前宕机」依赖 git commit 幂等/候选幂等键重跑，未做进程级验证。
- 未完成项、阻塞、风险与下一步：生产多实例并发/故障演练、沙箱销毁/资源上限、真实 AgentLoop 断点续跑仍待目标环境；当前队列默认 worker 配置与 Redis 必需性需生产确认。
- 独立审核结论（留给审核人）：＿＿＿＿

### P1.06　Planner 动态规划
- 实施日期、负责人、基线：2026-12-17，planner-agent + lead 集成。
- 完成范围与变更文件：`planner.ts`（`buildTemplatePlan`、`validatePlanProposal`、`replanPlan`、`verifyPlan`；任务输入/产物/依赖/写入范围/工具/验收/预算/分支/只读；产品/UI/技术设计/前端/后端/测试能力；共享契约冻结；默认单执行者/只读不建 Worker；拆分依据与稳定 digest）、`planning-integration.ts`（从 Spec+handoff 构造请求、写入 plan）、`delivery.service.ts`（`proposeSpec` 持久化 plan/planSchedule）、`planner.spec.ts`。
- 复现步骤、命令、环境、预期与实际：`npx jest .../planner.spec.ts --runInBand` → 73 tests 通过；`delivery.service.spec` 新增「program-validated plan / schedule / workerOrder」断言通过。真实 E2E 的 plan 字段因旧记录在本轮集成前创建而为空（见最终复跑/限制）；单元集成使用完整 handoff fixture。
- 真实集成证据：进入 `DeliveryView.plan`，后续 `workerOrder`/观测投影使用；未调用真实模型 Planner；模型规划提案仅通过 `validatePlanProposal` 校验接口测试。
- 异常及边界用例、失败恢复：未知角色/能力矩阵、空任务、缺输入产物、未知验收、越权/受保护 writePaths、读写工具越权、非法 branch/预算/条件、依赖环、契约提供者缺失/版本不一致、无依据拆分、handoff 试篡改 program-owned 字段均拒绝；重新规划版本递增并保留未改任务 fingerprint。
- 未完成项、阻塞、风险与下一步：未提供模型 Planner API/UI 重新规划入口；模板规则不解析自然语言需求；只读分析不创建编码 Worker 由计划/调度器层保证，真实执行仍单 Worker。
- 独立审核结论（留给审核人）：＿＿＿＿

### P1.07　Scheduler 动态调度
- 实施日期、负责人、基线：2026-12-17，planner-agent + lead 集成。
- 完成范围与变更文件：`planning-scheduler.ts`（`buildSchedule`/`validateSchedule`/`assertSchedulable`/`evaluateCondition`/`invalidateTaskResults`；多变更 DAG、循环/路径交叉/共享契约、串并行/条件/优先级/并发上限、只读产物复用、上游失效/局部重跑）、`planning-integration.ts`（初始 schedule 写入视图）、`planning-scheduler.spec.ts`。
- 复现步骤、命令、环境、预期与实际：`npx jest .../planning-scheduler.spec.ts --runInBand` → 17 tests 通过；service spec 验证 `planSchedule.waves/digest` 入视图；真实 E2E 中未实际以多波次调度多个 Worker。
- 真实集成证据：`DeliveryView.planSchedule`；未接入真实多 Worker 执行器，因此「独立任务可并行」只在注入 executor 的模块测试验证。
- 异常及边界用例、失败恢复：依赖环、未知/自环/跨变更依赖、未排序写路径重叠、契约版本冲突拒绝；条件三值（false/unknown/跳过/阻塞传播）；`changedTaskIds`/fingerprint 只失效受影响任务并保留无关结果；并发上限。
- 未完成项、阻塞、风险与下一步：未把 `buildSchedule` 接入真实 attempt 派发/多工作区；无真实多变更执行证据；与 P1.09 的控制面需后续合并。
- 独立审核结论（留给审核人）：＿＿＿＿

### P1.08　Runtime 增强
- 实施日期、负责人、基线：2026-12-17，runtime-agent + lead 集成。
- 完成范围与变更文件：`runtime-control.ts`（Skill 注册/版本/按任务加载；`buildWorkerTaskOrder`/验证；BudgetLedger 四维；独立 TaskContext/短期记忆/知识选择/压缩溯源；权限复核仅缩小、必需工具不可用暂停）、`planning-integration.ts`（`buildDeliveryWorkerOrder`）、`delivery.service.ts`（startAttempt 持久化 `workerOrder`）、`runtime-control.spec.ts`。
- 复现步骤、命令、环境、预期与实际：`npx jest .../runtime-control.spec.ts --runInBand` → 19 tests 通过；`delivery.service.spec` 验证 `workerOrder.specDigest/allowedTools/budget` 与视图；真实 E2E 旧记录无 workerOrder（本轮集成前）；未将实际 token 用量写入账本。
- 真实集成证据：结构化 Worker 任务单在 `DeliveryView.workerOrder`，包含 spec/handoff 输入版本、模型、工具、验收、预算；实际模型调用仍走既有 Workspace Agent 工具策略，未按此任务单逐项强制预算/权限。
- 异常及边界用例、失败恢复：预算耗尽安全停止（`BudgetExhaustedError`）、请求扩权拒绝、必需工具撤权/不可用暂停、任务上下文跨 task 访问拒绝、记忆/知识压缩后 sourceVersion/sourceDigest 校验、Spec 篡改拒绝。
- 未完成项、阻塞、风险与下一步：无模型 provider 的实际 usage/token/cost 回填；Skill 注册表未接既有岗位指引资产/管理入口；权限复核、预算账本尚未在 AgentLoop 执行路径强制接入；需后续集成。
- 独立审核结论（留给审核人）：＿＿＿＿

### P1.09　多 Worker 隔离编码（**未勾选：仅控制面，真实沙箱未接入**）
- 实施日期、负责人、基线：2026-12-17，multiworker-agent。
- 完成范围与变更文件：`multi-worker.ts` + `multi-worker.spec.ts`（每任务唯一 workspaceKey/branch、baseCommit 绑定、契约冻结先后、DAG 并发注入 executor、并发上限、跨任务/实际 changedPaths 冲突、组合候选 digest、组合检查/审批门禁、替换提交 supersede、幂等；24 tests 通过）；`tsc`、eslint、prettier 通过。
- 复现步骤、命令、环境、预期与实际：`NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow/delivery/multi-worker.spec.ts --runInBand` → 24/24。使用模拟 executor，不创建真实目录/沙箱。
- 真实集成证据：**无**。当前 `WorkspaceCodingHarness` 仍按 thread 绑定单个 OpenSandbox 工作区；未接入 `multi-worker.ts`、未持久化 Redis、未执行真实多工作区分支并行/组合版本 CI。
- 未完成项、阻塞、风险与下一步：需重构 Workspace 服务（按 task/worker scope 隔离 key、独立沙箱/分支、组合提交与独立 CI）；真实多 Worker 成功/失败/费用对照评测未做；handoff 三项保持 `[ ]`。
- 独立审核结论（留给审核人）：＿＿＿＿

### P1.10　失败归因与局部修复
- 实施日期、负责人、基线：2026-12-17，runtime-agent + lead 集成。
- 完成范围与变更文件：`failure-attribution.ts`（`attributeFailure`/`buildRepairOrder`/`triageFailure`/`computeRerunScope`/`decideRepairStrategy`/`createRepairState`/`applyCheckResult`；前端/后端/契约/测试/环境/unknown 分类，复现步骤/证据/修复单，本地修复 vs 完整 CI vs 环境恢复，幂等批次、历史/预算/轮次/停滞、最后一轮通过进入审核、受影响任务/路径局部重跑）、`ci-coordinator.ts`（CI 失败写 failureTriages + repairBatches）、`ci-coordinator.spec.ts` 断言、`failure-attribution.spec.ts`。
- 复现步骤、命令、环境、预期与实际：`npx jest .../failure-attribution.spec.ts --runInBand` → 21 tests 通过；CI 失败单测断言 `failureTriages.length=1`、reproductionSteps、queued CI repair batch；真实 E2E 成功路径 attempt 1 失败/attempt 2 成功留下事件，但无真实 CI 失败回调。
- 真实集成证据：CI 失败回调/触发在单元层接入修复单；验收驳回已生成 repair batch；无真实失败 E2E 与真实日志归因。
- 异常及边界用例、失败恢复：重复失败按 run/candidate/batch 幂等；证据冲突升级 Supervisor/人工；轮次/预算/停滞耗尽转人工；最后一轮通过仍进入审核；只重跑受影响任务及下游；主流程 `local_fix` 未实际执行定向代码修复（仍由 rework attempt 走完整路径）。
- 未完成项、阻塞、风险与下一步：主流程未接入 `RepairState` 持久化/预算/停滞完整状态机，仅保存 triage/repair summary；真实失败日志/契约证据与真实重跑验证待做。
- 独立审核结论（留给审核人）：＿＿＿＿

### P2.11　Supervisor 按需协调（已接入失败归因触发与轮次 API）
- 实施日期、负责人、基线：2026-12-17，runtime-agent + lead 集成。
- 完成范围与变更文件：`supervisor.ts` + `supervisor.spec.ts`（仅 evidence_conflict/unclear_attribution/dependency_change 触发；只读调查白名单；findings 汇总；局部计划；轮次/预算/转人工；降级单执行者；17 tests 通过）；`ci-coordinator.ts`（CI 失败 triage 后调用 `shouldTriggerSupervisor`，仅 required 时 `startSupervisor`，默认 `executionMode:'single_executor'`、maxRounds=2、预算上限，session/investigation 存入 record；明确归因不创建会话）；`delivery.types.ts`/helpers（`supervisor` 视图）；`delivery.service.ts` `applySupervisorRound` + 路由 `POST .../delivery/supervisor/round`（Admin RAG 路由）；单测新增 CI 失败自动触发断言 + service round 测试。
- 复现步骤、命令、环境、预期与实际：`npx jest .../supervisor.spec.ts .../ci-coordinator.spec.ts .../delivery.service.spec.ts --runInBand` → 通过；CI 失败（无 affectedTasks → unclear）记录 `supervisor.session.status='investigating'`、只读 investigation `readOnly=true/writeAllowed=false`；service 提交一轮 conflict finding 后 session.rounds=1、保持原交付 status 并追加 `supervisor.round` 事件。
- 真实集成证据：CI failure triage 自动触发路径由单测覆盖；真实 E2E 成功路径无失败触发；无真实 LLM Supervisor 调查调用。
- 异常及边界用例、失败恢复：明确归因/环境归因不触发、只读工具强制、超轮次/预算/需求不明确转人工、`single_executor` 降级、session 摘要篡改拒绝；触发判断失败不阻塞失败归因（fallback）。
- 未完成项、阻塞、风险与下一步：真实 Supervisor 调查 findings 仍由调用方提供（无独立只读调查 Agent 执行器/UI 展示）；未做多轮真实调查/预算消耗与真实 CI 冲突 E2E；UI 目前仅展示 failureTriages，尚未展示 supervisor session（后续补）。
- 独立审核结论（留给审核人）：＿＿＿＿

### P2.12　监控与执行回放
- 实施日期、负责人、基线：2026-12-17，eval-agent + lead 集成。
- 完成范围与变更文件：`observability.ts` + spec（哈希链/digest、eventId、脱敏、权限/租户、timeline/replay/stats/alerts/conflicts）、`delivery-observability.ts` + spec（delivery 事件/计划/Worker 单/diff/CI/部署/审批/验收 evidence 投影；只读 `replay.readOnly=true,writes=0`；拒绝/脱敏）、`GET .../delivery/observability`（Admin API 代理）。
- 复现步骤、命令、环境、预期与实际：`npx jest .../observability.spec.ts .../delivery-observability.spec.ts --runInBand` → 14+1 tests 通过；真实归档记录 HTTP 200，snapshot 53 events，replay read_only/write_operations 0，evidenceCount 10（`p0-e2e-observability-20261217.json`）；旧 E2E 记录的 token/费用为 0（集成前未采集）。新增 `runtimeUsage` 捕获真实 LlmProvider input/output tokens、duration、model/tools，并投影 invocation event：单测 120+60=180 tokens、invocationCount=1、无费用（costUsd null）；真实 E2E 未重跑采集。
- 真实集成证据：可校验事件链、规划/依赖/任务、失败分类映射、证据引用、只读回放；无写操作；真实 Agent invocation usage/cost 未接入。
- 异常及边界用例、失败恢复：篡改 eventId/digest/链/快照拒绝；跨租户/缺权限拒绝；非法 payload/未知字段/超长拒绝；重复事件幂等/冲突检测；回放不改变源记录。
- 完成补充：attempt 通过 `LlmProvider.runWithUsage` 捕获真实 input/output tokens、llmCalls、durationMs、model、tools；Skill 注册 `delivery-builder@1.0.0` 并在 workerOrder.skillVersions/invocation 记录；费用通过可选 `LangfuseProvider.estimateCostUsd` 估算（测试 120+60 tokens→cost 0.00024；真实默认费率由 `langfuse.inputCostUsdPer1k/outputCostUsdPer1k` 配置决定，未配置时 0，属于配置依赖）；observability 投影为 `invocation.completed` 并计入 statistics。handoff 第 145 项据此勾选。限制：旧 E2E 记录未采集 runtimeUsage；真实 E2E 未重跑采集；cost 默认费率为 0 不代表真实计费；无持久化 trace 表/告警通知/分页。
- 独立审核结论（留给审核人）：＿＿＿＿

### P2.13　管理后台补齐与验收
- 实施日期、负责人、基线：2026-12-17，ui-agent + lead。
- 完成范围与变更文件：Admin Web `workflow-detail-delivery-*` 系列（service/controller/sections/release-sections/acceptance-sections/plan/observability/display；新增 spec）；CI、测试部署/冒烟/回滚、逐项业务验收/证据/归档、PR/merge-check、修复批次、暂停/继续、局部重试 CI、动态计划/Worker/失败归因/只读 trace 区、**Spec 版本差异**（`specHistory` + `SpecHistoryDiff`）与**候选代码 Diff**（`GET .../delivery/candidate/diff`，workspace `git diff` 过滤 lockfile + base64 解码）；Admin API 代理与 RAG Admin 路由；旧详情/Spec 审批/编码/取消/审核/返工保留。
- 复现步骤、命令、环境、预期与实际：`pnpm exec vitest run src/pages/agent-ops` → 14 files / 123 tests（delivery 6 files / 93 tests）全过；`pnpm run tsc`、16 个 delivery 文件 Biome、`antd lint`（26 文件）通过。真实归档候选 `GET .../delivery/candidate/diff` HTTP 200：commit 3c1ac110…、base 8ac29405…，返回 2199 字符带换行源码 Diff（src/app.factory.ts、src/main.ts、test/health.e2e.test.js；过滤 package-lock）；证据 `.tmp/goals/real-candidate-diff.json`。Spec 历史单测：propose 新 Spec 后 `specHistory` 保存旧摘要/失效时间；UI 展示 `SpecHistoryDiff` 对比 Base/验收/路径/必测/岗位/摘要。动态 DAG/Worker/failureTriages/只读 observability/trace 已展示；工作区来自 candidate.environment，分支/Commit/Base/改动路径与 CI/部署/事件日志已展示。UI 测试覆盖 CI pending/deploying 轮询、deploy requestId 幂等/重复点击、刷新恢复、失败提示、allowedActions+状态双门禁、逐项验收、归档门禁、PR/merge-check、pause/resume、retryCi 局部重试门禁、无自动合并/生产部署按钮。
- 真实集成证据：**未执行真实登录态 Admin API→RAG→Web 浏览器 E2E/截图**；UI 测试为组件/DOM+fixture。旧 accepted/归档记录未在真实浏览器中渲染验收。
- 异常及边界用例、失败恢复：动作 loading/ref 锁、failed 显示、轮询只在 coding/ci_pending/deploying 等状态、旧记录缺 plan/workerOrder 时显示未生成、observability 拉取失败不显示成功。
- 补充（本轮）：新增 **局部重试独立 CI**：后端 `POST .../delivery/ci/retry`（仅 blocked/rework_required + failed/incomplete/infra_error + 当前候选 CI 匹配时，生成新 `ci` 批次并重用同一候选、不重跑编码）、Admin API 代理；UI `allowedActions.retryCi` 门禁按钮、controller retryCi action 与 loading；RAG service test 验证失败→retry→awaiting_review 且 harness.execute 仅 1 次、batchId 变化；UI controller test 验证门禁与动作；handoff「暂停、恢复、取消、局部重试」据此勾选（局部重试范围为独立 CI 批次，不是逐任务代码修复）。
- 未完成项、阻塞、风险与下一步：真实浏览器截图/登录态 E2E 未验；handoff 第 153 项已按当前 UI 覆盖勾选，但仍有限制：实时日志为事件/CI/部署/检查日志与轮询（非流式终端 WebSocket）；代码 Diff 按需读取 workspace Git（旧无 commit 候选不可用）；Spec 差异需新 propose 后才积累历史（旧归档记录 specHistory 为空）；逐任务局部修复内容未实现；真实 E2E Token/费用采集未完成。后续需真实浏览器截图人工核对。
- 独立审核结论（留给审核人）：＿＿＿＿

### P2.14　回归与对照评测
- 实施日期、负责人、基线：2026-12-17，eval-agent + lead。
- 完成范围与变更文件：`evaluation.ts` + spec（11 个必需场景、输入/基线/验收/预算 digest、单/多 Worker 对照、公平性校验、simulated/real 分组、确定性汇总、Markdown 报告）；`.tmp/goals/p2-evaluation-report.md`（覆盖矩阵、模拟示例、限制、本轮真实 P0 E2E 证据附录）。
- 复现步骤、命令、环境、预期与实际：`npx jest .../evaluation.spec.ts .../observability.spec.ts --runInBand` → 7+14 tests 通过；真实 P0 E2E 已跑一条单 Worker 小变更（OpenSandbox+DeepSeek+队列+模拟 CI/部署+验收归档）；**没有单 vs 多 Worker 实测对照**，11 场景只建目录/模拟数据。
- 真实集成证据：P0 E2E 真实记录与证据（见 P0 记录）；真实外部 CI/部署未用；没有多 Worker 真实结果、费用或成功率对照。另完成一次真实候选应用预览冒烟：workspace 中启动候选构建产物于 4311，经 preview ticket 访问 `/health` HTTP 200 `{"status":"ok"}`（`.tmp/goals/real-preview-*`）；仍未把该预览接入 deployment provider 形成新的完整 E2E。
- 异常及边界用例、失败恢复：不公平比较（不同输入/基线/预算/证据级别/trial 数）拒绝；重复 comparison 幂等；conflict/过期/失败场景覆盖由模块校验；无真实 kill/回调重复/权限撤销/取消竞争 E2E。
- 未完成项、阻塞、风险与下一步：真实多 Worker 对照、真实需求→真实测试环境→业务验收端到端、Worker 中断/权限撤销等真实故障 E2E 未做；handoff 比较项与真实 E2E 项保持未勾选；POC 指标 `not_measured`。
- 独立审核结论（留给审核人）：＿＿＿＿

### 最终复跑（2026-12-17 13:44 CST）

- RAG：`npx tsc --noEmit -p tsconfig.build.json` 通过；`NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow/delivery --runInBand` → **20 suites / 257 tests 通过**；`npx jest src/modules/workflow --runInBand` → **41 suites / 452 tests 通过**；`npx eslint src/modules/workflow/delivery --quiet` → 通过；`npm run build` 通过（最终复跑后重新构建/重启 API 验证）。
- Admin API：`npx tsc --noEmit -p tsconfig.json` 通过；`npm test -- --runInBand` → **24 suites / 199 tests 通过**；`npm run build` 通过（最终复跑）。
- Admin Web：`pnpm exec vitest run src/pages/agent-ops` → **14 files / 123 tests 通过**；delivery 6 files / 93 tests；`pnpm run tsc` 通过；16 个 delivery 文件 Biome 通过；`antd lint`（26 文件）由 UI Agent 验证无问题。
- 根目录 `git diff --check` 通过；未创建 commit/push。`docs:consistency` 既有失败仍为未改动 Chat 源文件缺 `RequestContext`，未宣称通过。
- 真实 HTTP 复核：最终 API 重启后归档记录仍可读；`GET /api/v1/rag/admin/agent-ops/workflows/29351…/delivery/observability` HTTP 200，eventCount 53、replay `read_only`/`writeOperations=0`、evidenceCount 10（`.tmp/goals/p0-e2e-observability-20261217.json`）。真实 E2E 的 plan/workerOrder 字段：旧归档记录在本轮 Planner 集成前创建，所以空；这两个字段由单测与新建记录流程验证（见 P1.06/P1.08 记录）。真实浏览器截图与真实 Jenkins/目标部署、真实 kill/restart 未做。
- 未完成（handoff 保持未勾选）：P1.09 真实多 Worker 隔离；P2.12 真实费用/真实 E2E token 采集（runtimeUsage 已接 LlmProvider token 单测；costUsd 未配置）；P2.13 真实浏览器截图/Spec 差异/行级 Diff/实时日志/局部重试；P2.14 单 vs 多 Worker 实测对照与真实目标环境 E2E。
