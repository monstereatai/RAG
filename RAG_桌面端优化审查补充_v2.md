# RAG 桌面端优化审查补充（v2）

> 对应第一版：`RAG_桌面端优化审查总结_v1.md`\
> 仓库：[`monstereatai/RAG`](https://github.com/monstereatai/RAG)\
> 审查范围：继续深入检查 DSH 原生 Chat、Workspace、文件上传、附件、Agent
> Preset、模型设置、MCP 连接器，以及 RAG MCP 服务。\
> 说明：本文件补充第一版遗漏项，并修正一处架构判断；不是全仓库逐行审查完成声明。

------------------------------------------------------------------------

## 1. 本轮新增结论

第一版重点审查了 `ui-production-workflow` 二开模块。本轮进一步发现：DSH
原生桌面端已经具备大量基础能力，不应该重复开发；但它也有一些明确记录在源码文档中的限制，且部分基础能力没有按企业场景启用。

本轮新增重点：

1.  会话全文搜索在当前 Web Bundle 中被明确关闭。
2.  DSH Workspace 是本地目录 / Session 工作区，不等同于 RAG
    的企业业务项目。
3.  RAG MCP 服务已经存在，DSH 也有 MCP
    连接器管理界面，但当前默认连接器列表为空，缺少一键集成。
4.  Agent Preset 有 Creator
    创建流程，但没有完整的企业数字员工可视化管理界面。
5.  文件树、图片灯箱、上传、模型高级配置存在明确限制。
6.  WorkBuddy 静态逆向证据覆盖有限，需要控制产品对标结论的置信度。
7.  `packages/dsh-agent-ops`
    是旧兼容插件，当前内置任务中心已经接管其职责，不应重复安装。

------------------------------------------------------------------------

## 2. 先明确：DSH 原生能力已经很完整，不要重复开发

从 `desktop/deepseek-harness/packages/bundle/web-app/cordis.patch.yml`
的 Bundle 组合可以确认，当前已经启用或组合了：

### 2.1 Chat 与会话

-   会话历史和实时消息渲染；
-   用户输入、草稿持久化；
-   图片和通用文件附件；
-   文件拖放、粘贴、路径引用；
-   Queue / Steer；
-   Stop；
-   Turn 导航；
-   上下文用量展示；
-   消息反馈；
-   文件引用和产物展示。

### 2.2 Agent 执行

-   Agent Preset；
-   Skills；
-   MCP；
-   工具调用；
-   SubAgent；
-   Plan Mode；
-   Goal；
-   Todo；
-   Workflow；
-   Background Jobs；
-   Schedule；
-   用户提问；
-   审批；
-   Trajectory。

### 2.3 工作空间和系统设置

-   多本地 Workspace；
-   Session 新建、重命名、Fork、置顶、归档；
-   Workspace 分组、树形视图、拖拽排序；
-   模型提供商和模型目录配置；
-   API Key 凭据管理；
-   权限预设；
-   插件管理；
-   文件预览；
-   Terminal；
-   MCP Connector 管理。

**建议：保留这些 DSH
原生模块，把企业项目、知识库、数字员工、工作群、任务中心和权限治理接到它们上面。**

------------------------------------------------------------------------

## 3. P0：企业项目 Workspace 与 DSH 本地 Workspace 尚未形成统一模型

### 3.1 当前有两种不同的 Workspace

**DSH Workspace**

主要由本地目录路径定义：

-   添加本地目录；
-   按本地路径组织 Workspace 层级；
-   在 Workspace 下管理 Session；
-   Session 绑定本地工作目录；
-   本地文件、终端、代码工具在该目录范围内工作。

参考：

-   `desktop/deepseek-harness/packages/client/ui-workspace/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx`

**RAG 企业项目**

主要由业务项目定义：

-   项目 ID；
-   企业租户；
-   项目成员；
-   业务资料；
-   关联工作群；
-   业务 Agent；
-   产研 Workflow；
-   数据分析、运维、电商等项目业务。

参考：

-   `apps/rag-api/src/modules/enterprise-collaboration/collaboration-groups.service.ts`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent.registry.ts`
-   `desktop/deepseek-harness/packages/client/ui-production-workflow/src/client/CollaborationPanel.tsx`

### 3.2 两者不能简单合并

本地 Workspace 是代码和文件工作目录，企业项目是业务上下文和权限边界。

建议增加关联模型：

``` text
EnterpriseProject
  ├── tenantId
  ├── projectId
  ├── name
  ├── members
  ├── knowledgeScopes
  ├── agentBindings
  ├── collaborationGroups
  └── linkedWorkspaces
         │
         ├── dshWorkspaceId
         ├── localPath
         └── repository
```

一个企业项目可以关联多个本地 Workspace；一个本地 Workspace
是否允许关联多个企业项目，需要根据数据隔离要求确定。默认建议一对多的企业项目到本地
Workspace，避免一个本地目录同时承载多个租户的敏感代码上下文。

### 3.3 桌面端需要补的功能

-   企业项目选择器；
-   企业项目与本地 Workspace 关联；
-   当前会话显示所属企业项目；
-   Agent 自动获得当前项目上下文；
-   RAG 检索自动带入 tenantId / projectId / userId；
-   企业项目切换时清理或重新校验上下文；
-   不同项目的文件、知识、任务和会话权限隔离；
-   未关联企业项目的本地 Session 仍可作为普通个人编码会话使用。

**优先级：P0。**
这是后续知识库、数字员工和工作群协作能够正确工作的基础。

------------------------------------------------------------------------

## 4. P0：RAG MCP 服务已经存在，但桌面端没有默认接通

### 4.1 修正第一版的一处判断

第一版写的是"尚未发现企业专家直接接入 RAG 知识检索工具"。

进一步检查后需要更准确地表述：

**RAG MCP 服务已经存在，DSH 也具备 MCP Connector
管理能力；当前缺的是默认集成、Agent
配置绑定和面向企业用户的知识入口，不是从零开发 MCP。**

已检查：

-   `packages/rag-mcp-server/README.md`
-   `packages/rag-mcp-server/src/http-server.ts`
-   `desktop/deepseek-harness/packages/client/ui-mcp-connectors/src/client/ConnectorSettingsTab.tsx`
-   `desktop/deepseek-harness/packages/bundle/web-app/cordis.patch.yml`

### 4.2 当前已有的 RAG MCP 能力

RAG MCP Server 提供 Streamable HTTP 服务，工具包括：

  工具                                用途
  ----------------------------------- --------------------------------------
  `rag_search`                        检索知识片段、返回证据和充分性判断
  `rag_context`                       生成 Agent / Coding 可使用的上下文包
  `rag_ask`                           走完整 RAG 问答链路
  `rag_graph_query`                   查询知识图谱关系
  `rag_agent_domains`                 查询 Agent 支持领域
  `rag_agent_pipeline`                调用多 Agent 分析管线
  `rag_production_workflow_context`   查询产研工作流交接上下文
  `rag_production_workflow_handoff`   导出已完成工作流交接包
  `rag_document_governance_list`      查询文档治理状态
  `rag_document_task_status`          查询异步入库任务状态

HTTP 模式使用调用者自己的 Bearer Token，服务端通过 RAG `/auth/profile`
验证用户身份，再把 Token 透传给 RAG 后端。

HTTP 模式只暴露允许列表中的只读 / 问答工具，没有开放工作流写操作和多
Agent 执行写操作。

### 4.3 DSH 已有 MCP Connector 管理界面

DSH Connector UI 已支持：

-   添加 Streamable HTTP MCP；
-   查看连接状态；
-   查看工具清单；
-   启用 / 禁用；
-   重连；
-   配置和轮换 Bearer Token；
-   移除连接器。

但当前 Bundle：

`desktop/deepseek-harness/packages/bundle/web-app/cordis.patch.yml`

在 `mcp-connectors` 配置中使用：

``` yaml
config:
  connectors: []
```

也就是说当前默认没有预置 RAG MCP Connector。

### 4.4 建议优化

不要重新开发 MCP 协议层。直接复用已有服务：

``` text
DSH Desktop
   │
   ▼
MCP Connector
   │
   ▼
RAG MCP Server
   │
   ├── rag_search
   ├── rag_context
   ├── rag_ask
   ├── rag_graph_query
   └── rag_agent_pipeline
          │
          ▼
      RAG API
          │
          ▼
  Tenant / IAM / Knowledge Base
```

需要补充：

1.  提供 RAG MCP 一键配置模板。
2.  本地开发默认使用 `http://127.0.0.1:3100/mcp`。
3.  生产环境使用 HTTPS 地址。
4.  Token 存入 DSH Host Credential Store，不进入 Renderer LocalStorage。
5.  每个用户使用自己的 RAG Token，不使用全公司共享 Token。
6.  连接成功后自动检查工具目录。
7.  提供 RAG 健康检查。
8.  Agent Preset 可以声明是否允许使用 RAG MCP 工具。
9.  按项目和知识库授权范围过滤检索结果。
10. 检索结果保留引用、来源、版本和权限信息。

### 4.5 还需要知识库 UI

MCP 是 Agent 调用入口，不等于用户能管理和浏览知识库。

建议桌面端增加企业知识入口：

-   查看可访问知识库；
-   查看知识库所属项目；
-   搜索文档；
-   预览文档；
-   查看文档版本；
-   查看文档审核状态；
-   查看入库任务状态；
-   查看检索引用；
-   将当前知识库绑定给 Agent；
-   展示当前会话检索到的证据。

**建议分工：知识库管理和治理仍由 RAG API / Admin
负责；桌面端负责知识使用、检索、引用和项目上下文绑定。**

------------------------------------------------------------------------

## 5. P1：会话全文搜索被当前 Bundle 关闭

涉及文件：

-   `desktop/deepseek-harness/packages/bundle/web-app/cordis.patch.yml`
-   `desktop/deepseek-harness/packages/session-query/session-query-sqlite/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-workspace/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-workspace/src/client/index.ts`

### 5.1 当前配置

`cordis.patch.yml` 中：

``` yaml
- id: session-query-sqlite
  config:
    path: ':memory:'
    openAt: never
```

`session-query-sqlite` 文档明确说明：

-   `openAt: startup`：启动时打开全文索引；
-   `openAt: first-search`：首次搜索时才打开；
-   `openAt: never`：关闭全文搜索。

### 5.2 实际影响

Workspace 搜索页面支持：

-   Session 标题；
-   Workspace 名称；
-   Session ID；
-   当前会话内容搜索。

但当前全文索引被关闭后，内容搜索请求会失败，UI
文档说明元数据匹配仍可显示，内容搜索失败不会额外显示警告。

用户容易误以为已经搜索了全部聊天内容，实际可能只命中标题、Workspace 和
Session ID。

### 5.3 建议

把全文搜索改成按需启动：

``` yaml
- id: session-query-sqlite
  config:
    path: './data/session-search.db'
    openAt: first-search
```

具体持久化路径需要按 DSH Desktop 的用户数据目录和现有 storage policy
确定，不能直接照抄示例路径。

同时增加：

-   搜索中状态；
-   搜索失败提示；
-   搜索结果摘要；
-   命中消息定位；
-   命中上下文前后文；
-   按项目、Workspace、Agent、时间过滤；
-   搜索结果权限过滤；
-   跨 Session 内容搜索。

### 5.4 已知搜索限制

DSH Workspace 文档还明确列出：

-   内容搜索是 token / 短语匹配，不是模糊搜索；
-   选择结果只打开 Session，不会定位到具体命中事件；
-   树形列表键盘导航不完整；
-   折叠 Workspace 内的待处理交互不会聚合到分组头。

建议优先做全文搜索启用和命中消息定位，再考虑模糊检索。

------------------------------------------------------------------------

## 6. P1：Workspace 文件树能力不足

涉及：

-   `desktop/deepseek-harness/packages/client/ui-sidebar-files/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-sidebar-files/src/client/FilesBody.tsx`
-   `desktop/deepseek-harness/packages/client/ui-sidebar-files/src/client/FileTree.tsx`

当前文件树的定位是目录浏览器，README 明确列出：

-   只有列目录；
-   没有搜索；
-   没有产物过滤；
-   没有拖拽；
-   没有重命名；
-   只有当前 Session 工作目录作为根；
-   不能浏览工作区根目录之外的路径。

注意：这不代表 DSH
没有文件读取、写入或文件预览工具；这些工具能力存在，只是文件树 UI
不提供完整文件管理体验。

### 建议补充

  功能           说明                                           优先级
  -------------- ---------------------------------------------- --------
  文件搜索       当前 Workspace 内按文件名搜索                  P1
  文件类型过滤   代码、文档、图片、表格、PDF                    P1
  产物筛选       只看 Agent 生成和修改的文件                    P1
  文件操作       重命名、移动、复制、删除（受权限控制）         P1
  文件预览       Markdown、代码、图片、PDF、Office              P1
  文件差异       展示 Agent 修改前后的 Diff                     P1
  文件历史       文件修改时间、修改来源、关联任务               P2
  多目录浏览     支持授权的关联目录，而不是随意越过工作区边界   P2

文件操作必须继续走 Host 和权限边界，不允许 Renderer
任意访问本机文件系统。

------------------------------------------------------------------------

## 7. P2：图片附件预览能力不完整

涉及：

-   `desktop/deepseek-harness/packages/client/ui-attachment/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-attachment/src/client/MessageImage.tsx`

当前图片附件已经支持：

-   缩略图；
-   图片加载；
-   失败重试；
-   点击打开原图灯箱；
-   Escape / 遮罩 / 关闭按钮关闭；
-   关闭后归还焦点。

但文档明确记录两个限制：

1.  灯箱不支持缩放和下载。
2.  灯箱虽然标记 `aria-modal`，但没有锁定焦点，Tab
    仍可能移动到背后的页面。

建议补：

-   放大 / 缩小；
-   适应窗口 / 原始尺寸；
-   下载原图；
-   图片左右切换；
-   多图画廊；
-   焦点锁定；
-   键盘左右键切换；
-   图片加载失败时保留重试。

------------------------------------------------------------------------

## 8. P2：文件上传不支持断点续传

涉及：

-   `desktop/deepseek-harness/packages/client/file-upload/README.zh.md`
-   `desktop/deepseek-harness/packages/client/file-upload/src/client/runtime.ts`
-   `desktop/deepseek-harness/packages/client/ui-conversation/src/client/skeleton/InputBar.tsx`

当前已有：

-   Worker 后台上传；
-   上传队列；
-   并发 Worker；
-   取消上传；
-   上传进度；
-   失败后重试；
-   发送前等待附件上传完成。

但官方模块文档明确说明：

-   上传不能断点续传；
-   失败或取消后重试从第一个字节开始；
-   `ReadableStream` 只能使用一次；
-   stream 进度没有总量，只能展示已上传字节数。

### 建议

如果后续桌面端主要处理小文件，可以先保留现状。

如果企业用户会上传大型视频、压缩包、设计资源或大量文档，则需要考虑：

-   分片上传；
-   服务端上传会话；
-   分片校验；
-   失败分片重试；
-   上传进度总量；
-   上传任务恢复；
-   文件 Hash 去重；
-   取消后的临时分片清理。

建议由 RAG 文件服务提供统一的分片上传协议，避免 DSH 本地上传和 RAG
文档入库再各自实现一套大文件机制。

------------------------------------------------------------------------

## 9. P1：Agent Preset 不是完整的企业数字员工管理系统

涉及：

-   `desktop/deepseek-harness/packages/client/ui-agent-preset/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-agent-preset/src/client/index.ts`
-   `desktop/deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`
-   `apps/rag-api/src/modules/enterprise-collaboration/enterprise-agent.registry.ts`

### 9.1 DSH 当前能力

DSH 支持：

-   选择 Preset；
-   设置新任务默认 Preset；
-   查看 Preset 配置；
-   通过 Creator 创建 / 覆盖 Preset。

但 Web 页面本身不直接编辑 Preset；创建和修改通过 Creator 生成 Bundle
完成。

### 9.2 对企业用户而言的问题

Creator
更适合开发人员或高级用户，不适合作为企业管理员管理数字员工的唯一入口。

建议增加独立的企业数字员工管理界面：

-   新增数字员工；
-   编辑名称、岗位、描述；
-   选择模型；
-   配置 Prompt；
-   绑定知识库；
-   绑定 Skills；
-   绑定 MCP / Tools；
-   绑定项目；
-   配置权限；
-   配置审批；
-   配置调用预算；
-   发布；
-   下线；
-   版本回滚；
-   运行记录；
-   质量评测。

### 9.3 建议统一关系

``` text
RAG Enterprise Agent Registry
           │
           ▼
      Agent Definition
           │
           ▼
       DSH Adapter
           │
           ▼
     DSH Agent Preset
           │
           ▼
      Agent Runtime
```

RAG Registry 管理企业数字员工业务定义和权限，DSH Preset / Runtime
负责执行。

Agent Registry 还需要数据库持久化和版本治理，不能长期依赖进程内 Map。

------------------------------------------------------------------------

## 10. P2：模型管理高级配置不足

涉及：

-   `desktop/deepseek-harness/packages/client/ui-settings-models/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-model-selection/README.zh.md`

DSH 已有比较完整的模型管理：

-   多模型提供商；
-   API Key；
-   Base URL；
-   模型列表；
-   上下文窗口；
-   最大输出 Token；
-   图片输入能力；
-   推理等级；
-   自定义 OpenAI / Anthropic 协议模型；
-   模型搜索和切换。

但模型设置文档明确指出：

-   重试策略；
-   超时；
-   DeepSeek 模型说明；
-   其他高级字段；

仍然需要在 `cordis.patch.yml` 中配置。

建议增加：

1.  模型连接测试；
2.  模型可用性状态；
3.  模型延迟统计；
4.  默认模型与备用模型；
5.  超时和重试策略；
6.  模型路由策略；
7.  模型成本统计；
8.  企业统一模型白名单；
9.  按部门或 Agent 限制可用模型；
10. Token / Cost 配额。

不要直接把 DSH 的个人模型配置和企业级模型治理混为一谈。个人 API Key
可以保留，企业托管模型需要单独的组织策略。

------------------------------------------------------------------------

## 11. P2：MCP Connector 管理还缺少企业集成体验

涉及：

-   `desktop/deepseek-harness/packages/client/ui-mcp-connectors/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-mcp-connectors/src/client/ConnectorSettingsTab.tsx`

当前已经支持：

-   Streamable HTTP；
-   HTTPS；
-   本机回环 HTTP；
-   Bearer Token；
-   连接状态；
-   工具列表；
-   重连；
-   启停；
-   删除。

但仍可以补：

-   官方连接器模板目录；
-   RAG MCP 一键安装；
-   企业预置连接器；
-   按部门分配连接器；
-   按 Agent 分配可调用工具；
-   工具级授权；
-   工具调用审计；
-   连接器健康历史；
-   连接失败诊断；
-   管理员统一下发连接器。

另一个代码层面的优化点：

`ConnectorSettingsTab.tsx` 的 `ConnectorEditor` 每 3 秒轮询一次
`face.list()`。

建议：

-   页面可见时才刷新；
-   连接状态变化优先使用事件推送；
-   轮询采用退避策略；
-   避免手动刷新与定时刷新造成旧响应覆盖新状态。

------------------------------------------------------------------------

## 12. P1：工作空间搜索和键盘交互仍有明确限制

涉及：

-   `desktop/deepseek-harness/packages/client/ui-workspace/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx`

README 已列出：

-   没有模糊内容搜索；
-   没有事件深链接；
-   不支持 Session 永久删除；
-   折叠分组不聚合待处理交互状态；
-   Workspace 行和搜索结果行不支持完整 Tab / 方向键导航。

建议：

1.  搜索结果可以直接定位命中的消息；
2.  搜索结果展示命中片段；
3.  支持键盘上下移动和 Enter 打开；
4.  折叠分组展示待审批、待回答数量；
5.  增加企业级归档保留策略；
6.  对有数据删除要求的企业场景，提供权限受控、审计留痕的删除 /
    清理流程。

Session
永久删除涉及会话日志、引用、附件和审计，不能简单增加一个前端删除按钮。

------------------------------------------------------------------------

## 13. P2：同一 Session 的多 Composer Root 尚不支持

涉及：

-   `desktop/deepseek-harness/packages/client/ui-conversation/README.zh.md`
-   `desktop/deepseek-harness/packages/client/ui-conversation/src/client/skeleton/InputBar.tsx`

当前一个 Session 通过 `SessionInputShell` 持有一个 Lexical Editor。

文档明确说明：

**同一个 Session 同时挂载多个可编辑 Root 尚不支持。**

这不是当前普通单聊天窗口的阻塞问题，但如果后续要做：

-   同一 Session 多窗口；
-   多面板并排；
-   工作群嵌入式聊天；
-   多个业务模块共享同一个 Session；

需要先设计好 Composer 所有权，不能简单复制输入组件。

建议优先保持一个 Session 一个 Composer
Owner；需要多视图时共享输入服务，而不是复制编辑器状态。

------------------------------------------------------------------------

## 14. P2：工具调用展示还有一些边界

涉及：

-   `desktop/deepseek-harness/packages/client/ui-tool/README.zh.md`

文档中明确列出的限制：

-   Host 没有把 `run_code` 暴露为 PTC mode 程序 binding；
-   历史嵌套调用缺少展示元数据时，不推断相对文件目标或命令目录；
-   Web 工具链接总是打开新标签页，不遵循 Chat 的链接打开设置；
-   部分历史分页可能只能显示通用工具行。

建议：

-   统一 Tool Call ID、Parent Call ID、Task ID；
-   工具卡片可定位到执行日志；
-   支持嵌套调用展开；
-   工具输入、输出、耗时和错误可追踪；
-   对重要工具操作展示审批与权限信息；
-   工具结果与 Agent 任务、产物建立关联。

------------------------------------------------------------------------

## 15. 重要纠正：WorkBuddy 逆向证据的可信度

涉及：

-   `docs/WORKBUDDY_REVERSE_ENGINEERING.md`

当前仓库的 WorkBuddy 静态逆向记录：

-   相关文件约 16,530 个；
-   实际选取 11 个文件；
-   10 个 JS 文件解析成功；
-   28 条路由候选；
-   全部路由候选为低置信度；
-   还有完整性冲突和语义图分析上限。

所以：

**可以把 WorkBuddy
作为产品信息架构和交互体验参考，但不能把当前静态逆向结果当成完整产品行为规格。**

建议后续按真实可观察行为建立对照表：

  对照维度       验证方式
  -------------- ------------------------
  首页与导航     实际操作观察
  项目与工作区   新建、切换、删除、关联
  Chat           发送、停止、继续、文件
  Agent          创建、切换、运行
  Task           状态、审批、恢复
  工作群         成员、@Agent、消息
  工具           调用、授权、执行结果
  文件           上传、预览、下载
  通知           待办、提醒、状态变化

每项区分"静态证据""实际验证""产品推断"，避免把推测写成事实。

------------------------------------------------------------------------

## 16. 旧兼容插件注意事项

涉及：

-   `packages/dsh-agent-ops/README.md`
-   `packages/dsh-agent-ops/package.json`
-   `docs/WORKBUDDY_REVERSE_ENGINEERING.md`

`packages/dsh-agent-ops` 是早期独立兼容插件。

README 明确说明：

-   当前桌面版已经在 DSH fork 内置产研任务中心；
-   内置任务中心由 `ui-production-workflow` 提供；
-   旧兼容插件用于需要手动安装任务中心的 Profile；
-   已有内置任务中心的 Profile 再安装会出现重复入口。

因此：

**当前主桌面端只保留内置 `ui-production-workflow`，不要再额外安装
`packages/dsh-agent-ops`。**

------------------------------------------------------------------------

## 17. 本轮新增优化优先级

### P0：企业架构闭环

1.  建立企业 Project 与 DSH 本地 Workspace 的关联模型。
2.  RAG MCP Connector 一键配置。
3.  企业 Agent 绑定项目、知识库、Skills 和工具。
4.  统一 Agent Registry 与 DSH Preset 的定义和权限。
5.  企业知识库权限透传到 Agent 检索。

### P1：核心产品能力

1.  启用按需会话全文搜索。
2.  搜索结果定位具体消息。
3.  增加知识库浏览、搜索、引用入口。
4.  增加数字员工管理界面。
5.  文件树增加搜索和产物筛选。
6.  工作空间待处理交互聚合。
7.  补全键盘导航。
8.  企业级通知和任务待办统一入口。

### P2：体验增强

1.  图片灯箱缩放和下载。
2.  图片灯箱焦点管理。
3.  大文件断点续传。
4.  模型高级参数可视化。
5.  模型连接测试和成本统计。
6.  MCP 连接器目录和企业统一下发。
7.  Tool Call 嵌套追踪和深链接。
8.  多视图共享 Composer 设计。
9.  企业数据保留和删除策略。

------------------------------------------------------------------------

## 18. 建议最终产品结构补充

在第一版桌面端结构上，建议补充两个独立入口：

``` text
企业 AI 工作台
│
├── Chat
│
├── WorkBuddy / 数字员工
│
├── 企业项目
│    ├── 项目列表
│    ├── 项目成员
│    ├── 关联本地 Workspace
│    ├── 项目知识库
│    └── 项目 Agent
│
├── 知识中心
│    ├── 可访问知识库
│    ├── 文档搜索
│    ├── 文档预览
│    ├── 引用与来源
│    └── 入库状态
│
├── 工作群
│
├── 任务中心
│
├── 通知中心
│
└── 设置
     ├── 模型
     ├── MCP / Tools
     ├── Skills
     ├── 权限
     └── 桌面端设置
```

注意：

-   企业项目不是本地文件夹；
-   本地 Workspace 是代码和文件执行范围；
-   知识库是企业知识访问范围；
-   Agent 是可跨项目授权的数字员工；
-   DSH Runtime 是统一执行底座；
-   RAG API 是企业数据和权限事实源。

------------------------------------------------------------------------

## 19. 本轮结论

第一版遗漏的最重要内容不是几个 UI 小功能，而是：

1.  **企业项目与本地 Workspace 的边界和关联。**
2.  **RAG MCP 已有，但桌面端没有默认集成。**
3.  **会话全文搜索在当前 Bundle 配置中关闭。**
4.  **企业数字员工还没有完整的管理闭环。**
5.  **知识库还缺少桌面端的用户使用入口。**

本轮没有修改仓库代码，也没有修改任何账号凭证或测试账号配置。

后续仍需继续对 Electron 主进程、Host
安全边界、文件服务、知识库工具调用、Agent
执行链路和测试覆盖做深入代码审查。
