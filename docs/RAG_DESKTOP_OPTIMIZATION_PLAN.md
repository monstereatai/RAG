# RAG 桌面端企业工作台优化实施计划

> 状态：执行中。依据当前仓库代码重新核验；审查文档是阶段性输入，不视为当前事实。
> 输入：`RAG_桌面端优化审查总结_v1.md`、`RAG_桌面端优化审查补充_v2.md`。
> 最近核验：2026-12-13 01:07（Asia/Shanghai）。

## 目标与边界

在保留 DeepSeek Harness（DSH）原生 Chat、Session、Agent Runtime、Preset、Skills、MCP、工具、SubAgent、Plan、Goal、Workflow、Jobs、Schedule、Checkpoint、Terminal、本地文件和模型管理的基础上，逐步接通 RAG 企业身份、租户、项目、知识、数字员工、协作和任务服务，形成可审计、隔离且可恢复的桌面工作闭环。

DSH Host 负责执行和本地能力；RAG API 是企业业务与权限事实源；Desktop UI 提供入口和交互。企业 Project 与 DSH 本地 Workspace 保持不同实体，后续以显式关联表达。Renderer 不负责安全授权，Agent Runtime 不在 RAG API 中重复实现。

本轮不安装旧版 `packages/dsh-agent-ops`，不另造 MCP 协议层，不复制 DSH Chat/Runtime，不把账号、Token 或密钥写入仓库。主人已批准 P0-03 关联表与 P0-07 Registry 五表方案的隔离数据库验证，以及 P0-10/P0-11 认证接口和开发登录改造；P0-07 已完成 additive migration、持久 Registry 与审计，并分别通过 PostgreSQL 16 和 MySQL 8 内存型隔离数据库验收。没有对现有开发/生产数据库执行迁移。真实企业 API/Electron 联验和后续认证策略仍未完成；外部发布仍须单独授权。

## 当前架构与模块职责

| 层 | 当前模块 | 职责与边界 |
| --- | --- | --- |
| Electron / DSH Host | `desktop/deepseek-harness/apps/desktop`、`packages/host`、DSH bundle | 窗口、IPC、凭证、Agent Runtime、Session、本地 Workspace、文件和 Terminal、MCP Connector 运行；继续复用原生能力。 |
| DSH Renderer | `desktop/deepseek-harness/packages/client`、内置 `ui-production-workflow` | Chat/Workspace 原生界面及 WorkBuddy、任务中心、协作 UI；通过 Host/Remote API 调用服务，不能代替后端鉴权。 |
| RAG Employee API | `apps/rag-api/src/modules/enterprise-collaboration`、auth、RAG/retrieval、DB providers | 企业用户、租户、项目、群聊、数字员工目录、知识访问、授权和业务数据。 |
| Admin API | `apps/admin-api/src/modules/auth`、`agent-ops` | 管理端登录和产研工作流/Agent Ops 代理；现与 Employee API 分开认证。 |
| RAG MCP | `packages/rag-mcp-server` | 复用已有 Streamable HTTP / stdio MCP 工具；HTTP Bearer 经 `/auth/profile` 验证并按调用者透传，不另写 MCP 协议服务。 |
| Web 参考端 | `apps/user-web`、`apps/admin-web` | 可复用的 API、SSE 和管理端交互参考；不是桌面端的执行 Runtime。 |

## 两份审查文档合并与冲突处理

| 主题 | 合并结论 | 依据与处理 |
| --- | --- | --- |
| DSH 与 RAG 分工 | 保留 DSH 通用执行能力；RAG 管企业业务、知识和权限。 | v1、v2 一致，作为实施边界。 |
| RAG MCP | MCP Server 与 Connector UI 已存在；审查基线缺默认集成和用户凭证配置，企业 Agent 绑定及完整权限验收仍缺。 | v1 的“尚未确认统一工具”被 v2 明确修正；实现前核对到 `packages/rag-mcp-server`，本轮已配置 Desktop 默认 loopback Connector 与 Host 凭证模板。不重新实现服务。 |
| Workspace | 企业项目和本地 Workspace 是不同概念，需安全关联。 | v2 补充；核验后新增用户私有 link 模型、项目授权 API 和 DSH Host/UI 流程；路径不离开本机。 |
| Agent | RAG Registry 与 DSH Preset 需要适配映射、权限和生命周期治理。 | v1、v2 一致；Registry 已持久化定义、版本、用户授权、项目绑定和审计；仍缺受控 Preset/capability 映射与运行配置快照。 |
| 工作群 | 后端已有 Agent 成员授权、SSE 和偏好接口；桌面端现已接 SSE/轮询降级、群偏好和未读数，Agent mention 仍未调度。 | v1 提供基线；Host bearer stream 与 Renderer reconnect/fallback 已实现；真实 RAG SSE e2e 和 Electron 视觉验收未运行。 |
| 任务审批 | 审查时已发现 Workflow/任务/Checkpoint 能力及请求竞态、审批关闭时序缺陷；两项已修复并通过定向行为测试。 | 将历史缺陷与当前状态分开记录，不据审查结论重复实现。 |
| 全文搜索 | 审查基线 Bundle 使用 `openAt: never`，内容索引关闭；现已只在 Desktop Profile 首次搜索时按需打开 DSH 原生 SQLite `:memory:` 索引，Web 仍关闭。 | v2 提供原问题；首次搜索/索引错误仍待实际 Electron Desktop 验收。 |
| WorkBuddy 对标 | 静态逆向只作有限参考，不当作行为规格。 | v2 明确降低证据置信度；以本仓库代码和真实验收为准。 |
| 旧任务插件 | 主桌面端使用内置 `ui-production-workflow`。 | v2 与当前 bundle 结构一致；不额外安装 `packages/dsh-agent-ops`。 |

## 阶段 0：审查基线与状态

状态定义：已实现仅表示当前代码具备且该具体链路已验证；部分实现表示已有组件但闭环/权限证据不足；未实现表示检查到缺口；需要调整表示现有行为存在已复现问题；待确认表示缺少运行态、权限矩阵或架构证据。

