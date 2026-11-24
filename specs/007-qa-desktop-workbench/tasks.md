# 任务清单：RAG Admin Web 桌面端 AI 工作台

## T001：P0-A 工作台布局

- 依赖：无
- 允许文件：`apps/admin-web/src/pages/qa-ops/workbench/workbench-layout.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-layout.module.less`、`apps/admin-web/src/pages/qa-ops/workbench/use-workbench-layout.ts`、`apps/admin-web/src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx`
- 操作：实现可调、可折叠、具备断点布局和 localStorage 偏好的三栏插槽组件及会话/任务上下文栏；损坏/越界偏好安全回退。
- 对应 AC：AC-01
- 验证：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx`
- 状态机验证命令：`add-task --command 'pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T001.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T001.json`
- 完成定义：同一测试文件覆盖 WorkbenchLayout 核心渲染/面板约束及 hook 偏好边界；工作台 API 可由 `QaOpsView` 用 children/slots 接入。
- 状态：completed

## T002：P0-B 聊天行为与请求生命周期

- 依赖：无
- 允许文件：`apps/admin-web/src/pages/qa-ops/qa-ops-controller.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-controller-utils.ts`、`apps/admin-web/src/pages/qa-ops/qa-ops-types.ts`、`apps/admin-web/src/pages/qa-ops/qa-ops-controller.spec.tsx`
- 操作：只在接近底部时自动跟随；向用户暴露真实 AbortController 停止状态；切换 thread 时隔离旧异步结果；向前置入历史消息时保留阅读锚点；将文件选择与拖放统一接到 `handleAttachmentFiles(files)`，并保留失败重试入口。
- 对应 AC：AC-02
- 验证：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops/qa-ops-controller.spec.tsx`
- 状态机验证命令：`add-task --command 'pnpm --dir apps/admin-web run test -- src/pages/qa-ops/qa-ops-controller.spec.tsx'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T002.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T002.json`
- 完成定义：定向测试覆盖停止、跟随判定与切换会话竞争；公开 controller 返回值可供 View 接入。
- 状态：completed

## T003：P0-C 文件与 Artifact 工作区

- 依赖：无
- 允许文件：`apps/admin-web/src/pages/qa-ops/service.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-data.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.module.less`、`apps/admin-web/src/pages/qa-ops/workbench/artifact-preview.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-data.spec.ts`、`apps/admin-web/src/pages/qa-ops/workbench/artifact-preview.spec.tsx`
- 操作：按当前 thread 加载附件、QA Artifact 和可用的 Production Artifact；复用现有鉴权下载/源文件 API，预览支持类型并为其他类型提供下载降级；测试文件覆盖工作区文件选择、空态和下载交互。
- 对应 AC：AC-03
- 验证：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workspace-data.spec.ts src/pages/qa-ops/workbench/artifact-preview.spec.tsx`
- 状态机验证命令：`add-task --command 'pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workspace-data.spec.ts src/pages/qa-ops/workbench/artifact-preview.spec.tsx'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T003.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T003.json`
- 完成定义：没有跨 thread 列表或迟到结果污染；预览加载、错误、未知类型和下载行为有测试。
- 状态：completed

## T004：P0-D 真实任务状态适配

- 依赖：无
- 允许文件：`apps/admin-web/src/pages/qa-ops/workbench/workbench-tasks.ts`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.module.less`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-tasks.spec.ts`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.spec.tsx`
- 操作：适配 thread-scoped Workflow/AgentTask/CodingTask 真实状态和可用详情/操作；只用一个 hook 负责恢复、轮询和清理；敏感事件值不显示。
- 对应 AC：AC-04
- 验证：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workbench-tasks.spec.ts src/pages/qa-ops/workbench/task-progress-panel.spec.tsx`
- 状态机验证命令：`add-task --command 'pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workbench-tasks.spec.ts src/pages/qa-ops/workbench/task-progress-panel.spec.tsx'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T004.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T004.json`
- 完成定义：刷新可按 thread 恢复真实任务；未知服务端状态有安全降级；异步状态和操作反馈有定向测试。
- 状态：completed

## T005：工作台集成和 P0 回归

