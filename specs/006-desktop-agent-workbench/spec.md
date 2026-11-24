# 桌面业务专家与岗位选择

## 背景与目标

- 背景：Production Workspace 桌面客户端目前包含产研工作流任务中心和六个产研岗位筛选。DSH 原生能力已有 Agent Preset 选择，但没有面向营销、海外推广、商务合作、行政等业务专家的统一入口。
- 目标：在现有 DSH Desktop 新会话中提供四个可选择的业务专家 preset，让用户用对应岗位视角开始新任务。
- 成功标准：用户能看懂四个专家各自适用范围，选择后新会话使用对应 preset；现有会话、权限和 RAG 生产工作流岗位保持原行为。

## 范围

- 包含：为桌面工作台增加四个内置业务专家 preset：营销专员、海外推广专员、商务合作专员、行政专员；提供适配现有 DSH Agent Preset 的名称、简介、默认行为指引和本地化展示；在现有新会话 preset 选择入口中可识别并选择它们。
- 不包含：专家 CRUD 或在线编辑提示词；Skill 目录、MCP 连接器和多 Agent 编排（分别进入 WB-02、WB-03、WB-04）；修改 RAG `/qa-ops` 的角色目录；修改系统 RBAC、Agent Ops 六岗位 workflow 或数据库 schema；自动将历史会话切换到新 preset。

## 用户与行为

### AC-01：发现四个业务专家

- 前置条件：Production Workspace Desktop 已载入包含本切片的 Agent Preset 组合。
- 操作：用户打开新会话的 preset 选择器。
- 预期结果：可选择营销专员、海外推广专员、商务合作专员、行政专员；每项显示简短职责说明。它们标识为 Agent preset/专家，不显示为账号权限角色或产研工作流阶段。
- 验证方式：preset 目录测试与桌面新会话组件测试。

### AC-02：选择专家启动新会话

- 前置条件：目标 preset 在当前 profile 可用。
- 操作：用户选择一个业务专家并新建会话。
- 预期结果：新会话采用所选 Agent Preset；会话头部显示当前专家。现有 DSH 的 preset 变更限制仍然生效；已开始的会话不会被静默替换。
- 验证方式：preset seat / Host 应用路径测试，以及桌面交互验证。

### AC-03：岗位指导不授予额外权限

- 操作：用户用业务专家处理一个任务。
- 预期结果：专家的岗位说明与工具能力分开配置；本切片只配置技能、网络检索、询问用户、任务规划和既有子 Agent 委派能力，不添加 shell 或 filesystem 写工具，也不绕过 DSH 当前工具授权与审批策略。专家不代表真实岗位员工，也不代表真实系统权限。
- 验证方式：preset 组合测试确认委派与技能能力存在，shell/filesystem 写工具不存在；工具调用继续走 DSH 现有策略链。

### AC-04：适配现有本地化

- 操作：用户在支持的 DSH 界面语言间切换。
- 预期结果：专家名称、职责简介和选择器辅助文本通过 DSH locale 字典展示，不在 Client UI 中硬编码文案。
- 验证方式：`verify-client-ui-i18n` 与本地化字典测试。

## 边界与约束

- 错误态／空态／加载态：preset 列表由现有 Agent Preset Host 服务提供；目录读取失败时沿用其可见错误和重试行为，不显示伪造的专家卡片。
- 兼容性：新专家以 DSH preset 方式加入；不得改变现有 standard、ptc、minimal、cordis 或用户自定义 preset 的 ID、默认选择与恢复语义。
- 安全：preset 是能力组合，不是安全沙箱；四个专家不得新增 filesystem、shell、网络、MCP 或写操作工具权限。新增模型可见内容必须继续遵守 DSH 的 Session 持久化规则。
- 范围：RAG 项目 `main` 与 DeepSeek Harness fork 当前均有既有未提交修改。实施时只能在批准的文件范围内增量改动，不能覆盖、清理或回滚已有变更。
- 发布：本切片只做本地代码交付与验证；不构建公开发布包、不安装替换现有桌面 App、不部署。

## 待确认项与假设

- [x] 桌面目标为现有 Production Workspace（DSH）Desktop；不在 Admin Web 另建工作台。
- [x] 首批专家使用四个预设：营销、海外推广、商务合作、行政。
- [x] 专家选择通过 Agent Preset 表达；业务岗位不等于系统 RBAC 角色。
- [x] WB-01 只提供四个固定内置专家 preset；保留 DSH Creator 现有行为，不增加在线专家编辑或 CRUD。
- [x] 目标仅为 Production Workspace Desktop。若 DSH 当前的共享 Web/Desktop profile 无法只在 Desktop 暴露专家，Plan 阶段必须明确展示影响并停下请主人决定，不得静默扩展到 Web。

## 审批

- Spec 状态：已按用户直接编码授权执行
- 批准人：主人
- 批准时间：2026-11-22
- 审批证据：用户在确认继续使用现有桌面客户端后明确要求“直接写代码”；总路线图内的专家、现有技能复用、MCP 连接器与多 Agent 委派均按该授权实现，并保留各自边界。

## 本地实现结果（2026-11-22）

- 四个 preset 已在 DSH Web App patch 中注册为 Desktop-only；定向 Vitest 确认 Desktop 可见、Web 隐藏，且保留 Skill 与 subagent/fork/workflow 委派、不包含 shell/filesystem 写工具。
- 技能目录继续使用 DSH 已有 `/` Skill 入口和调用协议，不复制第二套实现。
- MCP 连接器 Host controller、Remote 与 Desktop Plugins 设置页已实现；Bearer token 留在 Host Credentials。真实 MCP endpoint 握手及 packaged Desktop 交互尚未验收。
- 定向类型检查、Oxlint、4 suites / 20 tests、i18n 与 Cordis 配置检查通过。当前构建主机 Node 22.23.2 低于 DSH 要求 24.9。
