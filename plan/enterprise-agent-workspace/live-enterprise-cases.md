# 真实测试企业用例结果

执行：2026-11-30T14:26:10.320Z → 2026-11-30T14:26:14.622Z

汇总：passed **0** / blocked **2** / failed **2** / other **0**

| 用例 | 关联 | 证据状态 | 说明 |
| --- | --- | --- | --- |
| dingtalk_outbound_markdown | J06.05 | failed | fetch failed |
| dingtalk_stream_open | J05.05,J06.05,J17.02 | blocked | DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET missing (outbound webhook alone is not enough) |
| wecom_aibot_subscribe | J08.05,J09.05,J17.03 | failed | getaddrinfo ENOTFOUND openws.work.weixin.qq.com |
| shop_sync | H11.01 | blocked | SHOP_CONNECTOR_ID and SHOP_SECRET_REF (secret://...) required; plaintext keys rejected |

历史 actionCard live：`passed`

机器可读：`plan/enterprise-agent-workspace/evidence/live-enterprise-cases.json`
