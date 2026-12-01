# 阻塞与解除条件

更新于 2026-12-01。已验收 **1004 / 1015**；剩余 **10** 项 blocked（blocked≠通过）。  
第6章有效验收：**16 passed / 2 blocked**（钉钉入站、企微群 @ 回执来源待证）。  
主人已授权：本机服务 / Docker compose 自动启停，无需再审批。

| ID | 解锁条件 | 可独立推进 |
| --- | --- | --- |
| H11.01 | 店铺/竞品测试凭证 | [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md) |
| J05.05 / J06.05 | 钉钉 **Stream** `DINGTALK_CLIENT_ID/SECRET` + 测试群（仅有出站 webhook 不够） | Stream 运行时已挂；`smoke:dingtalk:stream` 待凭证 |
| J08.05 / J09.05 | 企微长连接真实群 @ 与查询/补录/分析/回复闭环 | 当前回执为 HTTP fixture；需 WebSocket 来源回执和真实业务闭环 |
| J17.01 / J17.02 / J17.05 | 钉钉 Stream、双平台全流程与脱敏证据 | [授权测试数据包](j17-auth-test-data.md) |
| J17.03 | 企微真实群业务闭环 | 订阅成功不等于闭环；当前群 @ 回执为 HTTP fixture |
| O15.03 | 两平台真实业务闭环用例通过 | adapter + mock 闭环已齐；仍需真实用例 |

企微 subscribe smoke 已通过；当前群 @ 回执使用 `http-aibot-1` fixture 且 `respondSent=false`，不能作为真实群验收。

已解除：O10.04（`quality-gate.yml` 已有的 `enterprise:readiness` 现链式执行 O10 安全回归并落报告）。

残余限制：overlay2 硬磁盘 NOT_VERIFIED。Docker 已获自动执行授权（socket 权限异常时改走本机已有服务）。

Nest 入站/店铺胶水已挂：`ImInboundController`（`/channels/...` fail-closed）+ `ShopSyncController`；缺凭证仍 503/空同步，不以 mock 冒充 live。

统一接入单：[credential-intake.md](credential-intake.md)。  
验收对照表：[blocked-items-acceptance-matrix.md](blocked-items-acceptance-matrix.md)。  
真企业用例 harness：`cd apps/rag-api && npm run live:enterprise-cases`。
