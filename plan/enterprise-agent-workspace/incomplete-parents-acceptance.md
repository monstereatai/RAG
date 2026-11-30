# 未完成父任务 · 原文验收对照

**日期**：2026-11-30  
**规则**：父任务仅当全部适用子任务 verified **且** 原文验收有证据时关闭。blocked 子任务存在 ⇒ 父任务不得 verified。

| 父任务 | 原文验收要点 | 子任务 | 现状 |
| --- | --- | --- | --- |
| H11 | 外部店铺/竞品数据可用 | 4/5 verified · H11.01 blocked | Nest `ShopSync` HTTP fail-closed + `smoke:shop-sync`；缺 `SHOP_SECRET_REF` |
| J05 | 真实测试群 @ 正确映射 Agent/项目 | 4/5 · J05.05 blocked | Stream session 代码已挂；缺 `DINGTALK_CLIENT_*` 与真群 |
| J06 | 文本/卡片/长任务在真群显示 | 4/5 · J06.05 blocked | 出站 live 已通；Stream→sessionWebhook ack 已挂；仍缺 ClientId |
| J08 | 企微真群 @ 映射 | 4/5 · J08.05 blocked | Bot 凭证已齐；长连接 session + ingest 已挂；待本机 DNS/真群 live |
| J09 | 企微回复与卡片真群显示 | 4/5 · J09.05 blocked | aibot_respond_msg ack 路径已挂；待 live subscribe errcode=0 |
| J17 | 双平台真闭环 + 证据存档 | 1/5 · 4 blocked | mock/J17.04 已验；授权数据包已备；live 缺 |
| N09 | 真实 OS 安装/升级/失败 | 5/5 verified | 本机 macOS 调试已验（豁免生产公证） |
| O15 | 端到端自动化含真实企业用例 | 4/5 · O15.03 blocked | mock E2E 已验；真实企业用例缺 |

## 第 6 章发布场景

见 [chapter6-release-acceptance.md](chapter6-release-acceptance.md)：passed 15 / blocked 3（钉钉入站 live、企微 live、原生桌面）。blocked ≠ 通过。

## 解锁后父任务关闭顺序建议

1. 填 [credential-intake.md](credential-intake.md)  
2. `npm run check:blocker-readiness` → unlockableNow 非空  
3. 真群跑 J05.05→J06.05 / J08.05→J09.05 → J17.* → O15.03  
4. 店铺 `SHOP_SECRET_REF` → H11.01 → 关 H11  
5. 桌面签名 → N09.05 → 关 N09  
6. 回写本表与 `implementation-progress.md` 父状态为 verified
