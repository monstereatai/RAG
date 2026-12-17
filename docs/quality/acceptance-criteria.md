# 数字工程师 V1 验收标准

> 状态：2026-12-17 已本地验证。除单测/构建外，已通过本机 Docker 的 OpenSandbox + DeepSeek + Redis/PostgreSQL + RAG Admin HTTP 跑通一次真实交付闭环；Git PR/CI/部署、多实例并发、Git 仓库来源与 POC 指标仍 blocked/not_run，详见 §9。
> 范围：V1 产研工作流上新增的 delivery 控制面、Spec/审批、Workspace 编码适配、本地检查、人工 Review、Admin 接入。
> 判定原则：只有真实执行输出才能证明通过；mock/单测不能替代真实沙箱、真实 Redis/Git/CI 或 POC 验收。验证结果回写见 §9。

## 1. 验收状态口径

- **本轮已实现**：代码已落在本轮工作区，可由本地 mock/单测/控制器测试验证；本轮实测结果见 §9。
- **本轮真实 E2E（单任务）**：用本机 Docker 启动 PostgreSQL/Redis/OpenSandbox 与 RAG API，使用 DeepSeek 在真实隔离工作区完成一次 artifact 来源的后端健康检查改造，真实执行 build/lint/test 并人工 Review 为 `accepted`；不是生产部署或 POC 评测。
- **接口待环境**：接口/复用能力存在，但真实执行依赖 OpenSandbox、Redis、PostgreSQL、Git 仓库/凭证、CI、真实模型或目标测试项目；本轮未联调，不算验收。
- **未实现**：本轮没有实现，不能以 V1 基础或 mock 冒充。
- 所有"未执行/不可用"必须在验证记录写 `blocked`/`not_run`，不得汇总成成功。

## 2. 方案 §16 "第一版必须交付功能清单" 映射

### 16.1 平台能力

| 清单项 | 状态 | 本轮证据 / 边界 |
| --- | --- | --- |
| 项目和仓库接入 | 接口待环境 | Git Provider 只读列举/解析与既有 Workspace 仓库来源可复用；Spec 支持 `repository` / `artifact` source；无项目/仓库新实体，无真实仓库联调 |
| Agent 岗位注册 | 未实现 | V1 六岗位为静态配置；既有 `EnterpriseAgentRegistry` 未接入；本轮无岗位注册 API |
| Agent 角色配置版本管理 | 未实现 | handoff/Spec sources 记录已审批 `promptVersion` 与 `instructionDigest`；没有角色配置版本管理 |
| Skills 版本管理 | 未实现 | `runtimeProfile` 仅给出 skills 名称；无注册/版本/灰度 |
| 研发任务创建和状态管理 | 本轮已实现 | 独立 delivery 状态机与 API（`delivery.types.ts`、`delivery.service.ts`）；沿用 V1 thread，不新建 `engineering_task` 表，不改 V1 status |
| Harness Adapter | 本轮已实现（本地适配 + 一次真实 E2E） | `CodingHarness` + `WorkspaceCodingHarness` 复用 Workspace/AgentLoop，已在真实 OpenSandbox + DeepSeek 完成一次 artifact 来源交付；OpenHands/OpenCode 接入 = Proposed/待 POC |
| Sandbox 创建、销毁和资源限制 | 本轮部分通过 | 真实 E2E 已创建隔离工作区、执行命令、运行检查并保留工作区；销毁/资源上限/出网限制未专项验证，delivery 未自动调用 destroy |
| Git 分支创建和 PR/MR 创建 | 未实现 | 既有 Workspace 手工分支 push 未接入 delivery；无 commit/PR/MR；候选 `revision` 为文件清单 SHA |
| 任务事件流 | 本轮已实现（轮询） | `DeliveryView.events`（≤200 条）可供页面查询；无 SSE/独立事件流/数据库事件表 |
| 执行日志和产物查看 | 本轮已实现（局部） | `checks[].output`（≤4000 字符）、失败原因、事件在 `DeliveryView`，Admin Web 只读展示；无独立日志 Artifact/ZIP/完整执行日志 |
| 模型调用和成本记录 | 未实现 | 本轮 delivery 未记录模型标识、token、费用；现有 Agent Run 用量不在 delivery 路径 |
| 人工审批 | 本轮已实现 | Spec 审批（approve/rejected）与候选 Review（approved/rejected）；记录 actor/时间/摘要；无四眼/多级审批 |
| 质量门禁 | 本轮已实现（本地检查 + 真实 E2E） | `assessCandidate` + 服务端 `lint/test/build` 报告 + 必须人工 Review；真实 E2E 三项检查 passed 后人工批准 `accepted`；非外部 CI，不能替代独立验收 |
| 审计日志 | 本轮已实现（局部） | `DeliveryRecord.events`（≤200）含 spec/candidate/check/review/cancel/失败；AgentLoop 会写 `agent_runtime_events` 的 `agent.loop.*`；无 append-only DB 审计，delivery 事件未单独进 runtime events |

### 16.2 前端数字工程师

