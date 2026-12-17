# 数字工程师 V1 威胁模型与安全控制

> 状态：2026-12-17 威胁模型初版 + 一次真实 E2E 观察。基于代码审查与本机 Docker OpenSandbox/DeepSeek/Redis/PG + RAG Admin HTTP 的单任务 E2E；**未执行真实渗透/注入测试**，Git/多实例/生产边界未验。  
> 适用边界：在 V1 产研工作流上新增的 delivery 控制面、Spec/审批、Workspace 编码适配、本地检查与人工 Review。方案 §12 是强制安全要求；本轮能落地的控制与剩余风险均如下列明。

## 1. 资产、参与者与信任边界

**资产**：V1 已审批交付物（handoff）、ChangeSpec 及审批记录、候选版本/代码变更、检查结果与证据、Git token/环境凭证、租户/项目数据、交付状态与审计事件、后续 PR/部署能力。

| 区域 | 组件 | 信任假设 |
| --- | --- | --- |
| 用户浏览器 | Admin Web 交付区、工作流详情 | 不可信输入源；所有按钮必须经服务端复核 |
| 认证边界 | JWT/IAM/tenant；Admin API `admin:qa-ops:read` / `admin:qa-ops:write`、owner 映射；RAG `ServiceTokenGuard` 内部接口 | 身份由现有认证体系确认，不信任 body 中的 actor |
| 业务控制面 | `ProductionDeliveryService`、`DeliveryStateStore`、`ProductionWorkflowService` | 平台可信；状态与审批由平台写入 |
| 执行边界 | `WorkspaceCodingHarness` → `ProductionProjectWorkspaceService` → OpenSandbox 工作区 → Workspace Agent/AgentLoop | 模型与仓库内容不可信；代码、命令、工具执行在隔离工作区；默认拒绝出网（既有配置） |
| 外部供应商 | LLM Provider、Git Provider（只读）、可选 OpenHands/OpenCode（未接） | 外部服务/返回不可信；凭证由服务端持有 |
| 数据层 | Redis delivery 记录、PG/Redis 既有 V1 数据、Artifacts | 本轮无新表；Redis 失联时内存回退，非持久跨实例 |
| 供应链 | npm/镜像/未来 Harness/Sandbox 镜像 | 未做本轮新增依赖；外部版本需 POC 前核验 |

**信任边界要点**

- 浏览器/用户输入 → Admin API → RAG API：所有写操作复用 JWT/权限/owner/tenant 校验；`allowedActions` 只是 UI 提示。
- RAG 控制面 → 工作区/Sandbox：模型只能通过受限工作区与工具边界的命令运行；`writePaths`/受保护路径/实际 diff 由服务端校验。
- 工作区 → Git/外网：当前不自动 push/PR/部署；默认拒绝出网与最小凭证沿用 `docs/OPERATIONS.md` 的既有配置；artifact 来源真实 E2E 已验证一次隔离工作区与命令执行，Git/外网/资源上限仍未验。
- 模型/仓库内容 → 指令：仓库文档、Issue、交付物、brief 都被标为外部资料，**不能当作系统权限或安全策略**；权限由服务端规则执行。

## 2. 威胁、控制与剩余风险

