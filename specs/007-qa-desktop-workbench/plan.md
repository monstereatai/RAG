# 实施计划：RAG Admin Web 桌面端 AI 工作台

## 已确认上下文

- 相关模块：`apps/admin-web/src/pages/qa-ops/`、`apps/admin-web/src/pages/agent-ops/`、`apps/admin-web/src/global.less`。
- 现有行为：QA 页面提供会话、流式回答、岗位/模型/插件、附件、引用、QA Artifact、TTS、Bad Case、分享和下载；`AdminShell` 保留全局导航。
- 真实数据来源：QA 附件/Artifact 按 thread 查询；Workflow/AgentTask/CodingTask 和 Production Artifact 复用 Admin Ops 现有 thread/task API；CodingTask 操作同时校验 taskId 与 threadId。
- 不确定项：登录态浏览器和可操作的真实后台任务能否在实施时使用；不可用时仅记录未实测，不用 mock 冒充 E2E。
- 外部接口基线：QA Artifact 没有专用 preview API，可通过现有鉴权下载响应读取 Blob；没有通用 Workspace 文件树或 unified Diff。

## 方案

- 数据流：`QaOpsView` 继续作为页面组合入口；新增三栏 `WorkbenchLayout`，包含当前会话/任务上下文栏；左栏复用现有会话列表，中栏复用现有聊天 UI，右栏接入独立的文件/Artifact 与任务面板。
- 布局：使用当前 antd 6.4.5 的 `Splitter`（本机 `pnpm exec antd info Splitter` 已核对）实现面板宽度/边界/折叠；窄屏切换为单面板或覆盖面板；CSS 放在页面模块样式，避免继续增加全局样式。
- 偏好：只把面板宽度和折叠状态写入单一版本化 localStorage key；读取时校验并限制到合法范围，不写业务数据库。
- 聊天：沿用 controller 的 AbortController 和现有流接口；修正滚动跟随，只在用户接近底部时跟随；历史消息前置加载时保留滚动锚点；显式停止、复制、附件重试/拖放和键盘行为在原消息状态上实现，切换 thread 后忽略旧请求结果。
- 文件/Artifact：用一个 workspace 数据入口按当前 thread 加载附件、QA Artifact 及（该 thread 确为 Workflow 时）Production Artifact。预览复用已有鉴权下载/源文件 API，支持 Markdown、文本、代码和图片；浏览器原生 PDF 预览不可用时回退下载；不支持类型显示信息与下载。任何 HTML 预览都限制在 sandbox iframe，不执行任意脚本。
- 任务：单一 hook 通过现有 `getAgentTasks(threadId)` 恢复任务；按真实任务类型读取 Workflow/CodingTask 详情，并调用现有取消、恢复和审批接口。用纯 ViewModel 映射真实状态，不新增状态；切换会话时清理轮询/请求；工具事件摘要先做敏感字段过滤。
- Diff：只展示接口确实提供的文件校验摘要或 Artifact 编辑版本差异；普通聊天/无数据时显示说明性空态。
- 兼容：原有 Artifact 生成/分享对话框仍可使用；仅替换过宽的 Artifact Drawer 展示入口，不复制 AdminShell 导航，不改后端、数据库、权限、租户逻辑或依赖。

## 文件清单

