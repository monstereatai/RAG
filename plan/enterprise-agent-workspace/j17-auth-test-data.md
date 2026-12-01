# J17.01 — 授权测试数据包（准备态）

**状态**：企微订阅 smoke 已通过，但真实群 @ 与业务闭环 receipt 当前不可验证；钉钉入站仍缺 ClientId（出站 webhook 已通）
**用途**：凭证到位后按本表填实值；不以 mock 冒充完成。

## 钉钉测试包

| 字段 | 来源 | 填值位置 | 现状 |
| --- | --- | --- | --- |
| 测试企业 corp / 应用 | 钉钉开放平台 | 运维台账 | ☐ 待主人 |
| `DINGTALK_CLIENT_ID` | 企业内部应用 | `apps/rag-api/.env` | ☐ |
| `DINGTALK_CLIENT_SECRET` | 同上（或 `secret://`） | `.env` / 金库 | ☐ |
| Stream topic | `/v1.0/im/bot/messages/get` | 应用订阅 | ☐ |
| 测试群 | 专用联调群（非生产） | `DINGTALK_TEST_CONVERSATION_ID` 或真群 @ receipt | ☐ 可后补 |
| @ 机器人账号 | 测试群成员 | 台账 | ☐ |
| 出站 webhook | 群机器人 | `DINGTALK_WEBHOOK_URL` | ☑ 已 live |

## 企业微信测试包

| 字段 | 来源 | 填值位置 | 现状 |
| --- | --- | --- | --- |
| `WECOM_BOT_ID` / `WECOM_BOT_SECRET` | 智能机器人长连接 | `apps/rag-api/.env` | ☑ subscribe **errcode=0** |
| Token/AES 回调 | 与长连接互斥 | — | ☐ 不需要 |
| 真群 @ | 专用测试群 | `evidence/wecom-group-at-live.json` | 当前是 HTTP fixture、`respondSent=false`；J17.03 仍 blocked |
| 长连接 | `wss://openws.work.weixin.qq.com` | Nest aibot session | ☑ 常驻 |

## 授权业务样例（联调输入，脱敏）

闭环共用同一业务事实，便于钉钉/企微对比（J17.02 / J17.03）：

```json
{
  "projectCode": "J17-SMOKE",
  "intent": "补字段→审批→写入→查询→分析→回复",
  "requiredFields": ["owner", "deadline", "amount"],
  "approvalDecision": "approve",
  "queryProbe": "查询项目 J17-SMOKE 状态",
  "forbidden": ["跨租户 projectId", "未授权 agentId", "重放同一 approvalToken"]
}
```

可选：`.env` 填 `IM_ENTITY_CANDIDATES_JSON` 提供项目/店铺候选，避免群内 `businessIntake=empty`。

## 证据落盘约定（J17.05）

目录：`plan/enterprise-agent-workspace/evidence/j17-live/`  
每平台至少：`*-group-at-live.json`、脱敏日志片段、`runId`、日期。  
企微已有根目录 `wecom-group-at-live.json`；钉钉 Stream 通后自动写 `dingtalk-group-at-live.json`，再 `unlock:im-live --apply` 升 J17.01/02/05。

## 探测

```bash
cd apps/rag-api && npm run check:blocker-readiness
cd apps/rag-api && npm run unlock:im-live -- --apply
```
