# 数字工程师 V1 目标架构

> 状态：本轮实现基线（2026-12-17，Asia/Shanghai）。本地自动化验证与一条真实 OpenSandbox + DeepSeek + Redis/PG + RAG Admin HTTP E2E 见 [验收标准](../quality/acceptance-criteria.md) §9；Git 仓库来源/PR/CI、多实例恢复与 POC 仍待验收。
> 目标：在现有 V1 产研工作流上增量接入"数字工程师"交付闭环；不改 V2、不改数据库 schema/迁移、不自动合并或部署。
> 相关文档：[现状盘点](../assessment/current-state.md)、[实施计划](../implementation/roadmap.md)、[威胁模型](../security/threat-model.md)、[验收标准](../quality/acceptance-criteria.md)。

## 1. 设计原则与边界

1. **V1 不改语义**：V1 六岗位工作流的 `status`、图节点、`workflowVersion` 旧 checkpoint 和既有审批/修订/取消入口保持不变。工作流完成岗位审批后，交付是独立的第二步。
2. **业务控制面在平台**：Spec、审批、候选、检查结果、人工 Review、失败原因与事件存在平台自己的 `DeliveryRecord`，不由模型自评决定。
3. **执行与编排分离**：`CodingHarness` 定义执行接口；默认适配器复用既有 `ProductionProjectWorkspaceService` + `ProductionProjectWorkspaceAgentService` + `AgentLoopService`，不另造一套 Agent 循环。
4. **默认不产生外部副作用**：`accepted` 只表示人工 Review 通过，**不代表合并、部署或生产发布**；Git PR/MR、外部 CI、测试环境部署不在本轮默认执行路径中。
5. **增量且可回退**：本轮不新增数据库表；不改变旧 API 字段；失败只影响 delivery 记录，不回滚也不改写 V1 工作流结果。

**明确不在本轮**：OpenHands/OpenCode 接入、真实 Git PR/MR 创建、外部 CI、测试环境部署、Java/Spring Boot 或 Vue/React 专业模板、Playwright/截图、独立 QA/Review Agent、角色/Skills 配置管理平台、成本核算、POC 实测指标。

## 2. 总体结构

```mermaid
flowchart TB
  UI["Admin Web 工作流详情页<br/>数字工程师交付区"] --> AAPI["Admin API<br/>/api/admin/agent-ops/workflows/:threadId/delivery"]
  AAPI --> DAPI["RAG API<br/>ProductionDeliveryController"]
  DAPI --> DS["ProductionDeliveryService<br/>交付状态机与校验"]
  DS --> WF["ProductionWorkflowService<br/>V1 status / handoffManifest（只读）"]
  DS --> STORE["DeliveryStateStore<br/>Redis: production:delivery:threadId<br/>无 Redis 时进程内回退"]
  DS --> H["CodingHarness 接口"]
  H --> WH["WorkspaceCodingHarness<br/>默认本地适配器"]
  WH --> WS["ProductionProjectWorkspaceService<br/>ZIP / Git 仓库 → OpenSandbox 工作区"]
  WH --> WA["ProductionProjectWorkspaceAgentService<br/>→ AgentLoopService"]
  WA --> LLM["LlmProvider"]
  WH --> V["verifyWorkspace<br/>diff + lint/test/build"]
  V --> DS
```

**模块职责**

- `delivery/production-delivery.controller.ts`：RAG 直连 API，挂 `JwtAuthGuard` 与 `@ApiScopes('rag:workflow')`。
- `delivery/delivery.service.ts`：状态迁移、权限边界（经 V1 服务校验）、Spec 审批校验、attempt 调度、取消与 Review。
- `delivery/delivery-store.ts`：单 thread 记录的读取与原子更新（Redis 锁 + 进程内串行）。
- `delivery/runtime.ts`：Spec 构建/验签、写路径与受保护路径规则、岗位上下文/工具交集、提示词补充。
- `delivery/workflow.ts`：候选门禁纯函数 `assessCandidate`、编码结果校验、旧 `deliveryView` 摘要投影。
- `delivery/coding-harness.ts`：`CodingTask`/`CodingResult`/`CodingHarness` 抽象；`workspace-coding-harness.ts` 为默认适配器。
- `delivery/delivery.helpers.ts`：视图、候选/检查构造、指令构建、阶段投影。
- `delivery/scheduler.ts`：复用 V1 批次，`planChanges` 当前固定单 change/单 worker；多变更拆分/并行派发留待第二阶段。