- 依赖：T001、T002、T003、T004
- 允许文件：`apps/admin-web/src/pages/qa-ops/qa-ops-view.tsx`、`apps/admin-web/src/global.less`、`apps/admin-web/src/pages/qa-ops/qa-ops-view-utils.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-view.spec.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-controller.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-controller.spec.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-data.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-data.spec.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-layout.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/use-workbench-layout.ts`、`apps/admin-web/src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.spec.tsx`
- 操作：以三栏容器接入旧会话/聊天视图与工作区；在聊天视图绑定拖放上传并实现复制消息/代码；保留 Artifact 创建/分享流程；由工作区 Artifact 轮询同步消息状态并移除重复轮询；不显示上一 thread 的文件/任务；收敛旧全局两栏样式。
- 对应 AC：AC-01、AC-02、AC-03、AC-04
- 验证：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops`
- 状态机验证命令：`add-task --depends-on T001 --depends-on T002 --depends-on T003 --depends-on T004 --command 'pnpm --dir apps/admin-web run test -- src/pages/qa-ops'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T005.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T005.json`
- 完成定义：QA 页面各交互组件接入；`qa-ops-view.spec.tsx` 覆盖消息/代码复制与拖放绑定，定向 QA 测试通过；无重复 Artifact/Task 轮询。
- 状态：completed

## T006：受支持的 P1 效率能力

- 依赖：T005
- 允许文件：`apps/admin-web/src/pages/qa-ops/qa-ops-view.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-view.spec.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-shortcuts.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-shortcuts.spec.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.module.less`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.spec.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.module.less`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.spec.tsx`
- 操作：实现 Cmd/Ctrl+K 当前已加载数据搜索、Cmd/Ctrl+Enter 发送、当前 thread 文件排序/筛选；只在服务端已有真实数据时呈现版本/Diff 入口。
- 对应 AC：AC-05
- 验证：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops/qa-ops-view.spec.tsx src/pages/qa-ops/workbench/workbench-shortcuts.spec.ts src/pages/qa-ops/workbench/workspace-panel.spec.tsx src/pages/qa-ops/workbench/task-progress-panel.spec.tsx`
- 状态机验证命令：`add-task --depends-on T005 --command 'pnpm --dir apps/admin-web run test -- src/pages/qa-ops/qa-ops-view.spec.tsx src/pages/qa-ops/workbench/workbench-shortcuts.spec.ts src/pages/qa-ops/workbench/workspace-panel.spec.tsx src/pages/qa-ops/workbench/task-progress-panel.spec.tsx'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T006.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T006.json`
- 完成定义：所列快捷键与筛选有单测、无 IME 冲突；不补造后端功能。
- 状态：completed

## T007：集成验证与进度记录

- 依赖：T001、T002、T003、T004、T005、T006
- 允许文件：`apps/admin-web/src/typings.d.ts`、`apps/admin-web/src/pages/qa-ops/qa-ops-view.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-view.spec.tsx`、`apps/admin-web/src/pages/qa-ops/qa-ops-view-utils.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-layout.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-tasks.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workbench-tasks.spec.ts`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.tsx`、`apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.spec.tsx`、`ROADMAP.md`、`specs/007-qa-desktop-workbench/**`（仅任务级状态和证据工件；`scope-internal` 排除该流程目录）
- 操作：执行完整包验证和浏览器手工验收；修复本轮集成检查发现的问题；按 AC 记录实测结果、基线失败和环境阻塞；增量更新根 ROADMAP。
- 对应 AC：AC-01、AC-02、AC-03、AC-04、AC-05
- 验证命令：`pnpm --dir apps/admin-web run test -- src/pages/qa-ops`；`pnpm --dir apps/admin-web run lint`；`pnpm --dir apps/admin-web exec antd lint ./src`；`pnpm --dir apps/admin-web run build`；`git diff --check`
- 状态机验证命令：对以上五条精确命令分别执行 `add-task --depends-on T001 --depends-on T002 --depends-on T003 --depends-on T004 --depends-on T005 --depends-on T006 --command '<命令>'`
- 范围基线：`specs/007-qa-desktop-workbench/scope-baseline-T007.json`
- 范围报告：`specs/007-qa-desktop-workbench/scope-report-T007.json`
- 完成定义：所有命令及浏览器动作记录真实结果；`verify.md` 的每个 AC 都有通过证据或明确未完成原因。
- 状态：completed（浏览器验收阻塞已记录，后续需目标 API 与登录态复验）
