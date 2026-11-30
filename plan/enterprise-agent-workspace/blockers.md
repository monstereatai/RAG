# 阻塞与解除条件

更新于 2026-11-30。已验收 **1004 / 1015**；剩余 **10** 项 blocked（blocked≠通过）。N09.05 已按主人本地调试口径关闭。

| ID | 解锁条件 | 可独立推进 |
| --- | --- | --- |
| H11.01 | 店铺/竞品测试凭证 | [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md) |
| J05.05 / J06.05 | 钉钉 **Stream** `DINGTALK_CLIENT_ID/SECRET` + 测试群（仅有出站 webhook 不够） | Stream 运行时已挂；`smoke:dingtalk:stream` 待凭证 |
| J08.05 / J09.05 | 凭证已齐（`WECOM_BOT_*`）；待本机 `npm run unlock:im-live`（DNS + smoke passed） | readiness 已 unlockable；第6章需 live 证据 |
| J17.01–03 / J17.05 | 钉钉 Stream 仍缺；企微 Bot 已齐待 live 联调 | [授权测试数据包](j17-auth-test-data.md) |
| O15.03 | 同上双平台 live | adapter + mock 闭环已齐 |

已解除：O10.04（`quality-gate.yml` 已有的 `enterprise:readiness` 现链式执行 O10 安全回归并落报告）。

残余限制：overlay2 硬磁盘 NOT_VERIFIED。未经主人同意不新启 Docker。

Nest 入站/店铺胶水已挂：`ImInboundController`（`/channels/...` fail-closed）+ `ShopSyncController`；缺凭证仍 503/空同步，不以 mock 冒充 live。

统一接入单：[credential-intake.md](credential-intake.md)。  
验收对照表：[blocked-items-acceptance-matrix.md](blocked-items-acceptance-matrix.md)。  
真企业用例 harness：`cd apps/rag-api && npm run live:enterprise-cases`。