## 3. 与 V1 工作流的边界

- **入口条件**：只有 `workflow.status === 'completed'` 且 `selectedRoles` 含 `frontend` 或 `backend` 时交付适用；否则 `not_applicable`（无编码岗位）或 `not_started`（工作流未完成）。
- **只读依赖**：`ProductionDeliveryService.loadContext()` 每次调用 `ProductionWorkflowService.status()` 与 `handoffManifest()`，沿用 V1 的 owner/tenant 校验和已审批交付物；不修改 V1 state。
- **独立状态**：交付记录存 `DeliveryStateStore`（key `production:delivery:<threadId>`）。V1 checkpoint 不增加 delivery 字段，旧 checkpoint 无需迁移。
- **V1 侧本轮改动**：仅岗位上下文/工具权限/交接补强与 `codingContext()` 增加 `revisionNumber`、`promptVersion`、`instructionDigest`（均为增量）；V1 `status` 枚举与图路径未改。
- **注意旧字段**：`ProductionWorkflowEvents.view()` 的 `delivery` 仍是早期 `deliveryView(state)` 静态占位（`changes` + 阶段字符串 + 三值 `codeDeliveryStatus`）；它不是本轮状态机。完整、权威状态以 `GET .../delivery` 的 `DeliveryView` 为准，后续应决定是否移除/统一。

## 4. Delivery 状态机

状态定义见 `delivery/delivery.types.ts`（`DELIVERY_STATUSES`）。其中 `not_applicable`、`not_started`、`awaiting_spec`、`stale` 是**视图推导状态**，不写入 `DeliveryRecord`；其余为持久化状态。每次推进由 `DeliveryStateStore.mutate()` 串行执行，并在更新前复核状态/摘要，冲突返回 409。

| 状态 | 进入条件 | 主要动作 |
| --- | --- | --- |
| `not_applicable` | 工作流无 frontend/backend 岗位 | 所有写接口 409 |
| `not_started` | 有编码岗位但工作流未 `completed` | 等待 V1 完成 |
| `awaiting_spec` | 工作流 completed 且 handoff 可用、无 delivery 记录 | 提出 Spec |
| `spec_pending` | `POST spec` 成功 | 审批通过/驳回、重新提出、取消 |
| `spec_rejected` | 审批 `rejected` | 重新提出 Spec、取消 |
| `spec_approved` | 审批 `approved` | 开始编码、重新提出（仅当后续变为 stale）、取消 |
| `coding` | 开始 attempt，记录已落库后异步执行 | 取消；重复 start 返回当前视图 |
| `awaiting_review` | 本次 attempt 本地检查决策为 `awaiting_review` | 人工 Review（通过/驳回）、取消 |
| `rework_required` | 检查失败且还有 attempt；或 Review 驳回且还有 attempt；或编码执行抛错且还有 attempt | `rework`（可带反馈重跑同一 Spec）、`startCoding`、取消 |
| `blocked` | attempt 用尽（检查不通过/执行异常/Review 驳回）；或 handoff 不可用 | 重新提出 Spec（若可用）、取消；无剩余 attempt 时不能 start |
| `cancelled` | `POST coding/cancel` 且未 accepted；或取消时后台执行终止 | 重新提出 Spec；Spec 已批准且未用尽 attempt 时可 start |
| `accepted` | 人工 Review `approved` | 终态；不能取消/返工/再 start |
| `stale` | 已有记录，但当前 handoff 缺失，或 `handoffDigest`/`revisionNumber` 与记录不一致 | 旧 Spec/审批/候选不可用于推进；只能重新提出 Spec |

**关键约束**

