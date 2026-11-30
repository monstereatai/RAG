# M01 企业 RAG 知识权限盘点

| 链路 | 实现 | 边界 |
| --- | --- | --- |
| 文档 / 索引 | Document 上传、Milvus/ES/BM25 | `tenantId` + ACL / 所有权过滤 |
| 数据源 | Feishu wiki connector 等 | ownerUserId + 项目 link `data_source` |
| 检索 | Hybrid / Agentic RAG | QueryPlan 后仅权限内证据 |
| 群/Agent 上下文 | `group-run-context` / `buildProjectContext` | 未授权片段不计；不可信信封 |
| 引用 | citation_validate | 无证据不硬编内部事实 |

## 策略

- 知识库绑定租户/部门/项目/用户：复用 IAM + 资源 ACL，不另建索引。
- 撤权后：上下文构建与检索结果返回均再次校验；跨部门拒绝。
- 来源可追溯：证据带 document/chunk/project link id。
