# RAG 桌面端优化审查总结（第一版）

> 审查对象：[`monstereatai/RAG`](https://github.com/monstereatai/RAG)\
> 审查重点：`desktop/deepseek-harness`（基于 DeepSeek Harness
> 二次开发的桌面端能力）、`apps/rag-api`、`apps/admin-api`，并参考
> `apps/user-web` 已有实现。\
> 审查目标：对照 WorkBuddy
> 的产品体验，找出桌面端现有功能缺口、架构问题、代码优化点和后续实施优先级。\
> 说明：本文件是当前已检查内容的阶段性汇总，不代表仓库所有文件均已完成逐行审查；后续应按模块继续检查实现、测试和运行效果。

------------------------------------------------------------------------

## 1. 总体结论

当前项目不应该推翻 DSH 重做桌面端。更合理的方向是：

**保留 DSH 的 Agent
Runtime、会话、工作空间、Skills、MCP、工具调用和本地执行能力；以 RAG
后端作为企业业务、知识、权限、数字员工和协作数据的统一服务层，在 DSH
上完善企业级 AI 工作台。**

当前桌面端已经有一定基础：

-   WorkBuddy 风格的能力入口；
-   企业专家 / Agent Preset；
-   Skills 和连接器入口；
-   产研任务中心；
-   企业项目与工作群；
-   电商分析、运维、数据分析等业务模块；
-   Agent 任务执行、审批、Checkpoint 恢复和产物下载等能力。

但当前主要问题不是"缺少一个聊天窗口"，而是**已有模块之间没有完全形成统一的产品和数据闭环**：

1.  DSH Preset 与 RAG Enterprise Agent Registry 两套 Agent
    定义体系尚未统一。
2.  DSH Agent Runtime 与 RAG 知识检索能力尚未形成清晰、统一的调用链。
3.  企业工作群前端没有完整接通后端已有的 Agent
    成员、SSE、未读游标、置顶和免打扰能力。
4.  产研任务中心以单个 Workflow
    为主，缺少全局任务、实时追踪、产物管理和通知中心。
5.  Admin API 与 Employee API 分别认证，桌面端调试存在重复登录体验。
6.  部分前端请求、审批、刷新和异常处理存在可修复的状态管理问题。

建议先做"已有能力接通 +
关键缺陷修复"，再补充新的产品功能，不要一开始大规模重构。

------------------------------------------------------------------------

## 2. 当前桌面端架构理解

当前代码结构可以概括为：

``` text
用户
 │
 ▼
Electron 桌面壳
 │
 ▼
DSH Web UI / Host
 ├── DSH 原生会话与工作空间
 ├── WorkBuddy 能力入口
 ├── 产研任务中心
 └── 企业协作工作台
       │
       ├── DSH Agent Runtime
       │    ├── Skills
       │    ├── MCP / Tools
       │    ├── SubAgent
       │    ├── 本地文件与工作区
       │    └── Agent 执行、Checkpoint
       │
       ├── RAG Admin API
       │    └── 产研工作流、任务、产物等
       │
       └── RAG Employee API
            └── 企业项目、工作群、数字员工、
                数据分析、运维、电商等业务
```

### 2.1 建议明确三层边界

  -----------------------------------------------------------------------------------------------------------------
  层                      主要职责                                               不应该承担的职责
  ----------------------- ------------------------------------------------------ ----------------------------------
  DSH Runtime / Host      Agent                                                  企业业务数据的唯一存储
                          执行、会话、工具调用、Skills、MCP、本地文件与工作区    

  RAG API                 企业用户、项目、知识、Agent                            重复实现 DSH 已有的通用 Agent
                          定义、权限、任务、工作群和业务数据                     Runtime

  Desktop UI              统一工作入口、任务操作、状态展示、人工审批、结果查看   在前端自行实现权限判断和业务规则
  -----------------------------------------------------------------------------------------------------------------

### 2.2 `apps/user-web` 与桌面端的关系需要明确

仓库还存在独立的 `apps/user-web` React/Vite 用户端。它与 DSH Electron
桌面端不是同一个入口。

建议明确其产品定位：

-   如果它是独立 Web 产品：保留，但应复用同一套 RAG
    API、权限和业务模型。
-   如果它只是早期原型：逐步迁移有价值的功能和实现，避免长期维护两套重复交互。
-   不要让桌面端和 `user-web` 分别维护两套 Agent、群聊、消息和权限逻辑。

------------------------------------------------------------------------

## 3. WorkBuddy 能力入口：从能力目录升级为工作台

涉及文件：

-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/WorkBuddyPage.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/WorkBuddyLauncher.tsx`
-   `desktop/deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`

### 3.1 当前已有基础

-   专家列表：主要读取 DSH Agent Preset。
-   Skills：读取当前会话可用的 Skill。
-   MCP / 连接器：展示连接器和连接状态。
-   点击专家：创建对应 Agent 会话。
-   点击 Skill：打开对应文件或能力入口。
-   连接器设置：进入 DSH 原生设置。

当前 WorkBuddy 页面更接近"专家 / Skills / 连接器目录"，还不是完整的企业
AI 工作台。

### 3.2 建议优化

  优化点           具体内容                                          优先级
  ---------------- ------------------------------------------------- --------
  专家搜索与分类   按行业、部门、岗位、能力标签筛选                  P1
  收藏与最近使用   常用专家、最近使用、最近任务                      P1
  专家详情         展示职责、适用场景、输入要求、输出物、权限范围    P1
  专家能力配置     绑定知识库、Skills、Tools、MCP、模型、工作流      P0
  使用入口         支持直接对话、选择项目后执行任务、从群聊 @ 调用   P1
  状态展示         在线/可用、运行中、需要授权、配置异常             P1
  快捷操作         新建任务、打开工作空间、查看最近结果              P2
  任务提醒         等待审批、等待输入、执行完成、执行失败            P1

### 3.3 企业专家不能只有名称和 Prompt

一个企业数字员工至少应该定义：

-   Agent ID、名称、别名；
-   行业、部门、岗位、角色；
-   Prompt 及其版本；
-   模型及模型参数；
-   可访问的项目；
-   可访问的知识库；
-   Skills；
-   Tools / MCP；
-   可调用的工作流；
-   审批策略；
-   预算与调用限制；
-   输出规范；
-   评测集和质量标准；
-   启用状态、发布版本和审计信息。

------------------------------------------------------------------------

## 4. RAG 知识库与 DSH Agent Runtime 的集成

**这是当前需要优先确认和补齐的核心能力。**

在已检查的企业专家 Preset 和默认 Bundle 组合中，能看到 Web
Search、Skills、SubAgent、Workflow、Todo
等能力，但尚未确认企业专家已经通过统一工具接入 RAG 的企业知识检索服务。

建议增加统一的 `RAG Knowledge Tool`，让 Agent 通过工具调用企业知识服务：

``` text
用户问题
   │
   ▼
DSH Agent Runtime
   │
   ├── 判断是否需要企业知识
   │
   ▼
RAG Knowledge Tool
   │
   ├── Tenant / User / Project 权限过滤
   ├── Query Understanding / Rewrite
   ├── Hybrid Search（Dense + BM25）
   ├── RRF 融合
   ├── Rerank
   ├── Parent-Child 上下文组装
   └── 来源、版本、引用信息
   │
   ▼
Agent 基于证据生成答案
   │
   ▼
返回答案 + 引用 + 来源
```

关键要求：

1.  不要让每个 Agent 自己实现一套 RAG。
2.  统一由 RAG API 提供知识检索能力。
3.  每次检索都要做租户、用户、项目和知识库权限过滤。
4.  返回文档 ID、Chunk ID、来源 URI、版本等引用信息。
5.  低证据质量时允许 Agent 追问、继续检索或拒答。
6.  不要把历史记忆直接当作权威知识；历史记忆与正式知识库要有可信度区分。

建议后续核查：RAG Search Tool 是否已注册到 DSH Host、Agent
能否调用、权限是否透传、引用是否能在桌面端点击查看。

------------------------------------------------------------------------

## 5. 企业工作群：后端能力已有，桌面端需要接通

重点文件：

-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/CollaborationPanel.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-remote.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-collaboration.controller.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/collaboration-groups.service.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/mention-resolution.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/group-message-prefs.service.ts`
-   `apps/user-web/src/api.ts`

### 5.1 当前已看到的能力

桌面端已有：

-   群列表、项目列表；
-   群消息加载和发送；
-   消息回复；
-   人类成员选择；
-   项目关联；
-   消息和项目来源查看；
-   部分 Agent / 工作流相关入口。

后端已经存在：

-   Human / Agent 两类目录成员；
-   Agent 授权过滤；
-   Agent 别名和岗位信息；
-   结构化 Mention；
-   Mention 成员校验；
-   Agent Mention 调度计划；
-   消息幂等键；
-   消息分页游标；
-   SSE 消息流；
-   消息置顶、免打扰、未读游标的 Redis 存储能力；
-   群成员和项目成员权限检查。

### 5.2 明确的前后端差距

  ----------------------------------------------------------------------------------------------
  能力                    后端情况                桌面端当前情况 / 优化
  ----------------------- ----------------------- ----------------------------------------------
  Human 成员              已有                    已接入部分

  Agent 成员              目录和成员类型已有      UI 仍主要按 Human 过滤，需要接通

  `@Agent`                有 Mention              补充 Agent 选择器和完整发送链路
                          校验和调度计划          

  SSE                     已有消息流接口          桌面端仍使用约 5 秒轮询，应迁移

  未读游标                Redis Prefs 已有        增加未读数、已读位置和未读分隔线

  消息置顶                Redis Prefs 已有        增加置顶列表和消息定位

  免打扰                  Redis Prefs 已有        增加群级免打扰开关

  历史消息                有游标分页              增加向上滚动加载历史消息

  附件                    DTO 有附件引用相关字段  补完整上传、发送、预览和下载流程

  Agent 状态              有 Agent 调度基础       消息流中展示排队、执行、等待审批、完成、失败

  项目关联                已有                    增加消息转项目、默认项目和上下文关联体验
  ----------------------------------------------------------------------------------------------

### 5.3 建议统一群成员模型

``` text
WorkGroupMember
  ├── Human
  ├── AI Employee
  └── Agent Team（后续扩展）
```

Mention 应采用结构化对象，而不是只在文本里匹配 `@名字`：

``` ts
interface StructuredMention {
  kind: 'human' | 'agent'
  id: string
  start: number
  end: number
  label: string
}
```

发送消息时需要保证：

-   Mention 对象与消息文本范围一致；
-   Mention 对象必须属于当前群的有效成员；
-   普通文本中的 `@名字` 不能伪造 Agent 调度；
-   只有经过授权的 Agent Mention 才能触发任务；
-   调度使用幂等键，避免消息重试造成重复执行。

### 5.4 SSE 接入建议

`apps/user-web/src/api.ts` 中的 `followGroupMessages()` 已提供 SSE
接入参考，包括 Stream Ticket、连接建立、断开处理和消息解析。

桌面端建议：

1.  初次进入群聊：加载最近一页消息。
2.  以最后一条消息的 sequence 作为游标建立 SSE。
3.  收到新消息后增量合并，按消息 ID / sequence 去重。
4.  断线后使用最新游标重新连接。
5.  页面切换或组件卸载时关闭连接。
6.  SSE 不可用时降级轮询。
7.  对未读游标、置顶、免打扰调用已有后端接口。

------------------------------------------------------------------------

## 6. 产研任务中心：补齐全局任务和执行闭环

重点文件：

-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/TaskCenterPage.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/index.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-remote.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/ProjectCodingTask.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/ProjectSandbox.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/ProjectRunbooks.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/ProjectIncidents.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/ProjectRecoveryReport.tsx`

### 6.1 当前已有能力

-   创建产研 Workflow；
-   产品、设计、前端、后端、QA、运营等角色；
-   任务提交、取消、恢复；
-   Checkpoint 恢复；
-   QA 结果与修复任务；
-   审批；
-   任务事件展示；
-   React / NestJS 等项目产物生成；
-   项目 Sandbox、命令执行和工作区导出；
-   任务产物下载；
-   运维诊断、Runbook、事件接管和恢复报告等业务模块。

### 6.2 需要补充的产品能力

  ------------------------------------------------------------------------------------------------------------
  优化点                  具体功能                                                     优先级
  ----------------------- ------------------------------------------------------------ -----------------------
  全局任务中心            跨项目查看所有 Agent / Workflow / Coding Task                P0

  任务筛选                项目、状态、角色、执行人、时间、任务类型                     P1

  实时状态                任务开始、节点切换、工具调用、审批等待、完成、失败实时推送   P0

  执行时间线              以时间线展示每个 Agent 节点的输入、输出、耗时和状态          P1

  产物中心                文件预览、版本、差异比较、下载、历史产物                     P0

  失败恢复                区分可重试、可恢复、需要人工介入、不可恢复                   P1

  审批中心                统一查看待审批任务、风险、输入、输出和审批记录               P1

  通知中心                任务完成、失败、等待输入、等待审批、Agent 异常               P1

  任务搜索                支持按任务内容、项目、产物和执行 ID 检索                     P2

  成本和耗时              Token、模型成本、工具耗时、总执行耗时                        P2
  ------------------------------------------------------------------------------------------------------------

### 6.3 已发现的代码问题

**问题 A：Workflow 切换时可能发生旧请求覆盖新数据**

文件：`src/client/index.ts` 中 `TaskCenterContainer.refresh()`
相关逻辑。

当前刷新流程需要增加请求代次控制或 AbortController。快速切换 Workflow
时，旧请求如果晚于新请求返回，可能覆盖当前选中 Workflow 的数据。

建议：

-   每次刷新记录 requestId / generation；
-   切换 Workflow 时取消上一个请求；
-   只有当前请求代次允许更新状态；
-   组件卸载时取消所有请求。

**问题 B：审批接口失败也会关闭审核区域**

文件：`src/client/TaskCenterPage.tsx` 中 `review()` 相关逻辑。

当前审批调用后，审核区域存在无论成功与否都关闭的风险。接口失败时用户输入的审核意见可能丢失。

建议：

-   只有审批成功才关闭审核区域；
-   失败时保留审核意见；
-   显示具体错误原因；
-   支持重新提交；
-   防止重复点击。

**问题 C：任务事件展示有限**

当前任务详情主要展示最近 12
条事件。建议提供完整事件历史分页或时间线，并支持查看节点输入输出、工具调用结果和错误上下文。

------------------------------------------------------------------------

## 7. Agent 定义体系需要统一

当前至少存在两套 Agent 定义：

### 7.1 DSH Agent Preset

文件：`desktop/deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`

主要用于定义 DSH 可执行的专家
Preset，例如营销、海外推广、商务合作、行政等。

### 7.2 RAG Enterprise Agent Registry

文件：

-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent.registry.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent.types.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent-directory.ts`

已有企业数字员工目录，例如通用助手、产研、电商、数据分析、运维等。

已检查的 Registry 实现使用进程内 Map 保存部分定义，并能看到
`process-memory`、`persistence: pending-migration`
之类的持久化状态标记。不能将它当成企业级 Agent 配置的最终持久化方案。

### 7.3 建议的统一方式

**RAG Enterprise Agent Registry
负责企业数字员工的业务定义、权限和生命周期；DSH Preset / Runtime 负责把
Agent 配置转换为可执行的 Runtime 实例。**

``` text
企业 Agent 管理中心
       │
       ▼
RAG Enterprise Agent Registry
  ├── Agent 身份 / 版本
  ├── 行业 / 部门 / 岗位
  ├── 知识库权限
  ├── Skills / Tools / MCP
  ├── 项目权限
  ├── 审批策略 / 预算
  └── 发布 / 停用 / 审计
       │
       ▼
DSH Agent Adapter
       │
       ▼
DSH Preset / Agent Runtime
       │
       ▼
会话、工作流、群聊 @ 调用
```

必须补充：

-   数据库持久化；
-   Agent 配置版本；
-   发布与回滚；
-   租户隔离；
-   Agent 授权和撤权；
-   Runtime 实例映射；
-   配置变更审计；
-   Agent 运行状态；
-   Agent 健康检查。

不要在 DSH Preset 和 RAG Registry 中分别维护两份互相漂移的 Agent
业务定义。

------------------------------------------------------------------------

## 8. 认证与本地调试体验

涉及文件：

-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-api-client.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-config.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-remote.ts`
-   `apps/admin-api/src/modules/auth/`
-   `apps/rag-api/src/modules/auth/`

### 8.1 当前情况

桌面端目前有两套业务认证：

1.  Admin API：主要用于产研任务和管理能力。
2.  Employee API：主要用于企业协作、项目和业务能力。

对应 Host 凭证使用不同的 Credential Ref，例如：

-   `WORKBUDDY_RAG_ACCESS_TOKEN`
-   `WORKBUDDY_RAG_REFRESH_TOKEN`

当前分别登录会带来开发调试时重复登录的问题。

### 8.2 已发现的接口优化点

  ---------------------------------------------------------------------------------------------------
  问题                    当前风险                                   建议
  ----------------------- ------------------------------------------ --------------------------------
  Admin Refresh Token     可能进入代理日志、访问日志和追踪记录       改为 POST Body
  放在 GET URL 查询参数                                              

  Admin Logout            服务端 Refresh Token 可能仍有效            调用服务端 Logout / 撤销接口
  仅清除本地凭证                                                     

  API 地址默认 localhost  不同环境可能连接错误                       开发、测试、生产配置分离

  两套认证状态分离        用户可能看到一个模块已登录、另一个未登录   增加统一认证状态和登录引导

  Token 过期处理          可能出现重复刷新或请求失败                 统一刷新锁、失败清理和重试策略
  ---------------------------------------------------------------------------------------------------

Admin API 当前刷新 DTO 已支持 `refresh_token` Body
字段，建议对应客户端将刷新请求改为 POST Body，而不是 GET Query。

### 8.3 开发环境自动登录方案

用户希望调试时不需要每次手动登录。建议实现开发环境自动登录，但不要把真实账号密码硬编码进仓库或生产包。

推荐：

``` text
应用启动
   │
   ▼
判断是否 Development
   │
   ├── 否 → 正常生产登录流程
   │
   └── 是
        │
        ▼
读取本地开发配置
        │
        ├── 检查 Admin Token
        ├── 检查 Employee Token
        ├── Token 有效 → 直接进入
        └── Token 失效 → 使用本地测试账号自动登录
```

实现要求：

-   测试账号由本地 Seed / 初始化脚本创建；
-   凭证通过未提交 Git 的本地 `.env.local` 或系统环境变量提供；
-   自动登录只允许开发构建；
-   生产构建必须关闭并移除自动登录入口；
-   启动时分别确保 Admin 和 Employee 两套 Token 有效；
-   Token 存储在 DSH Host Credential Store，不放到 Renderer
    LocalStorage；
-   测试账号仅用于本地开发环境，不能使用真实生产账号。

目标体验：启动开发桌面端后自动登录，不再每次输入账号密码。

------------------------------------------------------------------------

## 9. 其他桌面端模块的后续检查方向

已看到的模块包括：

-   `ProjectAnalytics.tsx`
-   `ProjectEcommerceReports.tsx`
-   `ProjectOperations.tsx`
-   `ProjectAnalyticsSubscriptions.tsx`
-   `ProjectCodingTask.tsx`
-   `ProjectSandbox.tsx`
-   `ProjectIncidents.tsx`
-   `ProjectRecoveryReport.tsx`
-   `ProjectRunbooks.tsx`
-   `ProjectVersionProposals.tsx`
-   `ProjectWorkflowFollowups.tsx`

这些模块已有不少业务能力，但后续仍需逐个检查完整代码和接口行为，重点关注：

1.  是否每个页面都自行维护请求、加载、错误和取消状态，是否需要抽取统一请求层。
2.  项目切换后旧请求是否会覆盖新项目数据。
3.  是否有 AbortController 和组件卸载清理。
4.  是否存在轮询、刷新频率和重复请求问题。
5.  数据为空、权限不足、接口异常、网络断开时是否有清晰状态。
6.  长任务是否能实时显示执行状态。
7.  下载、预览、导出是否有统一的产物处理机制。
8.  危险操作是否有二次确认、权限校验和审计。
9.  表单是否有输入校验、提交防重和失败保留。
10. 是否有相应单元测试和端到端测试。

------------------------------------------------------------------------

## 10. 建议实施优先级

### P0：先修复架构和关键闭环

1.  明确 DSH Runtime、RAG API、Desktop UI 的职责边界。
2.  接通 RAG Knowledge Tool，让企业 Agent 能够使用企业知识库。
3.  统一企业 Agent Registry 与 DSH Preset 的映射和配置来源。
4.  Agent Registry 增加数据库持久化、版本和权限治理。
5.  桌面端群聊接通 Agent 成员和结构化 `@Agent` 调度。
6.  群聊从 5 秒轮询迁移到 SSE，保留断线降级轮询。
7.  修复 Workflow 切换旧请求覆盖新数据的问题。
8.  修复审批失败仍关闭审核区域的问题。
9.  实现开发环境自动登录，不在生产环境暴露测试凭证。

### P1：补齐核心产品体验

1.  WorkBuddy 专家搜索、分类、收藏、最近使用和详情页。
2.  Agent 详情页展示知识库、Skills、Tools、项目权限和审批策略。
3.  群聊未读数、未读游标、置顶、免打扰。
4.  群聊附件上传、预览和下载。
5.  Agent 执行状态在群聊中可见。
6.  全局任务中心、任务筛选和实时状态。
7.  审批中心和通知中心。
8.  产物中心、预览、版本对比和下载。
9.  统一 Admin / Employee 登录状态和 Token 刷新机制。

### P2：完善企业级体验

1.  多行业工作空间与项目入口。
2.  多 Agent Team 协作和任务分工。
3.  Agent 运行成本、Token 和耗时统计。
4.  Agent 质量评测和运行效果分析。
5.  统一搜索：会话、任务、项目、知识、产物。
6.  桌面端全局快捷指令和命令面板。
7.  个性化通知、快捷入口和最近工作。
8.  更多企业业务模块的可配置化。

------------------------------------------------------------------------

## 11. 建议的最终桌面端产品结构

建议把桌面端组织为以下几个清晰入口，而不是把所有功能堆在一个页面：

``` text
企业 AI 工作台
│
├── 1. Chat
│    ├── 普通 AI 对话
│    ├── 多轮会话
│    ├── 文件与知识问答
│    └── 会话记忆
│
├── 2. WorkBuddy / 数字员工
│    ├── 专家目录
│    ├── Agent 详情
│    ├── Skills
│    ├── MCP / 连接器
│    └── 最近使用
│
├── 3. 工作空间
│    ├── 行业空间
│    ├── 项目空间
│    ├── 知识库
│    ├── 文件与产物
│    └── 项目上下文
│
├── 4. 工作群
│    ├── 人类成员
│    ├── Agent 成员
│    ├── @Agent
│    ├── 消息与附件
│    └── 群内任务协作
│
├── 5. 任务中心
│    ├── 全局任务
│    ├── 产研 Workflow
│    ├── Agent 执行记录
│    ├── 审批中心
│    ├── 产物中心
│    └── 失败恢复
│
└── 6. 通知中心
     ├── 待审批
     ├── 等待输入
     ├── 执行完成
     ├── 执行失败
     └── 系统通知
```

其中行业空间、项目空间和 Agent 的关系需要保持清晰：

-   行业空间是业务边界；
-   项目空间承载具体业务上下文和数据；
-   Agent 是可被不同空间授权调用的数字员工；
-   底层 DSH Runtime、RAG、权限、工具和审计能力可以共享；
-   不同业务空间的数据、会话和权限必须隔离。

------------------------------------------------------------------------

## 12. 本轮审查涉及的主要文件清单

### DSH 桌面端 / WorkBuddy

-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/WorkBuddyPage.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/WorkBuddyLauncher.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/TaskCenterPage.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/CollaborationPanel.tsx`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/index.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-remote.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-api-client.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/agent-ops-config.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/types.ts`
-   `desktop/deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`
-   `desktop/deepseek-harness/packages/bundle/web-app/cordis.patch.yml`

### RAG 后端

-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-collaboration.controller.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/collaboration-groups.service.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/mention-resolution.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent-directory.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent.registry.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent.types.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/group-message-prefs.service.ts`
-   `apps/rag-api/src/modules/auth/auth.service.ts`
-   `apps/rag-api/src/modules/auth/auth-user.store.ts`

### Admin API

-   `apps/admin-api/src/modules/auth/auth.controller.ts`
-   `apps/admin-api/src/modules/auth/auth.service.ts`
-   `apps/admin-api/src/modules/auth/dto/refresh-token.dto.ts`
-   `apps/admin-api/src/modules/agent-ops/agent-ops.controller.ts`

### Web 端参考实现

-   `apps/user-web/src/api.ts`
-   `apps/user-web/src/components/CollaborationPage.tsx`

------------------------------------------------------------------------

## 13. 后续审查建议

当前阶段已经形成第一轮架构和功能审查结论，但还不能称为"整个桌面端所有文件逐行审查完成"。

下一轮建议按以下顺序深入：

1.  **桌面端主入口和导航**：Electron
    启动、路由、布局、状态管理、全局快捷键。
2.  **DSH Chat
    主链路**：会话、上下文、文件、工具调用、流式输出、中断、重试、恢复。
3.  **WorkBuddy 专家体系**：Preset 注册、Agent 创建、Agent
    配置、权限和知识库注入。
4.  **工作群**：前端完整交互、SSE、Mention、Agent
    调度、附件、未读和通知。
5.  **任务中心**：Workflow 生命周期、事件订阅、Checkpoint、审批、产物和
    Sandbox。
6.  **设置和系统能力**：模型、MCP、Skills、权限、日志、更新、崩溃恢复。
7.  **逐个页面检查测试**：对照每个缺陷补测试，避免只改 UI
    不验证真实闭环。

每个文件的后续审查应输出：文件职责、关键函数和数据流、具体问题（含行号）、影响、修复建议、是否已有后端能力、验收标准和测试用例。

**本轮只形成审查报告，没有修改仓库代码，也没有把任何测试账号密码写入仓库。**
