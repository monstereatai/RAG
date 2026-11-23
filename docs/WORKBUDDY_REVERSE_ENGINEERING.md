# WorkBuddy 静态逆向记录

## 结论

REA 对本机 WorkBuddy 的 `app.asar` 做了定向静态分析。分析中选取了项目列表、项目详情、任务、聊天、状态存储和路由相关的 11 个文件；10 个 JavaScript 文件解析成功，未出现解析失败。静态路由清单包含 `/projects/*`、`/task/:taskId` 及分享页候选。

这些路由条目全部是低置信度候选。它们可以帮助设计信息架构，不能证明 WorkBuddy 的实际页面跳转、任务状态机或运行时行为。它们只用于参考信息组织方式；当前工作台直接集成在 DeepSeek Harness 源码 fork 内，NestJS Task API 仍是任务生命周期事实源，没有复制 WorkBuddy 的代码。

## 分析范围与证据

| 项 | REA 记录 |
|---|---|
| 目标 | macOS WorkBuddy `app.asar` |
| 目标 SHA-256 | `5c496777ef88ff330cab4ca9d9180f715655464b680346ec02848b5976069e49` |
| REA 操作 | `analyze_javascript_application` |
| 分析证据 ID | `ev_460f37632a5bf89fca9244103fa303cfd1eba3704422d1b4f005e21b530d40a2` |
| 摘要视图证据 ID | `ev_71f990a13cd6cb372e776682eeb009a64789b70da3bde96f8c6c4df6c62fdf52` |
| 文件覆盖 | 16,530 个相关文件中选取 11 个；另有 16,515 个未选择 |
| 解析结果 | 10 个 JavaScript 文件解析成功，0 个解析失败 |
| 静态路由候选 | 28 条，均为低置信度 |
| 分析限制 | 29 条完整性冲突；语义图达到 100,000 unknown 上限 |

REA 选取的文件：

- `renderer/index.html`
- `renderer/assets/app-shell-BfFKNa4e.js`
- `renderer/assets/app-core-BeqUQb43.js`
- `renderer/assets/main-content-core-C8dCbeU2.js`
- `renderer/assets/projects-CJrZgqpl.js`
- `renderer/assets/project-list-page-DMMPoAj4.js`
- `renderer/assets/project-detail-page-CVMRT5Ow.js`
- `renderer/assets/task-DhQ9Twp2.js`
- `renderer/assets/chat-CgS9BmSB.js`
- `renderer/assets/chat-state-store-D31haaYB.js`
- `renderer/assets/router-DxpfRZhj.js`

机器可读的精选结果和全部 28 条路由候选保存在 [WORKBUDDY_REA_SUMMARY.json](./WORKBUDDY_REA_SUMMARY.json)。完整 REA evidence bundle 约 337 MB，未复制到仓库；仓库保存目标哈希、证据 ID、所选文件、统计数据、路由候选和限制，避免把完整应用分析图塞进源码仓库。

## 可观察事实与产品推断

**静态证据**：所选文件覆盖 projects、project list/detail、task、chat、chat state store 和 router 等模块；REA 从已选源码提取到 `/projects/*`、`/task/:taskId`、`/share/:code`、`/tasks/share/:code` 等路由候选。REA 对这 28 条候选都标记了 `low` 置信度。

**产品推断**：这些文件和路由名称提示，项目上下文、任务详情和任务会话值得作为相关联的浏览层级；分享路由提示任务结果可能存在分享入口。静态材料不足以确认它们在运行时的具体关系，也不足以逆推出完整的状态迁移。

**本项目采用的实现**：

- 早期把界面放在 RAG `packages/dsh-agent-ops` 插件中的尝试已废弃。当前实现位于 DeepSeek Harness 源码 fork 的 `packages/client/ui-production-workflow`，作为 DSH 私有 Client 包接入现有 `web-app` Bundle，由 Web 和 Electron Desktop 共用。
- 复用 DSH 已有的 Client/Host、Cordis 注册和桌面 Bundle 机制；不另建插件系统，不改 DSH 底层架构，也不复制任务状态机。
- 页面提供项目/工作流列表、任务详情、产物、生命周期事件、Coding/QA 任务提交与审核，以及 QA 问题到前后端修复和回归任务的关联。
- 通过 `parentTaskId` 串起 QA 问题、前端/后端修复和 QA 回归。
- 由现有 NestJS API 校验权限、请求幂等和任务状态；Host 持有当前用户 JWT，renderer 不接触凭证。
- 本次 UI 实现与此前 MCP 交接能力无关；任务生命周期没有迁移到 MCP 或 DSH UI。
- REA 结果只影响信息架构选择，不作为 WorkBuddy 运行时实现的证据。

## 限制

- 本次只静态检查 11 个定向文件，未覆盖 WorkBuddy 的全部 16,530 个相关文件。
- 路由清单是低置信度静态候选，未通过启动应用或交互操作验证。
- REA 报告 29 条完整性元数据与实际字节不一致；对应字节按不可信处理。
- 语义图出现大量 unknown 并达到分析上限，不能据此补全调用链或业务状态机。
- 本文和 JSON 是精选摘要，不包含 WorkBuddy 的源代码或完整 337 MB REA evidence bundle。
