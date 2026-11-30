# RAG Text2SQL 网关

该目录保存 RAG 拥有的 Python 网关入口、SQL 权限策略和同目录测试。现有 Text2SQL 项目负责规划、语义校验和只读执行。网关使用已有 Text2SQL Python 环境，文件保存在 RAG 内。

一个进程服务一个已授权的 RAG 项目数据源。启动前配置独立 MySQL 只读账号。账号仅对策略登记的过滤视图授予 SELECT，视图在数据库侧限制行，敏感列从授权视图中移除。配置由运行环境注入。

- `TEXT2SQL_GATEWAY_POLICY` JSON 字段为 `tenantId`、`projectId`、`sourceId`、`tables`、`functions`、`maxRows`、`timeoutSeconds`。其中 `tables` 把授权视图名映射为授权列数组。RAG 数据源目录的表列集合要一致。
- `TEXT2SQL_GATEWAY_TOKEN` 对应 RAG 该数据源的独立 Bearer 凭证。通过内部 TLS 入口提供查询服务。
- MySQL 连接及模型配置沿用 Text2SQL 设置。网关启动时检查 MySQL 当前账号和视图可见性，失败会拒绝启动。

从 RAG 项目根目录启动。以下路径以相邻的 Text2SQL 工作区为例。

```sh
PYTHONPATH="apps/rag-api/tools:../text2sql" \
  ../text2sql/.venv/bin/python -m uvicorn text2sql_gateway.gateway:create_app --factory --host 127.0.0.1
```

运行隔离测试。

```sh
PYTHONPATH="apps/rag-api/tools:../text2sql" \
  ../text2sql/.venv/bin/python -m pytest -q apps/rag-api/tools/text2sql_gateway
```

RAG 先使用 Bearer 凭证和 `X-RAG-Text2SQL-Scope` 执行同路径的 HEAD。网关返回 204 和匹配的范围摘要后，RAG 才发送查询。摘要绑定租户、项目、数据源与排序后的授权表列。已有独立引擎的无鉴权查询端口应保持私有。

网关使用 Text2SQL 0.4.0 的规划和执行工具。本次核对的独立项目提交基线为 `8173d1a`。SQLGlot 在每次执行和修复前解析候选查询，校验单条 SELECT、CTE、表列和允许函数。直接过滤条件中的文本和整数经驱动绑定，回执保留实际 SQL 和绑定参数。MySQL 行范围由部署时已授权的过滤视图实施。网关不会创建账号、视图或业务表。升级 Text2SQL 时先执行该目录测试。

可将 `RAG_TEXT2SQL_MYSQL_FIXTURE_URL` 指向隔离测试实例的专用只读账号，运行实库用例。用例只读 MySQL 自带的 `sys.version` 视图，验证实际权限拒绝、参数绑定以及服务器查询超时。执行引擎使用真实数据库驱动，规划器使用测试 fixture。

## 手写 SQL

数据源配置需显式设置 `allowManualSql: true`。项目所有者或管理员可在活动分析项目中编辑；配置了语义日期边界的数据源继续使用自然语言查询。普通成员的角色与手动执行权限独立检查。

RAG 调用网关 `/api/v1/query/sql/preview` 预检并返回规范化 SQL、有效行数上限和五分钟有效的凭证。凭证绑定当前操作者、项目、源范围、原语句与请求上限。执行时由 RAG 验证凭证，并将预检确认的 SQL 和有效上限交给网关 `/api/v1/query/sql/execute`。网关按当前策略重新校验，限额或规范化语句变化返回 409。手写 SQL 不调用模型或自动修复，结果走原有的只读回执和导出。
