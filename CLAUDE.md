# CLAUDE.md — 企业级 RAG 项目规则

> 本文件是项目最高规则。任何代码改动必须遵守此处约定。需要调整规则时先改本文件、再改实践。

## 项目定位

面向游戏官网与活动产研团队的 RAG 与 Agent 工作台。业务定位见 `docs/PROJECT_BACKGROUND.md`，上下文方案见 `docs/CONTEXT_ENGINEERING.md`，系统架构见 `docs/architecture/ARCHITECTURE.md`，进度见 `ROADMAP.md`。

## 文档关系

- `docs/PROJECT_BACKGROUND.md`：产品定位、服务对象和边界。
- `docs/CONTEXT_ENGINEERING.md`：提示词、记忆、RAG、工具和输出如何组成模型上下文。
- `docs/AGENT_RUNTIME.md`：运行时、工作流、评测和核心架构决策。
- `docs/architecture/ARCHITECTURE.md`：系统模块、数据关系和核心链路。
- `docs/OPERATIONS.md`：运行、安全、集成和交付边界。
- `docs/cli-docs/README.md`：RAG CLI 与主项目的职责边界及包内文档入口。
- `plan/README.md`：未来功能计划目录约定与计划入口；实际进度仍以 `ROADMAP.md` 为准。
- `ROADMAP.md`：真实进度源。
- `CLAUDE.md`：项目规则。
- `docs/README.md`：分层阅读入口。

## 技术栈（锁死，未经主人确认不得更换）

### 后端
- **框架**：NestJS（TypeScript）
- **RAG**：LangChain.js + LangGraph.js + DeepAgents.js
- **向量库**：Milvus（主）/ pgvector（备），通过 `VECTOR_STORE_PROVIDER` 切换
- **关系型数据库**：PostgreSQL（主）/ MySQL（备），通过 `RELATIONAL_DB_PROVIDER` 切换，TypeORM 统一管理
- **搜索引擎**：Elasticsearch（IK 中文分词）
- **缓存/短期记忆**：Redis（ioredis）
- **LLM**：通义千问（qwen-plus/turbo）+ OpenAI 兼容接口
- **语音**：腾讯云 ASR/TTS
- **搜索工具**：Bocha Web Search
- **Rerank**：DashScope Rerank
- **长期记忆**：Mem0（云端 / 本地部署，可插拔）
- **日志**：pino（JSON 格式）
- **REPL**：quickjs-emscripten

### 前端
- **用户端**（apps/user-web/）：React + Vite
- **管理后台**（apps/admin-web/）：React + Vite + Ant Design，内置 Agent 控制台（DeepAgents 驱动）

### 基础设施
- **容器化**：Docker + Docker Compose
- **评测**：LangSmith + OpenEvals

## 目录结构

```
RAG/
├── agent-course/        # 参考代码（只读，禁止修改）
├── apps/
│   ├── rag-api/         # NestJS RAG 后端
│   │   ├── src/         # common/config/modules/providers/rag/tools
│   │   ├── .env.example
│   │   └── package.json
│   ├── admin-api/       # 管理后台服务
│   ├── user-web/        # 用户端前端（React + Vite）
│   └── admin-web/       # 管理后台前端（React + Vite + Ant Design）
├── packages/
│   ├── rag-cli/         # RAG 命令行工具
│   └── rag-mcp-server/  # MCP 服务
├── desktop/             # RAG 桌面客户端，独立 pnpm workspace 见 desktop/README.md
├── plan/                # 未来功能计划及目录约定
├── infra/
│   ├── docker/          # Docker 编排
│   └── monitoring/      # Prometheus / Grafana
├── scripts/              # 项目级脚本
├── skills/              # Skills 技能系统（M8+）
├── workspace/           # 运行时工作区（上传文件等，运行时内容不进 git）
├── docs/                # 分层项目文档
│   ├── architecture/   # 系统架构
│   ├── interview/      # 功能步骤流程
│   ├── cli-docs/       # RAG CLI 项目边界与文档入口
│   └── reference/      # 项目专用组件清单
├── CLAUDE.md            # 本文件
├── ROADMAP.md           # 进度源
└── docs/README.md        # 文档总索引
```

本地 `.env` 文件仍保留在各应用目录内，不进入 Git。

## 命名约定

- `apps/rag-api/src/modules/enterprise-collaboration/` 负责企业工作群、业务项目与群消息的接口和权限编排。持久化记录由 `providers/db/entities/enterprise-collaboration.entity.ts` 映射，表结构通过已授权迁移管理。

