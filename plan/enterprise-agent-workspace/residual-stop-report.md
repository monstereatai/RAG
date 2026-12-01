# 停止条件报告（源清单 §7）

**日期**：2026-12-01 09:01  
**进度**：verified **1004** / not_applicable **1** / blocked **10** / total **1015**

## 审计结论

| 检查项 | 结果 |
| --- | --- |
| 子任务全量 | 1015 条齐；无 pending / implemented_unverified |
| 非阻塞适用项 | 全部 verified（+1 N/A） |
| 剩余 blocked | 外部凭证、真群闭环和当前回执来源缺证，见下表 |
| 第6章有效发布验收 | **16 passed / 2 blocked**（钉钉入站、企微群 @ 回执来源待证） |
| `unlockableNow` | `J08.05`、`J09.05`（企微凭证与订阅 smoke 可用，尚缺 WebSocket 真群 @ receipt；不可直接 promote） |
| DNS（企微/钉钉） | `allDnsOk=true`（沙箱 ENOTFOUND 不再覆盖既有 passed） |
| Agent 侧可继续实现项 | **无**；企微两项可进入真群验收，其他项仍需凭证或真实业务闭环 |
| 运行态 | Nest `:3000`（仅来源合格的 Stream / WebSocket 真群 @ 生成 group-at）+ admin/user；`rag-dev-*`（含 milvus）已起；`watch:im-creds:loop` 已挂 |

符合源清单停止条件：「剩余任务全部有明确阻塞」。  
**blocked ≠ 通过**；**不**宣告 Goal 完成。

## 未完成 ID 与解锁条件

| ID | 解锁条件 |
| --- | --- |
| H11.01 | `SHOP_CONNECTOR_ID` + `SHOP_SECRET_REF=secret://…` → live sync 有记录 → receipt → unlock |
| J05.05 | `DINGTALK_CLIENT_ID` + `CLIENT_SECRET` → stream smoke → 真群 @ |
| J06.05 | 同上 + sessionWebhook/outbound 回执 |
| J08.05 / J09.05 | 企微真实群 @ 与查询/补录/审批/分析/回复；现有 `http-aibot-1` 回执是 fixture |
| J17.01 / J17.02 / J17.05 | 钉钉 Stream、双平台完整闭环与脱敏证据 |
| J17.03 | 企微真实群业务闭环；subscribe smoke 与入站 fixture 不足以验收 |
| O15.03 | 双平台真实企业用例通过 |

## 下次首个可执行任务

先用已配置的企微 Bot WebSocket 在真实测试群执行 @ 与业务回复，生成来源合格的 receipt 后再解锁 J08.05/J09.05；其余任务仍需钉钉 Stream / 店铺凭证以及双平台业务闭环证据。J17/O15 不能仅凭群 @ 回执升级。

接入单：[credential-intake.md](credential-intake.md) · 阻塞表：[blockers.md](blockers.md)  
Docker / 本机服务：主人已授权自动执行。

## 本轮复验（2026-12-01）

| 检查 | 结果 |
| --- | --- |
| 改动集 ESLint（`im-inbound*` / `dingtalk*` / `wecom*` / `shop-sync` / `project-entity-resolve` / `configuration` 等 12 个文件） | 45 errors → **0** |
| `npx tsc --noEmit -p tsconfig.build.json` | exit 0 |
| `npm run build` | exit 0 |
| `npm run enterprise:readiness` | exit 0（含 O10 安全回归报告） |
| `npx jest src/modules/enterprise-collaboration --runInBand` | 80 suites / **299 tests** passed |
| `npm run check:blocker-readiness` | `unlockableNow=[J08.05,J09.05]`，`promoteReadyNow=[]`；仍阻塞 H11.01、J05.05、J06.05、J17.*、O15.03 |

结论不变：仅剩外部凭证/真群依赖阻塞，blocked ≠ 通过，不宣告 Goal 完成。
