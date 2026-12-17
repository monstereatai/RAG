# ADR-0003：模型网关与前端/Java 测试工具

- **状态**：Accepted（模型网关沿用现有 Provider；测试工具选型为 **Proposed/待 POC**）
- **范围**：模型网关、前端测试工具、Java 测试工具
- **关联**：方案 §4、§5、§6、§8.7、§18；`LlmProvider`、`docs/AGENT_RUNTIME.md`

## 背景

- 方案要求统一模型网关，并按前端 Vue/React（Vitest/Testing Library/Playwright）与后端 Java/Spring Boot（JUnit 5/Mockito/Testcontainers/REST Assured）建立分层测试。
- 仓库实际为 TypeScript/NestJS + React 管理端/用户端；没有 Java/Maven/Gradle/Spring Boot 目标项目；`apps/preview-runner` 的 Vue 依赖只是预览运行器，不是可验收的 Vue 业务项目。
- RAG API 现有测试为 Jest/ts-jest；Admin Web 为 Vitest + Testing Library；工作区检查仅暴露 `lint/test/build` 三类脚本，尚未接入 Playwright、JUnit、Testcontainers、REST Assured、Pact 或 API 契约测试。
- 本轮环境无真实模型与外部仓库/CI；方案 §0.1 要求版本必须核验，不能凭记忆声称工具版本或选型已验证。

## 备选方案

### 模型网关

- A. 新建统一模型网关/独立模型服务。
- B. 沿用现有 `LlmProvider`（DashScope/OpenAI 兼容 Provider 解析、fallback、调用预算/用量包装）并保持模型配置在服务端（本轮采用）。
- C. 为数字工程师另建一套模型调用封装。

### 前端测试工具

- A. 本轮落地 Vue Test Utils/Vitest + React Testing Library + Playwright。
- B. 先沿用仓库已有 Jest/Vitest 测试与工作区 `lint/test/build` 抽象，待真实 Vue/React POC 任务后按官方文档核验并选用（本轮采用）。

### Java 测试工具

- A. 本轮接入 JUnit/Mockito/Testcontainers/REST Assured。
- B. 明确暂无 Java 目标项目，不在本轮引入/宣称 Java 测试矩阵；待 Java POC 仓库与环境可用后按方案选定（本轮采用）。

## 决策

1. **模型网关**：继续使用现有 `LlmProvider`（`getModel`/`getAgenticModel`、Provider fallback 与预算包装）；数字工程师的岗位生成沿用同一 Provider，工作区 Agent 也经现有 `ProductionProjectWorkspaceAgentService` 调用它；不新建模型网关。
2. **不新增模型/成本审计**：本轮 delivery 不记录模型名、token 用量或费用；现有 Agent Run 用量统计不在 delivery 路径中。方案 §8.7 的成本与模型配置记录标为未实现，后续接入时需进入 Spec/运行事件/审计。
3. **测试工具边界**：
   - 平台自身验证采用仓库现有 Jest（RAG API，含 delivery 单测/工作区 mock）与 Vitest（Admin Web 交付 UI）；这些只证明平台代码行为，不是业务项目测试能力。
   - `requiredChecks` 本轮固定为 `lint/test/build`，由既有工作区验证执行；`skipped` 不视为通过。
   - 不新增/不宣称通过 Playwright 或浏览器 E2E；无 Vue/React/Java 目标时，不靠 mock 结果声称专业 Agent 能力。
4. **按 POC 再选型**：待业务提供真实任务（Vue、React、Java/Spring Boot）后，按方案 §0.1/§18 核对官方当前稳定版本、许可证与依赖，再形成同目录下的后续 ADR；不得写死未经核验的版本号。
5. **OpenAPI/契约测试**见 ADR-0004；本 ADR 不重复。

## 影响

- 正面：不引入新模型/测试依赖，不增加本轮环境风险；平台单测可离线验证控制面；模型供应商仍可经现有 Provider 切换。
- 负面：没有模型成本与使用审计；没有独立模型网关的配额/路由；不能证明 Vue/React/Java 专业测试能力；POC §14.2 明确要求的 Vue/React/Java 任务均不满足。
- 未来切换模型/供应商会影响复现性；当前 Spec sources 未记录 model/gateway 版本（promptVersion 与 instructionDigest 已记录），需在需要严格复现时补。

## 风险与缓解

| 风险 | 缓解/现状 |
| --- | --- |
| 模型自评/错误被当验收 | delivery 门禁由确定性本地检查和人工 Review 组成；模型不自报通过 |
| 无成本记录 | 明确标未实现；后续接入模型用量与预算；不写实测成本 |
| 无 Java/Vue 测试能力 | 不宣称满足 §16.2/§16.3/§16.4；POC 前置条件为真实任务与工具链 |
| 工具版本漂移 | 未选型不写版本；POC 时按官方当前稳定版和许可证核验后记录 ADR |
| 测试只在 mock harness 层 | 真实 Workspace/AgentLoop/模型验证列待环境，不能写成已通过 |

## 验证

- 平台单测：RAG API Jest（delivery、workflow、Admin API）、Admin Web Vitest、TypeScript；具体命令见 [验收标准](../../quality/acceptance-criteria.md)。
- 业务测试：无 POC 仓库/任务，未执行；不报告通过率。
- 后续 POC 记录：工具名、官方版本、许可证、任务/diff/测试证据、通过与返工统计。

## 复审条件

- 选定真实 Vue/React/Java POC 任务并具备运行环境；
- 需要模型成本核算、多模型路由、成本上限或审计合规；
- 引入外部 Harness 或 CI 后需要调整测试工具矩阵；
- 模型供应商/API 发生不兼容变更，或需要记录模型版本保证复现。