| ID | 优化项 | 状态 | 现有证据／限制 |
| --- | --- | --- | --- |
| A00 | DSH Runtime 与 RAG API 职责边界 | 部分实现 | 已有 DSH Runtime 和企业 API；尚需以适配契约落实项目上下文和权限传递。 |
| A01 | 桌面入口与 WorkBuddy | 部分实现 | WorkBuddy 与内置任务中心存在；企业 Agent 可视化管理和目录体验不完整。 |
| A02 | 企业 Project 与本地 Workspace 关联 | 部分实现 | 新增 tenant/project/user/opaque workspaceId 关联 EntitySchema 和 migration；RAG 项目成员授权 API 经 DSH Host Bearer Remote 到 WorkBuddy UI。定向测试及 build 通过；在新建隔离 PostgreSQL 实测 migration up/down、复合外键、唯一约束和基线保留。项目上下文尚未自动注入 MCP/Agent Session，真实企业 DB/登录用户/Electron 链路未验收。 |
| A03 | RAG MCP 服务 | 已实现 | Streamable HTTP、Bearer profile 验证和现有工具可见；默认端口 3104 与 RAG API 3100 分离；MCP build + 17 tests、本机 `/healthz` 200 与无 Bearer `/mcp` 401 均通过，完整 DSH Host 授权工具调用仍未验收。 |
| A04 | DSH MCP Connector | 部分实现 | Host Connector 管理可用；本轮已在 Desktop 默认 profile 配置无凭证 RAG 连接，并新增设置页模板引导；生产 `ConnectorSettingsTab` 已通过 Chromium 实际渲染、模板字段检查及人工截图验收。实际 Host 保存 Token、MCP 授权 tool call 和权限矩阵仍待运行验收。 |
| A05 | RAG MCP Token / Tenant / Project / KB 权限 | 部分实现 | 调用者 Bearer 透传并取得 user/tenant；已补可选 projectId 的服务端成员/租户/active 状态校验及检索范围。继续核对 `RagGatewayService → retrieveDetailed → DocumentPermissionService.getAllowedDocIds`：召回受当前 user/tenant/角色 ACL 文档集合约束，项目范围由 `matchesScope` 精确过滤，项目检索不并入无项目元数据的 reviewed-correction evidence。此项为代码链路核验，不替代隔离数据库集成。`knowledge_base_profiles` 当前只是分块参数配置：`DocumentService.resolveChunkStrategy` 按 `projectId`/`documentType` 作为 key、固定 `workspaceId=default` 查找；现已优先查精确上传 tenant，再允许显式 `tenantId=NULL` 的全局配置，缺 tenant 时只查全局配置。该修复只隔离分块设置，不提供 KB 身份/ACL；入库仍无 profile ID。`DocumentMetaEntity` 有 `docId` 主键和可空 `tenantId/indexGeneration`，但没有企业 KB 身份或稳定 KB link；不能用 profile key 推断归属。桌面当前项目上下文未自动注入 MCP tool，KB 边界和真实存储层联验尚缺。 |
| A06 | Enterprise Agent Registry | 部分实现 | RAG Registry 已持久化定义、不可变版本、显式用户授权、项目绑定及追加审计；当前版本和精确历史版本均可读取。群消息保存服务端解析的版本指针，PostgreSQL/MySQL 隔离迁移与 Registry 操作均已验证；DSH Preset Adapter、运行任务配置/权限快照和撤权中止语义仍未完成。 |
| A07 | Agent 与 DSH Preset 映射 | 部分实现 | DSH Preset 与 RAG Agent 分别存在；未形成单一业务定义来源和受控同步。 |
| A08 | Agent 项目/知识/Skill/Tool 绑定 | 部分实现 | Registry seeds 有静态引用；动态项目授权及 Runtime 一致执行需补。 |
| A09 | 工作群 Agent 成员与 @ 调度 | 部分实现 | RAG send DTO/service 已支持 human legacy mention 和结构化 Agent mention；发送前要求 Agent 是活跃群成员，并重新校验用户授权、项目成员及 Agent 项目绑定。现有 JSON mentions 字段可复用，无 schema 变更。桌面 Composer 已提供当前活跃群员工/Agent 选择并发送结构化 mention；群消息尚未通过持久任务入口调用 DSH Runtime。 |
| A10 | 工作群实时消息 | 部分实现 | 已接现有 RAG SSE：Host 使用 Authorization Header，通过 Typert Stream 转发；Renderer 去重、断线续连并保留轮询降级；真实 API SSE e2e/桌面验收待做。 |
| A11 | 群偏好、未读、置顶、免打扰 | 部分实现 | Redis 偏好 API 与桌面 mute、pin、read cursor 已接通；读取/写入 Redis 故障显式返回不可用状态，群列表不再伪造未读和免打扰值；跨设备更新通过 Redis CAS 重试合并。群偏好仍没有生产通知派发器消费 mute，实际 RAG SSE/桌面服务联验未完成。 |
| A12 | Workflow 切换请求竞态 | 已实现 | 已增加 request generation；旧响应、组件卸载和登出后的请求不能提交 UI 状态。模块 21 项测试、TypeScript client build 与 bundle 通过。 |
| A13 | 审批失败保留审核区 | 已实现 | 审核请求成功后才关闭审核区并清空意见；失败保留意见并显示错误；pending 时按钮禁用。成功、失败和重复提交用例均通过。 |
| A14 | 全局任务/审批/通知/产物中心 | 部分实现 | Admin API 与内置任务中心已有 owner-scoped 任务分页；项目协作面板已有 workflow 任务/产物分页、预览、版本对比和授权下载；RAG Employee 审批收件箱现同时合并本人工作流和服务端按 tenant/active project/owner-admin 过滤的团队待办。Workflow approval 使用持久 Domain Event Outbox 幂等重试并派发到现有 DingTalk handler；员工端持久通知/已读游标和统一事件时间线仍缺。Admin runtime-events 权限边界不等于员工项目授权，不能直接复用。 |
| A15 | Admin / Employee 认证统一与刷新 | 部分实现 | DSH Host 的 AgentOpsApiClient 提供共享 single-flight、401 一次重试、请求代次、串行 credential write 和失败清理；Admin 新客户端改用 POST body，旧 GET 保留兼容。Admin/RAG 继续使用不同 issuer、payload、身份和 credential refs。Admin refresh 每次签新 token，但没有服务端撤销记录，旧 token 到期前仍有效；跨账号登录/登出协同仍缺。 |
| A16 | 仅开发环境自动登录 | 部分实现 | Electron Main 根据 `app.isPackaged` 覆盖 Host 环境中的 `DSH_DESKTOP_DEV_MODE`；Host 同时要求 Desktop profile 与该标记才读取 DSH Credential Store 中 Admin/RAG 分离的 username/password references，并调用各自登录 API。仅接受 credentials-local 文件来源 `source=file`，拒绝环境和 `.env` fallback。Renderer、仓库配置均不含凭证值；Host/API mock、生产门控、类型检查和构建已通过。未连接真实开发账号或本机 Credential Store 做端到端验证。credentials-local 文件虽为当前 OS 用户私有，但 Agent tool processes 使用同一 OS 用户，不能隔离秘密；只应配置低权限专用开发账号。 |
| A17 | 企业知识中心与引用 UI | 部分实现 | WorkBuddy 按活跃企业项目调用 RAG 搜索；新增 GET /collaboration/projects/:projectId/documents 项目文档目录，只列当前 tenant/project 下且通过当前 actor DocumentPermissionService ACL 的文档最小 metadata，使用 tenant/project 绑定的 AES-256-GCM cursor 分页，不新增 schema。来源详情通过既有项目文档 preview API 再校验成员、文档范围及 ACL，提供稳定 chunk 分页、入库状态和引用。KnowledgeBaseProfile/文档稳定关联、全局知识库目录和真实服务权限联验仍缺。 |
| A18 | Session 全文搜索 | 部分实现 | Desktop Profile 首次搜索时按需打开 DSH 原生 SQLite `:memory:` 索引，Web Profile 仍关闭；命中序号已贯通到精确消息定位。模块测试与 Bundle 通过，Electron/SQLite 实际桌面验收未运行。 |
| A19 | 文件树搜索/类型/产物筛选 | 部分实现 | Host 提供 Session 范围递归 basename 搜索（符号链接跳过、扫描 10,000/结果 200 上限）；Renderer 提供去抖/取消、状态反馈和常见类型过滤。Agent 产物筛选缺来源元数据，实际桌面视觉验收未运行。 |
| A20 | 群附件/历史分页/未读游标 | 待确认 | API/组件字段存在部分迹象；需核对完整上传存储和安全访问链。 |
| A21 | 图片灯箱、大文件续传 | 部分实现 | DSH 原生图片 Lightbox 已增加缩放/下载/焦点处理并通过 UI 测试与 Chromium 截图；大文件分片/续传尚无统一 RAG 文件协议，受存储、配额与保留策略约束。AGUI 会话附件当前以 Redis TTL 30 天保存解析文本，不保存可下载原文件，不能代替企业文件协议。 |
| A22 | 模型高级配置、成本统计 | 部分实现 | DSH 原生 Provider/Model/Reasoning/Context/Max Tokens 配置、Host `llm.discoverModels` Endpoint 查询和单轮 Token 展示已存在；现增加 `llm.testConnection` 用户主动触发的已保存路由推理探测，固定 prompt、无工具、8 输出 token 上限和 15 秒时限，只返回连接结果/稳定失败码；UI 明示可能费用、未保存改动禁用，取消请求不触达 Provider，并将 LiveShare 权限限定为 owner-only。RAG Agent Run 保存 Token 与 `costUsd`，Admin Agent Ops 工作流面板已消费 `/runs/summary`，展示成功/失败率、已记录成本或“未记录”、V2 子 Agent Token 和运行质量指标。当前汇总由最近最多 2,000 条运行构成，未按企业 Project/User 分组；Chat 生命周期已在 Provider usage 缺失时基于已完成模型节点和文本估算 Token，并按当前单价记录 cost.estimated；金额不是供应商账单。企业默认/备用路由、跨项目成本视图和全 Provider 实际计费仍缺；真实 Provider/费用联验未运行。 |
| A23 | MCP 企业模板/统一下发/工具审计 | 部分实现 | Desktop RAG MCP 模板、Host Connector/Credential Store 和 DSH 原生 PTC 嵌套调用树已存在；企业统一下发、工具级授权/审计与真实企业权限联验不完整。 |
| A24 | 会话消息定位、全局搜索、快捷操作 | 部分实现 | Session 搜索结果已携带事件序号并定位到精确消息；Workspace 原生会话/文件搜索、快捷键注册和 WorkBuddy 局部数字员工/项目知识搜索存在。协作面板搜索当前 actor 授权范围内的群、项目、消息、本人产物、DSH 本地 Session、跨项目知识片段和本人企业项目中的 coding task。知识搜索由 Employee Bearer Host Remote 调用 `POST /rag/search/projects`，服务端从 tenant、active tenant membership 和 active project membership 推导候选项目，单页最多 8 项目、并发 3、每项目最多 2 片段，结果截断到 600 字符并提供下一项目游标。每个项目重新经过 `RagGatewayService.search`、项目 ACL、`DocumentPermissionService` 文档过滤；点击来源再调用现有授权项目文档预览 API。任务搜索通过 Employee Bearer 调用 `GET /collaboration/search/tasks`，只查询当前 actor tenant、本人拥有的 coding task、活跃企业项目成员关系及本人 workflow run；返回安全任务/项目字段，点击后进入对应项目任务详情。Admin 任务中心原有 owner-scoped workflow task 搜索仍独立保留。源失败独立降级、可分页并取消过期请求。协作搜索快捷键为桌面 primary+shift+K、Web primary+alt+shift+K，避开 DSH 原生 Session 搜索。 |
| A25 | Workflow/API/权限/测试基线 | 部分实现 | 已核验并运行当前 RAG API 全量 Jest：300 suites / 1,506 tests通过，Nest build通过；最后一项 BM25 异常归一化改动后，12 个受影响 suites / 55 tests、改动文件 ESLint及 `git diff --check`通过。RAG API 默认 test 脚本自动启用 PDF 所需 VM Modules，PDF suite 5/5通过。Admin API Jest 22 suites / 189 tests、e2e 2 suites / 19 tests与 build及 Admin Web 全项目 TypeScript检查已通过。DSH GUI 全量 740/741 files、12,539 passed、1 skipped，仍有一个聚合负载超时，相关 HTTP bridge 文件隔离复跑 43/43通过。 |

