# J17 live 证据目录

双平台闭环归档（J17.05 / O15.03）。**勿**用 mock 冒充 live。

## 已具备（企微）

根目录已有（unlock 读根 `evidence/`）：

- `../wecom-aibot-subscribe-live-smoke.json` — passed
- `../wecom-group-at-live.json` — HTTP fixture only · blocked · respondSent=false

可将脱敏日志片段另存为本目录 `wecom-*.log.txt`（可选）。

## 待钉钉 ClientId 后补

1. `npm run smoke:dingtalk:stream` → `../dingtalk-stream-open-live-smoke.json` passed  
2. Nest `start:dev` 常驻 Stream  
3. 完成真群 @、业务查询/回复等验收流程 → 自动写来源合格的 `../dingtalk-group-at-live.json`  
4. 将双平台真实闭环的脱敏截图 / 日志放入本目录  
5. `npm run unlock:im-live -- --apply` 只升级已满足各自验收条件的原子子任务；J17/O15 需完整双平台业务证据，不能由单条群回执升级  

## 解锁

```bash
cd apps/rag-api
npm run check:blocker-readiness
npm run unlock:im-live -- --apply
# 所有适用子任务与原文验收通过后，再同步父任务
npm run sync:enterprise-parents
```