- `attempt.max = 2`（`MAX_ATTEMPTS`），`proposeSpec` 新 Spec 时归零；`startCoding`/`rework` 每次消耗一次 attempt。
- `rework` 仅在 `rework_required` 可调用（带可选 `requestId`）；`startCoding` API 可接受 `spec_approved | rework_required | blocked | cancelled` 且 Spec 已批准、attempt 未用尽、`!running`。`allowedActions.startCoding` 在 `rework_required` 为 false，UI 此时只呈现带反馈的“发起返工”，两者进入同一执行路径。
- 批准/驳回 Spec 必须提交当前 `spec.digest`；Review 必须提交当前 `candidate.digest` 且 `candidate` 与状态匹配。摘要过期或状态冲突返回 409。
- 失败分类：`skipped` 或缺项 → `incomplete`；`failed` → `triage`；`infra_error` → `recover_environment`；无法验证 → `blocked`；全通过 → `awaiting_review`。**任何分支都不会自动变成 `accepted`**；只有人工 Review 的 `approved` 才是。
- 取消：`accepted` 返回 409；`cancelled` 幂等；其余已存在记录（非 stale）可取消；进行中的 attempt 收到 AbortSignal 并调用 `harness.cancel()` / `AgentLoop.requestCancellation()`；后台失败不得覆盖 `cancelled` 终态（按 attemptId 复核）。
- `allowedActions` 是给 UI 的提示；服务端在每次 `mutate` 内再次核对状态/摘要/审批，不能只靠前端隐藏按钮。

## 5. Spec、Candidate、Check、Review 的版本绑定

### 5.1 ChangeSpec

`buildChangeSpec(handoff, scope)` 只接受已完成的 handoff，并验证：

- handoff 的 `contentHash` 可由 `threadId/projectId/manifest.stages/markdown` 重新计算且与 `manifest.contentHash` 一致；`manifest.stages` 非空且每项 `reviewStatus === 'approved'`；`revisionNumber >= 1`。
- `writePaths`：去重排序；拒绝空段、`.`、`..`、绝对路径、反斜杠、`*`、`?`、`:`、`\0`；拒绝始终受保护路径（`.git`、`node_modules`、`.env*`、`*.pem/*.key/*.p12`、`.github/workflows/*`、`package.json`、`.npmrc`）；`package-lock.json`/`pnpm-lock.yaml`/`yarn.lock` 只有在 `writePaths` 中显式批准时才能变更（`npm install` 真实 E2E 会生成 lockfile）。
- `requiredChecks`：只接受 `lint | test | build`（`DELIVERY_CHECK_NAMES`）。
- `acceptanceIds`：去重排序；若已审批 `acceptanceSchema` 中存在 `checks[].id`，则必须来自该集合；没有验收 Schema 时不强制映射（残余风险，见威胁模型）。
- `source`：`repository{provider, repositoryId}` 或 `artifact{artifactId}`；标识符做格式校验。`baseCommit` 非空且 ≤128 字符。
- `responsibilities`：从已审批 `selectedRoles` 过滤 `frontend/backend`；`sources` 记录每个已审批岗位的 role、revision、artifactId、schemaDigest、evidenceDigest 及可用时的 promptVersion、instructionDigest。

Spec 的 `digest` 使用规范化 key 排序后的 SHA-256（`canonicalize`）；`verifySpec` 仍接受脚手架阶段按插入顺序生成的历史摘要，但都会重算全部字段。`buildChangeSpec` 返回冻结对象，后续 Scope 修改不会影响已生成 spec。

**Spec 审批**：`specApproval = { status: 'pending'|'approved'|'rejected', actorUserId, decidedAt, comment }`。请求必须带 64 位 `digest`，与记录内 `spec.digest` 一致且 `status === spec_pending`；重复提交同一决定幂等返回当前视图，转向另一决定 409。审批前再次检查 `stale`。

### 5.2 Candidate

`buildCandidate()` 生成：