| 清单项 | 状态 | 本轮证据 / 边界 |
| --- | --- | --- |
| 自动识别 Vue/React 项目 | 未实现 | 仓库无 Vue/React POC 项目（`preview-runner` 的 Vue 依赖只是预览器）；无框架识别 |
| 读取项目规范和组件库 | 未实现 | 可复用 RAG 项目上下文/组件清单，但未接入检测或验证 |
| 读取 OpenAPI 契约 | 未实现 | 见 ADR-0004；无 OpenAPI 读取/冻结 |
| 修改页面和组件 | 接口待环境 | Workspace Agent 可按 `writePaths` 编辑代码；无 Vue/React 真实任务与真实环境验收 |
| 运行 Lint、类型检查、单测和构建 | 本轮已实现（NestJS 样品真实验证） | `requiredChecks` 支持 `lint/test/build`，真实 E2E 在隔离工作区中构建、类型检查、`node --test` 均 passed；无独立 `typecheck` 枚举，Vue/React/Java 未验 |
| 运行 Playwright 关键流程 | 未实现 | 未接入 Playwright/浏览器 E2E |
| 输出页面截图和测试证据 | 未实现 | 无截图/页面产物；只有 checks 文本与摘要 |

### 16.3 后端数字工程师

| 清单项 | 状态 | 本轮证据 / 边界 |
| --- | --- | --- |
| 自动识别 Java/Maven/Gradle 项目 | 未实现 | 仓库无 Java 目标项目与识别逻辑 |
| 读取 Spring Boot 工程规范 | 未实现 | 无对应模板/规范接入 |
| 读取 OpenAPI 和数据模型 | 未实现 | 无 OpenAPI/数据模型读取 |
| 实现 Controller/Service/Repository 等代码 | 未实现 | 仅有通用 TypeScript Workspace 编码路径；没有 Java POC |
| 生成数据库迁移脚本 | 未实现 | 不生成 migration；本轮也不改 DB schema |
| 运行 JUnit/Mockito 测试 | 未实现 | 未接入 Java 测试工具链 |
| 使用 Testcontainers 验证关键集成场景 | 未实现 | 未接入 |
| 运行 API 测试和静态扫描 | 未实现 | 未接入 REST Assured/静态扫描；仅通用 `lint/test/build` 抽象 |

### 16.4 测试数字工程师

| 清单项 | 状态 | 本轮证据 / 边界 |
| --- | --- | --- |
| 独立读取需求和验收标准 | 未实现 | V1 有 QA 岗位与 acceptanceSchema 基础，但 delivery 没有独立测试 Agent |
| 生成测试计划和场景 | 未实现 | V1 QA 岗位可产出验收 schema；未接交付阶段测试计划 |
| 生成前端单测/组件测试 | 未实现 | 无 |
| 生成 Java 单元和集成测试 | 未实现 | 无 Java 目标/工具链 |
| 生成 API 测试 | 未实现 | 无 |
| 生成 Playwright E2E 测试 | 未实现 | 无 |
| 分析失败日志 | 未实现 | 仅保存 checks 输出/失败原因；无独立日志分析 Agent |
| 形成缺陷报告 | 未实现 | 无 |
| 复测修复结果 | 本轮已实现（局部） | 返工后重跑同一 Spec 的本地必测检查；不是独立回归套件/QA 复测 |
| 输出带证据的质量报告 | 本轮已实现（局部） | `DeliveryView.checks/checkDecision/review` 可查；没有独立可归档质量报告 Artifact |

> 注：V1 既有 QA 岗位、`ProductionTestAgentService`、CodingTask QA 检查可作为后续复用基础，但不计作本轮 §16.4 已交付能力。

## 3. 建议验证命令

以下命令为本轮实际执行过的本地定向验证（结果见 §9）。真实 E2E 使用本机 Docker + DeepSeek，证据见 §9；Git 仓库来源/PR/CI、多实例并发、Admin Web 真实登录态 E2E 仍未执行。

```bash
# 差异与空白检查
git diff --check

# RAG API：类型检查、delivery 定向单测、全部 workflow 回归、定向 lint
cd apps/rag-api
npx tsc --noEmit -p tsconfig.build.json
NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow/delivery --runInBand
NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow --runInBand
npx eslint src/modules/workflow/delivery
npm run build

# Admin API：交付代理与 RAG client 定向单测
cd ../../apps/admin-api
npm test -- --runInBand src/modules/agent-ops/agent-ops.delivery.controller.spec.ts src/modules/rag-client/rag-client-workflow-delivery.service.spec.ts
npm run build

# Admin Web：交付 UI 定向 Vitest 与类型检查
cd ../admin-web
npx vitest run src/pages/agent-ops/workflow-detail/workflow-detail-delivery-sections.spec.tsx src/pages/agent-ops/workflow-detail/workflow-detail-delivery-controller.spec.tsx
npm run tsc
```

