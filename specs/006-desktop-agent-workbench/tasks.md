# 实施任务

| ID | 状态 | 范围 | 完成定义 |
| --- | --- | --- | --- |
| WB-01 | 本地实现完成 | DSH Agent Preset 目录、显示本地化、Desktop-only profile 测试和双语说明 | 四个内置专家已注册；profile 测试确认 Web 隐藏、Desktop 可见且未包含 shell/filesystem 写工具；定向测试通过。打包桌面 UI 未验收 |
| WB-02 | 复用现有能力 | 复用 DSH `/` Skill 目录与调用协议，不创建第二套目录 | 四个专家 preset 含 `skill-filesystem` 与 `tool-skill`；沿用已有 Skill 发现/调用和 Session 记录实现 |
| WB-03 | 本地实现完成，真实服务待联调 | Host 管理 MCP Streamable HTTP 连接器生命周期；Client 管理配置、状态、工具目录与凭据 | 只存 connector metadata；token 走 Host Credentials Remote；连接配置/endpoint 安全和脱敏状态测试通过。真实 MCP 握手、凭据轮换与移除后的运行时行为待目标 Desktop/服务验收 |
| WB-04 | 基于既有能力完成 | 专家使用 DSH subagent、fork、workflow 工具委派任务；不自动启用 Agent Teams | 4 组专家配置均含委派工具并通过组合测试；Agent Teams profile 和成员看板保持关闭 |