- `digest = sha256(JSON.stringify([spec.digest, result.revision || result.commit, task.attempt, [...changedPaths].sort()]))`
- `specDigest = spec.digest`
- `revision`：默认适配器取工作区 `verification.source.filesSha256`；若 harness 返回 git commit 则一并保留
- `changedPaths`：`verifyWorkspace` 的 added + modified + deleted，去重排序
- `environment`：`workspace:repository:<provider>:<repositoryId>` 或 `workspace:artifact:<artifactId>`（无 source 时 `workspace`）
- `checkBatchId = 'checks:' + sha256(digest + ':' + attempt).slice(0, 32)`
- `attempt`、`status: pending_review`；历史 `candidates` 保留，当前 `candidate` 仅在 `awaiting_review` 或之后存在。

### 5.3 Check

`buildCheckReports()` 在服务端按 `spec.requiredChecks` 生成检查报告，**无 HTTP 接口允许前端提交"通过"**：

- `reportId = sha256(candidate.digest + ':' + name)`
- `evidenceId = 'check:' + sha256(candidate.digest + ':' + name + ':' + status + ':' + output).slice(0, 32)`
- `candidateDigest`、`checkBatchId`、`environment`、`name`、`status`、`output`（最多 4000 字符）与 `recordedAt` 均记录。

`assessCandidate(spec, candidate, reports)`（纯函数、可单测）先校验 spec 摘要、`candidate.specDigest`、非空 candidate digest/revision/环境/批次、requiredChecks 非空且无重复；再只取 `candidateDigest + checkBatchId + environment` 三者都匹配的报告；每个必测项必须恰好一份且 `evidenceId` 非空；然后按 `skipped → incomplete`、`infra_error → recover_environment`、`failed → triage`、全部 `passed → awaiting_review`、其他 → `blocked` 判定。

### 5.4 Review

- 仅 `awaiting_review` 且 `candidate` 存在；`candidateDigest` 必须等于当前候选；驳回必须填写原因。
- `review = { reviewId, candidateDigest, decision, actorUserId, comment, reviewedAt }`；未带 `reviewId` 时由 `sha256(candidate.digest + ':' + decision + ':' + actorUserId)` 生成。
- 同一候选同一决定重复提交幂等返回；已有其他审核决定返回 409。
- 通过 → `accepted`（`candidate.status = accepted`）；驳回 → 还有 attempt 时 `rework_required` 并保存 `rework.reason`，否则 `blocked`。每次 attempt 的候选都需重新人工审批；开始新 attempt 时旧 `pending_review` 候选记为 `superseded`，已驳回候选保持 `rejected` 作历史。
- **`accepted` 不是合并/部署/发布**。

### 5.5 失效与重放

- 每次读写前 `loadContext()` 用当前 handoff 的 `contentHash` 与 `context.revisionNumber` 对比记录；不一致或 handoff 不可用 → `stale`。`approveSpec`、`startCoding`、`review`、`rework`、`cancel` 在 stale 时返回 409；`GET` 返回 `stale` 视图；`proposeSpec` 可覆盖并开启新的 Spec（保留历史 candidates 供追踪）。
- 审批与 Review 都绑定各自摘要；旧摘要的重放会因 409 或状态不符被拒；同一 `digest` 审批不可跨 revision/base/scope/handoff 复用（任一变化都会让旧记录 `stale` 或摘要不同）。
- `startCoding`/`rework` 的 `requestId` 绑定 `specDigest|feedback` 的 SHA-256（`lastStartRequestHash`）：同一 `requestId` 同参数重复提交返回当前视图、不再执行；同一 `requestId` 不同参数返回 409；`coding` 中重复 start 返回当前视图。

## 6. 执行路径与适配器

### 6.1 `WorkspaceCodingHarness.execute()`

1. 校验 `verifySpec(spec)`、`spec.changeId === task.threadId`、指令非空 ≤4000、`task.role` 属于 `spec.responsibilities`、`source` 存在。
2. `ProductionProjectWorkspaceService.startWorkspace()` 启动或复用隔离工作区：
   - `artifact` 来源：从已审核代码 ZIP artifact 启动；
   - `repository` 来源：克隆仓库默认分支并建立 `codex/<threadId>` 分支（现有逻辑），随后 `git rev-parse HEAD` 必须精确等于 `spec.baseCommit`，否则 409。**未实现对任意 baseCommit 的 checkout**。