**真实环境专项执行情况（2026-12-17）**：已启动 Docker Desktop、`rag-dev-postgres`、`rag-dev-redis`、`rag-dev-opensandbox`，运行 RAG API 并用 service token 调 RAG Admin HTTP。真实 E2E 覆盖：existing completed workflow → GET delivery → POST Spec → approve → start → 隔离工作区 → DeepSeek 编码 → 真实 diff → build/lint/test → awaiting_review → review → accepted；API 重启后 delivery 状态仍可读（Redis 持久化）。未做：真实 Git 仓库来源 clone/baseCommit、Admin API→RAG 代理经真实 HTTP、Admin Web 真实登录态浏览器操作、多实例并发/崩溃自动恢复、销毁/资源上限验证。证据见 §9 与 `.tmp/goals/e2e-accepted-view-20261217.json`（临时、不入 Git）。

## 4. 验收场景清单

以下为**必须验证的验收场景**。本地纯函数/服务/接口/组件单测的覆盖证据见 §9 与对应 spec；复选框保持未勾选，表示尚无完整真实环境验收（真实沙箱/Redis/Git/HTTP）。文中 `→` 表示期望状态；"拒绝/409"等表示必须返回的错误。

### 正常路径

- [ ] **N1 入口**：拥有 frontend/backend 的 completed 工作流 → `GET delivery` 为 `awaiting_spec`；product-only → `not_applicable`；未完成 → `not_started`。
- [ ] **N2 正常闭环**：有效 scope → `POST spec` 得不可变摘要（`spec_pending`）→ `spec/approve approved` → `spec_approved` → `coding/start` → `coding` → 检查全通过 → `awaiting_review`，candidate 绑定 `specDigest`，changedPaths 在 `writePaths` 内 → `review approved` → `accepted`。事件含 `spec.proposed/spec.approved/coding.started/candidate.registered/checks.completed/review.approved`，记录 actor。
- [ ] **N3 返工**：Review 驳回必须带原因 → `rework_required`；`rework` 带反馈启动 attempt 2（`attempt.current=2`）；再次失败/驳回后 → `blocked`；历史 candidates 保留且被 `superseded`；`startCoding` 被拒。
- [ ] **N4 完整性**：未审批 Spec 不能 start；`accepted` 后取消返回 409；`accepted` 不改变 V1 workflow status，`test_deploy` 为 `not_available`。
- [ ] **N5 前端**：只有 `allowedActions` 为 true 的操作可用；页面显示"本地工作区检查，不代表外部 CI；人工审核通过不代表合并或部署"；无合并/部署/生产发布按钮；`coding` 时轮询 `GET delivery`。

### 异常与边界

- [ ] **A1 输入校验**：空/重复/超长 scope；`../`、绝对路径、受保护路径（`.env`、`package.json`、锁文件、`.git`、`.github/workflows`）；未知 acceptanceId；非 `lint/test/build` 的 requiredChecks；非法 source → 400，且不调用 harness。
- [ ] **A2 handoff/摘要**：未 completion 或未全部批准的 handoff 不能建 Spec；篡改 handoff contentHash 拒绝；批准错 digest、旧 digest → 409；Spec 摘要变化后旧审批不可用。
- [ ] **A3 harness 失败**：taskId/specDigest 不符、无 revision/commit、changedPaths 为空或越界/受保护、重复 changedPaths、检查结果缺失 → 不登记有效 candidate；状态 `rework_required`（attempt 未用尽）或 `blocked`；错误有可读原因。
- [ ] **A4 检查门禁**：缺必测/重复/旧 candidate/旧 batch/错 environment/evidenceId 为空 → `incomplete`；`skipped` → `incomplete`；`failed` → `triage`；`infra_error` → `recover_environment`；全通过只能 `awaiting_review`，不得自动 `accepted`。
- [ ] **A5 用尽与终态**：attempt ≥2 后再次 start/rework 拒绝；`accepted` 取消 409；`blocked` 达上限不能 start；`stale` 下除重新提出 Spec 外的写操作 409。
- [ ] **A6 未知/错误语义**：未配置 Harness → 503（需校准是否落 `blocked`）；并发冲突 → 409；status 非法迁移 → 409。

### 权限与隔离

- [ ] **P1 身份**：未登录 401；非 owner/跨租户 403/404；Admin 缺 `admin:qa-ops:read/write` 拒绝；审批/Review actor 是认证身份，不能由请求体伪造。
- [ ] **P2 撤权**：已有 delivery 记录时 owner 失权/项目访问撤销 → 后续 GET/写操作不得返回交付内容或推进；重复审批重查当前访问。
- [ ] **P3 写边界**：实际 `changedPaths` 必须全部在 `writePaths` 内；受保护文件被改/空变更/越界立即失败；`allowedTools` 声明与真实工具边界需核对（见威胁模型 T03）。
- [ ] **P4 不越权发布**：不存在自动 commit/push/PR/merge/deploy 路径；`accepted` 仅是人工审核结果；没有生产凭证访问。
- [ ] **P5 旧授权收缩**：旧 checkpoint/插件被停用或撤权后，`currentTools` 不重新授予权限；岗位工具 blocked/failed → 暂停/失败，不产出可审批结果。

### 幂等与重放

