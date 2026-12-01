# 未完成父任务 · 原文验收对照

**日期**：2026-12-01  
**规则**：父任务仅当全部适用子任务 verified **且** 原文验收有证据时关闭。blocked 子任务存在 ⇒ 父任务不得 verified。

| 父任务 | 原文验收要点 | 子任务 | 现状 |
| --- | --- | --- | --- |
| H11 | 外部店铺/竞品数据可用 | 4/5 verified · H11.01 blocked | Nest `ShopSync` fail-closed；live 有记录自动 receipt；缺 `SHOP_SECRET_REF` |
| J05 | 真实测试群 @ 正确映射 Agent/项目 | 4/5 · J05.05 blocked | Stream 代码已接线；缺 `DINGTALK_CLIENT_*` 和真实入站证据 |
| J06 | 文本/卡片/长任务在真群显示 | 4/5 · J06.05 blocked | 出站 live 已通；需 Stream + 真群 `respondSent`/outbound |
| J08 | 企微真实测试群 @ 映射 | 4/5 · J08.05 blocked | 当前 group-at receipt 是 HTTP fixture；需 WebSocket 真群 @ |
| J09 | 企微真实查询/录入/分析及回复 | 4/5 · J09.05 blocked | 当前 receipt `respondSent=false`；需真群业务闭环 |
| J17 | 双平台真闭环 + 证据存档 | 1/5 · 4 blocked | 两平台均缺完整真实业务闭环证据 |
| N09 | 真实 OS 安装/升级/失败 | 5/5 verified | 本机 macOS 调试已验（豁免生产公证） |
| O15 | 端到端自动化含真实企业用例 | 4/5 · O15.03 blocked | mock E2E 已验；真实企业用例缺 |

## 第 6 章发布场景

见 [chapter6-release-acceptance.md](chapter6-release-acceptance.md)：原始记录为 17/1；2026-12-01 回执来源复核后有效 **16 passed / 2 blocked**（钉钉入站、企微 group-at fixture）。blocked ≠ 通过。

## 解锁后父任务关闭顺序建议

1. 填 [credential-intake.md](credential-intake.md)  
2. `npm run check:blocker-readiness` → `unlockableNow` / `promoteReadyNow`  
3. `start:dev:clean` → 真群 @（Nest 自动写来源合格的 `*-group-at-live.json`）；J09/J17/O15 还须完成各自业务验收条件，不能凭单条回执升级  
4. 店铺 live sync 有记录 → `shop-sync-live-receipt.json` → 关 H11  
5. 仅按 readiness 输出解锁有合格证据的原子子任务；全部适用子任务与原文验收都通过后，才回写父任务为 verified（N09 已关）