3. `ProductionProjectWorkspaceAgentService.runWithExecutionOptions()` → 既有 `AgentLoopService`；`role/strictRole`、`taskId/runId` 传入，工作区只允许既有受控命令/工具边界；`resume: false`。
4. `verifyWorkspace()` 重新读取 diff 与 checks：`changedPaths` 非空，且每个路径都通过 `isPathWithinScope`（含受保护路径与范围校验）；不合法直接抛错，不登记 candidate。
5. `requiredChecks` 从 `verification.checks` 取；工作区不支持的名字返回 `skipped`（不冒充通过）。`revision = verification.source.filesSha256`；返回 `CodingResult` 与 `checks`。
6. 取消信号：`AbortController` → `signal` → `AgentLoop.requestCancellation({threadId, runId, checkpointNamespace: 'agent-loop'})`；`WorkspaceCodingHarness.cancel()` 也可单独调用。没有独立的 delivery 超时计时器，超时沿用既有工作区/Agent 限制。

**实际边界与缺口**

- `CodingTask.allowedTools` 目前只是声明字段（传入 `['workspace_agent_command']`），默认 harness 没有按其做逐工具校验；实际命令限制由既有工作区/AgentLoop 策略承担。
- `startAttempt()` 取 `spec.responsibilities[0]` 作为本次 attempt 的唯一岗位（顺序 `frontend` → `backend`）。有多个编码岗位时不会自动并行/依次跑完，也没有按岗位拆 Change。
- 默认适配器不产生 Git commit / PR；`Candidate.commit` 在默认路径下未设置，`revision` 是工作区内容摘要。分支写回、PR/MR、CI 属外部待验收。
- 不调用 `CodingTaskService`，也不创建 `agent_runs`/`agent_tasks` 行；`taskId/runId` 传入 Workspace Agent/AgentLoop，后者会向 `agent_runtime_events` 写入 `agent.loop.*` 执行事件。delivery 自身的 spec/审批/candidate/check/review 事件仍只存在 `DeliveryRecord.events`（≤200）。审计与恢复因此受限（见第 8–9 节）。

### 6.2 指令与上下文

`buildInstruction()` 只把**已审批**岗位的摘要/交付物节选、需求背景、已批准 Spec 与上一轮失败/驳回反馈拼成 ≤3900 字符的指令；明确把需求背景与交付物标为外部资料（只作数据），要求只在 `writePaths` 内改代码、不改 `package.json`/`.env`/密钥/`.git`/CI/CD；若依赖安装生成 lockfile 必须显式纳入 `writePaths`，否则不要产生；不自报测试通过；不读密钥、不访问生产、不合并/部署。真正的边界仍由服务端 `writePaths` 校验、`verifyWorkspace` diff 校验和工具策略兜底。

## 7. API 契约

- RAG 直连前缀：`/api/v1/workflows/production/:threadId/delivery`；Admin API 前缀：`/api/admin/agent-ops/workflows/:threadId/delivery`（`ownerUserId` 映射沿用现有 Admin 约定）。
- 本轮临时执行基线：`.tmp/goals/delivery-api-contract.md`（相对本仓库；临时文件，不是长期真源）。正式契约以 `production-delivery.controller.ts`、`production-delivery.dto.ts`、`delivery.types.ts` 为准；两者差异按代码修正契约文档。

| 方法 | RAG 路径（相对 `.../:threadId/delivery`） | 语义 |
| --- | --- | --- |
| GET | `/` | 返回 `DeliveryView` |
| POST | `/spec` | 提交 `baseCommit, acceptanceIds, writePaths, requiredChecks, source`，构建 Spec 并置 `spec_pending` |
| POST | `/spec/approve` | `digest` + `approved` / `rejected`；绑定当前 Spec 摘要 |
| POST | `/coding/start` | `specDigest` + 可选 `requestId`；已批准 Spec 才可开始 |
| POST | `/coding/cancel` | 可选 `reason`；取消进行中或等待态；accepted 409 |
| POST | `/review` | `candidateDigest` + `approved` / `rejected` + 可选 `comment`；绑定当前候选 |
| POST | `/rework` | 可选 `feedback`、`requestId`；仅 `rework_required`，重跑同一 Spec |