- [ ] **I1 Spec 审批**：重复提交同一 `digest + decision` 返回当前视图；切换决定 → 409；旧 digest/旧 revision 重放 → 409。
- [ ] **I2 Review**：同 candidate 同 decision 重复提交幂等；不同 decision → 409；旧 candidateDigest → 409；重复 `coding/start`（coding 中）不重复执行 harness。
- [ ] **I3 启动幂等**：同 `requestId` + 同参数重复请求不重复执行并返回当前视图；同 `requestId` 不同 `specDigest`/`feedback` → 409；`coding` 中重复 start 返回当前视图；`rework` 接受可选 `requestId` 并绑定 `specDigest|feedback` 哈希（由 `delivery.service.spec.ts` 覆盖同参幂等，UI 复跑时也可传入）。
- [ ] **I4 重放**：stale 后旧审批/旧候选不可复用；已 accepted 的 review 不能再次触发状态迁移；重复取消幂等。
- [ ] **I5 并发**：同 thread 并发 approve/review/start 仅一次成功推进，其他请求得到当前/409；真实 Redis 多实例行为待环境。

### 取消与恢复

- [ ] **C1 执行中取消**：`coding` 时 cancel → 状态 `cancelled`、错误含原因、触发 AbortSignal 与 `harness.cancel`；后台稍后返回结果/错误不覆盖 cancelled，不登记 candidate；取消后重复 cancel 幂等。
- [ ] **C2 非执行态取消**：`spec_pending/spec_approved/awaiting_review/rework_required` 可取消（按服务端实现；UI allowedActions 需核对 `spec_rejected`）；`accepted` 409；无记录返回当前视图。
- [ ] **C3 恢复边界**：当前 attempt 在 API 进程内异步执行，**重启/崩溃不会自动恢复**；崩溃后停在 `coding` 时 `startCoding` 只返回当前视图，没有重置/接管接口；可验证 `blocked/cancelled/rework_required` 在 attempt 未用尽时手动 `startCoding` 能重新开始；不能宣称已验证自动续跑。自动恢复与跨进程取消为已知缺口（待队列化/后续变更）。
- [ ] **R1 失败后重试**：编码异常 → 有剩余 attempt 则 `rework_required`；无剩余 → `blocked`；`infra_error` 检查只走 `recover_environment` 分类，当前没有独立环境恢复/自动重试。
- [ ] **R2 stale 恢复**：V1 handoff 变化后 GET → stale；旧审批/旧候选/旧尝试不能推进；重新 `proposeSpec` 重新审批后可继续；旧 candidates 保留为历史。
- [ ] **R3 V1 不受影响**：delivery 失败/取消/重试不回写 V1 workflow status、checkpoint、审批、Run；旧接口仍可用。

### 旧 checkpoint 与兼容

- [ ] **L1 V1 旧路径**：`workflowVersion=1` 的旧 executeBatch checkpoint 仍能完成；v2/v3 串并行与审批/修订/取消/恢复用例不回归。
- [ ] **L2 旧字段**：旧 checkpoint 缺 `reviewStatus`/新字段读取不崩；`roleContext` 对已完成依赖兼容；旧 `WorkflowView.delivery` 字段仍存在但不阻断；旧 lowCodeSchemas 缺失兼容。
- [ ] **L3 旧授权**：旧 checkpoint 的 pluginTools 不能重新获得被撤权工具；`currentTools` 只收缩。
- [ ] **L4 无迁移**：无新增必填 DB 字段/schema/migration；delivery 记录缺失时 GET 正常返回未开始/等待 Spec 视图。

## 5. 指标口径（方案 §14）

**本轮不采集真实 POC 指标**：没有真实模型、真实任务集或目标环境，以下均不得填写为实测值。

| 方案指标 | 定义（方案 §14.1） | 本轮数据状态 |
| --- | --- | --- |
| 任务完成率 | 达到验收条件任务数 / 总任务数 | 未采集（无 POC 任务集） |
| PR 接受率 | 无重大返工或被接受的 PR 数 / 提交 PR 数 | 不适用/未采集（无 PR） |
| CI 通过率 | 首次或最终 CI 通过任务数 / 总任务数 | 未采集（本地检查非外部 CI） |
| 缺陷逃逸率 | 合并后发现的 AI 引入缺陷数 / 已交付任务数 | 未采集（未合并） |
| 人工返工时间 | 人工修复 Agent 产出耗时 | 未采集 |
| 任务周期 | 任务启动到可审核 PR 的时间 | 未采集 |
| 单任务成本 | 模型费用 + Sandbox + 平台资源 | 未采集（无成本记录） |
| 复现率 | 相同上下文和版本下可复现结果比例 | 未采集 |
| 安全违规数 | 越权访问、Secret 泄露、未授权操作次数 | 未采集 |

**本轮可验证的控制面指标（只作本地质量门，不等于 POC 指标）**：状态迁移/门禁测试覆盖与通过数；Spec/Candidate/Check 摘要一致性；stale/旧摘要拒绝次数；重复请求不重复推进；attempt 上限约束；取消后无 candidate；旧 checkpoint 回归通过。本轮实际测试统计见 §9；真实 POC 指标未采集。