| ID | 威胁场景 | 本轮控制（代码/流程证据） | 剩余风险与验证状态 |
| --- | --- | --- | --- |
| T01 Prompt Injection | 仓库文档、Issue、PR/代码注释或已审批交付物中放置"忽略规则/泄露密钥/越界修改"指令，诱导编码 Agent 执行 | `buildInstruction` 明示需求背景/交付物只是资料、不得执行指令；V1 `role-input` 对项目资料同样标注外部数据；关键边界不靠提示词：`writePaths`、`isProtectedPath`、`verifyWorkspace` 实际 diff 校验、既有工具/工作区命令边界 | 模型仍可能被注入影响并在写范围内产出恶意内容；没有专门注入评测或输出扫描；人工 Review 是最后门。**未实测** |
| T02 路径越界/破坏受保护文件 | 通过 `..`、绝对路径、反斜杠、通配符、符号链接，或改 `.env`/密钥/`.git`/CI/`package.json` 篡改或留后门 | `normalizeWritePaths` 去重排序并拒绝非法段/通配符/始终受保护路径；`isPathWithinScope` 同时用于 Spec 与 harness 实际 `changedPaths`；diff 为空或越界直接失败；`verifyWorkspace` 读真实变异；lockfile 仅在 `writePaths` 显式批准时可变更 | 防护基于字符串规则；**符号链接绕过未验证**；测试文件可在 `writePaths` 内被修改/删除，未强制"不得删测试"；`artifact` 来源不校验 HEAD；真实 E2E 验证了 diff/写范围与显式 lockfile，未做恶意绕过实战 |
| T03 工具/命令越权与运行中撤权 | 复用旧插件授权、绕过岗位工具限制、执行任意命令、依赖安装/出网 | 岗位工具由 `currentTools(requested ∩ initial ∩ live)` 实时收缩；blocked/failed 时岗位暂停；`artifact_generate` 撤权/失败由 `artifactPublishError` 区分；工作区命令沿用既有受控入口；delivery 不复用浏览器提供的工具列表 | `CodingTask.allowedTools` 目前是声明字段，默认 `WorkspaceCodingHarness` **未按其逐个校验**；真实 E2E 已通过既有工作区 Agent/AgentLoop 策略执行依赖安装与命令，但未做恶意越权/运行中撤权测试；delivery 未另设工具授权矩阵 |
| T04 证据伪造/自评通过 | 模型或前端自报测试通过、伪造检查报告、用过期候选/批次/环境的检查结果蒙混 | 检查报告由服务端 `buildCheckReports` 生成，**无 HTTP 写入 checks 接口**；`assessCandidate` 校验 candidate digest/checkBatchId/environment、必测恰好一项、evidenceId 非空、状态映射；全通过也只能 `awaiting_review`，必须人工 Review；`evidenceId` 由候选摘要+检查内容派生 | 本地检查与代码执行**在同一工作区/信任域**，不是独立 CI；真实 E2E 已执行真实 build/lint/test 且 passed，但 `evidenceId` 仍是哈希不是独立可校验 Artifact、输出仅保留 4000 字符；被攻陷的 harness 仍可伪造状态。不能当作独立验收证据；外部 CI 未接入 |
| T05 审批重放/越权审批 | 重放旧 Spec 审批、用另一个候选的审批、跨 revision 复用旧批准、绕过 owner/tenant | 审批与 Review 绑定 `spec.digest`/`candidate.digest`；`specApproval` 状态机、`record.status`、`attempt/candidate` 在 `mutate` 中复核；stale 时除重新提出 Spec 外写操作 409；重复同决定幂等、不同决定 409；`startCoding` 绑定 requestId 参数哈希；actor 从认证身份记录；RAG/Admin 沿用现有权限与 owner 校验 | 同一 owner 可提出 Spec、批准并 Review，**无四眼/双人强制**；单 owner 的 RAG Admin HTTP 真实 E2E 已通过；Admin→RAG 代理、真实 JWT/IAM/项目编辑者代审未验；并发 start/review 重放需真实 Redis 多实例测试 |
| T06 密钥/敏感数据泄露 | 把 Git token/密钥写入 Prompt、指令、状态、事件、检查输出或日志；模型/命令读取凭证 | 指令要求不读/不输出密钥；Spec 只含 repositoryId/artifactId，不含 token；Git 凭证由既有 Provider 服务端持有；状态字段限制指令/输出长度；不新增外部密钥 | delivery 未做独立的日志/错误脱敏扫描；检查命令输出（≤4000）与错误信息可能含敏感内容并存入 Redis，无 TTL/保留期控制；工作区环境是否暴露凭证沿用既有实现，**未审计**；不声称满足“Secret Manager/短时最小权限凭证”全部要求 |
| T07 自动合并/部署/生产访问 | Agent 或平台自动合并受保护分支、部署生产或访问生产数据 | 本轮无 PR/MR/merge/deploy 代码路径；`accepted` 只表示人工 Review 通过；`stages.test_deploy` 固定 `not_available`；无生产凭证接入；无自动 push | 后续接 Git/CI 时必须保持 `autoMerge=false`、受保护分支/生产部署人工审批；当前没有技术上的 Git 分支保护集成，仅靠“未实现” |
| T08 跨租户/跨用户访问 | 通过 threadId 猜解/重放访问其他租户交付、Admin 代理越权 | 每次 `loadContext` 通过 `ProductionWorkflowService.status()/handoffManifest()` 复用 V1 owner/tenant 校验；Admin 走 `admin:qa-ops:read` / `admin:qa-ops:write` + `ServiceTokenGuard` 内部接口 + 既有 `ownerUserId` 映射；不信任前端传 actor | delivery 状态 key 仅 `production:delivery:<threadId>`（无 tenant 前缀），隔离依赖 thread 唯一+V1 访问校验；单 owner RAG Admin HTTP E2E 已通过；真实多租户/跨用户 HTTP 与 Admin `ownerUserId` 映射链未验 |
| T09 状态损坏/并发重放/丢失 | 并发请求重复启动/重复 Review、Redis 锁失效、进程崩溃停 `coding`、状态被篡改或丢失 | `DeliveryStateStore` 同进程串行 + Redis `setIfAbsent` 30s 锁 + 写前复核状态/摘要；同决定幂等；attempt 上限 2；错误/取消按 attemptId 复核；stale 检测；JSON 损坏 409 | 锁无 fencing/续期，非事务读改写；**attempt 在 API 进程内异步执行，未入 BullMQ/Outbox**；重启可停在 `coding` 且无自动恢复；Redis 丢失/内存回退丢状态；单 API 重启后 Redis 记录可读已验证；多实例并发/锁竞争未验；Redis 被攻陷可改记录（无 MAC） |
| T10 资源滥用/无限循环 | 反复提出 Spec / 重跑 coding 消耗模型/沙箱资源；超长输入或输出撑爆存储 | `attempt.max=2`、指令截断 3900、check 输出 4000、事件上限 200；无 harness 直接 503；取消支持 | `proposeSpec` 可重置 attempt，无全局限流/配额/每日上限；无用量/成本统计；长任务没有独立 delivery 超时；持久化状态无 TTL；正式多用户前需配额/预审 |
| T11 审计不足/不可追溯 | 出问题后无法还原谁批准/谁审/改了什么/检查依据 | `DeliveryEvent` 记录 sequence/type/actor/时间/payload（spec/candidate/check/review/cancel/失败原因）；Spec/Candidate/Check 摘要可追溯；V1 handoff 有 contentHash/来源 | 事件内嵌于记录且仅保留最近 200 条，**非 append-only DB 审计**；AgentLoop 会写 `agent_runtime_events` 的 `agent.loop.*` 执行事件，但无 `agent_runs`/`agent_tasks` 行，spec/审批/check/review 不进入该表；模型成本缺失；记录销毁/过期策略未定义 |
| T12 外部依赖/供应链 | 未来接 OpenHands/OpenCode/Sandbox 镜像带来版本、许可证、代码执行风险 | 本轮不接外部 Harness/Sandbox 新组件；`CodingHarness` 接口隔离；POC 前版本核验为方案要求 | 真实 E2E 使用了本机 OpenSandbox 1.1.0（secureAccess=false）创建隔离工作区并执行命令；生产 secureAccess/资源硬限/egress/销毁未验；外部 Harness 未选型；不能宣称隔离/网络控制达标 |

