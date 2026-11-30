# 阻塞与解除条件

更新于 2026-11-30。已验收 **1003 / 1015**；剩余 **11** 项 blocked（blocked≠通过）。

| ID | 解锁条件 | 可独立推进 |
| --- | --- | --- |
| H11.01 | 店铺/竞品测试凭证 | [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md) |
| J05.05 / J06.05 | 钉钉入站 ClientId/Secret + 测试群 @ | 出站 live 已通；fixture 已验 |
| J08.05 / J09.05 | 企微入站凭证 + 测试群 | fixture 已验 |
| J17.01–03 / J17.05 | 双平台入站 live + 测试企业 | [授权测试数据包](j17-auth-test-data.md) + mock 闭环 + J17.04 已验；live 仍缺 |
| O15.03 | 真实测试企业用例 | adapter + mock 闭环已齐 |
| N09.05 | 桌面签名证书 + 真机安装 | N09.02 契约已验 |

已解除：O10.04（`quality-gate.yml` 已有的 `enterprise:readiness` 现链式执行 O10 安全回归并落报告）。

残余限制：overlay2 硬磁盘 NOT_VERIFIED。未经主人同意不新启 Docker。

Nest 入站/店铺胶水已挂：`ImInboundController`（`/channels/...` fail-closed）+ `ShopSyncController`；缺凭证仍 503/空同步，不以 mock 冒充 live。

统一接入单：[credential-intake.md](credential-intake.md)。