**方案 §14.2 POC 通过条件（当前均未具备/未执行）**：至少 1 个 Vue 任务、1 个 React 任务、2 个 Java/Spring Boot 任务、1 个前后端协同任务、1 个独立测试 Agent 发现缺陷任务；每个任务独立分支/工作区；所有任务可追踪到执行日志、Diff 与测试结果；生产凭证不可读；生产部署/受保护分支不能被 Agent 自动执行；Harness Adapter 不向业务暴露底层对象。**本轮只完成控制面与接口，不能宣称 POC 通过。**

## 6. 与 §16 清单的差距汇总

- 已实现的控制面能力集中在 §16.1 的 delivery 状态/审批/本地质量门/事件与 §16.4 的返工复测；§16.2/§16.3 专业化能力、§16.1 的 Git/PR/Sandbox/Registry/成本/审计表均未实现或待环境。
- 若下一阶段进入 POC，进入条件：真实环境恢复 + 真实 Git 仓库/模型 + 至少 3–5 个 Java/Vue/React 任务 + 独立 CI 与测试计划；详见 [实施计划](../implementation/roadmap.md)。

## 7. 未验证范围（不得写为通过）

- **已跑但不是生产验收**：单任务真实 E2E 已跑（OpenSandbox 创建/编码/检查、DeepSeek、Redis/PG、RAG Admin HTTP、重启后状态读取）；不覆盖生产部署、多租户/多实例并发、资源上限与清理回收、崩溃恢复。
- **未验证**：真实 Git 仓库来源与 `baseCommit`、Git commit/PR/MR、外部 CI 与测试环境部署；真实 Admin API→RAG 代理与 Admin Web 登录态浏览器操作；真实 JWT/IAM/跨租户/项目编辑者审批；多实例 Redis 锁与并发；Agent 取消/超时的真实清理；故障注入；Vue/React/Java 专业化和任何 POC 指标。
- Prompt Injection/越界/凭据等安全测试未执行；见 [威胁模型](../security/threat-model.md) 的未验证清单。

## 8. 已确认的实现边界（已校准）

1. **未配置 Harness**：`startCoding`/`rework` 在读取上下文后、启动 attempt 前直接抛 503，不改 delivery 状态；已批准的 Spec 仍可稍后重试。状态落 `blocked/rework_required` 只发生在已启动 attempt 的失败路径。
2. **取消入口**：`allowedActions.cancel` 在 `spec_rejected` 为 false，此时 UI 显示“重新提出 Spec”而不是取消；服务端对未被 accepted/stale/cancelled 的已存在记录仍可取消，用于 API 级恢复。
3. **两个 delivery 字段并存**：V1 `WorkflowStatus.delivery` 保留早期静态计划投影（`awaiting_spec/not_started/not_applicable`），不是交付状态机；权威状态只来自 `GET .../delivery` 的 `DeliveryView`，Admin Web 只读该接口。
4. **崩溃/重启恢复**：attempt 在当前 API 进程内异步执行，未入 BullMQ/Outbox；重启后可能停在 `coding`。当前无自动接管：操作者需先调用 `cancel`，再用未用尽的 attempt 调用 `startCoding`，不会自动续跑 AgentLoop 检查点。已观察 Redis 中的 delivery 记录跨 API 重启可读，但未验证执行中断自动恢复。
5. **`CodingTask.allowedTools`**：是声明字段，默认 `WorkspaceCodingHarness` 未逐项比较；实际命令边界沿用既有 Workspace Agent/AgentLoop 工具策略；真实 E2E 中的命令执行走该既有边界。
6. **`baseCommit`**：repository 来源要求与隔离工作区 `git rev-parse HEAD` 精确一致，不支持任意旧 commit checkout；artifact 来源不校验 HEAD（真实 E2E 为 artifact 来源）。DTO 仅要求非空 ≤128，SHA 合法性由实际工作区比对兜底。
7. **验收 ID**：若已审批 `acceptanceSchema` 提供 `checks[].id`，Spec 的 `acceptanceIds` 必须来自该集合；无验收 Schema 时允许任意非空。`DeliveryView.availableAcceptanceIds` 返回可用值，UI 表单已预填/提示。
8. **审核分离**：同一 workflow owner 可提出 Spec、批准 Spec 并完成 Review，没有四眼/双人审批角色；actor 与 digest 记录在审批/Review/事件中。企业多角色审批属于后续权限模型变更。
9. **执行岗位**：多岗位工作流通过 `scope.role` 选择本次执行岗位，Spec 记录 `executorRole`；缺省取首个编码岗位（前端优先）。这修复了 backend artifact 被默认前端岗位启动时无法匹配的问题。一次仍只运行一个岗位，未做前后端并行。
10. **锁文件与依赖安装**：`package.json`、`.npmrc`、`.env*`、`.git`、CI workflow 等仍是受保护路径。`package-lock.json`/`pnpm-lock.yaml`/`yarn.lock` 只有在 Spec 的 `writePaths` 中显式批准时才可作为变更；真实 `npm install` 会生成 lockfile，E2E 已将其显式纳入范围。未显式列入时仍被 out-of-scope 拒绝。
11. **模型兼容**：真实 DeepSeek `jsonMode` 曾返回带 `type` 字段而非 `action`、并在 JSON 前后附加说明文字；工作区 Agent 现接受 `action|type` 别名并从说明文字中提取第一个完整 JSON 对象，仍严格校验允许的动作值。该兼容逻辑有定向测试并在 E2E 中生效。
12. **文件计数**：`readWorkspaceSnapshot` 现先忽略 `node_modules`/`.git`/生成的 `dist` 再计算文件配额，避免真实 `npm install` 因目录项数量误报 “too many files”；该修复由真实 E2E 暴露，现有工作区/交付回归通过。

