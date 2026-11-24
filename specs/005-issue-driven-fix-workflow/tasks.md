# 任务清单：测试问题驱动的修复工作流

Plan 获批后，按状态机注册的文件白名单和验证命令执行；当前所有任务均为 `pending`。

## T001：修复计划提案与持久化

- 依赖：无
- 允许文件：`apps/rag-api/src/modules/agent-tasks/**`、`apps/rag-api/src/providers/db/entities/agent-task.entity.ts`、`apps/rag-api/src/modules/workflow/production-repair-plan*`、`apps/rag-api/src/modules/workflow/production-repair-workflow.service*`、`apps/rag-api/src/modules/workflow/production-project-workspace.dto.ts`、`apps/rag-api/src/modules/workflow/workflow.module.ts`、`apps/rag-api/src/modules/agent-ops-admin/agent-ops-admin.controller*`
- 操作：实现 QA 结果读取、结构化 AI 修复计划、前后端角色限制、依赖校验、计划确认和修复根任务持久化；不创建 migration。
- 对应 AC：AC-01、AC-02、AC-03、AC-05
- 验证：`cd apps/rag-api && npm test -- --runInBand src/modules/agent-tasks/agent-tasks.service.spec.ts src/modules/workflow/production-repair-plan.spec.ts src/modules/workflow/production-repair-workflow.service.spec.ts src/modules/agent-ops-admin/agent-ops-admin.controller.spec.ts`
- 状态：pending

## T002：修复任务执行与 QA 回归链

- 依赖：T001
- 允许文件：`apps/rag-api/src/modules/workflow/coding-task.service.ts`、`apps/rag-api/src/modules/workflow/coding-task.service.spec.ts`、`apps/rag-api/src/modules/workflow/production-repair-workflow.service*`、`apps/rag-api/src/modules/agent-tasks/**`
- 操作：串行派发已确认的编码任务，使用上一步输出 Artifact 作为下一步输入；全部编码完成后派发 QA；失败时保留问题并支持重新规划。
- 对应 AC：AC-03、AC-04、AC-05
- 验证：`cd apps/rag-api && npm test -- --runInBand src/modules/workflow/coding-task.service.spec.ts src/modules/workflow/production-repair-workflow.service.spec.ts`
- 状态：pending

## T003：Admin API 与工作流详情交互

- 依赖：T001、T002
- 允许文件：`apps/admin-api/src/modules/agent-ops/**`、`apps/admin-api/src/modules/rag-client/rag-client-workflows.ts`、`apps/admin-web/src/pages/agent-ops/workspace-service.ts`、`apps/admin-web/src/pages/agent-ops/workflow-detail/**`
- 操作：在 QA 报告展示修复入口、问题表单、可编辑计划和执行状态；复用现有 Admin API 鉴权代理。
- 对应 AC：AC-01–AC-05
- 验证：相关 Admin API Jest、工作流页面 Vitest、Admin API TypeScript 检查及 Admin Web lint/build。
- 状态：pending

## T004：回归验证与文档收口

- 依赖：T001、T002、T003
- 允许文件：`ROADMAP.md`、`specs/005-issue-driven-fix-workflow/verify.md`
- 操作：执行计划验证，审阅差异，记录 OpenSandbox 环境限制并同步路线图。
- 对应 AC：AC-01–AC-05
- 验证：`git diff --check`
- 状态：pending