## 实施路线与任务

### P0：企业架构和核心链路

| ID | 任务与模块 | 技术方案 | 依赖 | 验收与测试 |
| --- | --- | --- | --- | --- |
| P0-01 | Workflow 请求竞态；DSH `ui-production-workflow` | 引入请求代次/失效保护；切换、并发刷新、卸载后仅允许最新请求写状态，API 暂不要求支持 AbortSignal。 | 无 | helper 覆盖新请求胜出和失效；TaskCenterContainer deferred-response 组件测试验证旧工作流晚回不覆盖新视图；定向 Vitest、UI 类型检查和 bundle。 |
| P0-02 | 审批错误状态；DSH TaskCenterPage | 仅审核 API 成功后关闭审核区并清空意见；失败保留输入、错误可见、防重复提交。 | 无 | 成功/拒绝失败/重复点击用例；定向 Vitest。 |
| P0-03 | 项目与本地 Workspace link；RAG API/DB、DSH Host/UI | 已落地用户私有映射：一个 tenant/user/workspace 只能关联一个活跃授权项目；同项目可有多个 Workspace。新增复合唯一键和项目 FK；RAG API 仅凭 Host Bearer 认证出的 actor 读写，不收本地 path；撤权后隐藏项目名称且可解绑。DSH Host 转发 opaque workspace UUID，WorkBuddy 选择本地 DSH Workspace 与企业项目。 | 项目成员授权及 additive migration 已获主人专项授权；仅在新建隔离 PostgreSQL 实测，不触碰仓库开发库。 | 越权拒绝、冲突、租户/用户过滤、撤权名称隐藏、解绑、path 拒绝、UUID-only Host/UI payload、关联与解除均有定向测试；真实隔离数据库 migration up/down 验证列、复合外键、唯一约束和基线保留。项目上下文注入 Agent/MCP、普通个人 Session 兼容与登录用户/electron 端到端仍待验收。 |
| P0-04 | RAG MCP 一键配置；DSH Bundle/Host、RAG MCP | Desktop 默认 profile 与 UI 模板统一使用 loopback `127.0.0.1:3104/mcp`；RAG MCP Server 默认监听 3104，与当前 RAG API 的 3100 分离，保留 `RAG_MCP_HTTP_PORT` 覆盖；Token 仍只由 Host Credential Store 保存；不重做 MCP 协议层。 | P0-05 权限契约 | MCP Server HTTP suite 17/17 与 DSH Connector/profile 2/2；Connector Settings 实际 Chromium 模板截图和字段检查通过；本机默认服务 `/healthz` 和匿名 401 负向检查通过。后续完成实际 DSH Host 有效 Token tool call、Token 生命周期和每用户隔离验收。 |
| P0-05 | 知识访问权限透传；RAG MCP / RAG retrieval / Chat | 已实现部分：MCP `rag_search`/`rag_context`/`rag_ask` 均可显式传 projectId；`rag_ask` 转为 Chat `scope.projectId`。RAG Gateway 和 `DocumentPermissionService` 均从 JWT 身份检查 tenant/user/project membership 与 active 状态，拒绝无效 scope；Chat、MCP、Obsidian、Agent 恢复的检索 ACL 共用中央项目成员检查，项目范围在缓存读取/候选召回前 fail closed。底层 `retrieveDetailed`、`retrieveByPlan`、BM25 fallback 现要求项目 scope 带认证 userId/tenantId，空 projectId 拒绝；执行计划 scope 作为有效 scope，并继续以 `allowedDocIds` 与 `matchesScope` 过滤。项目检索不并入缺少 project ACL 的 reviewed-correction evidence，项目搜索 404 不降级至无 scope 的 `/debug/chunks`；不接受调用方传入 userId/tenantId。ProductionWorkflowTools 岗位证据检索已显式传入当前 workflow 的 projectId/tenantId，使底层同一项目成员与文档 ACL 生效；知识库写入要求租户管理员同时是活跃项目成员。可创建、启停项目绑定并显式关联文档索引代次。rag_search 指定 knowledgeBaseId 时必须提供 projectId，召回前取当前代次关联文档和实时 ACL 的交集，返回前再检查成员、绑定和切片代次。 | P0-03；KB 关联依赖数据模型治理；企业项目上下文合同 | DocumentPermission/RAG retrieval/answer/Gateway 与 ProductionWorkflowTools project-scoped retrieval 共 8 suites / 94 tests（含新增 5 项低层 fail-closed 用例）、MCP build + 17 tests、Nest build 和生产改动目标 ESLint；HTTP MCP 验证 `rag_ask` 项目 scope 透传。retrieval spec ESLint 仍有 8 条 HEAD 已存在错误，新增用例无 lint 发现。后续补真实存储层跨租户/越权负向集成测试。 |
| P0-06 | Enterprise Agent Registry 与 DSH Preset 适配；RAG API、Host/Renderer | 需要调整 |群消息事务固定 Registry 版本并写入派发记录和 Outbox。服务端 agent-core 通过 ChatService 沿用发起人业务权限，启动前、运行中、结束和读取时复查授权。结果仅发起人可见。| P0-05/07；企业 Agent 执行和撤权策略 |隔离 PostgreSQL / MySQL 与 Nest HTTP 测试通过。项目消息发起人可从已完成的私有回复选择关联工作区，复查绑定和回复版本后追加到 DSH standard 草稿。用户发送后沿用本机文件和终端授权，不自动执行群消息。未验证实际模型调用或本机命令执行。进程崩溃后 running 任务不自动重放，防止重复执行或计费。|
| P0-07 | Registry 持久化、版本与审计；RAG DB/Admin API | 已将内存 Registry 改为 TypeORM 持久化；新增五张 additive 表，使用 tenant 复合键、不可变版本快照、显式用户授权、项目绑定及追加审计。发布在事务中锁定 Agent 行并更新版本指针；按租户首次访问幂等 seed；审计记录 actor/requestId 和前后快照。`down` 在任何 Registry 表有数据时拒绝删除。 | 已获五表方案专项确认；无现有数据库变更 | Registry/migration 行为测试、RAG build、目标 ESLint，以及 PostgreSQL 16、MySQL 8 隔离数据库验证均通过。MySQL 覆盖 up/重复 up/空库 down/保留基线项目/含数据 down 拒绝，并通过持久 Registry 创建、版本发布、private 授权与 actor/action/requestId 审计读回。真实企业数据库仍未连接。 |
| P0-08 | 群 Agent 成员与结构化 @；RAG API/DSH UI |群消息事务固定 Registry 版本并写入派发记录和 Outbox。服务端 agent-core 通过 ChatService 沿用发起人业务权限，启动前、运行中、结束和读取时复查授权。结果仅发起人可见。| P0-06 Agent/Runtime Adapter、P0-03 项目权限关联 | RAG `collaboration-groups.agent-mention`、`collaboration.dto`、`enterprise-agent.registry` 3 suites / 20 tests通过，覆盖授权、项目绑定、拒绝落库、伪造 label/version、版本发布后幂等重试、历史版本读取（含 EntityManager 事务上下文）/隔离副本/跨租户与无效版本拒绝；RAG Nest build、目标 ESLint通过。此前 DSH 3 files / 29 tests通过；新增 Composer 组件测试 10/10（授权目录显示名、human/Agent payload、编辑失效 span及选择后焦点/光标）、Client project-reference TypeScript、Workflow UI bundle、测试 Oxlint和 Chromium 视觉验收通过。 |隔离 PostgreSQL / MySQL 与 Nest HTTP 测试通过。|项目消息发起人可从已完成的私有回复选择关联工作区，复查绑定和回复版本后追加到 DSH standard 草稿。用户发送后沿用本机文件和终端授权，不自动执行群消息。未验证实际模型调用或本机命令执行。进程崩溃后 running 任务不自动重放，防止重复执行或计费。|
| P0-09 | 群 SSE 与轮询降级；RAG SSE/DSH UI | 复用现有 SSE endpoint；由 DSH Host 以 Bearer Header 建立 SSE 并通过 Typert Remote Stream 向 Renderer 转发消息帧，JWT 不进 URL；按 sequence 去重，断线从当前游标重连，关闭帧回到轮询降级，卸载关闭。Host 建连和事件空闲期限沿用 timeoutMs（默认 15 秒），完整心跳续期，超时中断并交给现有重连逻辑。 | P0-08 的 Agent 调度与成员验收可并行 | DSH Host/Renderer 重连、降级、卸载测试已通过；RAG 隔离 PostgreSQL/Redis HTTP E2E 21/21 通过，验证 `Last-Event-ID` 游标、sequence 帧、撤权后 `closed`，以及 private Agent 授权/撤销服务 token 路由。真实完整 Electron 登录与客户端断线重连仍待联验。 |
| P0-10 | Admin/Employee 认证协调；Admin API、RAG auth、Host credential/UI | Admin 提供 POST `/auth/refresh` JSON body，保留旧 GET query 兼容；Host 使用 Admin `refresh_token` 与 RAG `refreshToken` 各自 payload，但走同一刷新/重试/并发防护机制。继续保持两套 issuer、用户语义及 Credential refs。显式退出后本实例阻止开发自动登录，直至手动登录成功。登录切换或退出会取消旧请求和 SSE，并拒绝迟到响应。 | 已获认证安全专项确认 | Admin 本机 HTTP POST body、旧 GET 兼容、缺参校验；Host 分别刷新 Admin/RAG、token 不入 URL、mock 登录状态隔离、API/build/typecheck 通过。仍需评估 Admin 旧 refresh token 撤销和跨账号登出同步，不以错误合并身份来宣称“统一”。 |
| P0-11 | 开发环境自动登录；Electron Host、Admin/RAG Auth、DSH Credentials | Electron Main 按 `app.isPackaged` 强制注入 `DSH_DESKTOP_DEV_MODE`；Host 要求 Desktop profile 和标记为 `1` 才读取本机 Credential Store 的 Admin/RAG username/password refs 并调用真实登录路由。缺少或无效凭据回到手动登录；token 回写到原有隔离 refs。不得从 Renderer、仓库 `.env`、打包产物配置读取凭证值。 | P0-10 | DSH mock Host/API 覆盖两套 refs、开发登录失败、生产模式不发请求；Electron Host 环境、Host/Client 类型检查、Desktop 和插件 build。Electron 已复用同一 DSH 会话，使用独立开发配置中的项目演示账号连接本机 Admin 与 RAG API。切换面板 3 次，两套访问和刷新凭据均未变化。员工资料、工作群、站内通知与管理员工作流均返回 HTTP 200。 |
| P0-12 | 离线 Tokenizer 与工作流输入预算；RAG document/chunking/workflow | 将 `TokenTextSplitter` 首次调用时从远端下载编码 JSON 的实现，替换为 `js-tiktoken` 已有依赖中的静态 `cl100k_base` 编码表；保持同一编码、特殊 Token 规则、预算比较及 chunk overlap 行为，并将传递依赖固定为 RAG API 直接依赖，确保检索入库和 Agent 输入预算不依赖外网。 | 无 | 禁止全局 `fetch` 后验证计数和分块仍成功；chunking + Workflow service 定向测试、RAG Nest build 和目标 ESLint。 |

