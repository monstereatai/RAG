# ADR-0002：Harness、Sandbox 与 Git Provider 集成边界

- **状态**：Accepted（2026-12-17，本轮边界）；OpenHands vs OpenCode 选型为 **Proposed（未 POC）**；生产 Sandbox 配置、Git PR/CI 为 **待验收**
- **范围**：OpenHands vs OpenCode、Sandbox 技术选型、Git Provider 集成
- **关联**：方案 §8.4、§8.5、§12.1、§13、§18；`CodingHarness` / `WorkspaceCodingHarness` 代码

## 背景

- 方案要求以统一 `CodeHarnessAdapter` 避免业务依赖专有 Harness 对象；先验证 OpenHands SDK/Agent Server，OpenCode 作为备选；同时要求独立 Sandbox、最小凭证与出网控制。
- 仓库已存在生产项目工作区：`ProductionProjectWorkspaceService` 通过 OpenSandbox 提供隔离工作区（ZIP 或 Git 仓库来源、受控命令、检查、预览、导出、销毁），`ProductionProjectWorkspaceAgentService` 通过现有 `AgentLoopService` 控制工作区 Agent。
- Git 侧已有 `ProductionGitProviderService` 只读列举/解析 GitHub、Gitee、GitLab 仓库；工作区可手工确认 push `codex/<threadId>` 分支，但没有 PR/MR API 与 CI 集成。
- 初次盘点时 Docker daemon/OpenSandbox/Redis/PG 未运行；随后已启动本机 Docker 环境并完成一次真实 artifact 来源的 OpenSandbox + DeepSeek 交付 E2E。仍无 Git Provider 写凭据，不能对任意外部 Harness 的当前版本、许可证、API 或部署条件做真实核验（方案 §0.1 要求版本必须核验）。

## 备选方案

### Harness

- A. 本轮直接接入 OpenHands（方案首选），再按 POC 决定是否接 OpenCode。
- B. 本轮直接选 OpenCode。
- C. 先定义 `CodingHarness` 接口，默认复用已有 Workspace Agent/AgentLoop；OpenHands/OpenCode 等外部 Harness 只保留接口与 POC 计划（本轮采用）。

### Sandbox

- A. 复用现有 `ProductionProjectWorkspaceService` + OpenSandbox 工作区（本轮采用）。
- B. 新建独立 Sandbox 技术栈/容器编排。
- C. 直接宿主机目录执行（拒绝，违反方案 §12.1）。

### Git Provider

- A. 本轮接入 PR/MR 创建与自动 push。
- B. 复用现有只读 Git Provider 与仓库/分支来源；PR/MR、CI、commit 只保留接口与待验收（本轮采用）。
- C. 暂不使用 Git 来源，只支持 Artifact ZIP。

## 决策

1. **Harness：接口先行，默认复用内部适配**
   - `delivery/coding-harness.ts` 定义 `CodingTask`、`CodingResult`、`CodingCheckResult`、`CodingHarness`（`execute` + 可选 `cancel`）。
   - 默认 `WorkspaceCodingHarness` 直接复用 `ProductionProjectWorkspaceService`、`ProductionProjectWorkspaceAgentService` 和 `AgentLoopService`；不新建 Agent 循环、不调用外部 Harness 进程。
   - **OpenHands vs OpenCode 未选型**，状态 `Proposed`；本轮不填写任何版本号，不以记忆断言许可证/API。只有在外部环境可用并按方案做版本核对与 POC 后再写 Accepted ADR。
2. **Sandbox：复用既有 OpenSandbox 路径**
   - 不新建 Sandbox 技术栈；隔离、依赖安装、命令、预览、销毁与网络策略沿用 `docs/OPERATIONS.md` 的既有 OpenSandbox 配置。
   - 真实 E2E 已验证一次 OpenSandbox 工作区创建、命令/编码与检查（artifact 来源、DeepSeek）；销毁、资源限制、egress、tenant 传递、Git 仓库 clone/baseCommit 仍**不宣称**已验收，继续待目标环境。
   - 工作区来源有两种：已审核代码 ZIP `artifact`，或 Git `repository`；repository 路径要求克隆后的 `HEAD` 精确等于 Spec `baseCommit`，不做任意 commit checkout。
3. **Git Provider：只读复用，不交付 PR/MR**
   - 本轮复用现有 Git Provider 的仓库列表/解析与工作区 Git 克隆；`accepted` 不推送、不合并、不部署。
   - 不实现 Git commit、branch push、PR/MR、CI 状态回传或受保护分支合并；候选 `revision` 默认取工作区 `filesSha256`，`commit` 可为空。
   - 后续若接 PR/CI，应以独立 `GitDeliveryAdapter` + 幂等键/远端对账实现，并保持 `autoMerge=false`、受保护分支与生产部署人工审批。
4. **凭证与网络**沿用既有 Provider/环境配置：Git token 只在服务端持有，不下发浏览器/Prompt；默认拒绝出网、按 allowlist 放行；本 ADR 不新增凭证方案。

## 影响

- 正面：本轮不依赖未核验的外部 Harness/API，不阻塞控制面交付；接口可替换，未来 POC 易比较。
- 负面：不能宣称满足方案 §14 的 OpenHands/OpenCode POC、PR 接受率或 CI 通过率；没有独立外部执行边界；当前测试只能覆盖 mock harness。
- 对比口径：将来 OpenHands/OpenCode 评估必须记录当前稳定版本、许可证/依赖/安全公告、部署条件、REST/WS 接入、隔离、成本与任务通过率；本 ADR 不预填结论。

## 风险与缓解

| 风险 | 现状/缓解 |
| --- | --- |
| 现有 Workspace 适配器不能代表通用 Harness 能力 | `CodingHarness` 隔离业务；POC 时以真实任务对比，必要时替换适配器 |
| 生产环境无 Sandbox/出网/资源硬限 | 本机 Docker 已完成一次 artifact 来源真实 E2E；生产资源硬限/egress/PID/销毁与 Git PR/CI 仍待验收；见 `docs/OPERATIONS.md` 缺口 |
| Git 无 PR/MR/CI，候选无 commit | 文档与 UI 明示；`test_deploy` 为 `not_available`；不把 accepted 当发布 |
| `baseCommit` 只校验当前默认分支 HEAD | 失败即 409，不 checkout 任意基线；后续 Git adapter 需补齐基线解析 |
| 外部 Harness 版本/许可证未知 | 未选型，标 Proposed；POC 前不得写具体版本或“已验证” |

## 验证

- 本地可验证：`CodingHarness` 协议、`runCodingChange`/`assertValidCodingResult`、`WorkspaceCodingHarness` 的路径检查逻辑（以 mock/单测为准）。
- 已验证（单任务）：真实 OpenSandbox 创建、DeepSeek 编码、真实 diff 与 build/lint/test 检查、人工 Review 至 accepted（artifact 来源）。待环境验证：销毁/资源限制/取消超时、Git 克隆与 `baseCommit` 对齐、PR/CI、可选 OpenHands/OpenCode POC。
- 结果回写约定：只把真实执行输出写入 `ROADMAP.md`/验收记录；未执行时保持 `skipped/blocked`，不填报通过。

## 复审条件

- 真实环境恢复并开始 Harness POC，或选定新的 Sandbox 部署（含生产 secureAccess/资源硬限）；
- 需要 PR/MR、分支写回、CI 回调或测试环境部署，或需要从任意 `baseCommit` 创建隔离工作区；
- 安全评审要求更严格的隔离/凭证模型；
- 外部 Harness 的版本、API 或许可证发生变化时。
