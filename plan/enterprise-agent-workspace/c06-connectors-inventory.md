# C06 业务连接器盘点

| 来源 | 现状 | 凭证 |
| --- | --- | --- |
| Feishu Wiki | `/feishu-wiki` + admin-api | 环境变量 / 系统配置 |
| MCP | `providers/mcp` + `/system/config` | 环境 / 配置项 |
| Business tools | `business-tool-registry.ts` | 无独立连接器 UI |
| Ecommerce / Ops sources | collaboration agent APIs | `credentialEnv` 托管 |
| ERP/CRM/OA 统一控制台 | **缺失** | — |

C06.02–C06.05：`ConnectorCredentialVault` 已实现 secret:// 绑定、字段映射覆盖、健康检查、禁用/轮换与审计；mock/sandbox 验收。ERP/CRM **live** 健康检查仍 fail-closed（`live_account_missing`），真实账号联调见 H11/连接器凭证阻塞，不造假 live 卡片。C06.01 本盘点验收。
