# 剩余 10 项 · 原文验收 ↔ 现有证据

更新于 2026-12-01。规则：缺真实凭证/真群 live **不得** verified；mock/本地契约 ≠ 真实验收。  
企微 subscribe smoke 已通过；群 @ 与业务闭环回执当前是 HTTP fixture，不计 live。

| ID | 原文验收要点 | 已有证据 | 缺口 | 状态 |
| --- | --- | --- | --- | --- |
| H11.01 | 官方授权范围 + **测试凭证** + live sync | [h11-shop-auth-scopes.md](h11-shop-auth-scopes.md)；ShopSync fail-closed；live 有记录自动写 receipt | `SHOP_CONNECTOR_ID` + `SHOP_SECRET_REF=secret://…` **且** `shop-sync-live-receipt.json status=passed` | blocked |
| J05.05 | 官方样例契约 + **真实测试群 @ 路由** | Stream 运行时；仅来源合格的真群 @ 写 group-at，HTTP fixture 不生成 live 回执 | `DINGTALK_CLIENT_*` + `dingtalk-group-at-live.json` | blocked |
| J06.05 | 文本/卡片/长任务/超时 + **真群显示** | 出站 actionCard live；sessionWebhook ack | 真群 @ + `respondSent` 或 outbound card | blocked |
| J08.05 | 官方样例契约 + **真实测试群 @** | aibot subscribe smoke；当前回执 `http-aibot-1` 为 HTTP fixture | WebSocket 来源的真实群 @ receipt | blocked |
| J09.05 | 查询/补录/确认/写入/分析 + **真群回复** | 本地调度/卡片契约；当前回执 `respondSent=false` | 真实群内完整业务闭环与回复 | blocked |
| J17.01 | **准备**钉钉真实测试企业/群/机器人与授权数据 | [j17-auth-test-data.md](j17-auth-test-data.md)；出站 webhook ☑；企微 Bot ☑ | 钉钉 ClientId/测试群未填 | blocked |
| J17.02 | 钉钉全闭环 live | mock 闭环；出站 live；follow-up access 已挂 | 入站 Stream live | blocked |
| J17.03 | 企微真实群同一业务闭环 | 本地闭环契约；subscribe smoke | 真实群业务闭环证据；当前回执为 HTTP fixture | blocked |
| J17.05 | 脱敏截图/日志/receipt/runId | 目录 [evidence/j17-live/](evidence/j17-live/) 已备 | 无钉钉 live 产物（禁 mock 冒充） | blocked |
| O15.03 | adapter 契约 + **真实测试企业用例** | mock/sandbox 契约；`npm run live:enterprise-cases` | 真企业钉钉跑通记录 | blocked |

## 解锁命令（主人本机有 DNS）

```bash
cd apps/rag-api
npm run diagnose:enterprise-network   # 须 status=passed / allDnsOk=true
# 填 .env：DINGTALK_CLIENT_ID/SECRET 和/或 SHOP_*
npm run watch:im-creds:loop           # 自动 smoke；（钉钉）spawn start:dev:clean
# 真群 @ → Nest 自动写 *-group-at-live.json（入站成功即写；respondSent 单独反映回复）
# 店铺 live sync 有记录 → 自动写 shop-sync-live-receipt.json
npm run unlock:im-live -- --apply     # connect+group-at（及 H11 receipt）双过才升 verified
npm run sync:enterprise-parents
```

可选手工补录：`npm run record:im-group-at -- --channel=dingtalk --file=./receipt.json`

> **注意**：`aibot_subscribe` / Stream `connections/open` alone 不能把 J05.05/J08.05 标 verified（源清单要求真实群 @）。  
> `unlockableNow` = 凭证已齐可开跑；`promoteReadyNow` = 已具备 `--apply` 所需 live receipt。
