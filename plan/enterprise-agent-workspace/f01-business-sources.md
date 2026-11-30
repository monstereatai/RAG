# F01 业务数据权威来源登记

| 业务实体 | 主键 | 数据所有者 | 权威 API / 库 | 备注 |
| --- | --- | --- | --- | --- |
| 店铺销售 | `sale.id` + `shopId` + `day` | 项目电商 Owner | `EcommerceAgentService` + 项目域表 | 非 RAG 聊天账本 |
| 商品库存 | `product.id` + `shopId` | 同上 | 电商 Agent 查询/写入预览 | 写需审批快照 |
| 分析指标 | 订阅/查询请求 id | 项目分析 Owner | `AnalyticsAgentService` / Text2SQL 受控客户端 | SQL 只读门禁 |
| 运维事件 | `incident.id` | 运维值班 | `OperationsIncidentsService` | Runbook 独立 |
| 业务项目 | `business_projects.id` | 项目 owner | `BusinessProjectsService` | 链接不授原资源权 |
| 群消息 | `(groupId, sequence)` | 群租户 | `collaboration_group_messages` | 非业务账本 |
| 知识库文档 | `documents.id` | 文档 owner + ACL | Document / RAG 检索 | 证据源，非交易事实 |

## F01.02 项目绑定

`business_project_links.resourceType ∈ { group, group_default, data_source, workflow, … }`；店铺/数据源通过项目链接挂载，不隐式扩权。

## F01.03 指标约定

金额用最小货币单位（minor）；数量非负整数；日期 ISO；唯一键见各 Agent contract zod。

## F01.04 / F01.05

电商/分析/运维 MVP 服务已带明确业务前缀；写入与查询同服务内事实源，禁止以聊天记录回写账本。