#### P0-07 数据库迁移实施与回滚保护（已获批并完成 PostgreSQL 验收）

当前 RAG 数据层兼容 MySQL 与 PostgreSQL，TypeORM EntitySchema 的协作表使用 `varchar`、`text`、`timestamp` 和复合键；本迁移采用可移植类型集合，Agent 配置数组以 JSON 文本保存并由 API 严格解析，不使用方言专属 JSON/触发器。P0-07 Registry 在 PostgreSQL 16 与 MySQL 8 的隔离数据库均完成 migration 和代表性持久读写验收；这不替代企业目标数据库版本、字符集、备份恢复与真实服务联验。

建议只新增以下五张表：

- `enterprise_agents`：主键 `(tenantId, agentId)`；持有角色族、岗位、显示名、别名、组织单元、visibility、enabled 和当前发布版本。唯一 tenant/agent 索引保证租户隔离。
- `enterprise_agent_versions`：主键 `(tenantId, agentId, version)`；保存不可变的 prompt/model/runtime 引用、Skills/Knowledge/Tools 引用、审批/预算/评测策略引用、创建者和冻结时间；复合外键指向定义。发布时在事务内锁定定义行，要求新版本号高于发布指针，插入快照、更新指针并写审计。
- `enterprise_agent_access`：主键 `(tenantId, agentId, subjectType, subjectId)`；记录显式用户授权，复合外键指向 Agent。当前 `org_unit` 可见性须在读取时结合 IAM 成员关系验证，不能仅凭传入的 orgUnitId 放行。
- `enterprise_agent_project_bindings`：主键 `(tenantId, projectId, agentId)`；记录 Agent 与企业项目的启停绑定，复合外键同时指向 `(tenantId, projectId)` 和 `(tenantId, agentId)`。执行时仍须逐次验证项目 active、成员身份和 Agent 当前权限。
- `enterprise_agent_audit_events`：追加写入 Agent 创建、发布、停用、授权变更和项目绑定变更；字段包括 tenant/agent、actor、action、目标版本、前后配置 JSON、requestId、时间。审计不随 Agent 或项目硬删除级联删除。

不新增 Session/Thread、收藏或 Agent Runtime 执行表：会话与执行状态归 DSH Runtime；收藏已有按 tenant/user/agent 作用域的 Redis 偏好；当前内存 `EnterpriseAgentThread` 只有测试引用，没有生产读写链路。版本表只保存配置引用，不存 Token、密码、模型密钥或 prompt 明文。现有 Registry 的种子与自定义定义均只存在进程内，历史自定义状态没有可靠持久源可回填；迁移不伪造回填，发布版需在租户首次访问时以唯一键幂等创建内置种子版本，Legacy 访问语义保持原样。

迁移已实现为 additive create，没有触碰现有表或业务行。`down` 可在尚无 Registry 数据时删除空表；任意表已有定义、版本、授权、绑定或审计后拒绝自动 down，防止数据丢失。Entity、迁移、持久 repository、管理 API 审计上下文和定向测试均已实现；新建隔离 PostgreSQL 16 实测 migration up/重复 up、空库 down、再 up、含数据 down 拒绝、Registry 重建读取、并发版本发布、跨租户私有授权拒绝、项目绑定与审计。真实开发/生产 DB 未连接或迁移。DSH Preset 只读适配和运行配置快照仍是 P0-06 后续实施项。

### P1：企业工作台核心体验