- **文件**：业务模块用 kebab-case（`document.service.ts`）；类名用 PascalCase（`DocumentService`）
- **文件规模**：手写业务代码、测试和脚本单文件不超过 1000 行；超限时按职责在现有 feature/page/package 边界内拆分并保留原入口契约。生成代码、锁文件、纯静态数据和迁移文件单独评估，不为凑行数机械拆分。
- **RAG 脚本目录**：`apps/rag-api/scripts/` 根目录只放可执行入口；通用脚本工具放 `scripts/lib/`，仅供私有 fixture 准备流程使用的实现放 `scripts/private-fixtures/`。入口文件保留 CLI 参数解析和步骤编排。
- **接口**：可插拔 Provider 接口以 `Provider` 结尾（`LLMProvider`、`VectorStoreProvider`）
- **环境变量**：全大写下划线（`VECTOR_STORE_PROVIDER`），分组用前缀（`MILVUS_*`、`REDIS_*`、`TENCENT_*`）
- **数据库表**：snake_case（`documents`、`conversation_chunks`）
- **API 路径**：`/api/v1/<resource>`，版本化从 M3 开始

## 问答链路分层约定

- **接入层**：Controller 负责鉴权、参数校验、身份/租户上下文和协议适配；AG-UI 负责把应用事件转换为稳定的 SSE 契约。接入层不组装模型上下文、不做路由决策。
- **应用编排层**：`ChatService.chat()` 是一轮问答的统一用例入口，只串联准备上下文、选择执行、运行生命周期和结果收口；保持公开签名稳定，不承载大段检索、记忆拼接、审计事件实现。
- **上下文层**：上下文准备明确分两阶段：先取得有权限的历史供唯一一次 QueryPlan 使用；QueryPlan 与 RetrievalPolicy 生成后，再准备记忆、Skill、附件证据和 Token 预算。共享结果使用明确类型传递，不能重复规划或改变附件加载时序。
- **策略与执行层**：QueryPlanner、RetrievalPolicy、EvidencePolicy 负责计划与策略；快速回答与 Agentic LangGraph 负责执行；LLM Provider、检索 Provider、工具注册与执行各自保留在现有能力模块中，不重复造一套通用框架。
- **结果层**：`ChatLifecycleService` 负责答案引用门禁、会话持久化、Query Log、Run/Goal 状态、用量和审批恢复；`ChatRunObservabilityService` 负责运行事件/Trace；取消、失败与中断恢复沿用既有状态语义。
- **重构约束**：逐步替换继承或搬移职责；不得改变 `/api/admin/qa-ops/agui/stream`、`auto` 默认路由、SSE 事件契约、租户/权限边界、Agent Run 恢复上下文或 LangGraph checkpoint 节点 ID。新增服务应有完整职责和明确输入输出，避免只转发调用的空壳抽象。
- **新增文件位置**：沿用现有 feature 目录，同层文件使用职责明确的 kebab-case 命名；只有确实需要目录隔离时才新建目录，并在本规则中说明目录职责。

## 验证命令（改完必须跑）

```bash
# 后端验证（在 apps/rag-api/ 目录下）
cd apps/rag-api && npm run build           # 编译通过
cd apps/rag-api && npm run lint            # ESLint 通过
cd apps/rag-api && npm test -- --runInBand # 相关单测，按改动范围可定向执行
cd apps/rag-api && npm run start:dev       # 服务启动，若 3000 被占用使用 PORT=3001
curl http://localhost:3000/api/v1/health # 健康检查

# 基础设施验证（在 infra/docker/ 目录下）
cd infra/docker && docker compose ps        # 所有服务 healthy

# 专项 smoke（按本次改动选择执行）
cd apps/rag-api && npm run smoke:mcp
cd apps/rag-api && npm run smoke:external
cd apps/rag-api && npm run smoke:speech:direct
cd apps/rag-api && npm run smoke:redis-checkpointer
```

**纪律**：每次改动后必须跑相关验证。不要只改不验。

### 检索改动专项验证

凡涉及 RAG、检索、历史上下文、Query 路由、证据门禁、回答链路或模型兜底的代码改动，完成后必须模拟管理后台真实用户操作，通过统一问答入口至少验证一个快速路径问题和一个深度路径问题，并核对最终答案、内部路由、引用和检索状态。验证结果需记录到 `ROADMAP.md`。

### 内部信息检索边界

凡是涉及公司内部信息、内部业务链路、内部研发流程、项目实现、内部系统或已上传文档的问题，一律强制查询权限范围内的知识库，以资料库证据为最高依据；不得仅凭模型通用知识直答，也不得用公网搜索替代内部资料检索。资料库未命中时必须明确说明资料不足，并按既定兜底策略处理，不能编造内部事实。

## 里程碑纪律（来自 ROADMAP.md）

- **M0 未达成前，禁止动 M1 的代码**
- **M1 未达成前，禁止实现 Agentic RAG / 前端 / 容器化等任何"高级"特性**
- 先跑通一条链路，再谈扩展
- 每个里程碑的验收标准见 `ROADMAP.md`，未达成不得进入下一个

## 红线（即使在 auto-accept 模式下也必须停下来问主人）