- **没有**单独的 checks 写入 HTTP 接口；本地检查由服务端在编码后生成。也没有合并、部署、PR、测试环境接口。
- 错误语义：非法 body → 400；未登录/无权限沿用 401/403/404；摘要/状态冲突 → 409；未配置 Harness → 503。当前 503 路径在读上下文后、状态写入前抛出，不会将状态落为 `blocked`（与临时契约"503 且状态落 blocked"有差异，需校准）。
- `DeliveryView` 的关键字段见 `delivery.types.ts`：`status/codeDeliveryStatus`、`applicable/stale`、`spec/specApproval`、`availableAcceptanceIds`、`attempt`、`candidate/candidates`、`checks/checkDecision`、`review`、`rework`、`error`、`events`（≤200）、`stages`、`allowedActions`、`createdAt/updatedAt`。`stages` 的 `test_deploy` 固定 `not_available`；`availableAcceptanceIds` 来自已审批的 `acceptanceSchema`，供 UI 预填/提示。
- Admin API 侧：`admin:qa-ops:read` 用于读取，`admin:qa-ops:write` 用于写；不再造新权限模型，`ownerUserId` 由现有映射生成。RAG 侧 controller 使用 `JwtAuthGuard` + `rag:workflow` scope；owner/tenant 校验由 `ProductionWorkflowService.status/handoffManifest` 完成。

## 8. 存储、并发与失败恢复

- **记录**：`DeliveryRecord` 含版本、thread/owner/tenant、revisionNumber、handoffDigest、status、spec/specApproval、attempt、coding 运行信息、candidate/candidates、checks、checkDecision/checkBatchId/environment、review、rework、error、events、lastStartRequestId、时间戳。没有独立数据库表。
- **Store**：`DeliveryStateStore.get()` / `mutate()`：同一进程用 `Map`+串行 Promise；Redis 时后再加 `production:delivery:lock:<threadId>`（`setIfAbsent`，30s TTL，最多 60 次/50ms 重试，拿不到 409）。`mutate` 是"读-改-写"非事务；Redis 锁不是 fencing token，无续期。损坏 JSON 抛 409。无 Redis 时记忆回退，重启即丢失。
- **执行**：`startAttempt` 先原子写入 `coding` 记录，再 `launchAttempt()` 在当前进程异步执行；`active` Map 仅保存本进程 AbortController。没有 BullMQ job/Outbox。真实 E2E 使用同一路径：WorkspaceCodingHarness → 真实 OpenSandbox → DeepSeek → `verifyWorkspace` 真实 diff 与 build/lint/test，最终人工 Review 为 `accepted`。进程重启后可能停在 `coding` 且无执行器，**当前没有自动恢复或单步重置接口**（`startCoding` 在 `coding` 时返回当前视图）；`resume: false`，不恢复 AgentLoop 检查点。人工恢复路径是先 `cancel`（`coding` 可取消，且不依赖本进程 active controller）再在 attempt 未用尽时 `startCoding` 从头执行；不会自动续跑。
- **取消**：同进程 `cancel()` 触发 abort + `harness.cancel`；跨进程/重启取消不保证。后台错误只在仍为 `coding` 且 attemptId 匹配时改状态，避免覆盖已取消终态。
- **幂等**：Spec 审批同决定幂等；Review 同候选同决定幂等；`requestId` 绑定 start 参数哈希（`lastStartRequestHash`），同 requestId 不同参数冲突 409；重复 start 在 `coding` 时返回当前视图；`proposeSpec` 会重置 Spec 审批但保留历史 candidates；状态或摘要冲突返回 409。无全局事务或跨实例去重保证。
- **失败恢复**：`coding` 抛错 → 还有 attempt 则 `rework_required`，否则 `blocked`；检查结果非 awaiting_review → 同样按剩余 attempt 决定；`infra_error` 只映射到 `recover_environment` 文本，当前不单独恢复环境或自动重试。`stale` 只能重新提出 Spec。
- **V1 隔离**：delivery 失败不会改变 V1 workflow status；V1 的 checkpoint、审批和恢复逻辑不依赖 delivery 状态。