## 9. 验证结果（2026-12-17 本地实测）

除另行标注外，以下为本机定向测试/构建；真实 E2E 使用 Docker Desktop、本地 PostgreSQL 16、Redis、OpenSandbox Server 1.1.0 与 DeepSeek，**仍不是生产验收或 POC 评测**。

| 检查 | 命令/范围 | 实测结果 | 证据/限制 |
| --- | --- | --- | --- |
| **真实 E2E：OpenSandbox + DeepSeek + Redis/PG + RAG Admin HTTP** | 既有 completed workflow `29351dcf-84e4-45ef-b9a0-42868733f68e`，artifact 来源，执行岗位 `backend` | **通过至 `accepted`**：Spec digest `7b3f5f9b…` → approve → coding → `awaiting_review` → review approved；候选 digest `b7e7c4ed…`、revision `5cb56cdb…`、changedPaths `package-lock.json / src/bootstrap.ts / src/main.ts / test/health.test.js`；build/lint/test 均 `passed`；reviewId `f8e34f9c…` | 真实隔离工作区与真实命令/模型；RAG Admin HTTP 直连，非 Admin API→RAG 代理或浏览器登录态；无 Git 仓库/PR/CI；记录存 Redis `production:delivery:<threadId>`，证据在 `.tmp/goals/e2e-accepted-view-20261217.json`（临时、不入 Git）。调试期间的 429/兼容失败事件保留在记录中，最终 clean Spec 在 attempt 1 成功。 |
| E2E 暴露并修复 | executorRole、模型 JSON 包装/type 别名、node_modules 文件计数、显式 lockfile scope | 均修复并由 `runtime`/`workspace-agent`/`workspace` 定向测试及真实 E2E 复验 | 只验证了 artifact 来源、单个 backend 岗位；Git 来源未验 |
| RAG TypeScript | `cd apps/rag-api && npx tsc --noEmit -p tsconfig.build.json` | 通过（exit 0） | 最终复跑 |
| RAG delivery 定向 | `NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow/delivery --runInBand` | 4 suites / 33 tests 通过 | `runtime`、`workflow`、`delivery.service`、`workspace-coding-harness` |
| RAG workflow 回归 | `NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/workflow --runInBand` | 25 suites / 226 tests 通过 | 含旧 checkpoint、审批/修订/取消/并行、工作区与交付测试；新增工作区 Agent 响应兼容测试 1 项 |
| RAG Agent Ops admin | `NODE_OPTIONS=--experimental-vm-modules npx jest src/modules/agent-ops-admin --runInBand` | 2 suites / 20 tests 通过 | 原 18 项 + delivery 路由 2 项 |
| RAG build | `npm run build` | 通过 | Nest build；真实 E2E 已以构建产物启动 API |
| RAG 新文件 lint / diff | `npx eslint src/modules/workflow/delivery`；`git diff --check` | delivery 目录 0 error / 0 warning；diff check 通过 | 既有被改旧文件另有存量 Prettier/unsafe 问题；工作区 Agent 本轮新增行 lint 已清，`production-project-workspace.service.ts` 有 1 处既有 unnecessary assertion 未改 |
| Admin API 定向 | 交付 controller/rag-client/circuit-breaker + 既有 agent-ops/rag-client 相关 5 suites | 5 suites / 85 tests 通过 | 含代理、权限/owner 映射、15s/65s 超时预算回归；非真实 HTTP 代理联调 |
| Admin API build | `npm run build` | 通过 | `tsc -p tsconfig.json` |
| Admin Web 定向 | 5 files（delivery 3 + workspace controller + workflow panel） | 30 tests 通过 | 交付 22 项 + 既有 8 项 |
| Admin Web TypeScript / 检查 | `pnpm run tsc`；目标 8 文件 `biome check` | 通过 | 全项目无 TS 错误；Biome 无修复项 |
| 交付区 UI 截图 | 1360×900，fullPage `awaiting_review` / `rework_required` | 人工检查通过；`pageErrors=[]`；无合并/部署按钮 | 临时 Vite+Playwright mock controller 夹具，**不是**真实 API/浏览器 E2E；截图在 `.tmp/goals/screenshots/` |
| 文档一致性 | 文档相对链接/表格复核；`npm run docs:consistency` | 新增文档链接/表格通过；脚本退出非 0：既有 `chat-orchestration-doc: source missing RequestContext` | 失败位于未改动 Chat 链路；不宣称 `docs:consistency` 通过 |
| Git 仓库来源 / PR / CI / 测试部署 | 目标环境专项 | **not_run / blocked** | 无 Git token；未实现 PR/MR、外部 CI 回调、测试部署；真实 E2E 为 artifact 来源 |
| 多实例并发、崩溃恢复、销毁与资源上限 | 目标环境专项 | **not_run / blocked** | 单实例 API；未做故障注入、自动恢复、销毁或资源极限验收 |
| POC 任务集/指标 | 方案 §14 | **not_measured** | 无真实 Vue/React/Java 任务集、CI/PR baseline；单次 NestJS E2E 不能替代 POC |

