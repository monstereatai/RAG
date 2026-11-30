# F13 业务系统集成

| 子项 | 证据 |
| --- | --- |
| F13.01 盘点 | `KNOWN_CONNECTOR_INVENTORY`（飞书/MCP/店铺；ERP/CRM 无真实账号） |
| F13.02 统一契约 | auth / endpoints / mappings / health |
| F13.03 凭证托管约定 | `secretEnv` only；`assertConnectorSecretsHosted` |
| F13.04 fixture | mock/sandbox `probeConnectorHealthFixture` |
| F13.05 分环境结果 | mock/sandbox ok；live ERP/CRM → `live_account_missing` |
