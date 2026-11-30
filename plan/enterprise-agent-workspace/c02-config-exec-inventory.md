# C02 配置与执行分离 — 页面职责盘点（C02.01）

| 区域 | 路由 | 职责 | 归类 |
| --- | --- | --- | --- |
| QA 工作台 | `/qa-ops` | 会话、附件、任务卡、产物预览、发起/取消 run | **执行** |
| QA 模型配置 | `/qa-ops/model` | 模型相关配置入口 | **配置** |
| 产研工作台列表 | `/agent-ops` | 工作流运行入口与列表 | **执行** |
| 运行中心 | `/agent-ops/run-center`、`/agent-ops/run-center/:id` | Run 详情与运维 | **执行** |
| 工作流详情 | `/agent-ops/workflows/:threadId` | 单次生产 thread 执行、审批、产物 | **执行** |
| 调度 | `/agent-ops/schedules` | 定时任务配置 | **配置** |
| 治理/评测/Traces | `/agent-ops/governance`、`evals`、`traces`、`bad-cases` | 策略与观测 | **管理** |
| 产物库 | `/agent-ops/artifacts` | 产物浏览 | **执行/只读** |

AdminShell 将 QA 与产研归入「AI 工作台」导航组（见 C01），但模板编辑/发布与具体 workflow run 仍分路由。

## C02.02 配置 / 执行归组（已按路由落实）

- **配置/管理**：`/qa-ops/model`、`/agent-ops/schedules`、`governance`、`evals`、`traces`、`bad-cases`
- **执行/工作台**：`/qa-ops`、`/agent-ops`、`run-center`、`workflows/:threadId`、`artifacts`

## C02.03 工作流 ID / version 连接

- 执行 run：`/agent-ops/workflows/:threadId` ↔ RAG `ProductionWorkflow.threadId`（稳定运行 ID）
- 定时分析配置：admin-api `scheduleVersions` / 版本列表 API 与执行历史分离
- 启动 API：`POST /api/admin/agent-ops/workflows` 透传 body（含 `collaborationProjectId`）到 RAG

## C02.04 测试环境显式标记 / 发布门禁

- `admin-web/src/utils/execution-environment.ts`：解析 `RAG_ADMIN_EXECUTION_ENV` / `NODE_ENV`；非生产禁止 `canPublishToProductionExecution`。
- AdminShell 顶栏对非生产展示橙色「开发/测试/预发环境」徽章（`data-testid=execution-env-badge`）。

## C02.05 发布版本 → 执行 run（已验）

- `published-run-version.ts`：显式 version 必须等于 `publishedVersion`；旧入口缺省 version 时回落最新已发布版本（`legacyFallback`）。
- 定向：`published-run-version.spec.ts`。浏览器端点对点验收可在联调窗口补做。
