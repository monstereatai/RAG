# 实施计划：测试问题驱动的修复工作流

## 已确认上下文

- `ProductionWorkflowService` 的岗位 DAG 是固定业务需求流程，本次不改该 DAG。
- 代码工作区已有 `CodingTaskService`，支持 ZIP Artifact、前端／后端 Coding、QA verify、异步队列、取消、审阅和 Artifact 导出。
- `agent_tasks` 已有 `parentTaskId`、`dependsOnTaskIds`、`inputArtifactIds`、`outputArtifactId`、`codingContext`、`verification`、owner／tenant／thread 和状态字段，可承载修复问题及任务链，不需要 schema 变更。
- 单一 Workspace 有租约串行约束；首版任务依赖可编辑，但按依赖顺序串行执行。
- 工作区当前位于受保护的 `main` 且有多项既有未提交改动。本次不切换分支，不改写或清理现有差异；`ROADMAP.md` 已有用户改动，更新时只追加本变更记录。
- OpenSandbox 目标配置不可用，本次不做真实 Sandbox E2E。

## 方案

- 数据流：QA 报告与用户补充 → RAG API 校验身份及源 Artifact → 现有 LLM Provider 输出 schema 化修复计划 → Admin Web 显示可编辑任务列表与依赖 → 用户确认 → 创建修复根任务及 Coding Task → 每个任务完成后将输出 Artifact 传给下一任务 → 自动提交最终 QA → 用户审阅／失败续修。
- 持久状态：使用既有 `AgentTaskEntity`。修复根任务保存问题和计划 JSON；每个前端／后端／QA 子任务使用现有 Coding Task 状态、`parentTaskId`、依赖和 Artifact 字段。新增 `repair_issue` 仅扩展应用层 taskType 字符串契约，不改数据库列类型或 migration。
- API：在现有 `workflows/:threadId/workspace` 路由下新增“提出计划、确认启动、读取修复任务状态”端点；Admin API 只做代理并延续当前 owner／tenant 鉴权。
- 执行：确认启动后只派发第一个可执行代码任务；Worker 完成任务后根据已确认依赖选择下一项，更新输入 Artifact；代码任务全完成后派发 QA verify。QA 失败不自动无限重试，由用户查看报告后发起下一轮计划。
- 前端：在 QA 报告结果区加入“创建修复任务”按钮与 Drawer；问题字段和计划编辑放在同一流程，确认前显示完整任务顺序；执行中展示任务状态、输出 Artifact 和 QA 报告入口。
- 兼容性与回退：旧工作流和任务 API 保持原样；关闭新增入口即可停止创建新修复计划，已有任务继续沿既有 AgentTask/CodingTask 查询与控制接口收尾。无 schema migration。

## 文件清单

| 文件 | 操作 | 原因 | 对应 AC |
| --- | --- | --- | --- |
| `apps/rag-api/src/providers/db/entities/agent-task.entity.ts` | modify | 扩展应用层 taskType 为修复问题类型；复用现有 varchar/text 列 | AC-03 |
| `apps/rag-api/src/modules/agent-tasks/agent-tasks.service.ts`、`.spec.ts` | modify | 创建和读取修复根任务、子任务关系及更新修复状态 | AC-03–05 |
| `apps/rag-api/src/modules/workflow/production-repair-plan.ts`、`.spec.ts` | add | 定义修复计划结构、角色约束与依赖校验 | AC-02 |
| `apps/rag-api/src/modules/workflow/production-repair-workflow.service.ts`、`.spec.ts` | add | 计划生成、确认启动、任务链调度、QA 续修状态编排 | AC-01–05 |
| `apps/rag-api/src/modules/workflow/production-project-workspace.dto.ts` | modify | 增加提出计划、编辑计划和确认启动 DTO | AC-01–03 |
| `apps/rag-api/src/modules/workflow/coding-task.service.ts`、`.spec.ts` | modify | 支持修复任务父子关联、输出 Artifact 链接及完成后的下一步派发 | AC-03–04 |
| `apps/rag-api/src/modules/workflow/workflow.module.ts` | modify | 注册修复工作流服务 | AC-01–04 |
| `apps/rag-api/src/modules/agent-ops-admin/agent-ops-admin.controller.ts`、`.spec.ts` | modify | 增加受 owner／tenant／thread 校验保护的修复 API | AC-01–05 |
| `apps/admin-api/src/modules/agent-ops/agent-ops.controller.ts`、`.spec.ts` | modify | 代理修复计划与任务状态 API | AC-01–05 |
| `apps/admin-api/src/modules/rag-client/rag-client-workflows.ts` | modify | 添加 RAG 修复 API 客户端代理 | AC-01–05 |
| `apps/admin-web/src/pages/agent-ops/workspace-service.ts` | modify | 调用修复计划和状态 API | AC-01–04 |
| `apps/admin-web/src/pages/agent-ops/workflow-detail/workflow-detail-shared.tsx` | modify | 增加修复计划和根任务前端类型 | AC-01–04 |
| `apps/admin-web/src/pages/agent-ops/workflow-detail/workflow-detail-workspace-controller.ts`、`.spec.tsx` | modify | 管理提出、编辑、确认计划和进度读取 | AC-01–04 |
| `apps/admin-web/src/pages/agent-ops/workflow-detail/workflow-detail-artifact-sections.tsx` | modify | 在 QA 报告上增加入口、计划 Drawer 与修复状态 | AC-01–04 |
| `ROADMAP.md` | modify | 记录实现范围和实际验证状态；保留文件中既有改动 | 全部 AC |
| `specs/005-issue-driven-fix-workflow/tasks.md`、`verify.md` | add | 记录任务状态与真实验证证据 | 全部 AC |