| ID | 任务与模块 | 技术方案 | 依赖 | 验收与测试 |
| --- | --- | --- | --- | --- |
| P1-01 | WorkBuddy 数字员工目录/搜索/分类/收藏/详情；DSH UI、RAG API | 复用现有授权目录 API；Renderer 提供搜索、roleFamily 分类、收藏筛选和职责详情。RAG 目录只返回当前用户可访问 Agent；收藏通过 Tenant/User/Agent 作用域的 Redis preference key 持久化一年，不修改共享 Registry 定义。待 P0-06/07 后展示绑定范围和真实执行入口。 | P0-06/07 | tenant/private/org_unit 授权过滤、收藏设置/取消与跨用户隔离、Redis 写入失败、Host Bearer 转发、UI 错误状态、搜索/详情；真实 Redis/RAG 服务联验待运行。 |
| P1-02 | 数字员工管理/发布/停用/版本回滚；Admin API/Web、RAG | 复用持久 Enterprise Agent Registry；新建时事务创建 disabled definition 与空白 v1。支持 tenant/private visibility；private Agent 仅接受 tenant 内 active IAM member 的显式用户授权，成员目录和授权变更由 RAG API 校验，撤权可用于已停用或离职成员并保留审计，其他租户用户不能读取身份信息。Admin 以 read/write permission 分权，操作者由认证上下文注入；配置发布、回滚、项目绑定均记录版本/审计。`org_unit` 在组织策略未建立前拒绝。Prompt/model/KB/Skills/Tools catalog validation 与 DSH Preset/capability adapter 仍未接通；自由文本 `runtimeRef` 不得解释为可执行权限。 | P0-07 | 模块级覆盖创建、默认停用、private 成员分页/搜索、grant/revoke、离职成员撤权、跨租户拒绝、版本/项目绑定、审计和 read/write 权限；RAG/Admin 定向测试、TypeScript/build 与 Chromium UI 检查。真实 Employee/Admin 服务和 Electron 联验仍待环境。 |
| P1-03 | 企业知识中心；RAG API、DSH UI | GET /collaboration/projects/:projectId/documents 以活跃项目成员和现有 DocumentPermissionService ACL 返回 tenant/project 范围内的最小文档 metadata；cursor 使用 JWT_SECRET 派生的 AES-256-GCM 加密并绑定 tenant/project，拒绝篡改和跨范围复用，不改 schema。Host 只带 Employee Bearer；WorkBuddy 项目知识中心支持文档分页、项目知识检索和既有授权预览，并处理请求取消、错误重试与过期响应。当前没有可证明的 KnowledgeBaseProfile 到文档稳定关联，因此不展示全局 KB 目录。 | P0-05 | 覆盖无项目、空查询、项目级搜索 payload、来源跨项目/跨租户拒绝、文档 ACL 拒绝、项目文档列表 ACL 过滤/分页/游标篡改、8,000 UTF-8 字节页大小、emoji/Unicode 边界、长 chunk 多页连续、重入库后旧游标拒绝、入库进度、过期请求取消、分页失败重试、复制成功/失败重试及引用定位；真实 RAG API/Redis/DB 权限集成后再验收数据隔离。 |
| P1-04 | 工作群 @Agent 交互、附件；DSH UI/RAG API |群附件默认开启且长期保留，单文件上限 20 MiB。支持分片校验、补传、消息绑定、图片和文本预览、原件下载。| 企业工作台增量迁移 |隔离 PostgreSQL / MySQL 与 Nest HTTP 测试通过。尚无跨重启续传、租户总配额、恶意文件扫描或未完成上传清理。|
| P1-05 | 群未读、已读游标、置顶、免打扰；RAG API/DSH UI | 复用现有 group message preferences GET/PATCH API 和 Redis 用户作用域；Host Remote 转 Renderer 转发 Bearer 与取消信号，UI 按消息 sequence 标记已读、按 message ID 置顶，群切换/卸载时取消读取。群列表按用户可见且活跃的群批量计算未读数，返回 muted 状态；Redis 读取故障 fail closed，写入通过 CAS 最多重试 5 次以合并并发设备更新。群内 @员工默认生成长期站内通知，支持分页、逐条已读和跳转原消息。读取复核成员权限，免打扰期间隐藏该群提醒。 | P0-09 | 偏好跨重载恢复、读/未读游标不回退、pin/unpin、未读聚合边界、并发更新合并、mute 对通知生效、失败重试、重复提交防护及权限失败测试。 |
| P1-06 | 全局任务中心/时间线/审批/通知；Admin API、RAG API、DSH UI | 部分实现：owner-scoped `/tasks` 游标分页、本人工作流审批和团队项目审批已接通。新增 `GET /workflows/production/approvals`：查询当前 tenant 下 active project、active owner/admin 成员，随后逐项核对实时 workflow 状态；读写审批时再次验证原 workflow owner 仍有项目成员资格，审批 actor 单独传入队列并记录到 checkpoint/runtime event，配置和发起人身份不被替换。Host 以 Employee Bearer 调用该路由，Renderer 合并本人/团队列表、去重、分页、刷新和错误重试。 | P0-06、P0-10 | RAG 5 suites / 49 tests、Nest build；DSH 2 files / 22 tests、Client `tsc -b`、Workflow UI bundle 均通过。真实 Chromium 渲染 1360×900，项目、待办和授权审批操作可见，pageerror=0；本机 RAG readiness 200、无 Token 请求收件箱 401。群内 @员工默认生成长期站内通知，支持分页、逐条已读和跳转原消息。读取复核成员权限，免打扰期间隐藏该群提醒。跨域事件时间线、真实 Employee Token 下的服务联验仍未完成。 |
| P1-07 | 产物中心/版本/预览/下载；RAG API、DSH UI | 复用现有项目 Workflow Outputs API 和 UI，保持 workflow/project 授权边界，覆盖任务与产物切换、分页、文本预览和 Host 授权下载；从现有 Artifact Studio metadata 只读父产物 ID/版本号，再通过同一项目/workflow 的授权预览端点并排读取父子版本，不创建另一套版本存储；版本提案入口沿用现有模块。已新增员工本人跨项目产物页：API 从 Generated Artifact 关联其工作流项目链接、活跃项目成员和本人 workflow run，SQL 同时限定 tenant/owner，返回项目与 workflow 定位字段；Renderer 只使用该结果并调用原项目授权预览/下载端点。跨员工团队全局目录仍依赖 tenant-aware 身份与团队授权 API，不从 Renderer 拼接结果。中央产物页显示版本号；仅对 ready、非图片且有有效父版本的项目产物提供并排预览，父/当前版本分别通过现有授权端点读取，拒绝时清空内容并取消配对请求。 | P1-06；团队视图依赖 P0-10 | 列表 owner/tenant/project scope、无权项目过滤、游标边界、预览错误/截断、非下载产物隐藏下载、Host Bearer 透传、下载内容校验；版本 metadata 白名单、两版授权预览、异常响应和取消；RAG 定向 3 suites / 6 tests、Nest build、目标 ESLint，隔离 PostgreSQL/Redis HTTP E2E 21/21；DSH 16 tests、Client TypeScript、Workflow UI bundle、Oxlint 与 Chromium 截图验收；真实 Employee Token、Electron Host 和下载落盘仍待验收。 |
| P1-08 | 会话全文搜索与消息定位；DSH Session Query/Workspace | 沿用原生搜索 UI/Session Query；根据 `profileContext` 仅在 Desktop 首次全文搜索时打开 SQLite，Web 保持关闭。当前 `:memory:` 索引是可重建的派生数据，不需要 migration 或持久化路径；内容命中携带 `bestMatch.seq`，由 P1-11 精确定位。 | Desktop profile 配置测试 | Profile 策略测试、首次搜索可用、索引故障提示；真实 Desktop UI 验收。 |
| P1-09 | 文件树搜索/类型/Agent 产物筛选；DSH Workspace Files/UI | 已通过现有 Host workspace-files API 在 Session 授权工作区根目录内递归搜索普通文件名；Renderer 不直读 FS。按需触发、取消过期请求、复用原生树行和文件类型分类。Agent 产物筛选需文件来源元数据后再接入。 | 本地工作区搜索无依赖；项目产物上下文依赖 P0-03 | Host 目录边界、符号链接、参数校验、取消、扫描/结果上限、Gateway RPC、空/失败结果、类型筛选与文件打开已由定向测试覆盖；真实 FileNavigator/FileTree Chromium 截图通过（React/ReactDOM 强制预打包、pageerror 门禁、`report.pdf` 单行断言），Electron 宿主联验仍待完成。 |
| P1-10 | 搜索键盘导航/待处理聚合；DSH Workspace UI | 已实现：搜索结果树使用 roving tabindex，优先聚焦当前 Session，否则首条结果；支持方向键、Home/End、Enter/Space，并让嵌套 Unarchive 控件保留自身键盘事件。分组和平铺视图支持行间键盘移动，折叠分组汇总当前归档筛选下本组与子组的待处理会话。 | 无 | `workspace-browser.client.spec.tsx` 全文件 125/125 通过，包含焦点行导航、Space 打开、嵌套 Unarchive 键盘事件隔离；Workspace package TypeScript build、bundle、定向 Oxlint、`git diff --check` 通过。屏幕阅读器与实际 Electron 键盘视觉验收仍待运行态。 |
| P1-11 | Session 搜索消息定位；DSH Session Query、Session Controller、Workspace、Conversation、Chat | Session Controller 保留 Host `bestMatch.seq` 并通过搜索协议返回；Workspace 结果打开时传递带唯一 requestId 的一次性定位目标；Chat 复用 `loadThrough(seq)` 和视口锚点滚到精确事件。索引命中已过期或历史不再含该事件时显示明确状态，不误跳到相邻消息。 | P1-08 | 覆盖命中序号透传、相同结果重复打开、历史加载后精确对齐、目标失效提示；API/Workspace/Chat 定向测试、Client/Host 类型检查和相关 bundle。实际 Electron/SQLite UI 联验。 |

### P2：体验增强