- 删除文件、目录或 git 回滚
- 修改 .env、密钥、token、CI/CD 配置
- 数据库 schema 变更或数据迁移
- 安装新的全局依赖或修改系统配置
- 公开发布（npm publish、部署到生产、发文章等）
- 修改 `agent-course/` 目录下的任何文件（参考代码，只读）

## 工程纪律

- **改完主动跑验证**，不要只改不验
- **不要为了让代码跑起来注释掉报错或加绕过标记**，找根本原因
- **密钥、token、密码不进代码、不进 commit、不进日志**
- **大改动前先出方案**，主人确认后再动手
- **不创建 .env 文件**，只创建 .env.example，.env 由主人手动填写
- **新依赖必须可追溯**：计划内依赖可安装，计划外依赖先确认并更新文档
- **不过度工程**：M0 只做 M0 的事，不提前实现 M1+ 的功能
- **精准修改**：只碰必须碰的，不"改进"相邻代码、不重构没坏的东西

## 当前阶段

**M0-M5 已完成，P0/P1/P2/P3 大部分能力已实现并验证；当前剩余工作集中在外部专项联调与红线确认项。**（2026-06-21）

## 开发环境要求

- **Node.js ≥ 22**（管理后台要求 Node ≥ 22；项目根目录有 `.nvmrc` / `.node-version`，`nvm use` 自动切换）
- **包管理器**：根目录统一使用 pnpm 10.17.1，通过 `pnpm-workspace.yaml` 纳管所有应用和工具包；各子项目原有锁文件与 workspace 配置暂时保留，用于兼容独立启动

已完成能力：
- M0 项目骨架：NestJS 后端、React/Vite 前端目录、Docker 基础设施、配置体系。
- M1 线性 RAG：上传 Markdown/PDF/TXT/DOCX、切分、Embedding、写入 Milvus、BM25 内存索引、Hybrid 检索回答。
- M2 Agentic RAG：deepAgent 检索规划、Query 扩展、检索充分性评估、流式生成、置信度自我评估重试。
- M3 工程化与多租户隔离：JWT 认证保护、EventSource 流式 Token 兼容、统一响应/全局异常/日志；资源隔离以 `tenantId` 为边界，并结合 `userId` 所有权、资源 ACL 及 Redis／Milvus／Elasticsearch／BM25 的租户过滤。生产环境需启用租户上下文与 IAM 门禁；不得宣称仅凭单测或历史 userId 过滤已证明全资源隔离。
- M4 前端 MVP：磨砂渐变登录卡片、文件上传、聊天窗口、统一意图路由问答、流式事件追踪、Debug 属性面板、Web 语音输入、TTS 朗读按钮。
- M5 容器化：后端/前端多阶段 Dockerfile、prod compose、nginx 代理。
- P1 Prompt 工程体系：SemanticExampleSelector（Milvus 语义相似度挑选示例）+ LCEL 工具链（RunnableBranch/RunnableWithMessageHistory）+ 集成到 Agentic RAG 查询扩展。
- P1 结构化输出：DocumentMetadataExtractor（LLM + zod structured output 抽取标题/作者/摘要/关键词/语言/类别），集成到文档上传流程。
- P2 Mem0 长期记忆：Mem0Provider（云端/本地双模式）+ MemoryService（搜索注入+分类写入+分类器）+ 记忆管理 API（GET/DELETE /api/v1/memories），单元测试覆盖 cloud/local/disabled。
- P2 对话历史向量化：ConversationEmbeddingService 将 QA 对嵌入 Milvus，自动检索相关历史对话作为上下文。
- P2 MCP：MultiServerMCPClient + 本地 stdio smoke server，`npm run smoke:mcp` 已验证工具加载。
- P3 GraphRAG：Neo4j Provider、实体关系抽取、图谱导入/查询/schema 接口已实现，业务图谱联调脚本已准备。
- P3 可观测：Prometheus HTTP/Node/检索命中/LLM 调用/token 估算指标，traceparent in-memory tracing，workflow Mermaid。
- 专项 smoke：MCP、GraphRAG、Speech、external tools、Redis Checkpointer、Hybrid retrieval 脚本已挂到 `apps/rag-api/package.json`。

当前已知问题：
- Milvus `search` 仍可能出现短暂 timeout warning。当前主检索快速失败、短期熔断、BM25 降级，且 search/delete/warmup/circuit 超时均可通过环境变量配置。
- 本机 Docker daemon 不可连接时，GraphRAG / Hybrid / backend Speech / Redis smoke 只能等待基础服务恢复后执行。

下一步建议：
- 恢复 Docker Desktop 后执行 `smoke:graph`、`smoke:speech`、`smoke:hybrid` 和 Redis 真实跨进程 smoke。
- 补齐 `BOCHA_API_KEY` / `RERANK_API_KEY` 后执行真实联网增强 smoke。
- 红线项（schema/migration、生产部署、删除 `.history` 快照、部署目标）必须主人单独确认。
