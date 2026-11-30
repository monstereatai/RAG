# 停止条件报告（源清单 §7）

**日期**：2026-11-30  
**进度**：verified **1004** / not_applicable **1** / blocked **10** / total **1015**

## 判定

剩余 10 项全部需主人提供钉钉 Stream ClientId、企微本机 live（DNS）、或店铺 `SHOP_SECRET_REF`。  
blocked≠通过；不伪报 Goal 完成。B02 父状态已与 5/5 子任务对齐为 verified。

### Agent 环境硬停止（2026-11-30 22:27）

- 对 `1.1.1.1` / `8.8.8.8` / 网关 `192.168.31.1`：**Operation not permitted** / dig timeout
- 无法解析或连接 `openws.work.weixin.qq.com`、`oapi.dingtalk.com`
- 因此 **无法** 在本 Agent 会话内完成任何 live IM/shop 验收
- 主人本机请先：`npm run diagnose:enterprise-network`，通过后再 `npm run live:enterprise-cases`

## 未完成 ID

`H11.01` · `J05.05` · `J06.05` · `J08.05` · `J09.05` · `J17.01` · `J17.02` · `J17.03` · `J17.05` · `O15.03`

## 本轮已关闭

- **N09.05**：本机 macOS 调试验收（主人确认不要求生产签名证书）— `evidence/n09-local-os-acceptance.json`

## 企微凭证现状

- `.env` 已有 `WECOM_BOT_ID` / `WECOM_BOT_SECRET`；readiness 将 J08.05/J09.05 标为 unlockable
- Agent 环境 DNS `ENOTFOUND openws.work.weixin.qq.com`（含 DoH/显式 8.8.8.8 仍失败），live 需主人本机网络
- 解锁命令：`cd apps/rag-api && npm run unlock:im-live` → 通过后加 `-- --apply` 写 JSONL
- 第6章 IM 场景改为 `im_live`：仅 smoke evidence `passed` 才算通过
- 代码：常驻 `WeComAibotLiveSession` + HTTP inject/probe

## 钉钉凭证现状

- 仅有出站 webhook；**入站 Stream** 仍缺 `DINGTALK_CLIENT_ID` / `CLIENT_SECRET` / `TEST_CONVERSATION_ID`
- 代码：`DingTalkStreamLiveSession` + `smoke:dingtalk:stream` 已挂；无 Client 时 smoke=`blocked`（诚实）

## 无凭证期间已补齐（不改变其余 blocked）

- 就绪探测与 `im-inbound-readiness` 全量字段对齐（含 `*_TEST_*`）
- J17.01 授权测试数据包模板：[j17-auth-test-data.md](j17-auth-test-data.md)
- `desktop-host-policy.spec.ts`（N02–N08 契约 6 passed）
- Nest 入站/店铺路由已注册（`ImInboundController` / `ShopSyncController`，无凭证 fail-closed）
- 入站成功后生成 ack/审批卡 `dispatch`（`planned_not_sent`，不伪发送）
- HTTP 面单测：`im-inbound.controller.spec.ts` 5 passed
- 父任务原文验收对照：[incomplete-parents-acceptance.md](incomplete-parents-acceptance.md)

## 下次首个可执行任务（需主人输入）

1. 钉钉 + 企微入站凭证 → 清约 9 项 live IM（含 O15.03）  
2. 店铺 API 凭证 → H11.01  

Docker：未经同意不新启服务。

主人填写：[credential-intake.md](credential-intake.md)。