| ID | 任务与模块 | 技术方案 | 依赖 | 验收与测试 |
| --- | --- | --- | --- | --- |
| P2-01 | 图片预览缩放、下载、焦点管理；DSH primitives/chat/attachment UI | 沿用现有 `ZoomControls` 与授权原图 URL；Lightbox 增加缩放、100% 预设复位、下载、焦点循环和返回焦点，文件名仅取 basename；独立滚动 viewport 保持遮罩与工具层固定；为附件、Markdown 文件预览和聊天图片统一提供本地化标签。 | 无 | 覆盖灯箱开关、Escape、背景关闭、焦点循环、缩放/复位、下载文件名、附件与 Markdown 预览兼容；定向 UI 测试、类型检查、相关 package 构建和 Chromium 截图。 |
| P2-02 | 大文件分片续传；RAG file service、DSH upload |群附件默认开启且长期保留，单文件上限 20 MiB。支持分片校验、补传、消息绑定、图片和文本预览、原件下载。| 企业工作台增量迁移 |隔离 PostgreSQL / MySQL 与 Nest HTTP 测试通过。尚无跨重启续传、租户总配额、恶意文件扫描或未完成上传清理。|
| P2-03 | 模型连接测试/高级参数/路由；DSH Settings、RAG policy | 保留个人模型配置与已支持的上下文窗口、输出 Token、Reasoning Effort 和协议参数；`llm.discoverModels` 对支持协议的 `GET /models` 限制请求及读取总时长 15 秒，并区分取消/拒绝状态。自动/手动 discovery 显示错误，配置变化、重试和卸载会取消/隔离旧请求；手动端点失败不能丢弃自动目录成功，内置目录只表示本地元数据。现有模型设置目录说明明确认证与发送范围。新增 `llm.testConnection` Remote 复用 DSH Host LLM Runtime：只允许用户显式测试已保存 Provider/模型，固定无企业数据 prompt、不挂 Tools、最多 8 输出 token、15 秒总时限；只回传成功或稳定失败码，不暴露模型输出；请求开始前取消即短路，组件取消/卸载中止请求；设置页提示可能的 Provider 费用，并在有未保存改动时禁用；LiveShare 仅允许 owner 调用。真实 Provider 推理不纳入自动测试。企业默认/备用路由和组织级策略仍由 RAG policy 后续下发；须绑定授权 provider/model、不可变运行快照并限定可重试错误分类。 | P0-06 | discovery 成功/拒绝/超时/取消、目录错误状态、配置变化/卸载取消、旧响应隔离/并发优先级；model test 覆盖固定输入和上限、稳定脱敏失败码、取消前短路、Host signal 转发、UI 只在点击后发请求、未保存更改禁用、owner-only；不触发收费 Provider。真实推理另行人工验收。 |
| P2-04 | Token/模型成本统计；RAG Runtime、Admin API/Web、DSH UI | 复用已有用量归集：Chat 运行结束时读取 Provider usage Token，缺失时根据已完成模型节点/文本估算 Token，再按当前配置单价估算成本并记录 `cost.estimated`；Agent Run 汇总仅累加带 `orchestrationParentRunId` 的 V2 子 Agent Token、非零成本记录数和最近运行成本。UI 明确成本为估算值、不等同供应商账单，无估算记录显示“未记录”。不改计费算法，不引入真实 Provider 账单集成。 | 用量与计费契约核验 | 同一调用不重复计数、取消/重试和子任务归集；仅统计带 `orchestrationParentRunId` 的子运行 Token，父运行 Token 不混入；无成本记录、存在成本记录、空 Run 集合均有清晰状态。 |
| P2-05 | MCP 企业模板/统一下发/工具追踪；DSH Host/RAG Admin | 使用已有 Connector lifecycle 与 Credential Store；工具调用链展示 parent/task/call IDs。 | P0-04/06 | 密钥不进入 renderer、权限变更、嵌套调用与失败路径。 |
| P2-06 | 多 Composer Root 共享机制；DSH Session UI | 已核验 `ConversationRoot` 常驻一个 session-maybe Composer slot；Hero 与 Conversation 只切换同一输入组件的 variant，不存在同 Session 多 Composer 产品入口。维持 DSH 原生单 Composer Owner，不新增共享输入状态层。 | 当前无产品需求；将来出现多面板输入再重新立项 | 静态核对 `ConversationRoot`、`ConversationContent`、Composer slot 和 Chat 入口；当前任务按不适用关闭，无行为改动。 |
| P2-07 | 企业数据保留与删除策略；RAG/Admin | 核对并整合现有 query-log TTL、用户附件删除和数据分层；统一会话、引用、群附件、审计保留/删除与审计导出前，先确定租户/行业保留期限与恢复要求。任何不可逆数据删除均单独确认。 | 数据分级/法律策略；群附件存储契约 | 隔离环境验证按策略保留、导出、删除审计与恢复；无策略前不得落库全局自动清理。 |
| P2-08 | 全局搜索与快捷操作；DSH UI/RAG API | 已实现安全子集：协作面板通过 DSH Host Employee Bearer 搜索群、项目、群消息、本人产物、DSH 原生 `ctx.sessions.search`、跨项目知识片段和本人企业项目中的 coding task；任务中心在“全部工作流”范围另有 owner-scoped 任务搜索。Session 命中保留 `sessionId/seq/snippet` 并由 `ctx.uiWorkspace.openSession(id, seq)` 精确定位；所有搜索源独立收敛、旧请求可取消、局部失败可提示和重试。跨项目知识检索通过新增 `POST /rag/search/projects`，请求不接受 project IDs；服务端只从当前 tenant 下 active 员工成员关系推导活跃项目，游标按项目 ID 稳定分页，每页最多 8 个项目、最多 3 个并发检索、每个项目最多 2 个片段；单项目拒绝/故障被隔离计数，其他项目结果保留，片段最多返回 600 字符。每项再次经过现有项目成员校验、RAG tenant/project scope 和文档 ACL；点击片段通过现有项目文档预览接口重新授权并读取来源。Employee task search 新增 `GET /collaboration/search/tasks`，只搜索当前 actor tenant 下本人拥有、所属项目仍活跃且本人有成员关系、关联本人 workflow run 的 coding task；结果仅含安全任务/项目元数据，点击后打开指定项目 workflow task detail。项目页失败不能扩大到租户全域；Host 仅透传 Employee Bearer。桌面 primary+shift+KeyK、Web primary+alt+shift+K 打开搜索；结果列表支持 roving tabindex、ArrowUp/ArrowDown 环绕、Home/End，Enter/Space 复用原生按钮激活，输入框 ArrowDown 进入首项并提供本地化键盘提示。任务搜索不把 owner/ACL 暴露给 Renderer。 | P0-05/P0-10 认证与 RAG ACL；DSH Workflow UI/Host Remote | RAG knowledge search 3 suites / 16 tests；Employee task search 2 suites / 2 tests；隔离协作 HTTP E2E 21/21；Nest build 与目标 ESLint通过，覆盖参数边界、tenant/owner/项目/本人 workflow ACL 与结果字段。DSH 搜索/审批 3 files / 41 tests，task Host Bearer/Renderer 2 files / 35 tests，Client `tsc -b`、Workflow UI bundle通过。Chromium task fixture 显示结果并打开对应项目 workflow task detail，`pageErrors=[]`，截图人工检查；mock fixture 不代表真实 API 联验。 |
| P2-09 | Agent 执行质量评测与效果分析；RAG/Admin/DSH | 复用现有通用 Agent Eval API/UI 与 V2 Runtime evaluator；绑定不可变 Agent version、模型/工具/知识权限快照及运行结果，按授权范围汇总质量与失败归因。不新增未经验证的分数或线上隐式 LLM 调用。 | P0-06/07；评测数据与成本策略 | 固定授权数据集可复现、不同版本同集对比、评测成本可见、按 tenant/project 权限隔离；单次 V2 evaluator 不得冒充长期效果分析。 |

## 待确认项的推荐实施契约

> 2026-12-13 00:31 更新。以下为早期目标方案，当前实现和限制以任务表为准。群附件默认开启且长期保留，单文件上限 20 MiB。支持分片校验、补传、消息绑定、图片和文本预览、原件下载。群内 @员工默认生成长期站内通知，支持分页、逐条已读和跳转原消息。读取复核成员权限，免打扰期间隐藏该群提醒。本机开发库 rag-dev-postgres（localhost:5433/rag）恢复并备份后，179410、179430、179440、179450 迁移同事务提交。新增 19 张空表，原用户、租户和文档行数未变，未回填或修改生产库。

以下条目先给出可直接进入开发的边界与验证方式；不代表已实施，也不把策略默认值擅自写入代码。数据迁移、生产数据清理、认证撤销和可能产生模型费用的动作仍须在各自明确范围内确认后执行。

### P0-06/P0-08：企业 Agent 与 DSH Preset、安全调度

RAG Registry 继续作为企业 Agent 定义与版本的唯一事实源；DSH 保持唯一 Runtime。将 RAG 发布版本映射为 DSH Host 上的 allowlisted preset ID 与 Host 能力目录，不接受自由文本 `runtimeRef`、Skills 或 Tools 直接动态加载。映射应由 Host 提供可审计清单，Admin 发布时校验所选 preset、Skill、MCP/Tool 均属于该清单。

每次调度须在服务端事务中验证 actor 的 tenant/project membership、Agent 授权、Agent active 状态、群成员关系和项目绑定；持久派发记录携带 tenant/project/actor/group/message/agent/version、allowlist capability IDs、知识范围及 request hash，并以稳定幂等键交给 DSH Host。Host 校验版本和 capability allowlist 后创建/恢复原生 DSH Session/任务，不实现第二套 Agent Loop。

