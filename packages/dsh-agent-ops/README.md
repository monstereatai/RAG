# DeepSeek Harness · 产研工作流独立兼容插件

这是一个 DeepSeek Harness 原生插件包，在 DSH 桌面侧栏提供独立的产研任务中心，并让桌面会话通过 Admin API 操作当前 NestJS 产研工作流和 Agent Task。

> **桌面版维护边界**：当前 WorkBuddy 风格的 Production Workspace 已内置任务中心，源码位于相邻 `deepseek-harness/packages/client/ui-production-workflow`；业务专家角色位于该仓库 `packages/bundle/web-app/presets/business-experts.patch.yml`。本包是手动安装的独立兼容插件，不属于当前桌面包。不要把本包安装到已加载内置任务中心的 Profile，否则会出现重复入口；需要修改当前桌面体验时，请改 DeepSeek Harness 对应源码。

## 能力

- 查询工作流和任务。
- 查询任务生命周期事件。
- 在桌面工作区按项目浏览工作流、关联任务、验证报告和生命周期事件。
- 启动、审批恢复、修订和取消工作流。
- 委派和重试普通 Agent Task。
- 提交、查看、审核、取消和恢复 Coding / QA Task。
- 用 `parentTaskId` 连接 QA 问题、修复任务和 QA 回归任务。

任务中心与对话工具都调用现有 Admin API。任务状态转换、幂等、审批记录和租户权限仍由 NestJS 后端负责。会话工具的写操作先经过 Harness 一次性人工确认；任务中心的写操作由用户在界面直接发起，并继续由 Admin API 做权限和状态校验。Host 保管当前用户 JWT，renderer 只通过 DSH Remote 调用 Host。

## 可选：手动安装独立兼容插件

仅在目标 Profile 没有加载内置任务中心、且明确需要独立插件时使用。当前 Production Workspace 桌面包无需安装本包。需要 Node.js 24.9 或更新版本、DeepSeek Harness Desktop `0.2.2-rc.5` 或 `0.2.2` 稳定版、本地 DeepSeek Harness 源码 checkout，以及对应的桌面 Profile。若源码 checkout 不在仓库旁边，设置 `DSH_SOURCE_ROOT`：

```bash
DSH_SOURCE_ROOT=/path/to/deepseek-harness npx -y -p node@24.9.0 node packages/dsh-agent-ops/scripts/build.mjs
dsh plugin --profile desktop add ./packages/dsh-agent-ops
```

构建会生成 Host Remote metadata、DSH Client 桌面侧栏面板和 Host 插件 bundle。安装后，该 Profile 会加载对话工具和任务中心面板。

## 连接和凭证

- `apiBaseUrl` 默认是 `http://localhost:3001/api/admin`，可在 Harness Profile 的 `cordis.patch.yml` 修改。
- 在 DeepSeek Harness 凭证设置中配置个人 Admin API JWT，凭证引用名为 `RAG_ADMIN_API_TOKEN`。插件每次请求前读取该凭证的 `value`，不写入配置文件、请求日志或工具结果。
- 当前用户需要有 `admin:qa-ops:read`；写操作需要 `admin:qa-ops:write`。后端仍会按当前登录用户做权限校验。

不要使用服务共享账号或把 JWT 写入本仓库。开发环境的 Admin API 默认端口为 `3001`。

## Task 生命周期边界

插件不维护第二套 Task 状态机，也不把状态列表固化在 DSH 中。它调用现有的工作流、Agent Task、Coding Task 和运行事件 API；以后增加人工指派、评论、阻塞原因、SLA、事件订阅或新的状态时，先扩展 NestJS 的 Task API，再让这个插件映射对应动作。

## WorkBuddy 参考来源

任务中心的信息架构参考了本仓库的 [REA 静态逆向记录](../../docs/WORKBUDDY_REVERSE_ENGINEERING.md)。该记录只覆盖 11 个定向文件，提取出的路由均为低置信度候选；它用于界面结构参考，不代表已还原 WorkBuddy 的运行时逻辑。
