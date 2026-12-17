# ADR-0001：V1 增量交付边界与工作流引擎选择

- **状态**：Accepted（2026-12-17，本轮实现基线；真实环境验证待完成）
- **范围**：工作流引擎、delivery 状态存储、V1 兼容边界
- **关联**：方案 §7.3、§8.2、§8.4、§9、§15；[目标架构](../target-architecture.md)

## 背景

- 方案建议用 Temporal 一类工作流编排，并要求统一研发任务状态机；但方案也明确"已有系统优先增量集成，不重写已有系统"。
- 仓库已落地 V1 产研工作流：LangGraph.js `StateGraph` + Redis `RedisCheckpointer` + BullMQ/DomainEvents Outbox + 六岗位 DAG/审批/修订/取消恢复；`workflowVersion` 1/2/3 与旧 `executeBatch` 路径已有测试覆盖（单测/mock，非真实环境）。
- V1 岗位产出 Markdown 交付物与 lowCodeSchemas，不直接执行代码；数字工程师需要在其后增加 Spec 审批、隔离编码、候选/检查、人工 Review。
- 本轮约束：不改 V2、不改数据库 schema/迁移、不自动合并/部署；POC 所需 OpenSandbox/Redis/PostgreSQL 当前不可用。

## 备选方案

- A. 把编码/候选/Review 全部塞进 V1 LangGraph 节点，扩展现有 workflow state。
- B. 新建 Temporal/独立编排服务承载数字工程师交付。
- C. 保持 V1 工作流不变，新增独立 delivery 控制面与 Redis 记录，通过只读 V1 服务衔接（本轮采用）。
- D. 新建 `engineering_task` 等数据库表并把交付状态迁入 PostgreSQL。

## 决策

采用 **C**：

1. **保留 V1 引擎与状态语义**：不新增图节点、不改 `workflow.status`、不改旧 checkpoint 路径；V1 现有审批/修订/取消/恢复继续按原样工作。`ProductionDeliveryService` 通过 `ProductionWorkflowService.status()` / `handoffManifest()` 只读获取已审批 handoff。
2. **独立 delivery 状态机**：`DeliveryRecord` 保存在 `DeliveryStateStore`（Redis key `production:delivery:<threadId>`；无 Redis 时进程内 Map 回退）。状态 `spec_pending → spec_approved → coding → awaiting_review → accepted/rework_required/blocked/cancelled`；`stale` 由当前 handoff 与记录的 `handoffDigest/revisionNumber` 不一致推导。
3. **不引入 Temporal**：本轮不新建编排服务/引擎；V1 既有 LangGraph + BullMQ 保持原用途。delivery attempt 当前在 API 进程内异步执行，**未**接入 BullMQ。
4. **不新增数据库表/migration**：使用现有 V1 handoff、Artifacts、Workspace 与结果记录；delivery 事件内嵌于 `DeliveryRecord`（≤200 条）。后续需要 append-only 审计、队列恢复或多实例时，另立 schema 变更。
5. **版本化交付 Spec**：handoff contentHash、revision、writePaths、acceptanceIds、requiredChecks、source、sources 摘要、promptVersion 与 instructionDigest 固化到 Spec；审批和 Review 绑定各自摘要；handoff 变化使旧记录 `stale`。
6. **只做单 change、单岗位 attempt**：`scheduler.planChanges` 当前固定 1 change / 1 worker，`startAttempt` 取 `spec.responsibilities[0]`；多变更拆分与并行留待后续。

## 影响

- 正面：增量小、无需 schema 审批；旧 V1 任务与 checkpoint 无迁移风险；delivery 失败不改写 V1 结果；可在本地/mock 层完成控制面单测。
- 负面：两套状态（V1 checkpoint 与 delivery Redis 记录）需要 `stale` 与版本摘要同步；没有直接获得 V1 的队列/租约/恢复能力；发送到 `production:delivery:<threadId>` 的状态不是 V1 审计表的一部分。
- 运维：无 Redis 时回退到单进程内存，重启丢状态；多实例部署必须启用 Redis，且当前锁无 fencing、无续期。

## 风险与缓解

| 风险 | 缓解/现状 |
| --- | --- |
| 进程崩溃时 attempt 留在 `coding` | 手动 `startCoding` 重试（未超 attempt）；没有自动恢复扫描，已列入待办 |
| 内存回退丢状态 | 文档明确仅单进程/开发回退；生产多实例要求 Redis；真实 Redis 验证待环境 |
| 两套状态不一致 | 每次读写比较 handoff digest + revision；stale 阻断写操作；旧静态 `WorkflowView.delivery` 不作权威 |
| 并发更新 | `DeliveryStateStore` 单进程串行 + Redis `setIfAbsent` 30s 锁；无 fencing；超时 409 |
| 无数据库审计 | 事件在记录内，≤200 条；迁移到 DB/事件表需后续 schema 审批 |

## 验证

- 单元/服务：`delivery.service.spec.ts`、`runtime.spec.ts`、`workflow.spec.ts` 已覆盖状态/摘要/stale/取消/返工等路径；2026-12-17 另在本机 Docker OpenSandbox + DeepSeek + Redis/PG + RAG Admin HTTP 完成一次 artifact 来源真实交付（到 `accepted`）。多实例并发与 Git 来源/PR/CI 未验。
- 旧 checkpoint：V1 既有 `workflowVersion=1` executeBatch 测试与新增 `roleContext` 兼容用例。
- 最终命令、退出码与结果由 lead 回写 `ROADMAP.md`；本 ADR 不以单测通过替代生产验收。

## 复审条件

- 需要多实例/跨进程动态接管任一交付 attempt；
- 单 thread 需要多 change、多岗位并行或多轮自动返工超出 attempt 上限；
- 需要 append-only 审计、成本核算或 DB 查询；
- 真实 POC/P0 显示 V1 引擎无法承接交付状态，或团队批准数据库 migration；
- 旧 `WorkflowView.delivery` 去留产生前端兼容决策。