运行配置绑定不可变版本和授权快照；新建任务一旦排队即固定配置，后续发布不改动它。任务启动前若 Agent/项目已撤权则拒绝；运行中撤权后停止新的工具调用并将任务置为待授权/取消，不能继续用旧 checkpoint 发起读取或写入。恢复时必须向 RAG 重新校验当前 actor 与项目权限。需要补充的服务端派发/outbox schema、状态语义、取消策略和保留期须先确认，再做 migration 和真实运行时验收。

### P0-05：知识库身份、项目绑定、文档关联与回填

当前代码证据：`knowledge_base_profiles` 由 `DocumentService.resolveChunkStrategy` 用于选择 `chunkSize/chunkOverlap`，查找 key 顺序为 `projectId`、`documentType`，并固定 `workspaceId='default'`；现已按上传 tenant 精确查找，再仅回退到显式 `tenantId=NULL` 的全局 profile，无 tenant 时不读取 tenant-owned profile。该修复只隔离分块设置，不代表 KB 权限。`DocumentMetaEntity` 以 `docId` 为主键，`tenantId` 和当前 `indexGeneration` 可空，并保存 `projectId/documentType`；它没有 KB 身份或 KB link，也没有为 `(tenantId, docId, indexGeneration)` 声明复合唯一键。既有 profile key 不是可证明的知识库身份，不能按文件名、目录、projectId 或 profile key 自动认定文档归属。

推荐显式建立三层业务关系，不把分块策略表冒充权限目录：

- `enterprise_knowledge_bases`：`id`、非空 `tenantId`、名称、状态、创建者与时间戳；只存企业 KB 身份和启停状态，不重复保存 DSH Runtime 配置。
- `business_project_knowledge_bases`：非空 `tenantId/projectId/knowledgeBaseId`、启用状态、创建/更新 actor 与时间戳；唯一键 `(tenantId, projectId, knowledgeBaseId)`，复合 FK 约束项目与 KB 属于同一 tenant 且记录存在。FK 不能表达 `active` 状态；创建/检索时服务必须另查项目和 KB 当前状态，归档后 fail closed。一个项目可绑定多个 KB，一个 KB 可被同租户多个项目显式共享。
- `knowledge_base_documents`：非空 `tenantId/knowledgeBaseId/docId/indexGeneration`、可选 `docVersion`、`linkStatus`、`linkSource`、创建 actor/时间戳；唯一键 `(tenantId, knowledgeBaseId, docId, indexGeneration)`，复合 FK 约束 KB tenant；`docId` FK 只引用现有 `documents_meta.docId` 主键，不能在数据库层证明 tenant 或 generation 一致。写入时须在同一事务锁定并校验文档的非空 `tenantId/indexGeneration` 与输入完全一致；检索时再次要求该 link generation 等于文档当前 generation。每次重入库按新 `indexGeneration` 建关联，旧 generation 保留为 retired 审计数据，不覆盖历史。

每次检索必须从认证 principal 得到 tenant/user；校验 active project membership、project↔KB active binding、KB 状态与当前 index generation 的 KB↔document link，再调用既有 `DocumentPermissionService` 做当前文档 ACL 复核。关系表仅缩小候选集，绝不替代文档 ACL；撤销任一绑定或文档 ACL 后立即 fail closed。上传时由服务端接受并校验 `knowledgeBaseId`，在同租户 project/KB 授权验证后与文档入库事务写入 generation link；Renderer 不提交 tenant、owner 或底层存储 key。

迁移仅 additive create 三表及 tenant 复合索引/FK，不改 `documents_meta` 的主键/唯一约束，不改变既有 profile、文档、向量或切片行；文档的 tenant/generation 一致性由同事务校验与读取期 fail-closed 保证。`down` 在三表有业务行时拒绝删除。迁移不做 backfill。现有入库链路没有记录稳定 KB ID，因此历史回填先运行只读 dry-run，按 tenant/docId/indexGeneration 输出有明确 ingestion manifest 的 exact match、仅 projectId/profile-key 候选、重复映射、缺失来源与跨 tenant 冲突。只有来源 manifest 明确给出 KB ID、且 tenant/generation 与当前文档行一致的记录可列为可回填；候选匹配一律人工复核，冲突和无来源记录保持 unmapped，不能经新 KB API 检索。保留现有索引，不移动或删除数据。

验收覆盖双租户同 docId、跨租户 FK 拒绝、无 KB/project binding、归档项目、成员撤权、KB 停用、文档 ACL 撤权、重入库 generation 切换、幂等 link 写入、dry-run 冲突分类、migration up/重复 up/down 保护和事务回滚；再以真实 DB/ACL fixture 验证 API 与 MCP search 只能返回 actor 当前获授权的交集。该数据模型属于独立 schema 范围，实施前需对三表 additive migration 与上传/检索契约作专项确认。

### P1-04/P2-02：群附件与上传生命周期

推荐附件 metadata、上传 session 与 Blob 记录分离；上传 session 绑定 tenant、actor、group、可选 project、文件大小/hash、分片状态、幂等键及过期时间。服务端在创建 session、每个分片、完成提交、预览和下载时重新校验群成员及项目成员；对象 key 使用服务端生成的不可猜测 ID，不允许客户端提交对象存储 key。

状态只允许 `created → uploading → scanning → ready` 或 `failed/expired/deleted`。相同上传 ID 与分片 hash 重试幂等；完成时校验完整 size/hash，通过类型白名单和恶意文件扫描后才可被群消息引用。下载优先使用有期限的 Host/API 代理或极短期签名 URL，权限撤销后不延长有效期。每个 tenant 的允许类型、单文件/总配额、最大并发和保留天数作为待定策略；达到配额前拒绝，不自动删旧文件。清理先软删除并写审计，保留恢复窗口后再按策略清除 Blob。

### P1-06：员工通知与审批收件箱

复用已存在的 Domain Event Outbox 与幂等重试作为事件来源，员工通知需独立持久化为按 tenant/user 授权的收件箱项。每项记录 event ID、recipient、类型、业务定位、创建时间、readAt、去重键和策略到期时间；API 从认证 principal 推导 recipient，禁止 Renderer 指定接收人。审批详情打开和动作提交仍重新验证当前项目角色，通知到达不能授予审批权。

免打扰仅控制可配置的提醒投递，不隐藏收件箱记录，也不抑制必须处理的审批安全事件；具体提醒分类由业务确认。需要通知 retention、是否提供跨设备 read cursor/逐项 read 状态及审计字段确认后，再确定表和 migration。验收覆盖 outbox 重投幂等、撤权后不再返回、跨员工隔离、已读并发、过期删除和 mandatory approval 不被静音。

### P2-03/P2-04：模型路由、推理成本

推荐企业默认/备用模型由 RAG policy 下发不可变版本，Host 只接受已授权的 provider/model ID；Agent 运行启动时固定主备配置快照，运行中策略变化只影响新任务。fallback 仅对明确的可重试网络/限流/服务端错误启用，不对拒绝、参数错误或安全拒绝自动切换；重试与切换写入运行事件。

目录 discovery 不发送推理内容；真实推理连通测试只允许显式用户操作，发送固定无企业数据提示，设置输出上限/超时，显示供应商、模型及可能费用，只返回连接状态而不回传生成内容，并只调用已保存路由、不保存临时凭据。自动化测试不得触发收费 Provider。企业默认/备用模型策略仍需 RAG 下发不可变版本，Host 只接受授权的 provider/model ID；Agent 运行开始时固定主备配置，策略变化只影响新任务。fallback 只对明确的可重试网络/限流/服务端错误启用，不对拒绝、参数错误或安全拒绝自动切换；重试与切换需要写入运行事件。成本继续标注供应商 usage 或内部估算，未核对供应商账单前不提供“实际账单”口径。

### P2-07：租户数据保留、删除与恢复

推荐按数据类别建立租户策略版本：查询日志、Chat/Agent 运行、Workflow 产物、群消息与附件、通知、审计及备份分别声明保留期限、法律保留优先级、导出角色和恢复窗口。删除作业必须有 dry-run 清单、影响数量、tenant 范围、审批 actor、幂等 operation ID 与可恢复 tombstone；审计记录不可随业务行一起删除。先软删除并阻断正常读取，恢复窗口后异步删除对象与索引，最后等待备份周期到期。没有确认保留期限、legal hold、备份窗口前不启用自动 hard-delete。

### P2-09：Agent 效果评测

推荐 Eval Dataset 明确 tenant/project、授权 owner、样本版本、敏感级别和允许字段；默认只用用户显式批准或脱敏后的数据。一个比较任务固定 Agent version、模型/工具/知识 capability 快照、prompt/evaluator 版本和成本上限。记录逐样本结果的授权范围、评估器与错误分类；同数据集版本对比前先做数据 ACL 复核。线上流量不自动抽样进训练/评测集；不经确认不发起收费 LLM 评测。