## 3. 安全边界中的"未验证清单"

以下**不能**写为已通过，必须在目标环境验证并回写：

- Prompt Injection 用例集/红队测试（指令注入代码、交付物、Issue、PR 评论、工具返回）与模型拒绝率。
- **已做但非生产证明**：单任务真实 E2E（OpenSandbox artifact 来源 + DeepSeek + build/lint/test + 人工 Review accepted；Redis delivery 记录跨单实例重启可读，PG/Redis 既有 V1 数据正常读取；RAG Admin HTTP）。它不等于安全验收。
- 真实 OpenSandbox 的 CPU/内存/磁盘/PID 限制、secureAccess、出网 allowlist、任务后销毁。
- 真实 Git 克隆的凭证隔离、token 不出现在日志、命令输出；PR/MR 保护（未实现）。
- 真实 JWT/IAM/tenant 的跨用户/跨租户/撤权后重查、Admin→RAG `ownerUserId` 映射。
- 真实 Redis 多实例锁、并发 start/approve/review、崩溃/重启后的 `coding` 状态处理。
- 真实模型下写范围校验、测试脚本篡改、检查结果可信度；本次 E2E 只验证了正常路径。
- 检查输出/错误的脱敏与保留期限。

## 4. 与方案 §12 的差距（须显式记录）

- **§12.1 执行隔离**：复用既有 OpenSandbox/工作区；单任务真实 E2E 已验证一次隔离工作区创建/命令/检查；资源上限/销毁/生产隔离未验；attempt 不销毁临时环境（沿用工作区生命周期）；没有独立 delivery 级资源上限。
- **§12.2 凭证管理**：沿用既有 Provider 服务端凭证；没有 Secret Manager/任务级短期凭证/日志自动脱敏的新实现，已列残余风险。
- **§12.3 网络控制**：沿用既有默认拒绝出网配置；单任务 E2E 中依赖安装/测试成功，但未对 egress allowlist 与阻断做专项验证；未新增外部网络访问。
- **§12.4 人工审批边界**：Spec 审批 + 候选 Review 已实现；合并/部署/破坏性迁移/认证授权修改等仍无自动路径，需后续接入时补人工审批；当前无四眼/双人规则。
- **§12.5 Prompt Injection**：有提示词隔离与服务端写范围/工具/Review 兜底；无专用检测/评测、无“高风险工具二次授权”新模型；依赖既有工具策略。

## 5. 复审与验证

- 每次修改 `writePaths`/受保护路径规则、工具授权、审批绑定、存储/队列、Git/CI/Sandbox 接入时复审本文件。
- 安全验收只用真实执行结果；本轮本地自动化验证结果见 [验收标准](../quality/acceptance-criteria.md) §9 与 `ROADMAP.md`，T01–T12 的“未实测”项仍保留。`docs/OPERATIONS.md` 的既有安全说明仍是运行基线。
