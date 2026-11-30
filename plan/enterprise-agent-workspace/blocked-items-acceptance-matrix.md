# 剩余 10 项 · 原文验收 ↔ 现有证据

更新于 2026-11-30。规则：缺真实凭证/真群 live **不得** verified；mock/本地契约 ≠ 真实验收。

| ID | 原文验收要点 | 已有证据 | 缺口 | 状态 |
| --- | --- | --- | --- | --- |
| H11.01 | 官方授权范围 + **测试凭证** | [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md)；ShopSync HTTP fail-closed；`smoke:shop-sync`=blocked | `SHOP_CONNECTOR_ID` + `SHOP_SECRET_REF` | blocked |
| J05.05 | 官方样例契约 + **真实测试群 @ 路由** | adapter/fixture；Stream 本地 WS；stream smoke=blocked | ClientId + `dingtalk-group-at-live.json` | blocked |
| J06.05 | 文本/卡片/长任务/超时 + **真群显示** | 出站 actionCard live `errcode=0`；sessionWebhook ack 代码 | 真群 @ receipt + respond/outbound | blocked |
| J08.05 | 官方 payload + **真实群 @** | aibot 本地 WS；`WECOM_BOT_*` 已填；subscribe DNS fail | subscribe passed + `wecom-group-at-live.json` | blocked |
| J09.05 | 真群查询/补录/确认/写入/分析/回复 | dispatch + respond 路径 | group-at 且 `respondSent=true` | blocked |
| J17.01 | **准备**钉钉真实测试企业/群/机器人与授权数据 | [j17-auth-test-data.md](j17-auth-test-data.md) 模板；出站 webhook ☑；企微 Bot ☑ | 钉钉 ClientId/测试群未填 | blocked |
| J17.02 | 钉钉全闭环 live | mock 闭环；出站 live | 入站 Stream live | blocked |
| J17.03 | 企微全闭环 live | mock 闭环；Bot 凭证 | subscribe + 真群闭环 | blocked |
| J17.05 | 脱敏截图/日志/receipt/runId | 目录 [evidence/j17-live/](evidence/j17-live/) 已备 | 无 live 产物（禁 mock 冒充） | blocked |
| O15.03 | adapter 契约 + **真实测试企业用例** | mock/sandbox 契约已验；用例 harness 见 `npm run live:enterprise-cases` | 真企业跑通记录 | blocked |

## 解锁命令（主人本机有 DNS）

```bash
cd apps/rag-api
npm run diagnose:enterprise-network   # 须 status=passed / allDnsOk=true
npm run live:enterprise-cases         # 连通性 smoke
# 真群 @ 后写脱敏 receipt.json（含 externalMessageId/userId/text/observedAt）
npm run record:im-group-at -- --channel=wecom --file=./receipt.json
npm run record:im-group-at -- --channel=dingtalk --file=./receipt-dt.json
npm run unlock:im-live -- --apply     # 仅 connect+group-at 双通过才升 verified
npm run sync:enterprise-parents
```

> **注意**：`aibot_subscribe` / Stream `connections/open`  alone 不能把 J05.05/J08.05 标 verified（源清单要求真实群 @）。  
> Agent/沙箱若 `Operation not permitted` / dig timeout，只能在主人本机执行。