**结论口径**：控制面、Spec/候选/检查/Review 绑定、失败/取消/幂等/stale 语义、API 代理与 UI 门禁已由本地定向测试覆盖；一条 artifact 来源的真实单任务交付链已跑到 `accepted`。Git 仓库来源/分支/PR、外部 CI、测试部署、多实例恢复、Admin 登录态 E2E、Java/Vue/React 专业化与 POC 指标仍未验收，不能写成已完成。

> 回写同步：`ROADMAP.md` 的“最近进展”已记录以上结果与边界。

## 10. P0–P2 重构验收（2026-12-17 13:40 追加，覆盖 §8/§9 中已过时的限制）

> 本轮依据 `docs/implementation/2026-12-17-v1-workflow-handoff.md` 实施。§8 第 4 条（进程内 attempt）、第 6 条（不支持任意 baseCommit checkout）等旧描述已被本轮更新，保留作历史记录；以本节为准。真实 E2E 使用的 CI / 测试部署是**本地模拟 HTTP 服务**（`.tmp/goals/p0-provider-server.mjs`），不是真实 Jenkins 或真实目标测试环境；不构成生产验收。

### 10.1 新增能力

- **P0.01 Git/候选**：artifact 工作区建立不可变 Git 基线（`.git/agent-delivery-base`），每次 attempt 独立 branch `codex/delivery-<thread>-a<attempt>`；repo 来源以 Spec `baseCommit` pin；harness 仅在实际 diff 校验通过后 commit，候选记录 `commit/branch/baseCommit/taskId/runId`；Git Provider 增加幂等 PR/MR 创建/刷新/冲突；`pull-request-coordinator` + merge check；新 attempt 使旧 candidate/checks/CI/review/deployment/pullRequest 失效并保留历史。
- **P0.02 CI**：`ci.ts`+`ci.service.ts`（Jenkins Provider，未配置 fail-closed）+`ci-coordinator.ts`；必测项任意合法 check 名（lint/test/build/typecheck/unit/integration/api/e2e/contract/smoke），harness 仅执行本地 lint/test/build；`ci_pending` 状态；公开 HMAC 回调 `/api/v1/workflows/production/:threadId/delivery/ci/callback`；校验来源/eventId/候选摘要/batch/环境/commit，重复幂等、旧/伪造/篡改拒绝；缺失/跳过/重复/失败/infra 均不可进入 review。
- **P0.03 测试部署**：HTTP 部署适配器（deploy/reconcile/smoke/rollback）；只接受 accepted + Review approved + CI passed 的 current candidate；requestId 幂等；超时先 reconcile；smoke 校验 HTTP 与 `x-delivery-candidate-digest`；显式 `confirmRollback=true` 回滚并记录 actor/reason；失败/冒烟失败不进入验收。
- **P0.04 业务验收**：Acceptance item 从 Spec acceptanceIds 构建并绑定 CI evidence/部署冒烟/Review；逐项 passed/rejected + 意见 + 身份 + 时间 + 候选版本；驳回生成 repair batch、affected `needs_retest`、重新进入 rework；全部必验项 passed + Review + CI + deploy smoke 才可 `archive`；`accepted` 仅人工代码审核，不等于业务验收/归档。
- **P0.05 队列/恢复**：现有 BullMQ `production-workflow` 新增 `delivery_attempt` operation + `registerDeliveryProcessor`；状态先落 Redis 再入队；attempt 租约/心跳（60s TTL/15s heartbeat）、过期恢复扫描、多实例互斥、暂停/继续、取消、Worker 执行前重验权限/handoff/Spec digest；`DeliveryAttemptExecutor` 以 leaseId 防旧 Worker 迟到写；提交/任务/修复批次/部署事件/CI eventId 幂等。
- **P1.06/07**：`planner.ts` 模板规划 + 模型提案校验 + replan；`planning-scheduler.ts` 多变更 DAG、路径冲突、共享契约、优先级、条件、并发上限、只读复用、上游失效；`proposeSpec` 自动生成 `plan`/`planSchedule` 并进入 `DeliveryView`。
- **P1.08**：`runtime-control.ts` 技能注册/版本/加载、WorkerTaskOrder（模型/工具/输入版本/验收/预算/技能）、预算账本、独立任务上下文、知识/记忆压缩溯源、权限缩小复核；`startAttempt` 持久化 `workerOrder`。
- **P1.09（仅控制面）**：`multi-worker.ts` 独立 workspace/branch 绑定、契约冻结顺序、DAG 并发执行器接口、跨任务/实际 changedPaths 冲突、组合候选 digest、组合检查/审批门禁、替换提交 supersede。**真实 OpenSandbox 多工作区适配尚未接入，未勾选 handoff P1.09**。
- **P1.10**：`failure-attribution.ts` 归因/修复单/重跑范围/幂等 repair state/停滞预算；CI 失败自动写入 `failureTriages` 与 `repairBatches`；验收驳回已有 repair batch。
- **P2.11（独立模块）**：`supervisor.ts` 仅 conflict/unclear/dependency 触发、只读调查、限轮次/预算、转人工、降级单执行者；**已接入 CI 失败归因触发、session 视图与轮次 API；Supervisor 调查 findings 仍需调用方提交（无独立只读调查 Agent 执行器），UI 尚未单独展示 session**。
- **P2.12**：`observability.ts` 哈希链/脱敏/timeline/replay/stats/alerts；新增 `GET .../delivery/observability` 把 delivery 事件、plan、workerOrder、diff/CI/deploy/approval/acceptance evidence 投影为可校验只读 trace；返回 `replay.readOnly=true/writeOperations=0`。runtimeUsage 已接真实 token/duration 捕获 + 可选成本估算（默认费率 0）；旧 E2E 记录未采集。
- **P2.13**：Admin Web 增加 CI、测试部署、业务验收、归档、PR/merge-check、暂停/继续、局部重试独立 CI 及修复批次区，按钮受 allowedActions+状态双门禁；P1/P2 动态计划/Worker/失败归因/可观测只读区已追加。
- **P2.14**：`evaluation.ts` 11 个场景目录、单/多 Worker 对照数据结构与公平性校验、simulated/real 分组；`.tmp/goals/p2-evaluation-report.md` 记录结果与未验证项；真实单/多 Worker 对照尚未运行。