| 文件 | 操作 | 原因 | 对应 AC |
| --- | --- | --- | --- |
| `apps/admin-web/src/pages/qa-ops/workbench/workbench-layout.tsx` | add/modify | 三栏插槽布局和响应式面板；Splitter 受控拖动同步 | AC-01 |
| `apps/admin-web/src/pages/qa-ops/workbench/workbench-layout.module.less` | add | 工作台专属布局与断点样式 | AC-01 |
| `apps/admin-web/src/pages/qa-ops/workbench/use-workbench-layout.ts` | add/modify | 面板偏好读取、校验、持久化和拖动更新 | AC-01 |
| `apps/admin-web/src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx` | add/modify | 布局组件渲染、面板约束、偏好恢复和拖动同步测试 | AC-01 |
| `apps/admin-web/src/pages/qa-ops/qa-ops-controller.tsx` | modify | 滚动策略、停止、附件/切换安全；集成时移除重复 Artifact 轮询 | AC-02、AC-03 |
| `apps/admin-web/src/pages/qa-ops/qa-ops-controller-utils.ts` | modify | 纯状态/滚动辅助逻辑 | AC-02 |
| `apps/admin-web/src/pages/qa-ops/qa-ops-types.ts` | modify | 显式支持停止等可观察消息状态 | AC-02 |
| `apps/admin-web/src/pages/qa-ops/qa-ops-controller.spec.tsx` | add | Controller 行为和请求生命周期测试 | AC-02 |
| `apps/admin-web/src/pages/qa-ops/service.ts` | modify | 通过现有认证下载路由读取 Artifact Blob | AC-03 |
| `apps/admin-web/src/pages/qa-ops/workbench/workspace-data.ts` | add/modify | 按 thread 聚合真实附件和 Artifact 数据，并将状态同步到对话 | AC-03 |
| `apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.tsx` | add/modify | 文件/预览/变更/执行工作区容器及 Artifact 状态回调 | AC-03、AC-04 |
| `apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.module.less` | add | 工作区局部样式 | AC-03、AC-04 |
| `apps/admin-web/src/pages/qa-ops/workbench/artifact-preview.tsx` | add | 支持格式预览、加载和降级状态 | AC-03 |
| `apps/admin-web/src/pages/qa-ops/workbench/workspace-data.spec.ts` | add | thread 隔离及工作区选择、空态、下载/迟到响应交互测试 | AC-03 |
| `apps/admin-web/src/pages/qa-ops/workbench/artifact-preview.spec.tsx` | add | 文件格式与错误态测试 | AC-03 |
| `apps/admin-web/src/pages/qa-ops/workbench/workbench-tasks.ts` | add | Workflow/AgentTask/CodingTask ViewModel 与事件脱敏 | AC-04 |
| `apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.tsx` | add/modify | 真实任务详情和已有操作展示，并向工作区报告当前 thread 是否为 Workflow | AC-03、AC-04 |
| `apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.module.less` | add | 任务面板局部样式 | AC-04 |
| `apps/admin-web/src/pages/qa-ops/workbench/workbench-tasks.spec.ts` | add | 状态映射与敏感字段过滤测试 | AC-04 |
| `apps/admin-web/src/pages/qa-ops/workbench/task-progress-panel.spec.tsx` | add | 恢复/操作反馈与状态渲染测试 | AC-04 |
| `apps/admin-web/src/pages/qa-ops/qa-ops-view.tsx` | modify | 接入三栏 layout、workspace 和聊天动作 | AC-01 至 AC-05 |
| `apps/admin-web/src/global.less` | modify | 收敛旧两栏 `.qa-workspace` 规则，避免与模块样式冲突 | AC-01 |
| `apps/admin-web/src/pages/qa-ops/workbench/workbench-shortcuts.ts` | add | 输入法安全的快捷键判定 | AC-05 |
| `apps/admin-web/src/pages/qa-ops/workbench/workbench-shortcuts.spec.ts` | add | 快捷键判定测试 | AC-05 |
| `apps/admin-web/src/pages/qa-ops/workbench/workspace-panel.spec.tsx` | add | 文件搜索/排序/筛选和快捷入口测试 | AC-05 |
| `ROADMAP.md` | modify | 追加经过验证的本次进度，保留已有未提交内容 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/spec.md` | add | 已确认的目标和验收标准 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/roadmap.md` | add | 分阶段路线图和审计基线 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/plan.md` | add/modify | 实施方案、边界和验证计划 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/tasks.md` | add/modify | Agent 任务白名单和完成定义 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/state.json` | add/modify | 受控流程的验收标准、任务和证据状态 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/plan-review.md` | add/modify | 独立审查结果 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/verify.md` | add/modify | 最终验证证据 | AC-01 至 AC-05 |
| `specs/007-qa-desktop-workbench/**` | modify | T007 的任务级范围包含状态机生成的 scope/evidence 工件；执行时以该目录作为 `scope-internal`，不扩大到产品代码 | AC-01 至 AC-05 |

## 执行顺序

1. Plan 经过独立审查并由主人批准后，布局、Controller 聊天行为、文件/Artifact 面板、任务 ViewModel 分派给不同 Agent。T001–T004 没有功能依赖，状态机也不登记固定顺序；由于当前共享工作区有用户未提交修改且范围门禁对整个工作区取快照，编排者一次只启动一个任务，完成范围/验证门禁后再启动下一个。建议顺序是 T001、T002、T003、T004，但可按需要调整。
2. 单一 Integrator 顺序接入 `qa-ops-view.tsx`，移除重复/全局 Artifact 拉取，保持生成/分享入口。
3. 实现可由既有数据支持的 P1 快捷键和筛选；没有服务端接口/版本数据的功能明确留待后续。
4. 先跑各切片定向测试，再跑 Biome/TypeScript、Ant Design lint、生产构建和 `git diff --check`。
5. 使用可用的登录态浏览器检查首次进入、会话切换、流式/停止、附件、Artifact 预览下载、任务刷新恢复、面板交互和 1280/1440/1920 布局；不可用时如实标注。
6. 最后在根 `ROADMAP.md` 当前用户内容上追加实际验证记录，填写 `verify.md`。

## 验证计划

| 层级 | 命令或操作 | 通过条件 |
| --- | --- | --- |
| layout | `pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx` | 组件渲染、面板约束/折叠、断点与偏好状态用例通过 |
| chat | `pnpm --dir apps/admin-web run test -- src/pages/qa-ops/qa-ops-controller.spec.tsx` | 停止、滚动跟随、旧 thread 请求隔离用例通过 |
| chat view | `pnpm --dir apps/admin-web run test -- src/pages/qa-ops/qa-ops-view.spec.tsx` | 消息/代码复制和文件拖放上传绑定用例通过 |
| workspace | `pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workspace-data.spec.ts src/pages/qa-ops/workbench/artifact-preview.spec.tsx` | 数据按 thread 隔离，面板选择/空态/下载和预览/降级状态通过 |
| task | `pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workbench-tasks.spec.ts src/pages/qa-ops/workbench/task-progress-panel.spec.tsx` | 真状态映射、脱敏和操作反馈通过 |
| shortcuts | `pnpm --dir apps/admin-web run test -- src/pages/qa-ops/workbench/workbench-shortcuts.spec.ts` | 组合键和 IME composing 不冲突 |
| lint + TS | `pnpm --dir apps/admin-web run lint` | Biome 与 TypeScript 通过 |
| Ant Design | `pnpm --dir apps/admin-web exec antd lint ./src` | 无新增 Ant Design 违规 |
| build | `pnpm --dir apps/admin-web run build` | 生产构建成功 |
| diff | `git diff --check` | 无空白错误；复核所有变更仅属白名单 |
| browser | 登录态浏览器按 AC-01 至 AC-05 逐项手工检查 | 记录实际完成项、浏览器与环境限制，不用 mock 代替真实数据验收 |

## 执行控制

- 状态恢复：on（5 个验收项及 7 个任务写入 `state.json`）。
- 独立审查：plan；审查 Agent 只输出审查意见，不改 Spec/Plan/代码。
- 分支策略：留在当前 `main`，不切分支；每个 Agent 只操作各自白名单，新旧未提交修改均保留。
- 提交策略：none；不提交、不推送。
- 协作：T001–T004 文件不重叠、无功能依赖；当前共享工作区下按任务串行交接以通过每任务范围快照，状态机不强制其先后顺序；T005/T006 集中由 Integrator 串行做页面集成。
- T007 `specs/007-qa-desktop-workbench/**` 仅覆盖本次受控流程的状态、范围快照和命令证据目录；`start-task` 的 `scope-internal` 将其作为流程工件排除，实际业务文件仍只允许 `ROADMAP.md` 与 `verify.md`。

## 风险与回退

- 风险：QA Artifact 预览复用下载响应，需要按 MIME 与空/过期响应降级；Workflow Artifact 与 QA Artifact 不是同一类型，必须由 adapter 分流。
- 风险：事件 payload 可能包含敏感值；若无法可靠识别某字段，则不展示原始 payload，仅显示事件名和安全摘要。
- 风险：本机 Node 22.23.2 满足 Admin Web 的 Node >=22 要求，但真实任务和登录态浏览器依赖本地服务可用性。
- 回退：只撤销本 Plan 白名单内由本任务产生的变更；不得重置、删除或覆盖既有用户修改。

## 状态机注册

- 已注册 AC：AC-01 至 AC-05。
- 已注册任务：T001 至 T007。
- 状态文件：`specs/007-qa-desktop-workbench/state.json`。

## 审批

- Plan 状态：approved（用户明确要求直接实施；实施前已完成独立审查）。
- 批准人：主人。
- 批准时间：2026-11-24。
