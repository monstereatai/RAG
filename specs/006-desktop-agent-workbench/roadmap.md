# WorkBuddy 风格桌面 Agent 工作台路线图

## 目标

在现有 Production Workspace（DeepSeek Harness）桌面客户端中，让用户能按业务岗位选择专家、发现并调用技能、配置外部连接器，并可选择启用多 Agent 协作。继续复用 DSH 的 Agent Preset、Skill、MCP 和 Agent Teams 能力，不另建桌面壳。

## 现状基线

- RAG 仓库通过相邻 `deepseek-harness` fork 的 `packages/client/ui-production-workflow` 接入 Production Workspace 桌面端；该工作区当前有大量未提交改动，本路线图要求保留它们。
- DSH 已有 Agent Preset 选择器和 preset 创造流程；preset 页面不直接编辑配置。
- DSH 已有 `/` Skill 发现与调用入口。
- DSH 有 MCP Client，但当前 Desktop profile 未启用 MCP server；目前没有面向用户的连接器管理页。
- DSH 有默认关闭的实验性 Agent Teams 组合包，支持具名成员、共享任务板和浏览器侧状态面板。
- RAG 生产工作流的六岗位 DAG 与 RAG 问答岗位目录各自独立，本项目不把它们改造成 DSH 的系统权限角色。

## 分阶段交付

| ID | 切片 | 范围 | 依赖 | 状态 |
| --- | --- | --- | --- | --- |
| WB-01 | 业务专家与岗位选择 | 在桌面新会话中提供营销、海外推广、商务合作、行政四个专家 preset；名称、描述和岗位提示词以 DSH Agent Preset 机制承载。 | 无 | 本地实现与定向验证完成；打包桌面 UI 待验收 |
| WB-02 | 技能目录 | 复用 DSH 已有 `/` Skill 发现和调用能力；不增加重复目录或执行器，业务专家 preset 已含 `tool-skill`。 | WB-01 | 复用现有实现；无新增代码 |
| WB-03 | 连接器管理 | 桌面管理 Streamable HTTP MCP 连接器，显示连接状态与工具目录；凭据只由 Host Credentials 管理。远端 HTTPS、loopback HTTP；不开放 Stdio、OAuth 或任意请求头。 | WB-01 | Host/UI 实现与定向验证完成；真实 MCP 服务联调待验收 |
| WB-04 | 多 Agent 委派 | 业务专家可调用 DSH 现有 subagent、fork 和 workflow 工具并行/委派任务；默认会话不自动拆分任务。独立 Agent Teams roster/toggle 不属于本次交付。 | WB-01、WB-02 | preset 已接入并通过组合测试；Agent Teams profile 仍关闭 |

## 不在范围内

- 新建 Electron/Tauri 桌面壳或替换 DSH Desktop。
- 修改 RAG 生产工作流现有六岗位 DAG、Agent Ops 状态机或 RBAC 权限角色。
- 启用实验性 Agent Teams profile 或提供独立成员看板；业务专家只复用已存在的子 Agent 委派工具。
- 发布 DSH/WorkBuddy 插件、部署生产服务或公开发布桌面安装包。
- 数据库 schema 变更或迁移；若后续方案证明必须新增，另行向主人确认后才可实施。

## 验收方向

- 四个业务专家可在桌面新会话选择，且与系统授权角色、生产工作流岗位互不混淆。
- Skill 目录选择最终复用现有 Skill 调用协议，日志和回放仍可还原模型实际收到的内容。
- MCP server 与每个工具都经显式权限策略管理；连接凭据不进入 renderer、日志或仓库文件。
- 多 Agent 默认关闭；启用后可观察成员、任务状态和汇总结果，失败或部分完成不会伪装为整体成功。
- 用户现有 DSH/RAG 工作区改动不被覆盖、重置或清理。

## 实施控制

- 按 WB-01 到 WB-04 分别记录范围、实现与验证；主人在确认桌面目标后直接授权编码，因此本轮一并实现专家、连接器管理和现有多 Agent 委派接入。
- RAG 项目 `main` 与 DSH `codex/workbuddy-style-desktop` 当前均存在既有工作区改动。本轮不切分支、不提交、不推送、不回滚。
- DSH Web 与 Desktop 共用客户端包；每个切片需明确哪些行为应同时出现在 Web，不能因复用 UI 包而无意扩大范围。
