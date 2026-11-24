# RAG Admin Web 桌面端 AI 工作台路线图

## 目标

将 QA Ops 从两栏问答页升级为可在单个会话中完成对话、查看任务进度、预览和下载关联文件的浏览器工作台；复用现有 Admin Web、Agent Ops、Workflow、Workspace 和 Artifact 能力。

## 实施前现状基线

- QA Ops 当前为会话列表与聊天区两栏，样式固定宽度；没有右侧工作区、拖拽/折叠偏好或独立 QA Ops 测试。
- 消息更新会强制滚动到底部；页面没有显式停止生成按钮，但 controller 已持有 AbortController。
- QA Artifact Drawer 查询未传 `threadId`；普通 QA Artifact 无独立预览接口，但可评估复用受鉴权下载响应做本地预览。
- AgentTask、ProductionWorkflow、CodingTask、Production Artifact 已有按 thread/task 读取及操作 API；工作台须做纯展示 adapter 并隔离当前 thread。
- 通用 Workspace 文件树和统一 Diff API 不存在；只展示接口已有的验证摘要或真实 Artifact 版本差异。
- Admin Web 有 Vitest/Testing Library、Biome、TypeScript、Ant Design CLI 和生产构建脚本；没有浏览器 E2E 配置。运行环境 Node 22.23.2、pnpm 10.17.1，依赖目录已存在。

## 分阶段交付

| ID | 切片 | 范围 | 依赖 | 状态 |
| --- | --- | --- | --- | --- |
| QW-01 | P0-A 工作台布局 | 三栏主布局、断点、面板折叠/调整和本地偏好 | 无 | 完成；单测、TypeScript 与生产构建通过 |
| QW-02 | P0-B 聊天交互 | 滚动策略、停止、复制、附件恢复与键盘操作 | QW-01 | 完成；定向测试通过 |
| QW-03 | P0-C 文件与 Artifact | thread-scoped 文件列表、预览/下载、真实变更/空态 | QW-01 | 完成；数据隔离、预览和下载测试通过 |
| QW-04 | P0-D 任务状态 | Workflow/AgentTask/CodingTask 适配、刷新恢复、操作和轮询清理 | QW-01 | 完成；状态映射、操作和脱敏测试通过 |
| QW-05 | 可用 P1 效率项 | 搜索快捷键、发送快捷键、当前会话文件筛选/排序 | QW-02、QW-03 | 完成；快捷键/筛选测试通过 |
| QW-06 | 集成与验收 | 定向测试、Lint/TS、Ant Design lint、生产构建、登录态浏览器检查和 ROADMAP 验证记录 | QW-01 至 QW-05 | 自动化验证完成；登录态浏览器验收受本地 Admin API 未启动阻塞 |

## 不在本路线图内

- P2 多任务标签页、项目空间管理、布局预设、通用代码编辑器、复杂日志筛选。
- 无后端支持的会话重命名/置顶、通用文件树或 unified diff；不引入新依赖或后端数据模型。
- DSH Desktop、Agent Runtime、RAG 检索、数据库、权限、生产发布及依赖升级。

## 协作边界

- 当前 `main` 为受保护分支且工作区已有未提交内容；本轮不切分支、不提交、不推送、不回滚。
- Agents 已用于并行只读审计。Plan 批准后，实施 Agents 只能修改任务白名单内且互不重叠的新增模块；QA 页面集成由单一 Integrator 顺序完成。
- 根 `ROADMAP.md` 有现存用户修改；后续只在其当前内容上增量追加经验证的进度。