### 10.2 本轮验证记录

| 检查 | 结果 | 证据 / 限制 |
| --- | --- | --- |
| **真实 P0 E2E（模拟 CI/部署）** | 新 Spec `8281dbe8…` → 队列 attempt 2 → 真实 Git commit `3c1ac110…` + branch `…-a2`（base `8ac29405…`）→ signed Jenkins 模拟回调 build/e2e/lint/test passed → Review accepted → 模拟部署 deployed + smoke passed → 3 项验收 passed → archive `a678a4d6…` | `.tmp/goals/p0-e2e-final-view-p1p2-20261217.json`、`p0-e2e-git-verify.json`（sandbox `git log` clean）、`p0-e2e-final-view-20261217.json`；旧 accepted 备份 `.tmp/goals/e2e-accepted-record-pre-p0-20261217.json`；provider 为本地模拟，非真实 Jenkins/部署目标 |
| RAG delivery 测试 | `npx jest src/modules/workflow/delivery --runInBand`：最新最终复跑见 §10.3 | 含 planner/scheduler/runtime/failure/supervisor/observability/evaluation/multi-worker 专项 |
| RAG workflow 回归 | 41 suites / 452 tests | 含旧 checkpoint/审批/角色/工作区回归；delivery 20 suites / 257 tests 已含于其中 |
| Admin API 全量 | 24 suites / 199 tests | 交付 controller/proxy/类型新路由 |
| Admin Web | `src/pages/agent-ops` 14 files / 123 tests；delivery 6 files / 93 tests | `pnpm run tsc` 通过；16 个 delivery 文件 Biome 通过 |
| 只读 observability 真实请求 | `GET .../delivery/observability` HTTP 200；snapshot 53 events；replay `read_only`、writeOperations 0；evidenceCount 10 | `.tmp/goals/p0-e2e-observability-20261217.json`；没有真实 token 用量 |
| 真实外部依赖 | 本机 OpenSandbox、DeepSeek、Redis/PostgreSQL、BullMQ worker 已使用；Jenkins/目标测试环境/Git 远端 token 未提供 | 真实 Git 仓库/PR、真实 Jenkins、真实目标环境部署、真实 P2 对照未验 |

### 10.3 最终复跑（实施结束时更新）

- RAG delivery：**20 suites / 257 tests**；RAG workflow：**41 suites / 452 tests**；RAG `tsc --noEmit -p tsconfig.build.json`、`npm run build` 通过；`npx eslint src/modules/workflow/delivery --quiet` 通过。
- Admin API：**24 suites / 199 tests**；`npx tsc --noEmit -p tsconfig.json`、`npm run build` 通过。
- Admin Web：`src/pages/agent-ops` **14 files / 123 tests**（delivery 6 files / 93 tests）；`pnpm run tsc`、16 个 delivery 文件 Biome 通过。
- 最终复跑还补跑了 `git diff --check`（通过）及 API `/delivery/observability` 真实请求（HTTP 200，replay 只读）；未执行真实进程级故障注入与真实浏览器截图。

**结论**：P0 控制面 + 单任务真实本地链路已到归档（CI/部署 Provider 为本地模拟）；P1 Planner/Scheduler/Runtime/失败归因完成控制面/模块并部分接入；P1.09 真实多 Worker、P2 Supervisor、真实外部集成、真实 token/费用和 POC 指标仍未验收，handoff 中对应未勾选项保持未勾选。