## 执行顺序

1. T001：实现计划 schema、AI 提案、角色与依赖校验以及修复根任务持久化。
2. T002：实现 Coding Task 父子关系、单 Artifact 顺序传递、自动最终 QA 和失败后续修入口。
3. T003：接通 Admin API 与工作流详情 UI，支持从 QA 报告创建、编辑、确认和跟踪修复。
4. T004：跑定向测试、构建、lint、范围检查并更新 `verify.md` 与 `ROADMAP.md`。

## 验证计划

| 层级 | 命令或操作 | 通过条件 |
| --- | --- | --- |
| RAG unit | `cd apps/rag-api && npm test -- --runInBand src/modules/agent-tasks/agent-tasks.service.spec.ts src/modules/workflow/production-repair-plan.spec.ts src/modules/workflow/production-repair-workflow.service.spec.ts src/modules/workflow/coding-task.service.spec.ts src/modules/agent-ops-admin/agent-ops-admin.controller.spec.ts` | 计划结构、身份校验、幂等、任务链和 QA 续修用例通过 |
| RAG build | `cd apps/rag-api && npm run build` | 编译通过 |
| RAG lint | `cd apps/rag-api && npx eslint <本次变更的 RAG TypeScript 文件>` | 变更文件通过 |
| Admin API | `pnpm --dir apps/admin-api exec tsc --noEmit` 与相关 Jest | API 代理类型与测试通过 |
| Admin Web | 相关 Vitest、`pnpm --dir apps/admin-web run lint`、`pnpm --dir apps/admin-web run build` | 页面交互、类型、lint 和构建通过；若被既有基线错误阻断，记录文件及证据 |
| 范围 | `git diff --check` 与 `scope_gate.py check` | 无空白错误，新增改动落在获批范围；不包含已有用户修改 |
| 环境边界 | 不运行真实 OpenSandbox E2E | 记录未配置 Server／凭证，不宣称通过 |

## 执行控制

- 状态恢复：on
- 独立审查：off（未请求独立审查 Agent）
- 分支策略：当前分支；不创建或切换分支
- 提交策略：none

## 状态机注册

- 已注册 AC：AC-01–AC-05
- 任务：T001–T004
- 状态文件：`specs/005-issue-driven-fix-workflow/state.json`

## 风险与回退

- 风险：模型可能提出不可执行的岗位或循环依赖；所有提案必须经过 schema、权限和 DAG 校验，用户确认前不派发。
- 风险：同一 Workspace 仅允许串行写入；任务间 Artifact 传递或 Worker 故障后恢复必须沿用现有 Coding Task 幂等和租约机制。
- 风险：目标 OpenSandbox 未配置，代码级验证不能证明真实沙箱的隔离与运行行为。
- 回退：本次不新增 schema；隐藏或停止调用修复 API 即不创建新修复任务，已有任务仍由现有任务状态接口读取。

## 审批

- Plan 状态：draft
- 批准人：待确认
- 批准时间：待确认