## 9. 旧 checkpoint 与兼容

- V1 `workflowVersion` 1/2/3、`executeBatch` 旧路径与原审批/修订/取消流程不改；旧 checkpoint 不需要新字段。
- `roleContext` 对旧 checkpoint 缺 `reviewStatus` 的依赖产物，按 `completedRoles` 或 `status === 'completed'` 兼容为已审批；`currentTools` 只收缩旧授权（`requested ∩ initial ∩ live`），插件被撤权/不可用时返回空并使岗位 fail-closed。
- `codingContext()` 新增的 `revisionNumber`、`promptVersion`、`instructionDigest` 是可选增量；原 handoff 消费者按旧契约仍可读取。
- delivery 本身不写 V1 state，因此旧 checkpoint 无 delivery 字段也正常读取（新字段由独立 API 返回）。
- `ProductionWorkflowEvents.view()` 中的旧 `delivery` 摘要字段保留在 V1 视图内；不能作为新状态台判断依据。是否在后续移除/合并需与 Admin 前端一起评审。

## 10. 数据与未来扩展边界

方案 §9 的 `engineering_task/engineering_subtask/task_execution/quality_gate_result/...` 不新建表。当前映射：

- 任务/状态：`DeliveryRecord`（Redis）+ 内嵌 events；`threadId` 复用 V1 thread；`taskId/runId` 传给 Workspace Agent/AgentLoop。
- 交付物/证据：V1 `handoffManifest`、`generated_artifacts`、`checks[].output` 与 `evidenceId` 摘要；没有独立 Artifact 持久化。
- 审批/审计：`specApproval`、`review`、events（最多 200）在记录内；`agent_runtime_events` 仅记录 AgentLoop 的 `agent.loop.*` 执行事件；没有 `agent_tasks`/`agent_runs` 行，delivery 事件也未单独写入 runtime events/DB。
- 迁移到 DB 表、队列化 attempt、append-only 审计与跨实例恢复，需要在 schema/migration 获授权后另立变更；本轮不做。

## 11. 主要源码入口

- 后端：`apps/rag-api/src/modules/workflow/delivery/`
- V1 集成：`production-workflow.events.ts`、`production-workflow.execution.ts`、`production-workflow.query.ts`、`production-workflow.service.ts`、`production-workflow.role-support.ts`、`workflow.module.ts`
- Admin API：`apps/admin-api/src/modules/agent-ops/agent-ops.controller.ts`、`apps/admin-api/src/modules/rag-client/rag-client-workflows.ts`
- Admin Web：`apps/admin-web/src/pages/agent-ops/workflow-detail/workflow-detail-delivery-*`（控制器、服务、交付区与 Spec 表单）
- 既有复用：`production-project-workspace.service.ts`、`production-project-workspace-agent.service.ts`、`agent-loop`、`production-git-provider.service.ts`
## 13. P0–P2 实施后记（2026-12-17）

- 现状实现以 `docs/implementation/2026-12-17-v1-workflow-handoff.md` 回填和 `docs/quality/acceptance-criteria.md` §10 为准。`accepted` 仍只表示人工代码审核；`ci`、`deployment`、`businessAcceptance`、`archive` 为独立字段，代码审核通过不等于测试部署/业务验收/归档。
- CI Provider（Jenkins，未配置 fail-closed，HMAC 回调）、测试部署 Provider（HTTP 模拟）、Git commit/PR/merge-check、队列租约/恢复、Planner 计划、WorkerTaskOrder、失败归因修复单、只读 observability/replay 已新增。真实多 OpenSandbox 工作区并行（P1.09）与 Supervisor 主流程（P2.11）尚未接入，详见 handoff 未勾选项。
- 原边界仍成立：不新增 DB schema/migration、不自动合并/生产部署、不改 V2/普通问答检索；外部写操作需显式确认/授权。