上线前由业务确定允许的数据集、指标阈值、单次/周期成本上限与保留期；完成租户隔离、版本对比、评测取消/重试和成本门槛测试后，才开放长期趋势看板。

## 依赖顺序

1. 先合入并验证 P0-01、P0-02 这类不涉及 schema 和外部写入的确定性缺陷修复。
2. 完成 P0-03/05 安全数据流设计，再做 P0-04/06 Runtime/Connector 适配。
3. P0-07 Registry migration 已获批并完成 PostgreSQL 隔离验收；P0-06 DSH Preset runtime mapping 和 P0-08 实际 dispatch 仍依赖可验证的能力映射、项目权限快照和任务执行契约，不能仅因 Registry 已持久化就开放执行。
4. 认证 (P0-10) 先盘点 issuer 和撤销语义，再做 dev-only 登录 (P0-11)。
5. P1/P2 只在其后端能力、权限契约和验收数据明确后逐项进入，不以静态 UI 或 mock 作为完成证明。

## 测试与验收策略

每个切片执行与其直接调用链匹配的定向测试、类型检查和构建；跨服务链路增加 API 集成测试及权限失败测试。RAG MCP 使用真实本地 Streamable HTTP handshake 与用户 Token；工作群使用实际 SSE ticket/sequence；桌面 UI 覆盖加载、失败、取消/卸载和重复提交。认证覆盖过期、刷新竞争、失败清理与注销。数据库迁移必须先获专项确认，再在隔离数据库执行 up/down、回填与重启持久化验证；不能在生产数据上试验。最终按模块检查 diff，不覆盖本轮开始前的用户修改。

本次初始工作区已有 README、ROADMAP、RAG API 工作流/Agent Runtime 及证据文件等未提交修改；这些不属于本任务。新增计划/进度文档和本任务确认清洁的 DSH UI 文件为当前改动边界。分支为受保护 `main`，不切分支、不提交、不推送。

### 2026-12-08 企业 Agent Runtime 适配阻塞复核

DSH `packages/preset/agent-preset-registry` 将 preset 注册为静态 Cordis plugin composition；preset 的 `resolve/list/read` 只读取声明及激活诊断，Session `agentPreset` 投影记录已选择的 preset identity。该 Registry 不会把 RAG 的自由文本 `runtimeRef`、Skills 或 Tools 引用转换成受限运行配置，也没有现成的企业 Agent config snapshot、项目授权快照和撤权中的运行语义。因此不允许将任意 Registry 引用直接传给 Session 或根据字符串动态 mount 工具。P0-06/P0-08 继续阻塞，直到形成可审计的 AgentId→allowlisted DSH preset/capability mapping、已发布版本/权限快照以及受控 dispatch/outbox 合同；现阶段只保留结构化 mention 的服务端成员/调用权限预检查。

同一轮复核确认 `knowledge_base_profiles` 与 `documents_meta` 没有稳定关联；P0-05 的企业知识权限仍缺知识库身份到文档 ACL 的可证明映射。新增关联或回填属于 schema/数据策略变更，尚未获该独立事项确认，不执行迁移。群附件与大文件续传也缺对象 metadata、上传会话、配额、幂等/续传及保留清理协议；跨员工审批缺当前审批人/执行 owner/审计 actor 契约；统一通知没有生产事件投递源。上述问题均不得以 UI 字段或 mock 代替服务端权限和持久化。

Admin API 全量 Jest 22 suites / 189 tests、e2e 2 suites / 19 tests和 TypeScript build 已在 `NODE_ENV=test`、数据库/Redis 关闭的内存模式下通过；这验证 HTTP/业务 mock 流，不代表真实服务联验。首次沙箱内运行因 Supertest 临时端口 `listen EPERM` 失败，获准本机 loopback 端口后重跑通过。2026-12-10 18:00 复核 `docker compose ps` 无运行容器，RAG API `3100` 与 RAG MCP `3104` 无监听；Admin API `3001/health` 返回 200，但 database/redis 均为 false。2026-12-10 23:26 使用一次性容器 PostgreSQL 与 Redis 执行 `enterprise-collaboration.e2e-spec.ts`，20/20 通过，覆盖 `Last-Event-ID`、撤权关闭事件、群/项目 ACL、工作流审批和产物访问；测试结束后清理临时容器，开发库/生产数据未触碰。2026-12-11 00:20 补入 private Agent 管理 HTTP 用例后，同一隔离 E2E 文件为 21/21 通过，容器已关闭并清理。Admin Web 全项目 `pnpm run tsc` 与全量 Vitest 35 files / 204 tests通过；默认 Utoopack 在沙箱内与获准沙箱外均因子进程/端口 `EPERM` 失败，而仓库 `config.local.ts` 指定的 `UMI_ENV=local pnpm run build` Webpack 路径 37.54 秒构建通过。真实 Host Employee Token、完整 Electron 与实际桌面登录/断线恢复仍未完成；不以 mock 或模块测试冒充端到端验收。

### 2026-12-11 Preset 安全映射代码审查补充

复查 DSH `AgentPresetRegistry`、Session projection、`packages/preset/agent-preset-registry/README.md` 与默认 `standard` Preset 后确认：Preset 是本机静态 Cordis 插件组合，`agentPreset` Session projection 只记录 preset ID；已运行 Agent 持有当前进程内的 composition generation，冷恢复按同一 ID 重新解析本机声明，旧实现不会跨进程保存。Preset 文档明确声明其不是安全沙箱，YAML/插件可执行 Host 代码；默认 `standard` 包含 Shell、文件读写/搜索、Web、SubAgent、Workflow 和插件管理能力。因此 Registry 的租户自由文本 `runtimeRef/toolRefs/skillRefs` 不能直接转为 DSH preset/plugin YAML，也不能把 `standard` 视作最小权限员工 Preset。P0-06/P0-08 安全实现至少要有代码维护的 allowlisted capability composition、服务端版本/权限快照和单次运行身份校验；Preset roster 缺项、快照缺失、Agent 停用或撤权都必须 fail closed。可靠的 durable dispatch 还需在现有任务表之外保存不可变企业 Agent 版本/项目 ACL 快照，属于数据库 schema 变更；本轮不以 `codingContext`、摘要字段或 Renderer 状态冒充快照。

### 2026-12-07 代码复核补充

P0-05 的有效检索范围必须合并调用参数、RequestContext 与 RetrievalExecutionPlan；计划缺省字段不得覆盖调用方明确范围，精确过滤冲突或有效时间交集为空时应在召回前拒绝。该规则已覆盖普通检索、计划检索子查询、BM25 fallback、最终文档 ACL/上下文扩展、Agentic 来源策略和预取去重指纹。5 个相关 Jest suites / 64 tests、RAG Nest build 和生产文件 ESLint 已验证通过；测试文件保留 8 条确认来自既有基线的 lint 错误。项目知识库关联、DSH 项目上下文自动注入及运行态数据库权限仍需后续验证。

补充覆盖 Agentic 中断恢复：恢复时读取同一有效 scope，并重新验证当前用户的文档授权、精确项目过滤和生命周期；缺授权服务时不保留旧引用。RagService 通过其已有 RetrievalService 方法复用这两项判断。Agentic 执行将 scope 规范化回 `retrieveOptions`，避免补充证据解析读取到缺失范围；fallback/source policy 与 RequestContext 计划中的 scope 也保持一致。6 suites / 69 tests、Nest build通过，生产改动和新增策略/Agentic planning 测试文件 lint clean。

补充覆盖答案、Fast Path 和 Agentic 审批恢复：将 RequestContext/调用参数合并后的 scope 用于 Base Case、Obsidian 和 direct-answer 分支；RequestContext tenant 进入底层检索 ACL、Agentic 执行、审批 ACL 复核与恢复，显式 tenant 与 RequestContext 不一致时拒绝。审批恢复用例仅通过 RequestContext 提供 tenant/project。7 suites / 90 tests、RAG Nest build、目标生产文件和 Agentic planning spec ESLint通过。`rag-retrieval.service.spec.ts` 的 8 条 lint 告警与 HEAD 相同，属于既有测试格式问题。真实 DB ACL、KB 关联和 Desktop 自动传 projectId 仍待运行环境/企业数据模型。

### 2026-12-07 项目 Workflow 知识检索范围复核

ProductionWorkflowTools.gather 已收到 workflow 的 projectId、tenantId，但传给 RAG 的只有岗位 role，会绕过项目成员检查并将结果范围放宽到用户可见的租户文档。现已将 workflow 项目和租户显式传给 retrieveDetailed，由既有底层服务执行项目成员与文档 ACL；无 tenant 的项目查询按既有 fail-closed 规则拒绝。新增参数回归 1 suite / 4 tests、RAG Nest build 和生产文件 ESLint通过。
